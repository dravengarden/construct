/**
 * What the reviewer feels: main-thread stalls and who caused them, slow
 * interactions, gesture smoothness, and load times. Every `perf.*` record
 * carries the device class, browser engine, and build, so that releases can be
 * compared later (`construct perf`). Chromium names the script behind a stall;
 * WebKit has no such API, so there a late timer shows that the thread was busy.
 */
import { useCallback, useLayoutEffect, useRef } from 'react';
import { profile, standalone } from './capability';
import * as telemetry from './telemetry';

/** Work that blocks input for longer than this is felt (the long-task threshold). */
const STALL_MS = 50;
const TICK_MS = 100;
/** Longer gaps are a suspended page or a debugger, not work. */
const SUSPENDED_MS = 10_000;
const BOOT_MS = 10_000;
/** An activity whose end is never reported stops here. */
const MAX_ACTIVITY_MS = 60_000;
const REPORT_MS = 600_000;
/** Records per report window; the totals in `perf.page` stay complete. */
const MAX_RECORDS = 200;

// ---- What the page was doing ---------------------------------------------

interface Activity {
  name: string;
  from: number;
  to: number;
}
const activities: Activity[] = [];

/** Mark an activity so that stalls during it are attributed to it. Returns its end. */
export function activity(name: string): () => void {
  const a: Activity = { name, from: performance.now(), to: performance.now() + MAX_ACTIVITY_MS };
  activities.push(a);
  if (activities.length > 32) activities.shift();
  return () => {
    a.to = Math.min(a.to, performance.now());
  };
}

/** The latest activity that overlaps the interval; work right after one still belongs to it. */
export function activityAt(from: number, to: number, list: readonly Activity[] = activities, tail = 300): string {
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i]!;
    if (a.from < to && a.to + tail > from) return a.name;
  }
  return 'idle';
}

// ---- Gestures ------------------------------------------------------------

/** Frame intervals of one gesture. `hitch_ms` is the time that late frames were late. */
export function gestureStats(gaps: readonly number[]) {
  const s = [...gaps].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
  // The display's own interval: the fast frames, between 120 and 60 Hz.
  const period = Math.min(17, Math.max(8, at(0.1)));
  let hitch = 0;
  let total = 0;
  for (const g of s) {
    total += g;
    if (g > period * 1.5) hitch += g - period;
  }
  return {
    p50: at(0.5),
    p95: at(0.95),
    max: s[s.length - 1] ?? 0,
    period,
    total,
    hitch,
    longFrames: s.filter((g) => g > 50).length,
  };
}

/** Measures the frames of a gesture; `stop` gives null when there were too few. */
export function gestureMeter() {
  let last = performance.now();
  const gaps: number[] = [];
  const end = activity('gesture');
  const tick = (t: number) => {
    if (gaps.length < 6000) gaps.push(Math.max(0, t - last));
    last = t;
    raf = requestAnimationFrame(tick);
  };
  let raf = requestAnimationFrame(tick);
  const cancel = () => {
    cancelAnimationFrame(raf);
    end();
  };
  return {
    cancel,
    stop(gesture: string, moved: boolean, attrs?: Record<string, number>) {
      cancel();
      if (gaps.length < 10) return null;
      const s = gestureStats(gaps);
      if (moved)
        telemetry.duration('pan_frame', s.p95, {
          kind: 'p95',
          gesture,
          frames: gaps.length,
          long_frames: s.longFrames,
          p50_ms: Math.round(s.p50),
          max_ms: Math.round(s.max),
          period_ms: Math.round(s.period),
          total_ms: Math.round(s.total),
          hitch_ms: Math.round(s.hitch),
          touch: profile().touch,
          ...attrs,
        });
      return s;
    },
  };
}

// ---- Loads ---------------------------------------------------------------

/** Time to load one story frame; the returned function ends it once. */
export function beginLoad(kind: string, mode: string): (outcome?: 'completed' | 'abandoned') => void {
  const from = performance.now();
  const end = activity('frame_load');
  let done = false;
  return (outcome = 'completed') => {
    if (done) return;
    done = true;
    end();
    if (from >= hiddenAt) telemetry.duration('frame_load', performance.now() - from, { kind, mode, outcome });
  };
}

