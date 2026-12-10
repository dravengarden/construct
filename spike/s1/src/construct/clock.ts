import { withGlobal } from '@sinonjs/fake-timers';
import { type Clock, Duration, Effect, Schema } from 'effect';
import type { Frame } from './frame';

export const EPOCH = Date.UTC(2026, 5, 2, 12);
export type FrameMode = 'canvas' | 'capture';

// These references survive clock installation. Let the real browser event
// loop and React's MessageChannel scheduler run between virtual steps.
const realNow = performance.now.bind(performance);
const realTimer = globalThis.setTimeout.bind(globalThis);
const realDate = Date;
const realTask = () => new Promise<void>((resolve) => realTimer(resolve, 0));

export class IdleTimeout extends Schema.TaggedError<IdleTimeout>()('IdleTimeout', {
  busy: Schema.Array(Schema.String),
  elapsed: Schema.Number,
}) {}

export class IdleAssetError extends Schema.TaggedError<IdleAssetError>()('IdleAssetError', {
  source: Schema.String,
}) {}

export function installClock(mode: FrameMode, epoch = EPOCH) {
  let origin = realNow();
  const fake =
    mode === 'capture'
      ? withGlobal(globalThis).install({
          now: epoch,
          toFake: [
            'Date',
            'performance',
            'setTimeout',
            'clearTimeout',
            'setInterval',
            'clearInterval',
            'requestAnimationFrame',
            'cancelAnimationFrame',
          ],
          loopLimit: 1000,
        })
      : undefined;
  if (!fake) {
    const dateNow = () => epoch + Math.floor(realNow() - origin);
    const offsetDate = new Proxy(realDate, {
      apply: () => new realDate(dateNow()).toString(),
      construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [dateNow()], newTarget),
      get: (target, key, receiver) => (key === 'now' ? dateNow : Reflect.get(target, key, receiver)),
    });
    globalThis.Date = offsetDate;
  }

  const effectClock: Clock.Clock = {
    currentTimeMillisUnsafe: () => Date.now(),
    currentTimeMillis: Effect.sync(() => Date.now()),
    currentTimeNanosUnsafe: () => BigInt(Date.now()) * 1_000_000n,
    currentTimeNanos: Effect.sync(() => BigInt(Date.now()) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(Math.round(performance.now() * 1_000_000)),
    monotonicTimeNanos: Effect.sync(() => BigInt(Math.round(performance.now() * 1_000_000))),
    sleep: (duration) =>
      Effect.callback((resume) => {
        const ms = Duration.toMillis(duration);
        if (!Number.isFinite(ms)) return;
        const handle = setTimeout(() => resume(Effect.void), ms);
        return Effect.sync(() => clearTimeout(handle));
      }),
  };

  const style = document.createElement('style');
  if (mode === 'capture') {
    style.textContent =
      '*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; animation-duration: 0s !important; animation-delay: 0s !important; animation-iteration-count: 1 !important; animation-fill-mode: forwards !important; }';
    document.head.append(style);
  }

  const decoded = new WeakMap<HTMLImageElement, { src: string; done: boolean; failed?: boolean }>();
  function assets(root: HTMLElement): string[] {
    const busy: string[] = [];
    if (document.fonts.status !== 'loaded') busy.push('document.fonts.ready');
    // Explicitly wait for decode, not only network completion. A failed
    // resource is surfaced by the browser; it cannot silently hang idle.
    for (const img of root.querySelectorAll('img')) {
      const src = img.currentSrc || img.src;
      if (!src) continue;
      let state = decoded.get(img);
      if (!state || state.src !== src) {
        const next = { src, done: false, failed: false };
        decoded.set(img, next);
        void img.decode().then(
          () => {
            next.done = true;
          },
          () => {
            next.done = true;
            next.failed = true;
          },
        );
        state = next;
      }
      if (state.failed) throw new IdleAssetError({ source: src });
      if (!state.done) busy.push(`image: ${src}`);
    }
    if (root.getAnimations({ subtree: true }).some((a) => a.playState === 'running' || a.pending))
      busy.push('animation');
    return busy;
  }

  let steps = 0;
  async function step() {
    if (fake) {
      await fake.tickAsync(16);
      steps++;
    } else {
      await new Promise<void>((resolve) => realTimer(resolve, 16));
    }
    await realTask();
    await Promise.resolve();
  }

  // Bounded, instrumented barrier. React commits can be one task later than
  // the last fiber; require three quiescent turns including virtual RAF.
  async function awaitIdle(
    root: HTMLElement,
    frame: () => Frame | undefined,
    extra: () => string[] = () => [],
    limit = 6000,
  ) {
    const start = realNow();
    const startVirtual = performance.now();
    let quiet = 0;
    let busy: string[] = [];
    let changed = false;
    const observer = new MutationObserver(() => {
      changed = true;
    });
    observer.observe(root, { childList: true, attributes: true, characterData: true, subtree: true });
    try {
      // Request font readiness early; status is rechecked every turn because
      // new styles can request fonts after the initial promise resolved.
      void document.fonts.ready;
      for (;;) {
        changed = false;
        await step();
        const current = frame();
        busy = [
          ...extra(),
          ...(current && !current.disposed ? [...current.work.busy(), ...current.pendingAtoms()] : []),
          ...assets(root),
        ];
        quiet = busy.length || changed ? 0 : quiet + 1;
        if (quiet >= 3) return { now: Date.now(), steps, elapsedRealMs: realNow() - start };
        if (realNow() - start > limit || (fake && performance.now() - startVirtual > limit)) {
          throw new IdleTimeout({ busy: busy.length ? busy : ['DOM not quiescent'], elapsed: realNow() - start });
        }
      }
    } finally {
      observer.disconnect();
    }
  }

  async function drive<T>(
    promise: Promise<T>,
    root: HTMLElement,
    frame: () => Frame | undefined,
    label: string,
  ): Promise<T> {
    let settled = false;
    // Observe rejection immediately even if the idle barrier fails first.
    const observed = promise
      .then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      )
      .finally(() => {
        settled = true;
      });
    await awaitIdle(root, frame, () => (settled ? [] : [label]));
    const result = await observed;
    if (!result.ok) throw result.error;
    return result.value;
  }

  return {
    mode,
    epoch,
    effectClock,
    awaitIdle,
    drive,
    resetCanvasEpoch() {
      if (!fake) origin = realNow();
    },
    time: () => ({ date: Date.now(), performance: performance.now(), steps }),
    uninstall() {
      style.remove();
      if (fake) fake.uninstall();
      else globalThis.Date = realDate;
    },
  };
}
export type FrameClock = ReturnType<typeof installClock>;
