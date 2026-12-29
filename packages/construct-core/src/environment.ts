import { withGlobal } from '@sinonjs/fake-timers';
import { type Clock, Duration, Effect, Schema } from 'effect';

import { EPOCH } from './render-constants';
import { IDLE_LIMIT } from './story-probe';

export { EPOCH } from './render-constants';
export type FrameMode = 'canvas' | 'capture';
export type Theme = 'light' | 'dark';
/** The theme that the review page asks for in the address, or else the one of the device. */
export function pageTheme(): Theme {
  const asked = new URLSearchParams(location.search).get('theme');
  if (asked === 'light' || asked === 'dark') return asked;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
export interface EnvironmentOptions {
  readonly mode: FrameMode;
  readonly epoch?: number;
  readonly locale: string;
  readonly timeZone: string;
  readonly theme: Theme;
  readonly viewport?: { readonly width: number; readonly height: number; readonly dpr: number };
  readonly animations?: readonly string[];
}
export interface IdleFrame {
  readonly disposed: boolean;
  readonly work: { busy(): string[] };
  pendingAtoms(): string[];
}
export interface IdleLimits {
  readonly realMs?: number;
  readonly virtualMs?: number;
}

export class InvalidEnvironment extends Schema.TaggedError<InvalidEnvironment>()('InvalidEnvironment', {
  message: Schema.String,
}) {}
export class IdleTimeout extends Schema.TaggedError<IdleTimeout>()('IdleTimeout', {
  busy: Schema.Array(Schema.String),
  elapsed: Schema.Number,
}) {
  override get message() {
    return `not idle after ${Math.round(this.elapsed)} ms, waiting for ${this.busy.join(', ')}`;
  }
}
export class IdleAssetError extends Schema.TaggedError<IdleAssetError>()('IdleAssetError', {
  source: Schema.String,
}) {}
export class AnimationPolicyError extends Schema.TaggedError<AnimationPolicyError>()('AnimationPolicyError', {
  message: Schema.String,
}) {}

// Capture these before the adopter graph, not from a patched clock.
const realNow = performance.now.bind(performance);
const realTimer = globalThis.setTimeout.bind(globalThis);
const RealDate = Date;
// An outside observer may allow more real time, for pages that are slow because
// many of them start at once. It never changes virtual time.
const givenRealMs: unknown = Reflect.get(globalThis, IDLE_LIMIT);
const DEFAULT_REAL_MS =
  typeof givenRealMs === 'number' && Number.isFinite(givenRealMs) && givenRealMs > 0 ? givenRealMs : 6000;
export const realTask = (ms = 0) => new Promise<void>((resolve) => realTimer(resolve, ms));

function invalid(message: string): never {
  throw new InvalidEnvironment({ message });
}

export function validateEnvironment(options: EnvironmentOptions) {
  if (options.mode !== 'canvas' && options.mode !== 'capture') invalid('Unknown render mode');
  if (options.theme !== 'light' && options.theme !== 'dark') invalid('Unknown theme');
  if (options.epoch !== undefined && !Number.isFinite(options.epoch)) invalid('Invalid epoch');
  let locale: string;
  try {
    [locale] = Intl.getCanonicalLocales(options.locale) as [string];
    if (!locale || !Intl.DateTimeFormat.supportedLocalesOf([locale]).length) invalid('Unsupported locale');
    new Intl.DateTimeFormat(locale, { timeZone: options.timeZone });
  } catch {
    invalid('Unsupported locale/timezone');
  }
  if (options.viewport) {
    const { width, height, dpr } = options.viewport;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      !Number.isFinite(dpr) ||
      dpr <= 0
    )
      invalid('Invalid viewport');
    if (window.innerWidth !== width || window.innerHeight !== height || window.devicePixelRatio !== dpr)
      invalid('Requested viewport/DPR does not match the actual Frame');
  }
  if (options.animations?.some((n) => !/^[A-Za-z0-9_-]{1,64}$/.test(n))) invalid('Invalid animation name');
  return { ...options, locale, epoch: options.epoch ?? EPOCH };
}