/** Measures from opening a story to the load event of its frame. Returns the `onLoad` handler. */
export function useFrameLoad(key: string | null, kind: string, mode: string): () => void {
  const open = useRef<ReturnType<typeof beginLoad> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new document is a new load.
  useLayoutEffect(() => {
    if (!key) return;
    const load = beginLoad(kind, mode);
    open.current = load;
    return () => load('abandoned');
  }, [key]);
  return useCallback(() => open.current?.(), []);
}

// ---- Page-wide observers -------------------------------------------------

/** When the page was last hidden. Measurements across it include throttled time. */
let hiddenAt = Number.NEGATIVE_INFINITY;
let firstHidden = Number.POSITIVE_INFINITY;
/** Whether the page has been visible since navigation start (for load measurements). */
export const neverHidden = () => firstHidden === Number.POSITIVE_INFINITY;

const totals = { stalls: 0, stall_ms: 0, longest_ms: 0, interactions: 0, slow_interactions: 0 };
let records = 0;
const admit = () => records++ < MAX_RECORDS;

function engineOf(): string {
  const ua = navigator.userAgent;
  if (/Chrom(?:e|ium)\//.test(ua)) return 'blink';
  return /AppleWebKit\//.test(ua) ? 'webkit' : 'gecko';
}

/** The hashed name of the entry script identifies the deployed build. */
function buildOf(): string {
  const src = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src ?? '';
  return /\/assets\/([\w.-]+)\.js$/.exec(src)?.[1] ?? 'dev';
}

function viewOf(): string {
  if (document.querySelector('[data-canvas-surface]')) return 'canvas';
  return document.querySelector('iframe') ? 'story' : 'overview';
}

function stall(at: number, ms: number, attrs: Record<string, string | number>): void {
  if (ms >= SUSPENDED_MS || at < hiddenAt) return;
  totals.stalls++;
  totals.stall_ms += ms;
  totals.longest_ms = Math.max(totals.longest_ms, ms);
  if (admit())
    telemetry.duration('stall', ms, {
      ...attrs,
      kind: activityAt(at, at + ms),
      phase: at < BOOT_MS ? 'boot' : 'active',
    });
}

interface LongFrame extends PerformanceEntry {
  blockingDuration: number;
  renderStart: number;
  styleAndLayoutStart: number;
  scripts: Array<{
    duration: number;
    forcedStyleAndLayoutDuration: number;
    invoker: string;
    invokerType: string;
    sourceURL: string;
    sourceFunctionName: string;
    sourceCharPosition: number;
  }>;
}

/** Which script made a frame long, without ids, sources, or addresses of the elements. */
export function describeLongFrame(e: LongFrame): Record<string, string | number> {
  const end = e.startTime + e.duration;
  const top = [...e.scripts].sort((a, b) => b.duration - a.duration)[0];
  return {
    detector: 'frame',
    blocking_ms: Math.round(e.blockingDuration),
    render_ms: e.renderStart > 0 ? Math.round(end - e.renderStart) : 0,
    layout_ms: e.styleAndLayoutStart > 0 ? Math.round(end - e.styleAndLayoutStart) : 0,
    ...(top && {
      script_ms: Math.round(top.duration),
      forced_ms: Math.round(top.forcedStyleAndLayoutDuration),
      script_type: top.invokerType,
      script_fn: top.sourceFunctionName.slice(0, 80),
      script_src: telemetry.pathOf(top.sourceURL),
      script_pos: top.sourceCharPosition,
      ...((top.invokerType === 'event-listener' || top.invokerType === 'user-callback') && {
        invoker: top.invoker.replace(/\[[^\]]*\]|#[^.]*/g, '').slice(0, 80),
      }),
    }),
  };
}

const supports = (type: string) =>
  typeof PerformanceObserver !== 'undefined' && (PerformanceObserver.supportedEntryTypes ?? []).includes(type);

function observe(type: string, fn: (e: PerformanceEntry) => void, extra: Record<string, unknown> = {}): void {
  if (!supports(type)) return;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) fn(e);
  }).observe({ type, buffered: true, ...extra } as PerformanceObserverInit);
}

