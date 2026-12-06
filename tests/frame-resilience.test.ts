import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FrameErrorToast } from '../host/src/FrameErrorToast';
import {
  extractHmrSignature,
  type FrameErrorToastState,
  FrameRecoveryController,
  type FrameTelemetryEvent,
  parseErrorMessage,
  type RetryReason,
} from '../host/src/frameResilience';

/** Deterministic virtual clock + timer scheduler for state-machine tests. */
function fakeClock(start = 10_000) {
  let time = start;
  let nextId = 1;
  const timers = new Map<number, { due: number; fn: () => void }>();

  const schedule = (fn: () => void, ms: number) => {
    const id = nextId++;
    timers.set(id, { due: time + ms, fn });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  const cancel = (id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  };

  const advance = (ms: number) => {
    const target = time + ms;
    while (true) {
      let earliest: [number, { due: number; fn: () => void }] | null = null;
      for (const entry of timers.entries()) {
        if (entry[1].due <= target && (!earliest || entry[1].due < earliest[1].due)) earliest = entry;
      }
      if (!earliest) break;
      timers.delete(earliest[0]);
      time = earliest[1].due;
      earliest[1].fn();
    }
    time = target;
  };

  return {
    now: () => time,
    schedule,
    cancel,
    advance,
    pendingCount: () => timers.size,
  };
}

function makeController(overrides: Partial<ConstructorParameters<typeof FrameRecoveryController>[0]> = {}) {
  const clock = fakeClock();
  const reloads: Array<{ frameId: string; reason: RetryReason; at: number }> = [];
  const toastHistory: Array<readonly FrameErrorToastState[]> = [];
  const telemetry: FrameTelemetryEvent[] = [];

  const ctrl = new FrameRecoveryController({
    now: clock.now,
    schedule: clock.schedule,
    cancel: clock.cancel,
    onReload: (frameId, reason) => reloads.push({ frameId, reason, at: clock.now() }),
    onToastChange: (toasts) => toastHistory.push(toasts),
    onTelemetry: (ev) => telemetry.push(ev),
    ...overrides,
  });

  return { clock, ctrl, reloads, toastHistory, telemetry };
}

const SAMPLE_ERR = [
  'ReferenceError: count is not defined',
  '    at MicroBadge (https://cowboy-new-design-dev.columbus.stormbird.xyz/web/src/ui/primitives/MicroBadge.tsx?t=1796476615464:12:5)',
  '    at renderWithHooks (react-dom.js:123:4)',
].join('\n');

describe('error message parsing', () => {
  test('splits first line from stack details and extracts Vite HMR timestamps', () => {
    const parsed = parseErrorMessage(SAMPLE_ERR);
    expect(parsed.firstLine).toBe('ReferenceError: count is not defined');
    expect(parsed.details).toContain('MicroBadge.tsx?t=1796476615464');
    expect(extractHmrSignature(SAMPLE_ERR)).toBe('?t=1796476615464');
    expect(parseErrorMessage('Single line failure')).toEqual({ firstLine: 'Single line failure', details: null });
    expect(parseErrorMessage('   \n  ')).toEqual({ firstLine: 'Unknown story error', details: null });
  });
});

describe('FrameRecoveryController', () => {
  test('suppresses initial render error, debounces 1.5 s, retries once, and recovers silently', () => {
    const { clock, ctrl, reloads, toastHistory, telemetry } = makeController();
    const frameId = 'cowboy-new-design|interactive-cockpit|desktop-1512';

    ctrl.reportError({ frameId, storyTitle: 'Interactive Cockpit', kind: 'render', message: SAMPLE_ERR });
    expect(ctrl.getPhase(frameId)).toBe('pending_retry');
    expect(ctrl.getToast(frameId)).toBeNull();
    expect(toastHistory).toHaveLength(0);
    expect(reloads).toHaveLength(0);

    // Burst error (window.onerror after storyThrewException) coalesces into the same debounce.
    clock.advance(50);
    ctrl.reportError({ frameId, storyTitle: 'Interactive Cockpit', kind: 'exception', message: 'Script error.' });
    expect(reloads).toHaveLength(0);
    expect(ctrl.getToast(frameId)).toBeNull();

    // Still suppressed before 1500 ms.
    clock.advance(1400);
    expect(reloads).toHaveLength(0);

    // Fires at 1500 ms.
    clock.advance(50);
    expect(reloads).toEqual([{ frameId, reason: 'error_debounce', at: 11_500 }]);
    expect(ctrl.getPhase(frameId)).toBe('retrying');
    expect(ctrl.getToast(frameId)).toBeNull();

    // Fresh load renders cleanly → recovered silently, never toasted.
    ctrl.reportSuccess(frameId);
    expect(ctrl.getPhase(frameId)).toBe('healthy');
    expect(ctrl.getToast(frameId)).toBeNull();
    expect(toastHistory).toHaveLength(0);
    expect(telemetry.map((e) => e.event)).toEqual(['host.frame_retry', 'host.frame_recovered']);
    expect(telemetry[1]!.attrs).toMatchObject({ attempts: 1, reason: 'error_debounce', had_toast: false });
  });

  test('surfaces compact deduplicated toast when error persists after retry, and auto-dismisses on recovery', () => {
    const { clock, ctrl, reloads, telemetry } = makeController();
    const frameId = 'cowboy-new-design|interactive-cockpit|desktop-1512';

    ctrl.reportError({ frameId, storyTitle: 'Interactive Cockpit', kind: 'render', message: SAMPLE_ERR });
    clock.advance(1500);
    expect(reloads).toHaveLength(1);

    // Error persists after automatic retry → toast surfaces now, no automatic reload loop.
    ctrl.reportError({ frameId, storyTitle: 'Interactive Cockpit', kind: 'render', message: SAMPLE_ERR });
    expect(ctrl.getPhase(frameId)).toBe('failed');
    expect(ctrl.getToasts()).toHaveLength(1);
    const toast = ctrl.getToast(frameId)!;
    expect(toast.storyTitle).toBe('Interactive Cockpit');
    expect(toast.firstLine).toBe('ReferenceError: count is not defined');
    expect(toast.details).toContain('MicroBadge.tsx');
    expect(toast.capped).toBe(false);

    // Advancing time without a source update does NOT trigger a reload loop.
    clock.advance(30_000);
    expect(reloads).toHaveLength(1);

    // Duplicate identical error keeps at most one toast for the frame.
    ctrl.reportError({ frameId, storyTitle: 'Interactive Cockpit', kind: 'render', message: SAMPLE_ERR });
    expect(ctrl.getToasts()).toHaveLength(1);

    // Recovery auto-dismisses the toast immediately and records recovery telemetry.
    ctrl.reportSuccess(frameId);
    expect(ctrl.getToast(frameId)).toBeNull();
    expect(ctrl.getToasts()).toHaveLength(0);
    expect(ctrl.getPhase(frameId)).toBe('healthy');
    const recovered = telemetry.find((e) => e.event === 'host.frame_recovered');
    expect(recovered?.attrs).toMatchObject({ had_toast: true, attempts: 1 });
  });

  test('retries with bounded backoff on HMR and index updates, and enforces per-minute hard cap', () => {
    const { clock, ctrl, reloads, telemetry } = makeController({
      debounceMs: 1500,
      backoffMs: [1500, 3000, 6000, 12_000],
      maxReloadsPerMinute: 4,
      windowMs: 60_000,
    });
    const frameId = 'r|s|desktop';

    // 1st error -> debounce 1500 ms -> reload #1 (t=11500) -> fails (consecutiveFailures=1)
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: SAMPLE_ERR });
    clock.advance(1500);
    expect(reloads).toHaveLength(1);
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: SAMPLE_ERR });
    expect(ctrl.getPhase(frameId)).toBe('failed');

    // New Vite HMR timestamp (?t=2000000) -> backoff index 1 = 3000 ms -> reload #2
    const err2 = SAMPLE_ERR.replace('1796476615464', '1796476620000');
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: err2 });
    clock.advance(2999);
    expect(reloads).toHaveLength(1);
    clock.advance(1);
    expect(reloads).toHaveLength(2);
    expect(reloads[1]!.reason).toBe('hmr_error');
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: err2 });

    // Source index update -> backoff index 2 = 6000 ms -> reload #3
    expect(ctrl.reportSourceUpdate(frameId, 'index')).toBe(true);
    clock.advance(5999);
    expect(reloads).toHaveLength(2);
    clock.advance(1);
    expect(reloads).toHaveLength(3);
    expect(reloads[2]!.reason).toBe('source_index');
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: err2 });

    // Source HMR signal -> backoff index 3 = 12000 ms -> reload #4 (hits cap of 4/min)
    expect(ctrl.reportSourceUpdate(frameId, 'hmr')).toBe(true);
    clock.advance(12_000);
    expect(reloads).toHaveLength(4);
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: err2 });

    // 5th automatic reload within the 60 s window is REFUSED (hard cap, never loops).
    expect(ctrl.reportSourceUpdate(frameId, 'hmr')).toBe(false);
    clock.advance(20_000);
    expect(reloads).toHaveLength(4);
    expect(ctrl.getToast(frameId)?.capped).toBe(true);
    expect(telemetry.some((e) => e.event === 'host.frame_retry_capped')).toBe(true);

    // Once the 60 s sliding window advances past the first reload, automatic reload works again.
    clock.advance(45_000);
    expect(ctrl.reportSourceUpdate(frameId, 'build')).toBe(true);
    expect(reloads).toHaveLength(5);
    expect(reloads[4]!.reason).toBe('source_build');
  });

  test('static /sbr-build.json build updates reload both healthy and failed frames', () => {
    const { ctrl, reloads, telemetry } = makeController();
    const frameId = 'static-rv|story-1|desktop';

    // Healthy frame reloads immediately on static build change.
    expect(ctrl.reportSourceUpdate(frameId, 'build')).toBe(true);
    expect(reloads).toEqual([{ frameId, reason: 'source_build', at: 10_000 }]);
    expect(telemetry.at(-1)?.event).toBe('host.frame_source_reload');

    // Index change alone does not reload a healthy frame.
    expect(ctrl.reportSourceUpdate(frameId, 'index')).toBe(false);
    expect(reloads).toHaveLength(1);
  });

  test('non-retryable runtime errors toast immediately without reloading; leaveFrame cancels pending timers', () => {
    const { clock, ctrl, reloads } = makeController();
    const frameA = 'r|a|desktop';
    const frameB = 'r|b|desktop';

    ctrl.reportError({ frameId: frameA, storyTitle: 'Story A', kind: 'runtime', message: 'Action failed' });
    expect(ctrl.getToast(frameA)?.firstLine).toBe('Action failed');
    clock.advance(5000);
    expect(reloads).toHaveLength(0);

    // Pending retry on frameB is cancelled when navigating away.
    ctrl.reportError({ frameId: frameB, storyTitle: 'Story B', kind: 'render', message: SAMPLE_ERR });
    expect(clock.pendingCount()).toBe(1);
    ctrl.leaveFrame(frameB);
    expect(clock.pendingCount()).toBe(0);
    clock.advance(5000);
    expect(reloads).toHaveLength(0);
  });

  test('dismissing a toast hides it without preventing future source-update recovery', () => {
    const { clock, ctrl, reloads } = makeController();
    const frameId = 'r|s|desktop';

    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: SAMPLE_ERR });
    clock.advance(1500);
    ctrl.reportError({ frameId, storyTitle: 'Cockpit', kind: 'render', message: SAMPLE_ERR });
    expect(ctrl.getToast(frameId)).not.toBeNull();

    ctrl.dismissToast(frameId);
    expect(ctrl.getToast(frameId)).toBeNull();
    expect(ctrl.getPhase(frameId)).toBe('failed');

    expect(ctrl.reportSourceUpdate(frameId, 'build')).toBe(true);
    expect(reloads).toHaveLength(2);
    ctrl.reportSuccess(frameId);
    expect(ctrl.getPhase(frameId)).toBe('healthy');
  });

  test('FrameErrorToast renders compact summary with collapsed stack details by default', () => {
    const markup = renderToStaticMarkup(
      createElement(FrameErrorToast, {
        toast: {
          frameId: 'r|s|desktop',
          storyTitle: 'Interactive Cockpit',
          kind: 'render',
          firstLine: 'ReferenceError: count is not defined',
          details: '    at MicroBadge (MicroBadge.tsx?t=123:12:5)',
          raw: SAMPLE_ERR,
          at: 1000,
          attempts: 1,
          capped: false,
        },
        onRetry: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(markup).toContain('Interactive Cockpit');
    expect(markup).toContain('ReferenceError: count is not defined');
    expect(markup).toContain('Details');
    // Stack details stay collapsed by default so the toast remains compact.
    expect(markup).not.toContain('MicroBadge.tsx?t=123');
  });
});
