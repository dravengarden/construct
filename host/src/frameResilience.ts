/**
 * Frame error recovery state machine and compact error-toast lifecycle.
 *
 * When a story frame reports a render/module error (for example an intermediate
 * Vite HMR edit), the Host suppresses the toast and remounts the frame once
 * after a short debounce (~1.5 s). The error is surfaced only if it persists
 * after the automatic retry, and auto-dismisses as soon as the frame renders
 * cleanly again. Subsequent source updates (static `/sbr-build.json` buildId
 * change, `/index.json` change, or a new Vite HMR error signature) trigger
 * bounded-backoff retries under a strict per-frame per-minute hard cap so the
 * Host can never enter a reload loop.
 */

export type FramePhase = 'healthy' | 'pending_retry' | 'retrying' | 'failed';
export type RetryReason = 'error_debounce' | 'hmr_error' | 'source_build' | 'source_index' | 'source_hmr';

export interface FrameErrorInput {
  frameId: string;
  storyTitle: string;
  kind: string;
  message: string;
}

export interface FrameErrorToastState {
  frameId: string;
  storyTitle: string;
  kind: string;
  firstLine: string;
  details: string | null;
  raw: string;
  at: number;
  attempts: number;
  capped: boolean;
}

export interface FrameTelemetryEvent {
  level: 'info' | 'warning' | 'error';
  event:
    | 'host.frame_retry'
    | 'host.frame_recovered'
    | 'host.frame_retry_failed'
    | 'host.frame_retry_capped'
    | 'host.frame_source_reload'
    | 'host.story_error';
  attrs: Record<string, string | number | boolean>;
  msg?: string;
}

export interface FrameResilienceOptions {
  /** Debounce before the first automatic retry after an error (default 1500 ms). */
  debounceMs?: number;
  /** Bounded backoff schedule (ms) for subsequent source-triggered retries. */
  backoffMs?: readonly number[];
  /** Hard cap on automatic reloads per frame within `windowMs` (default 4). */
  maxReloadsPerMinute?: number;
  /** Sliding window length for the hard reload cap (default 60_000 ms). */
  windowMs?: number;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (id: ReturnType<typeof setTimeout>) => void;
  onReload: (frameId: string, reason: RetryReason) => void;
  onToastChange?: (toasts: readonly FrameErrorToastState[]) => void;
  onTelemetry?: (event: FrameTelemetryEvent) => void;
}

export const DEFAULT_DEBOUNCE_MS = 1500;
export const DEFAULT_BACKOFF_MS = [1500, 3000, 6000, 12_000] as const;
export const DEFAULT_MAX_RELOADS_PER_MINUTE = 4;
export const DEFAULT_WINDOW_MS = 60_000;

const FIRST_LINE_MAX = 240;
const DETAILS_MAX = 4000;
const HMR_DISTINCT_WINDOW_MS = 1000;

/** Render and uncaught module/window exceptions can leave a frame stuck on an error screen. */
export function isRetryableErrorKind(kind: string): boolean {
  return kind === 'render' || kind === 'exception';
}

/** Split a raw bridge error message into a compact first line and optional stack details. */
export function parseErrorMessage(raw: string): { firstLine: string; details: string | null } {
  const normalized = raw.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return { firstLine: 'Unknown story error', details: null };
  const lines = normalized.split('\n');
  const firstIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstIdx < 0) return { firstLine: 'Unknown story error', details: null };
  const head = lines[firstIdx]!.trim();
  const firstLine = head.length > FIRST_LINE_MAX ? `${head.slice(0, FIRST_LINE_MAX - 1)}…` : head;
  const rest = lines
    .slice(firstIdx + 1)
    .join('\n')
    .trim();
  const details = rest ? rest.slice(0, DETAILS_MAX) : null;
  return { firstLine, details };
}

/** Extract Vite HMR cache-busting query tokens (`?t=<ms>`) from a stack or message, if any. */
export function extractHmrSignature(raw: string): string | null {
  const matches = raw.match(/[?&]t=\d{6,}/g);
  return matches?.length ? [...new Set(matches)].sort().join(',') : null;
}

interface StoredError {
  storyTitle: string;
  kind: string;
  firstLine: string;
  details: string | null;
  raw: string;
  hmrSig: string | null;
  at: number;
}