/** Whether story work explains at least half of a frame in which no script of the Host ran. */
export function isStoryFrame(
  frame: { startTime: number; duration: number },
  tasks: ReadonlyArray<{ startTime: number; duration: number }>,
): boolean {
  const end = frame.startTime + frame.duration;
  let covered = 0;
  for (const t of tasks)
    covered += Math.max(0, Math.min(end, t.startTime + t.duration) - Math.max(frame.startTime, t.startTime));
  return covered * 2 >= frame.duration;
}

function observeStalls(): void {
  const frames = supports('long-animation-frame');
  // A story shares the main thread with the Host, but only the task list shows its work.
  const story: PerformanceEntry[] = [];
  if (frames)
    observe('long-animation-frame', (entry) => {
      const e = entry as LongFrame;
      const report = () => stall(e.startTime, e.duration, describeLongFrame(e));
      if (e.scripts.length) report();
      // The task of the story can be reported after the frame that waited for it.
      else setTimeout(() => isStoryFrame(e, story) || report(), 500);
    });
  if (supports('longtask')) {
    observe('longtask', (e) => {
      const own = ['self', 'unknown', 'multiple-contexts'].includes(e.name);
      if (frames && own) return;
      if (!own) story.push(e);
      if (story.length > 50) story.shift();
      stall(e.startTime, e.duration, { detector: 'task', script_type: e.name });
    });
    return;
  }
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const late = now - last - TICK_MS;
    if (late >= STALL_MS && document.visibilityState === 'visible' && last > hiddenAt)
      stall(last + TICK_MS, late, { detector: 'timer' });
    last = now;
  }, TICK_MS);
}

interface Interaction extends PerformanceEventTiming {
  interactionId: number;
}

const PART = ['data-frame', 'data-canvas-member', 'data-layout-handle', 'data-chrome'];

/** Which part of the UI, never its text or id. */
function partOf(target: Node | null): string {
  const el = target instanceof Element ? target : target?.parentElement;
  if (!el) return 'gone';
  if (el.closest('button,[role="button"],[role="menuitem"],[role="option"],[role="tab"]')) return 'button';
  if (el.closest('input,textarea,[contenteditable="true"]')) return 'input';
  const part = PART.find((a) => el.closest(`[${a}]`));
  return part?.slice(5) ?? 'surface';
}

type Timed = Pick<PerformanceEventTiming, 'startTime' | 'duration' | 'processingStart' | 'processingEnd'>;

/** The slowest event, and the handlers of all events that its frame waited for (`pointerup`, then `click`). */
export function slowestEvent<T extends Timed>(events: readonly T[]) {
  const e = events.reduce((a, b) => (b.duration > a.duration ? b : a));
  const painted = e.startTime + e.duration;
  // Durations are rounded to 8 ms.
  const same = events.filter((x) => Math.abs(x.startTime + x.duration - painted) <= 8);
  return {
    e,
    handlers: {
      from: Math.min(...same.map((x) => x.processingStart)),
      to: Math.max(...same.map((x) => x.processingEnd)),
    },
  };
}