// Frame-local defaults for locale-sensitive formatting. Explicit call-site
// locales/options remain authoritative; canonical tests also pin browser TZ.
function installLocale(locale: string, timeZone: string): () => void {
  const restore: (() => void)[] = [];
  for (const name of [
    'DateTimeFormat',
    'NumberFormat',
    'Collator',
    'RelativeTimeFormat',
    'PluralRules',
    'ListFormat',
    'DisplayNames',
    'Segmenter',
  ]) {
    const original = Reflect.get(Intl, name);
    if (typeof original !== 'function') continue;
    const argsFor = (args: unknown[]) => {
      const dateOptions = args[1] as Intl.DateTimeFormatOptions | undefined;
      return [
        args[0] === undefined ? locale : args[0],
        name === 'DateTimeFormat' ? { ...dateOptions, timeZone: dateOptions?.timeZone ?? timeZone } : args[1],
      ];
    };
    const wrapped = new Proxy(original, {
      construct: (target, args, newTarget) => Reflect.construct(target, argsFor(args), newTarget),
      apply: (target, thisArg, args) => Reflect.apply(target, thisArg, argsFor(args)),
    });
    Reflect.set(Intl, name, wrapped);
    restore.push(() => {
      Reflect.set(Intl, name, original);
    });
  }
  for (const name of ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString']) {
    const original = Reflect.get(RealDate.prototype, name);
    Reflect.set(
      RealDate.prototype,
      name,
      function (this: Date, locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
        return Reflect.apply(original, this, [locales ?? locale, { timeZone, ...options }]);
      },
    );
    restore.push(() => {
      Reflect.set(RealDate.prototype, name, original);
    });
  }
  for (const proto of [Number.prototype, BigInt.prototype, String.prototype]) {
    const name = proto === String.prototype ? 'localeCompare' : 'toLocaleString';
    const original = Reflect.get(proto, name);
    Reflect.set(proto, name, function (this: unknown, ...args: unknown[]) {
      const index = name === 'localeCompare' ? 1 : 0;
      if (args[index] === undefined) args[index] = locale;
      return Reflect.apply(original, this, args);
    });
    restore.push(() => {
      Reflect.set(proto, name, original);
    });
  }
  for (const [key, value] of [
    ['language', locale],
    ['languages', Object.freeze([locale])],
  ] as const) {
    const previous = Object.getOwnPropertyDescriptor(navigator, key);
    Object.defineProperty(navigator, key, { configurable: true, get: () => value });
    restore.push(() => {
      if (previous) Object.defineProperty(navigator, key, previous);
      else Reflect.deleteProperty(navigator, key);
    });
  }
  return () => {
    for (const undo of restore.reverse()) undo();
  };
}

type Poll<T> = { done: false; busy: readonly string[] } | { done: true; value: T };
type Waiter = {
  readonly tick: () => void;
  readonly reject: (error: unknown) => void;
};