interface FrameRecord {
  frameId: string;
  phase: FramePhase;
  reloads: number[];
  consecutiveFailures: number;
  retryAttempts: number;
  retryingAfterError: boolean;
  lastRetryReason: RetryReason | null;
  lastError: StoredError | null;
  toast: FrameErrorToastState | null;
  capped: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

export class FrameRecoveryController {
  private readonly debounceMs: number;
  private readonly backoffMs: readonly number[];
  private readonly maxReloads: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancel: (id: ReturnType<typeof setTimeout>) => void;
  private readonly frames = new Map<string, FrameRecord>();

  constructor(private readonly opts: FrameResilienceOptions) {
    this.debounceMs = opts.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.backoffMs = opts.backoffMs?.length ? opts.backoffMs : DEFAULT_BACKOFF_MS;
    this.maxReloads = opts.maxReloadsPerMinute ?? DEFAULT_MAX_RELOADS_PER_MINUTE;
    this.windowMs = opts.windowMs ?? DEFAULT_WINDOW_MS;
    this.now = opts.now ?? (() => Date.now());
    this.schedule = opts.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancel = opts.cancel ?? ((id) => clearTimeout(id));
  }

  private record(frameId: string): FrameRecord {
    let rec = this.frames.get(frameId);
    if (!rec) {
      rec = {
        frameId,
        phase: 'healthy',
        reloads: [],
        consecutiveFailures: 0,
        retryAttempts: 0,
        retryingAfterError: false,
        lastRetryReason: null,
        lastError: null,
        toast: null,
        capped: false,
        timer: null,
      };
      this.frames.set(frameId, rec);
    }
    return rec;
  }

  private pruneReloads(rec: FrameRecord, t: number): number {
    const cutoff = t - this.windowMs;
    while (rec.reloads.length && rec.reloads[0]! <= cutoff) rec.reloads.shift();
    return rec.reloads.length;
  }

  private canAutoReload(rec: FrameRecord, t: number): boolean {
    return this.pruneReloads(rec, t) < this.maxReloads;
  }

  private backoffDelay(consecutiveFailures: number): number {
    const idx = Math.min(Math.max(0, consecutiveFailures), this.backoffMs.length - 1);
    return this.backoffMs[idx]!;
  }

  private cancelTimer(rec: FrameRecord): void {
    if (rec.timer !== null) {
      this.cancel(rec.timer);
      rec.timer = null;
    }
  }

  private emitToasts(): void {
    if (!this.opts.onToastChange) return;
    this.opts.onToastChange(this.getToasts());
  }

  private setToast(rec: FrameRecord, err: StoredError): void {
    rec.toast = {
      frameId: rec.frameId,
      storyTitle: err.storyTitle,
      kind: err.kind,
      firstLine: err.firstLine,
      details: err.details,
      raw: err.raw,
      at: err.at,
      attempts: rec.retryAttempts,
      capped: rec.capped,
    };
    this.emitToasts();
  }

  private scheduleRetry(rec: FrameRecord, delayMs: number, reason: RetryReason, keepToast: boolean): boolean {
    const t = this.now();
    if (!this.canAutoReload(rec, t)) {
      rec.phase = 'failed';
      rec.capped = true;
      if (rec.lastError) this.setToast(rec, rec.lastError);
      this.opts.onTelemetry?.({
        level: 'warning',
        event: 'host.frame_retry_capped',
        attrs: {
          kind: rec.lastError?.kind ?? 'render',
          reason,
          reloads: rec.reloads.length,
        },
        msg: rec.lastError?.firstLine,
      });
      return false;
    }
    this.cancelTimer(rec);
    rec.phase = 'pending_retry';
    if (!keepToast && rec.toast) {
      rec.toast = null;
      this.emitToasts();
    }
    rec.timer = this.schedule(() => {
      rec.timer = null;
      this.executeReload(rec, reason);
    }, delayMs);
    return true;
  }

