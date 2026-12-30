/**
 * Device capability profile and adaptive quality tier for the Host itself.
 *
 * Targets: desktops, iPads, and recent phones (iPhone 17 class). Older,
 * weaker devices are not a goal; the tiers exist so a phone or tablet never
 * runs the desktop budget (six live app frames, heavy backdrop blur).
 *
 * - `full` (desktop): 6 live frames, all effects.
 * - `balanced` (tablet, or a desktop that stuttered): 3 live frames.
 * - `lite` (phone, or a tablet that stuttered / was killed): 2 live frames,
 *   no backdrop blur (opaque glass), no pointer spotlight.
 *
 * The tier steps down at runtime when panning measures sustained long frames
 * or when the previous page lifetime ended without `pagehide` (the OS killed
 * the tab, typically for memory). Penalties persist for a week.
 */
import { useSyncExternalStore } from 'react';
import { screenGap } from './screenGap';
import * as telemetry from './telemetry';

export type Tier = 'full' | 'balanced' | 'lite';
const ORDER: Tier[] = ['full', 'balanced', 'lite'];

export interface Profile {
  /** Primary input is a finger (phones, tablets without a trackpad). */
  touch: boolean;
  /** Phone-sized viewport: compact layout. */
  compact: boolean;
  tier: Tier;
  /** Live app frames on the canvas at once. */
  maxLive: number;
  /** Allow speculative web Frame admission after selection. */
  canWarm: boolean;
  /** Backdrop blur on floating surfaces. */
  blur: boolean;
  reasons: string[];
}

const PENALTY_KEY = 'construct-tier-penalty';
const RUN_KEY = 'construct-run';
const WEEK = 7 * 24 * 3600 * 1000;

function mq(q: string): boolean {
  return typeof matchMedia === 'function' && matchMedia(q).matches;
}

function readPenalty(): number {
  try {
    const p = JSON.parse(localStorage.getItem(PENALTY_KEY) ?? 'null') as { steps: number; until: number } | null;
    if (p && p.until > Date.now()) return Math.max(0, Math.min(2, p.steps));
  } catch {
    /* none */
  }
  return 0;
}

function writePenalty(steps: number): void {
  try {
    localStorage.setItem(PENALTY_KEY, JSON.stringify({ steps, until: Date.now() + WEEK }));
  } catch {
    /* private mode */
  }
}

let panDegraded = false;
function compute(): Profile {
  const touch = mq('(pointer: coarse)');
  const short = Math.min(window.innerWidth, window.innerHeight);
  const compact = short < 600;
  const reasons: string[] = [];
  let step = compact ? 2 : touch ? 1 : 0;
  if (compact) reasons.push('phone');
  else if (touch) reasons.push('tablet');
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 4) {
    step++;
    reasons.push(`memory ${nav.deviceMemory} GB`);
  }
  if (nav.connection?.saveData) {
    step = 2;
    reasons.push('save-data');
  }
  const penalty = readPenalty();
  if (penalty) reasons.push(`penalty ${penalty}`);
  step = Math.min(2, step + penalty);
  const tier = ORDER[step]!;
  const transparencyOff = mq('(prefers-reduced-transparency: reduce)');
  return {
    touch,
    compact,
    tier,
    canWarm: !touch && !compact && !nav.connection?.saveData && !penalty && !panDegraded,
    maxLive: tier === 'full' ? 6 : tier === 'balanced' ? 3 : 2,
    blur: tier !== 'lite' && !transparencyOff,
    reasons,
  };
}

let current: Profile | null = null;
const listeners = new Set<() => void>();

function apply(p: Profile): void {
  const root = document.documentElement;
  root.dataset.constructTier = p.tier;
  root.dataset.constructTouch = p.touch ? '1' : '0';
  // Glass surfaces read these; opaque glass replaces blur on `lite`.
  root.style.setProperty('--construct-glass-filter', p.blur ? 'blur(22px) saturate(150%)' : 'none');
  root.style.setProperty('--construct-glass-bg', p.blur ? 'var(--construct-glass)' : 'var(--construct-glass-solid)');
}

function set(p: Profile): void {
  const prev = current;
  current = p;
  apply(p);
  if (
    !prev ||
    prev.tier !== p.tier ||
    prev.compact !== p.compact ||
    prev.touch !== p.touch ||
    prev.canWarm !== p.canWarm
  ) {
    for (const l of listeners) l();
  }
}

