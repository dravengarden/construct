/**
 * Host error and performance telemetry (after Matrix's observability and
 * PerformanceMonitor): events queue in memory and ship in small batches to
 * the service's same-origin `/api/telemetry`, which stores them locally as a
 * Vela stream for later AI analysis. Losing a few records is acceptable;
 * never record story content, text the reviewer typed, or full URLs.
 */
type Level = 'debug' | 'info' | 'warning' | 'error';
type Attr = string | number | boolean;

interface Pending {
  t: number;
  level: Level;
  event: string;
  msg?: string;
  attrs?: Record<string, Attr>;
}

const MAX_QUEUE = 200;
const BATCH = 64;
const FLUSH_MS = 30_000;

let queue: Pending[] = [];
let disabled = false;
let failures = 0;
let nextTry = 0;
let installed = false;

function csrf(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="construct-csrf"]')?.content ?? '';
}

/** Path without query or fragment, so ids in URLs never leave as free text. */
function pathOf(url: string): string {
  try {
    return new URL(url, location.origin).pathname.slice(0, 120);
  } catch {
    return '';
  }
}

export function record(level: Level, event: string, attrs?: Record<string, Attr>, msg?: string): void {
  if (disabled) return;
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push({ t: Date.now(), level, event, msg: msg?.slice(0, 1000), attrs });
}

export function error(event: string, e: unknown, attrs?: Record<string, Attr>): void {
  const err = e instanceof Error ? e : new Error(String(e));
  record('error', event, { ...attrs, name: err.name, stack: (err.stack ?? '').slice(0, 4000) }, err.message);
}

/** Performance operation: `const h = begin('frame_load', { kind }); … h.end()`. */
export function begin(op: string, attrs?: Record<string, Attr>) {
  const t0 = performance.now();
  let done = false;
  return {
    end(more?: Record<string, Attr>, outcome: 'completed' | 'failed' | 'timeout' = 'completed') {
      if (done) return;
      done = true;
      record('info', `perf.${op}`, { ...attrs, ...more, outcome, duration_ms: Math.round(performance.now() - t0) });
    },
  };
}

/** A measured duration that did not need begin/end. */
export function duration(op: string, ms: number, attrs?: Record<string, Attr>): void {
  record('info', `perf.${op}`, { ...attrs, duration_ms: Math.round(ms) });
}

async function send(batch: Pending[], keepalive: boolean): Promise<boolean> {
  try {
    const res = await fetch('/api/telemetry', {
      method: 'POST',
      keepalive,
      headers: { 'Content-Type': 'application/json', 'X-Construct-CSRF': csrf() },
      body: JSON.stringify({ events: batch }),
    });
    if (res.status === 403) disabled = true; // the service refuses; stop collecting
    return res.ok || res.status === 400;
  } catch {
    return false;
  }
}

export async function flush(keepalive = false): Promise<void> {
  if (!queue.length || disabled || (!keepalive && Date.now() < nextTry)) return;
  const batch = queue.splice(0, BATCH);
  if (await send(batch, keepalive)) {
    failures = 0;
    if (queue.length && !keepalive) void flush();
    return;
  }
  // Keep the batch for a bounded retry with backoff (1 min … 16 min).
  failures++;
  nextTry = Date.now() + Math.min(16, 2 ** (failures - 1)) * 60_000;
  queue = [...batch, ...queue].slice(-MAX_QUEUE);
}

function observe(type: string, fn: (entries: PerformanceEntry[]) => void, extra: Record<string, unknown> = {}) {
  try {
    const po = new PerformanceObserver((list) => fn(list.getEntries()));
    po.observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
  } catch {
    /* unsupported entry type */
  }
}

/** Install global error capture, vitals, long tasks, and the flush schedule (idempotent). */
export function installTelemetry(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  window.addEventListener('error', (e) => {
    // Resource errors (img/script) have no `error`; snapshots handle their own.
    if (!(e instanceof ErrorEvent)) return;
    // "Script error." with no location is an opaque cross-origin error
    // (browser extensions, injected scripts): nothing actionable.
    const opaque = !e.filename && !e.lineno && !e.error && /^Script error\.?$/.test(e.message ?? '');
    record(
      opaque ? 'warning' : 'error',
      opaque ? 'host.opaque_script_error' : 'host.window_error',
      {
        file: pathOf(e.filename ?? ''),
        line: e.lineno ?? 0,
        col: e.colno ?? 0,
        stack: (e.error?.stack ?? '').slice(0, 4000),
      },
      e.message,
    );
  });
  window.addEventListener('unhandledrejection', (e) => error('host.unhandled_rejection', e.reason));

  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav) {
    queueMicrotask(() =>
      setTimeout(() => {
        duration('navigation', nav.loadEventEnd > 0 ? nav.loadEventEnd : performance.now(), {
          kind: nav.type,
          ttfb_ms: Math.round(nav.responseStart),
          dom_ms: Math.round(nav.domContentLoadedEventEnd),
        });
      }, 0),
    );
  }

  let lcp = 0;
  let cls = 0;
  let inp = 0;
  let longTasks = 0;
  observe('largest-contentful-paint', (es) => {
    for (const e of es) lcp = Math.max(lcp, e.startTime);
  });
  observe('layout-shift', (es) => {
    for (const e of es as Array<PerformanceEntry & { value: number; hadRecentInput: boolean }>)
      if (!e.hadRecentInput) cls += e.value;
  });
  observe(
    'event',
    (es) => {
      for (const e of es as Array<PerformanceEntry & { interactionId?: number }>)
        if (e.interactionId) inp = Math.max(inp, e.duration);
    },
    { durationThreshold: 40 },
  );
  observe('longtask', (es) => {
    for (const e of es) {
      if (longTasks++ < 60 && e.duration >= 100) duration('long_task', e.duration, { kind: 'main' });
    }
  });

  let vitalsSent = false;
  const onHide = () => {
    if (!vitalsSent) {
      vitalsSent = true;
      if (lcp) duration('lcp', lcp);
      if (inp) duration('inp', inp);
      record('info', 'perf.cls', { score: Math.round(cls * 1000) / 1000, long_tasks: longTasks });
    }
    void flush(true);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onHide();
  });
  window.addEventListener('pagehide', onHide);

  const idle = (cb: () => void) =>
    'requestIdleCallback' in window ? window.requestIdleCallback(cb, { timeout: 5000 }) : setTimeout(cb, 0);
  setInterval(() => idle(() => void flush()), FLUSH_MS);
}
