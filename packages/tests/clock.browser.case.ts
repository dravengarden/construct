import { afterEach, expect, it } from 'vitest';
import type {} from '../conformance/clock-entry';

const frames: HTMLIFrameElement[] = [];
async function mount(query = '', width = 360, height = 240) {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = `width:${width}px;height:${height}px;border:0`;
  iframe.src = `/format/conformance/clock.html?${query}`;
  frames.push(iframe);
  document.body.append(iframe);
  await expect
    .poll(() => iframe.contentWindow?.__constructClock ?? iframe.contentWindow?.__constructClockError, {
      timeout: 25000,
    })
    .toBeTruthy();
  return iframe.contentWindow!;
}
afterEach(() => {
  for (const iframe of frames.splice(0)) iframe.remove();
});

it('drives timer-using lifecycle and nested idle with a shared JS/Effect clock and real tasks', async () => {
  const w = await mount();
  expect(w.__constructClockError).toBeUndefined();
  const clock = w.__constructClock!;
  const result = await clock.lifecycle();
  expect(result.trace).toEqual(['init', 'loader', 'raf', 'nested idle', 'play']);
  expect(result.clock.date).toBe(result.clock.jsDate);
  expect(result.clock.performance).toBe(result.clock.jsPerformance);
  const turns = await clock.realTurns();
  expect(turns.before).toEqual(turns.after);
  expect(await clock.deadline()).toMatchObject({
    tag: 'IdleTimeout',
    busy: ['stalled lifecycle'],
    elapsed: expect.any(Number),
  });
  expect((await clock.dispose()).released).toBe(true);
});

it('Canvas wall clock starts at T0 and uses real timers', async () => {
  const clock = (await mount('mode=canvas')).__constructClock!;
  const turns = await clock.realTurns();
  expect(turns.before.date).toBeGreaterThanOrEqual(Date.UTC(2026, 5, 2, 12));
  expect(turns.before.date).toBeLessThan(Date.UTC(2026, 5, 2, 12) + 5000);
  expect(turns.after.date).toBeGreaterThan(turns.before.date);
  await clock.dispose();
});

it('isolates real viewport, locale/timezone and theme; unsupported viewport is rejected', async () => {
  const a = (await mount('locale=en-GB&tz=UTC&theme=light')).__constructClock!;
  const b = (await mount('locale=de-DE&tz=Europe%2FBerlin&theme=dark', 420, 280)).__constructClock!;
  expect(a.settings()).toMatchObject({
    locale: 'en-GB',
    timeZone: 'UTC',
    theme: 'light',
    language: 'en-GB',
    viewport: [360, 240, 1],
  });
  expect(b.settings()).toMatchObject({
    locale: 'de-DE',
    timeZone: 'Europe/Berlin',
    theme: 'dark',
    language: 'de-DE',
    viewport: [420, 280, 1],
  });
  expect(a.settings().number).not.toBe(b.settings().number);
  const invalid = await mount('width=1');
  expect(invalid.__constructClockError?.tag).toBe('InvalidEnvironment');
  await a.dispose();
  await b.dispose();
});

it('persistent work does not block idle, finite work blocks, freeze holds time and disposal awaits both', async () => {
  const clock = (await mount()).__constructClock!;
  clock.startPersistent();
  await clock.idle();
  expect(clock.busy().all).toContain('persistent stream');
  expect(clock.busy().finite).toEqual([]);
  expect(clock.busy().childDone).toBe(true);
  clock.startFinite();
  await clock.idle();
  expect(clock.busy().finiteDone).toBe(true);
  const ack = await clock.freeze();
  await new Promise((resolve) => setTimeout(resolve, 80));
  expect(clock.time()).toEqual(ack);
  expect(clock.timer()).toBe(false);
  await clock.advance();
  expect(clock.timer()).toBe(true);
  clock.startStuck();
  await expect(clock.idle()).rejects.toMatchObject({
    _tag: 'IdleTimeout',
    busy: expect.arrayContaining(['stuck finite']),
  });
  expect(await clock.dispose()).toEqual({ released: true, persistentFinalized: true, finiteFinalized: true, busy: [] });
});

it('awaits fonts/images, reports typed asset failure, and enforces finite named animation policy', async () => {
  const clock = (await mount()).__constructClock!;
  expect(await clock.asset('good')).toEqual({ complete: true, width: 8, fonts: 'loaded' });
  expect(await clock.asset('bad')).toEqual({ tag: 'IdleAssetError' });
  expect(await clock.animate('default')).toEqual({ opacity: '1' });
  expect(await clock.animate('opt-in')).toEqual({ opacity: '1' });
  expect(await clock.animate('infinite')).toMatchObject({ tag: 'AnimationPolicyError' });
  expect(await clock.animate('endless')).toEqual({ running: 0 });
  expect(await clock.animate('endless-script')).toMatchObject({ tag: 'AnimationPolicyError' });
  await clock.dispose();
});

it('Canvas idle waits for a finite animation and not for an endless CSS animation', async () => {
  const clock = (await mount('mode=canvas')).__constructClock!;
  expect(await clock.animate('default')).toEqual({ opacity: '1' });
  expect(await clock.animate('endless')).toEqual({ running: 1 });
  expect(await clock.animate('infinite')).toMatchObject({ tag: 'AnimationPolicyError' });
  expect(await clock.animate('endless-script')).toMatchObject({
    tag: 'IdleTimeout',
    message: expect.stringContaining('waiting for animation without an end: script'),
  });
  await clock.dispose();
});