export function profile(): Profile {
  if (!current) set(compute());
  return current!;
}

/** React binding; re-renders on tier or layout class changes. */
export function useProfile(): Profile {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    profile,
    profile,
  );
}

/** Step down one tier (persisted) and tell the telemetry why. */
export function degrade(reason: string): void {
  const p = profile();
  if (p.tier === 'lite') return;
  writePenalty(readPenalty() + 1);
  const next = compute();
  telemetry.record('warning', 'host.tier_degraded', { from: p.tier, to: next.tier, reason });
  set(next);
}

let slowPans = 0;
/** Feed panning smoothness; two janky pans in a session step the tier down. */
export function notePan(p95: number, longFrames: number): void {
  if (p95 > 34 || longFrames >= 4) slowPans++;
  if (slowPans >= 2) {
    slowPans = 0;
    panDegraded = true;
    if (profile().tier === 'lite') set(compute());
    else degrade(`pan p95 ${Math.round(p95)} ms`);
  }
}

/** Call once at boot: crash detection, resize tracking, boot telemetry. */
export function installProfile(): void {
  // A page lifetime that never reached pagehide was killed (memory pressure
  // on iOS/iPadOS discards the tab and reloads it on return). Per tab:
  // sessionStorage survives that reload but is not shared across tabs.
  try {
    const prev = Number(sessionStorage.getItem(RUN_KEY) ?? 0);
    if (prev && Date.now() - prev < 30 * 60 * 1000 && mq('(pointer: coarse)')) {
      writePenalty(readPenalty() + 1);
      telemetry.record('warning', 'host.killed_previous_run', { age_s: Math.round((Date.now() - prev) / 1000) });
    }
    sessionStorage.setItem(RUN_KEY, String(Date.now()));
    addEventListener('pagehide', () => sessionStorage.removeItem(RUN_KEY));
    addEventListener('pageshow', () => sessionStorage.setItem(RUN_KEY, String(Date.now())));
  } catch {
    /* storage unavailable */
  }
  trackScreenGap();
  const p = profile();
  telemetry.record('info', 'host.profile', {
    tier: p.tier,
    touch: p.touch,
    compact: p.compact,
    reasons: p.reasons.join(','),
    screen_gap: currentGap(),
  });
  let t = 0;
  addEventListener('resize', () => {
    clearTimeout(t);
    t = window.setTimeout(() => set(compute()), 200);
  });
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

let probe: HTMLDivElement | null = null;
function insetProbe(): HTMLDivElement {
  if (!probe) {
    probe = document.createElement('div');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText =
      'position:fixed;visibility:hidden;pointer-events:none;top:0;left:0;width:0;height:0;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    document.body.appendChild(probe);
  }
  return probe;
}

/**
 * The Host's own safe-area insets (notch, Dynamic Island, home indicator) in
 * CSS px; non-zero only with `viewport-fit=cover` (installed PWA).
 */
export function safeArea(): Insets {
  if (typeof document === 'undefined' || !document.body) return { top: 0, right: 0, bottom: 0, left: 0 };
  const cs = getComputedStyle(insetProbe());
  return {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
}

/** Installed as a home-screen app (no browser chrome). */
export function standalone(): boolean {
  return (
    mq('(display-mode: standalone)') ||
    mq('(display-mode: fullscreen)') ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Height the Host covers: the window, plus what iOS left out of it (screenGap.ts). */
export function hostHeight(): number {
  return window.innerHeight + currentGap();
}

function currentGap(): number {
  return screenGap({
    standalone: standalone(),
    screenHeight: window.screen.height,
    innerHeight: window.innerHeight,
    safeTop: safeArea().top,
  });
}

/** Publish the gap as `--screen-gap`; full-screen surfaces extend their bottom edge by it. */
function trackScreenGap(): void {
  let last = 0;
  const update = () => {
    const gap = currentGap();
    if (gap === last) return;
    last = gap;
    document.documentElement.style.setProperty('--screen-gap', `${gap}px`);
    // Layout that measures the window (dock, popovers) follows.
    dispatchEvent(new Event('resize'));
  };
  update();
  addEventListener('resize', update);
  addEventListener('pageshow', update);
  // iOS can settle the insets after load without a resize event.
  new ResizeObserver(update).observe(insetProbe(), { box: 'border-box' });
}