function observeInteractions(): (() => number) | null {
  if (!supports('event')) return null;
  let worst = 0;
  // The events of one tap or key arrive apart; its slowest event is its latency.
  // Opening something removes the target and changes the view, so note both at once.
  const open = new Map<number, { events: Interaction[]; part: string; view: string }>();
  let timer = 0;
  const close = () => {
    timer = 0;
    for (const { events, part, view } of open.values()) {
      const { e, handlers } = slowestEvent(events);
      if (e.duration >= SUSPENDED_MS || e.startTime < hiddenAt) continue;
      totals.interactions++;
      worst = Math.max(worst, e.duration);
      if (e.duration >= 200) totals.slow_interactions++;
      if (e.duration < 40 || !admit()) continue;
      telemetry.duration('interaction', e.duration, {
        kind: e.name.startsWith('key') ? 'key' : 'pointer',
        part,
        view,
        during: activityAt(e.startTime, e.startTime + 1),
        input_ms: Math.max(0, Math.round(handlers.from - e.startTime)),
        handler_ms: Math.round(handlers.to - handlers.from),
        present_ms: Math.max(0, Math.round(e.startTime + e.duration - handlers.to)),
      });
    }
    open.clear();
  };
  observe(
    'event',
    (entry) => {
      const e = entry as Interaction;
      if (!e.interactionId) return;
      const known = open.get(e.interactionId);
      open.set(e.interactionId, {
        events: [...(known?.events ?? []), e].slice(-16),
        part: known && known.part !== 'gone' ? known.part : partOf(e.target),
        view: known?.view ?? viewOf(),
      });
      timer ||= window.setTimeout(close, 1000);
    },
    { durationThreshold: 16 },
  );
  return () => {
    clearTimeout(timer);
    close();
    return worst;
  };
}

let installed = false;

/** Install the observers and the report of each visible period (idempotent). */
export function installPerf(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  if (document.visibilityState === 'hidden') firstHidden = hiddenAt = 0;

  const fixed = {
    engine: engineOf(),
    form: Math.min(screen.width, screen.height) < 600 ? 'phone' : navigator.maxTouchPoints > 1 ? 'tablet' : 'desktop',
    pwa: standalone(),
    build: buildOf(),
    // Pages under test must not count as a reviewer.
    automated: navigator.webdriver === true,
  };
  telemetry.setPerfContext(() => ({
    ...fixed,
    tier: profile().tier,
    view: viewOf(),
  }));

  const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (nav)
    setTimeout(() => {
      if (neverHidden())
        telemetry.duration('navigation', nav.loadEventEnd > 0 ? nav.loadEventEnd : performance.now(), {
          kind: nav.type,
          ttfb_ms: Math.round(nav.responseStart),
          dom_ms: Math.round(nav.domContentLoadedEventEnd),
        });
    }, 0);

  let lcp = 0;
  let cls = 0;
  observe('largest-contentful-paint', (e) => {
    // A page opened in the background paints when someone looks at it.
    if (e.startTime < firstHidden) lcp = Math.max(lcp, e.startTime);
  });
  observe('layout-shift', (e) => {
    const shift = e as PerformanceEntry & { value: number; hadRecentInput: boolean };
    if (!shift.hadRecentInput) cls += shift.value;
  });
  observeStalls();
  const interactions = observeInteractions();

  let visibleFrom = performance.now();
  let vitalsSent = false;
  const report = () => {
    const worst = interactions?.() ?? 0;
    const now = performance.now();
    telemetry.duration('page', now - visibleFrom, {
      stalls: totals.stalls,
      stall_ms: Math.round(totals.stall_ms),
      longest_ms: Math.round(totals.longest_ms),
      interactions: totals.interactions,
      slow_interactions: totals.slow_interactions,
      dropped: Math.max(0, records - MAX_RECORDS),
    });
    visibleFrom = now;
    records = 0;
    for (const k of Object.keys(totals) as Array<keyof typeof totals>) totals[k] = 0;
    return worst;
  };
  let shown = document.visibilityState !== 'hidden';
  const onHide = () => {
    if (!shown) return;
    shown = false;
    const worst = report();
    if (!vitalsSent) {
      vitalsSent = true;
      if (lcp) telemetry.duration('lcp', lcp);
      if (worst) telemetry.duration('inp', worst);
      telemetry.record('info', 'perf.cls', { score: Math.round(cls * 1000) / 1000 });
    }
    hiddenAt = performance.now();
    firstHidden = Math.min(firstHidden, hiddenAt);
    void telemetry.flush(true);
  };
  const onShow = () => {
    if (shown) return;
    shown = true;
    hiddenAt = visibleFrom = performance.now();
  };
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? onHide() : onShow()));
  window.addEventListener('pagehide', onHide);
  window.addEventListener('pageshow', onShow);
  setInterval(() => shown && report(), REPORT_MS);
}