  private executeReload(rec: FrameRecord, reason: RetryReason): boolean {
    const t = this.now();
    if (!this.canAutoReload(rec, t)) {
      rec.phase = 'failed';
      rec.capped = true;
      if (rec.lastError) this.setToast(rec, rec.lastError);
      this.opts.onTelemetry?.({
        level: 'warning',
        event: 'host.frame_retry_capped',
        attrs: {
          kind: rec.lastError?.kind ?? 'render',
          reason,
          reloads: rec.reloads.length,
        },
        msg: rec.lastError?.firstLine,
      });
      return false;
    }
    rec.reloads.push(t);
    rec.phase = 'retrying';
    rec.retryingAfterError = true;
    rec.lastRetryReason = reason;
    rec.retryAttempts++;
    this.opts.onTelemetry?.({
      level: 'info',
      event: 'host.frame_retry',
      attrs: {
        attempt: rec.retryAttempts,
        reason,
        kind: rec.lastError?.kind ?? 'render',
        reloads: rec.reloads.length,
      },
      msg: rec.lastError?.firstLine,
    });
    this.opts.onReload(rec.frameId, reason);
    return true;
  }

  getPhase(frameId: string): FramePhase {
    return this.frames.get(frameId)?.phase ?? 'healthy';
  }

  getToast(frameId: string): FrameErrorToastState | null {
    return this.frames.get(frameId)?.toast ?? null;
  }

  /** Active error toasts across frames, deduplicated to at most one per frame. */
  getToasts(): FrameErrorToastState[] {
    const out: FrameErrorToastState[] = [];
    for (const rec of this.frames.values()) {
      if (rec.toast) out.push(rec.toast);
    }
    return out;
  }

  /** Number of automatic reloads executed for `frameId` in the current sliding window. */
  reloadsInWindow(frameId: string): number {
    const rec = this.frames.get(frameId);
    return rec ? this.pruneReloads(rec, this.now()) : 0;
  }

  /** Report an error arriving from a story frame over the bridge. */
  reportError(input: FrameErrorInput): void {
    const t = this.now();
    const { firstLine, details } = parseErrorMessage(input.message);
    const parsed: StoredError = {
      storyTitle: input.storyTitle,
      kind: input.kind,
      firstLine,
      details,
      raw: input.message,
      hmrSig: extractHmrSignature(input.message),
      at: t,
    };
    const rec = this.record(input.frameId);

    if (!isRetryableErrorKind(input.kind)) {
      this.setToast(rec, parsed);
      this.opts.onTelemetry?.({
        level: 'error',
        event: 'host.story_error',
        attrs: { kind: input.kind, retryable: false },
        msg: firstLine,
      });
      return;
    }

    if (rec.phase === 'healthy') {
      rec.lastError = parsed;
      const scheduled = this.scheduleRetry(rec, this.debounceMs, 'error_debounce', false);
      if (!scheduled) {
        this.opts.onTelemetry?.({
          level: 'error',
          event: 'host.story_error',
          attrs: { kind: input.kind, retryable: true, capped: true },
          msg: firstLine,
        });
      }
      return;
    }

    if (rec.phase === 'pending_retry') {
      // Coalesce burst errors within the debounce window; keep a richer render stack over a generic exception.
      const keepExisting =
        rec.lastError?.kind === 'render' && parsed.kind !== 'render' && Boolean(rec.lastError.details);
      if (!keepExisting) rec.lastError = parsed;
      if (rec.toast && rec.lastError) this.setToast(rec, rec.lastError);
      return;
    }

    if (rec.phase === 'retrying') {
      rec.consecutiveFailures++;
      rec.phase = 'failed';
      rec.lastError = parsed;
      this.setToast(rec, parsed);
      this.opts.onTelemetry?.({
        level: 'warning',
        event: 'host.frame_retry_failed',
        attrs: { kind: input.kind, attempts: rec.retryAttempts, failures: rec.consecutiveFailures },
        msg: firstLine,
      });
      this.opts.onTelemetry?.({
        level: 'error',
        event: 'host.story_error',
        attrs: { kind: input.kind, retryable: true, retried: true, attempts: rec.retryAttempts },
        msg: firstLine,
      });
      return;
    }

    // phase === 'failed': deduplicate toast in place; if a new HMR error signal arrived, schedule a bounded retry.
    const prev = rec.lastError;
    const hmrChanged =
      prev !== null &&
      ((parsed.hmrSig !== null && parsed.hmrSig !== prev.hmrSig) ||
        (parsed.firstLine !== prev.firstLine && t - prev.at >= HMR_DISTINCT_WINDOW_MS));
    rec.lastError = parsed;
    this.setToast(rec, parsed);
    if (hmrChanged) {
      this.scheduleRetry(rec, this.backoffDelay(rec.consecutiveFailures), 'hmr_error', true);
    }
  }