function createEnvironment(input: EnvironmentOptions) {
  const options = validateEnvironment(input);
  let origin = realNow();
  let closed = false;
  const fake =
    options.mode === 'capture'
      ? withGlobal(globalThis).install({
          now: options.epoch,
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
    const now = () => options.epoch + Math.floor(realNow() - origin);
    globalThis.Date = new Proxy(RealDate, {
      apply: () => new RealDate(now()).toString(),
      construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [now()], newTarget),
      get: (target, key, receiver) => (key === 'now' ? now : Reflect.get(target, key, receiver)),
    });
  }
  const undoLocale = installLocale(options.locale, options.timeZone);
  const html = document.documentElement;
  const oldLang = html.getAttribute('lang');
  const oldTheme = html.getAttribute('data-construct-theme');
  const oldScheme = html.style.colorScheme;
  html.lang = options.locale;
  html.dataset.constructTheme = options.theme;
  html.style.colorScheme = options.theme;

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
  const optIns = new Set(options.animations ?? []);
  const animationStarts = new WeakMap<Animation, number>();
  if (fake) {
    // CSS jumps to its end state except named, finite opted-in animations.
    // Default transitions are not driven by the real compositor.
    style.textContent = `
      *, *::before, *::after { transition-duration:0s !important; transition-delay:0s !important; }
      *:not([data-construct-animation]), *::before, *::after {
        animation-duration:0s !important; animation-delay:0s !important;
        animation-iteration-count:1 !important; animation-fill-mode:forwards !important;
      }`;
    document.head.append(style);
  }
  function animations(root: HTMLElement): string[] {
    const busy: string[] = [];
    for (const animation of root.getAnimations({ subtree: true })) {
      if (animation.playState === 'finished' || animation.playState === 'idle') continue;
      const effect = animation.effect;
      const target = effect instanceof KeyframeEffect ? effect.target : null;
      if (!fake) {
        if (animation.playState !== 'running' && !animation.pending) continue;
        const name =
          animation instanceof CSSAnimation
            ? animation.animationName
            : animation instanceof CSSTransition
              ? `${animation.transitionProperty} transition`
              : 'script';
        if (effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY) {
          busy.push(`animation: ${name}`);
          continue;
        }
        // An endless CSS animation (a focus ripple, a spinner) has no settled
        // state to wait for: it is a steady state of the document, like a
        // persistent subscription. Capture ends it at once for the same reason.
        // A named opt-in promises an end, and script animations need an adapter.
        if (target?.hasAttribute('data-construct-animation'))
          throw new AnimationPolicyError({ message: `Named animation without an end: ${name}` });
        if (!(animation instanceof CSSAnimation)) busy.push(`animation without an end: ${name}`);
        continue;
      }
      if (!(animation instanceof CSSAnimation) || !(target instanceof Element)) {
        throw new AnimationPolicyError({ message: 'Unsupported animation in capture; adapter required' });
      }
      const requested = target.getAttribute('data-construct-animation');
      if (!requested) {
        animation.finish();
        continue;
      }
      const end = effect?.getComputedTiming().endTime;
      if (
        !optIns.has(requested) ||
        requested !== animation.animationName ||
        typeof end !== 'number' ||
        !Number.isFinite(end)
      ) {
        throw new AnimationPolicyError({ message: `Unsupported named animation: ${requested}` });
      }
      let start = animationStarts.get(animation);
      if (start === undefined) {
        start = performance.now();
        animationStarts.set(animation, start);
        animation.pause();
      }
      const elapsed = performance.now() - start;
      animation.currentTime = Math.min(elapsed, end);
      if (elapsed >= end) animation.finish();
      else busy.push(`animation: ${requested}`);
    }
    for (const element of root.querySelectorAll('[data-construct-animation]')) {
      const name = element.getAttribute('data-construct-animation');
      if (!name || !optIns.has(name))
        throw new AnimationPolicyError({ message: `Undeclared animation opt-in: ${name}` });
    }
    return busy;
  }

  const decoded = new WeakMap<HTMLImageElement, { src: string; done: boolean; failed: boolean }>();
  let fontPromise: Promise<FontFaceSet> | undefined;
  let fontsReady = false;
  function assets(root: HTMLElement) {
    const busy: string[] = [];
    if (document.fonts.ready !== fontPromise) {
      fontPromise = document.fonts.ready;
      fontsReady = false;
      const current = fontPromise;
      void current.then(() => {
        if (fontPromise === current) fontsReady = true;
      });
    }
    if (!fontsReady || document.fonts.status !== 'loaded') busy.push('document.fonts.ready');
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
    return [...busy, ...animations(root)];
  }

  // A single pump serves nested lifecycle settlement and Script idle waits.
  // No independently advancing intervals; freeze and idle leave no pump.
  const waiters = new Set<Waiter>();
  let pumping = false;
  let steps = 0;
  let renderRoot: HTMLElement | undefined;

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (waiters.size) {
        if (fake) {
          await fake.tickAsync(16);
          steps++;
          await realTask();
        } else await realTask(16);
        await Promise.resolve();
        if (fake && renderRoot) animations(renderRoot);
        for (const waiter of [...waiters]) waiter.tick();
      }
    } catch (error) {
      for (const waiter of [...waiters]) waiter.reject(error);
    } finally {
      pumping = false;
      // A request may be added by a settlement continuation.
      if (waiters.size && !closed) void pump();
    }
  }

  function wait<T>(label: string, poll: () => Poll<T>, limits: IdleLimits = {}): Promise<T> {
    if (closed) return Promise.reject(new Error('Document clock is closed'));
    const started = realNow();
    const virtual = performance.now();
    const realLimit = limits.realMs ?? DEFAULT_REAL_MS;
    const virtualLimit = limits.virtualMs ?? 6000;
    return new Promise<T>((resolve, reject) => {
      const waiter: Waiter = {
        reject: (error) => {
          waiters.delete(waiter);
          reject(error);
        },
        tick: () => {
          try {
            const state = poll();
            if (state.done) {
              waiters.delete(waiter);
              resolve(state.value);
            } else if (realNow() - started >= realLimit || (fake && performance.now() - virtual >= virtualLimit)) {
              waiter.reject(
                new IdleTimeout({ busy: state.busy.length ? [...state.busy] : [label], elapsed: realNow() - started }),
              );
            }
          } catch (error) {
            waiter.reject(error);
          }
        },
      };
      waiters.add(waiter);
      void pump();
    });
  }

  async function drive<T>(promise: Promise<T>, label: string, limits?: IdleLimits): Promise<T> {
    let result: { ok: true; value: T } | { ok: false; error: unknown } | undefined;
    // Observe rejection even when a deadline wins.
    void promise.then(
      (value) => {
        result = { ok: true, value };
      },
      (error) => {
        result = { ok: false, error };
      },
    );
    const settled = await wait(
      label,
      () => (result ? { done: true, value: result } : { done: false, busy: [label] }),
      limits,
    );
    if (!settled.ok) throw settled.error;
    return settled.value;
  }

  async function awaitIdle(
    root: HTMLElement,
    frame: () => IdleFrame | undefined,
    limits?: IdleLimits,
    signal?: AbortSignal,
  ) {
    let quiet = 0;
    let changed = false;
    const observer = new MutationObserver(() => {
      changed = true;
    });
    observer.observe(root, { childList: true, attributes: true, characterData: true, subtree: true });
    try {
      return await wait(
        'DOM not quiescent',
        () => {
          signal?.throwIfAborted();
          const current = frame();
          const busy = [
            ...(current && !current.disposed ? [...current.work.busy(), ...current.pendingAtoms()] : []),
            ...assets(root),
          ];
          quiet = busy.length || changed ? 0 : quiet + 1;
          changed = false;
          return quiet >= 3
            ? { done: true, value: time() }
            : { done: false, busy: busy.length ? busy : ['DOM not quiescent'] };
        },
        limits,
      );
    } finally {
      observer.disconnect();
    }
  }
  function time() {
    return { date: Date.now(), performance: performance.now(), steps };
  }

  return {
    options,
    effectClock,
    observeRoot(root: HTMLElement | undefined) {
      renderRoot = root;
    },
    drive,
    awaitIdle,
    freeze: (root: HTMLElement, frame: () => IdleFrame | undefined, limits?: IdleLimits) =>
      awaitIdle(root, frame, limits),
    resetCanvasEpoch() {
      if (!fake) origin = realNow();
    },
    time,
    uninstall() {
      if (closed) return;
      closed = true;
      for (const waiter of [...waiters]) waiter.reject(new Error('Document clock closed'));
      style.remove();
      undoLocale();
      if (oldLang === null) html.removeAttribute('lang');
      else html.setAttribute('lang', oldLang);
      if (oldTheme === null) html.removeAttribute('data-construct-theme');
      else html.setAttribute('data-construct-theme', oldTheme);
      html.style.colorScheme = oldScheme;
      if (fake) fake.uninstall();
      else globalThis.Date = RealDate;
    },
  };
}
export type FrameEnvironment = ReturnType<typeof createEnvironment>;

// P2's entry owns the document prelude and installs it before importing
// adopter modules. A native-preview prelude may obtain that exact same
// environment, but cannot install a second clock or change the boot.
let provisioned: FrameEnvironment | undefined;
function environmentKey(options: ReturnType<typeof validateEnvironment>) {
  return JSON.stringify([
    options.mode,
    options.epoch,
    options.locale,
    options.timeZone,
    options.theme,
    options.viewport ? [options.viewport.width, options.viewport.height, options.viewport.dpr] : null,
    [...new Set(options.animations ?? [])].sort(),
  ]);
}
export function provisionDocumentEnvironment(input: EnvironmentOptions): FrameEnvironment {
  if (provisioned) invalid('Document environment already provisioned');
  provisioned = createEnvironment(input);
  return provisioned;
}
export function isProvisionedEnvironment(env: FrameEnvironment) {
  return provisioned === env;
}
export function installEnvironment(input: EnvironmentOptions): FrameEnvironment {
  if (provisioned) {
    if (environmentKey(validateEnvironment(input)) !== environmentKey(provisioned.options))
      invalid('Preview prelude differs from validated document boot');
    return provisioned;
  }
  return createEnvironment(input);
}
