import { createFrame, defineAppRuntime, effectFixture, persistent, tracked, trackedStream } from '@construct/core';
import { type EnvironmentOptions, installEnvironment, realTask } from '@construct/core/environment';
import { Clock, Context, Effect, Stream } from 'effect';
import { AsyncResult } from 'effect/reactivity';
import '@fontsource/roboto/400.css';

const query = new URLSearchParams(location.search);
const options: EnvironmentOptions = {
  mode: query.get('mode') === 'canvas' ? 'canvas' : 'capture',
  locale: query.get('locale') ?? 'en-GB',
  timeZone: query.get('tz') ?? 'UTC',
  theme: query.get('theme') === 'dark' ? 'dark' : 'light',
  viewport: { width: Number(query.get('width') ?? innerWidth), height: innerHeight, dpr: devicePixelRatio },
  animations: ['fade'],
};
class Marker extends Context.Service<Marker, string>()('clock/Marker') {}
const app = defineAppRuntime<Marker>();
const root = document.getElementById('root')!;
let finiteDone = false;
let childDone = false;
let persistentFinalized = false;
let finiteFinalized = false;
let released = false;
let timerFired = false;

function start() {
  const env = installEnvironment(options);
  const frame = createFrame(app, {
    layer: effectFixture(
      Marker,
      Effect.acquireRelease(Effect.succeed('clock'), () =>
        Effect.sleep(32).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              released = true;
            }),
          ),
        ),
      ),
    ),
    clock: env.effectClock,
  });
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const finite = app.AppRuntime.atom(
    tracked(
      'finite work',
      Effect.sleep(96).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            finiteDone = true;
          }),
        ),
      ),
    ),
  );
  const stuck = app.AppRuntime.atom(
    tracked(
      'stuck finite',
      Effect.never.pipe(
        Effect.ensuring(
          Effect.sleep(32).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                finiteFinalized = true;
              }),
            ),
          ),
        ),
      ),
    ),
  );
  const stream = persistent(
    app.AppRuntime.atom(
      trackedStream(
        'persistent stream',
        Stream.fromEffect(
          tracked(
            'finite child of persistent stream',
            Effect.sleep(80).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  childDone = true;
                }),
              ),
            ),
          ),
        ).pipe(
          Stream.concat(Stream.fromEffect(Effect.never)),
          Stream.ensuring(
            Effect.sleep(32).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  persistentFinalized = true;
                }),
              ),
            ),
          ),
        ),
        true,
      ),
    ),
  );
  const timeAtom = app.AppRuntime.atom(
    tracked(
      'read clock',
      Effect.gen(function* () {
        return {
          date: yield* Clock.currentTimeMillis,
          performance: Number(yield* Clock.monotonicTimeNanos) / 1_000_000,
          jsDate: Date.now(),
          jsPerformance: performance.now(),
        };
      }),
    ),
  );
  return {
    time: env.time,
    settings: () => ({
      locale: Intl.DateTimeFormat().resolvedOptions().locale,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      number: new Intl.NumberFormat().format(1234.5),
      language: navigator.language,
      theme: document.documentElement.dataset.constructTheme,
      viewport: [innerWidth, innerHeight, devicePixelRatio],
      dateLocale: new Date().toLocaleDateString(),
    }),
    async lifecycle() {
      const trace: string[] = [];
      await env.drive(
        (async () => {
          await pause(32);
          trace.push('init');
          await pause(48);
          trace.push('loader');
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          trace.push('raf');
          await env.awaitIdle(root, () => frame);
          trace.push('nested idle');
          await pause(32);
          trace.push('play');
        })(),
        'lifecycle',
      );
      frame.registry.mount(timeAtom);
      await env.awaitIdle(root, () => frame);
      return { trace, clock: AsyncResult.getOrThrow(frame.registry.get(timeAtom)) };
    },
    async realTurns() {
      const before = env.time();
      await Promise.resolve();
      const c = new MessageChannel();
      await new Promise<void>((resolve) => {
        c.port1.onmessage = () => resolve();
        c.port2.postMessage('tick');
      });
      c.port1.close();
      c.port2.close();
      await realTask(20);
      return { before, after: env.time() };
    },
    startPersistent() {
      frame.registry.mount(stream);
    },
    startFinite() {
      frame.registry.mount(finite);
    },
    startStuck() {
      frame.registry.mount(stuck);
    },
    idle: () => env.awaitIdle(root, () => frame, { virtualMs: 1024, realMs: 2000 }),
    busy: () => ({
      finite: frame.work.busy(),
      all: frame.work.busy(true),
      atoms: frame.pendingAtoms(),
      finiteDone,
      childDone,
    }),
    async deadline() {
      try {
        await env.drive(new Promise<void>(() => {}), 'stalled lifecycle', { realMs: 40, virtualMs: 100000 });
      } catch (error) {
        return error instanceof Error
          ? {
              tag: Reflect.get(error, '_tag'),
              busy: Reflect.get(error, 'busy'),
              elapsed: Reflect.get(error, 'elapsed'),
            }
          : { tag: 'unknown' };
      }
      throw new Error('Expected deadline');
    },
    async freeze() {
      const ack = await env.freeze(root, () => frame);
      setTimeout(() => {
        timerFired = true;
      }, 96);
      return ack;
    },
    timer: () => timerFired,
    async advance() {
      await env.drive(pause(112), 'explicit advance');
    },
    async asset(kind: 'good' | 'bad') {
      root.replaceChildren();
      const text = document.createElement('span');
      text.textContent = 'Bundled Roboto';
      text.style.fontFamily = 'Roboto';
      root.append(text);
      const image = document.createElement('img');
      image.src =
        kind === 'good'
          ? 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="green"/></svg>'
          : 'data:image/png;base64,broken';
      root.append(image);
      try {
        await env.awaitIdle(root, () => frame);
        return { complete: image.complete, width: image.naturalWidth, fonts: document.fonts.status };
      } catch (error) {
        return { tag: Reflect.get(error as object, '_tag') };
      } finally {
        root.replaceChildren();
      }
    },
    async animate(kind: 'default' | 'opt-in' | 'infinite' | 'endless' | 'endless-script') {
      root.replaceChildren();
      const style = document.createElement('style');
      style.textContent = '@keyframes fade { from{opacity:0} to{opacity:1} }';
      root.append(style);
      const el = document.createElement('div');
      el.style.animation = 'fade 120ms linear forwards';
      if (kind === 'opt-in' || kind === 'infinite') el.dataset.constructAnimation = 'fade';
      if (kind === 'infinite' || kind === 'endless') el.style.animationIterationCount = 'infinite';
      el.textContent = 'animated';
      root.append(el);
      if (kind === 'endless-script') {
        el.style.animation = 'none';
        el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, iterations: Number.POSITIVE_INFINITY });
      }
      const running = () => el.getAnimations().filter((a) => a.playState === 'running').length;
      try {
        await env.awaitIdle(root, () => frame, { realMs: 2000 });
        if (kind === 'endless') return { running: running() };
        return { opacity: getComputedStyle(el).opacity };
      } catch (error) {
        return { tag: Reflect.get(error as object, '_tag'), message: (error as Error).message };
      } finally {
        root.replaceChildren();
      }
    },
    async dispose() {
      const cleanup = async () => {
        await frame.dispose();
        await pause(32);
      };
      await env.drive(cleanup(), 'teardown');
      const result = { released, persistentFinalized, finiteFinalized, busy: frame.work.busy(true) };
      env.uninstall();
      return result;
    },
  };
}
declare global {
  interface Window {
    __constructClock?: ReturnType<typeof start>;
    __constructClockError?: { tag: string; message: string };
  }
}
try {
  window.__constructClock = start();
} catch (error) {
  window.__constructClockError = { tag: String(Reflect.get(error as object, '_tag')), message: String(error) };
}