  /**
   * Notify that the frame's source signalled an update:
   * - `'build'`: static `/sbr-build.json` generation changed (reloads even healthy frames).
   * - `'index'`: Storybook `/index.json` changed (reloads failed/retrying frames with backoff).
   * - `'hmr'`: Vite/Storybook HMR update observed (reloads failed/retrying frames with backoff).
   */
  reportSourceUpdate(frameId: string, kind: 'build' | 'index' | 'hmr'): boolean {
    const rec = this.record(frameId);
    const t = this.now();
    const reason: RetryReason = kind === 'build' ? 'source_build' : kind === 'index' ? 'source_index' : 'source_hmr';

    if (kind === 'build') {
      this.cancelTimer(rec);
      rec.consecutiveFailures = 0;
      rec.capped = false;
      if (rec.phase === 'healthy' && !rec.toast) {
        if (!this.canAutoReload(rec, t)) {
          this.opts.onTelemetry?.({
            level: 'warning',
            event: 'host.frame_retry_capped',
            attrs: { kind: 'build', reason, reloads: rec.reloads.length },
          });
          return false;
        }
        rec.reloads.push(t);
        this.opts.onTelemetry?.({
          level: 'info',
          event: 'host.frame_source_reload',
          attrs: { reason, reloads: rec.reloads.length },
        });
        this.opts.onReload(frameId, reason);
        return true;
      }
      return this.executeReload(rec, reason);
    }

    if (rec.phase === 'healthy' && !rec.toast) return false;
    return this.scheduleRetry(rec, this.backoffDelay(rec.consecutiveFailures), reason, Boolean(rec.toast));
  }

  /** Report that the frame rendered successfully (`ready` / recovery). Auto-dismisses any error toast. */
  reportSuccess(frameId: string): void {
    const rec = this.frames.get(frameId);
    if (!rec) return;
    this.cancelTimer(rec);
    const wasBroken = rec.phase !== 'healthy' || rec.toast !== null || rec.retryingAfterError;
    const hadToast = rec.toast !== null;
    const attempts = rec.retryAttempts;
    const reason = rec.lastRetryReason ?? 'none';

    rec.phase = 'healthy';
    rec.consecutiveFailures = 0;
    rec.retryAttempts = 0;
    rec.retryingAfterError = false;
    rec.lastRetryReason = null;
    rec.lastError = null;
    rec.capped = false;
    if (rec.toast !== null) {
      rec.toast = null;
      this.emitToasts();
    }
    if (wasBroken) {
      this.opts.onTelemetry?.({
        level: 'info',
        event: 'host.frame_recovered',
        attrs: { attempts, reason, had_toast: hadToast },
      });
    }
  }

  /** User clicked Reload manually: cancel pending automatic retry and let the fresh load settle. */
  reportManualReload(frameId: string): void {
    const rec = this.frames.get(frameId);
    if (!rec) return;
    this.cancelTimer(rec);
    if (rec.phase !== 'healthy' || rec.toast !== null) {
      rec.phase = 'retrying';
      rec.retryingAfterError = true;
    }
  }

  /** User explicitly dismissed the toast. */
  dismissToast(frameId: string): void {
    const rec = this.frames.get(frameId);
    if (!rec?.toast) return;
    rec.toast = null;
    this.emitToasts();
  }

  /** Cancel pending retries and clear visible toast when navigating away from a frame. */
  leaveFrame(frameId: string): void {
    const rec = this.frames.get(frameId);
    if (!rec) return;
    this.cancelTimer(rec);
    rec.phase = 'healthy';
    rec.consecutiveFailures = 0;
    rec.retryAttempts = 0;
    rec.retryingAfterError = false;
    rec.lastRetryReason = null;
    rec.lastError = null;
    rec.capped = false;
    if (rec.toast !== null) {
      rec.toast = null;
      this.emitToasts();
    }
  }

  dispose(): void {
    for (const rec of this.frames.values()) this.cancelTimer(rec);
    this.frames.clear();
  }
}
