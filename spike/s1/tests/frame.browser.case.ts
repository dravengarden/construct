import { afterEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { EPOCH } from '../src/construct/clock';
import type { FrameApi, FrameRequest } from '../src/construct/frame-protocol';
import { FramePool, frameApi } from '../src/construct/pool';

const frames: { element: HTMLIFrameElement; api?: FrameApi }[] = [];
const pools: FramePool[] = [];

async function open(
  request: FrameRequest,
  options: { epoch?: number; variant?: string; mode?: 'capture' | 'canvas' } = {},
) {
  const element = document.createElement('iframe');
  element.title = 'S1 browser case';
  element.dataset.testid = `frame-${frames.length}`;
  element.style.cssText = 'width:390px;height:600px;border:0;display:block;';
  const params = new URLSearchParams({ mode: options.mode ?? 'capture', epoch: String(options.epoch ?? EPOCH) });
  if (options.variant) params.set('variant', options.variant);
  element.src = `/s1/frame.html?${params}`;
  document.body.append(element);
  const entry: { element: HTMLIFrameElement; api?: FrameApi } = { element };
  frames.push(entry);
  const api = await frameApi(element);
  entry.api = api;
  const diagnostics = await api.mount(request);
  return {
    element,
    api,
    diagnostics,
    doc: element.contentDocument!,
    win: element.contentWindow as Window & typeof globalThis,
  };
}

afterEach(async () => {
  for (const pool of pools.splice(0)) await pool.dispose();
  for (const { api, element } of frames.splice(0)) {
    try {
      await api?.shutdown();
    } finally {
      element.remove();
    }
  }
});

describe('actual portable CSF4 renderer', () => {
  it('renders the real commit composition and stable overview screenshot', async () => {
    const { api, diagnostics, doc } = await open({ story: 'Overview' });
    expect(diagnostics).toMatchObject({ marker: 'story', dataLabel: 'story', wrappers: 1, calls: 1 });
    expect(doc.querySelector('[data-review-commit]')?.textContent).toContain('3 changed files');
    expect(api.canvasInfo()).toEqual({ title: 'Matrix review spike', sections: 2, variants: 1 });
    expect(api.audit()).toMatchObject({ acquired: 1, released: 0, started: 1, finished: 1 });
    await expect.element(page.getByTestId('frame-0')).toMatchScreenshot('review-overview', {
      comparatorName: 'pixelmatch',
      comparatorOptions: { allowedMismatchedPixels: 0, threshold: 0, includeAA: true },
    });
  });

  it('runs extend play, hook order and fixture override; disposal drains reverse teardowns', async () => {
    const { doc, api, diagnostics } = await open({
      story: 'PlayedPatch',
      fixture: 'marker',
      args: { title: 'Override title' },
    });
    expect(diagnostics).toMatchObject({ marker: 'frame', dataLabel: 'story', calls: 2, wrappers: 1 });
    expect(doc.querySelector('[data-theme]')?.getAttribute('data-theme')).toBe('light');
    expect(doc.querySelector('[data-review-commit-patch]')?.textContent).toContain('+const selection = previous.path;');
    expect(diagnostics.trace.filter((x) => !x.startsWith('decorator:'))).toEqual([
      'beforeAll:preview',
      'loader:preview',
      'loader:meta',
      'loader:story',
      'loader:extend',
      'beforeEach:preview',
      'beforeEach:meta',
      'beforeEach:story',
      'beforeEach:extend',
      'play:Override title:light:preview/meta/story/extend',
      'afterEach:extend',
      'afterEach:story',
      'afterEach:meta',
      'afterEach:preview',
    ]);
    expect(diagnostics.trace.filter((x) => x.startsWith('decorator:')).slice(0, 4)).toEqual([
      'decorator:preview',
      'decorator:meta',
      'decorator:extend',
      'decorator:story',
    ]);
    const disposed = await api.dispose();
    expect(disposed).toMatchObject({ disposed: true, wrappers: 0, busy: [] });
    expect(disposed.trace.slice(-4)).toEqual(['cleanup:extend', 'cleanup:story', 'cleanup:meta', 'cleanup:preview']);
    expect(api.audit().released).toBe(1);
  });

  it('seeds atom state and shares async service, then cancels stale search and updates the real reader', async () => {
    const { doc, win, api } = await open({ story: 'SearchAndCommit' });
    const input = doc.querySelector<HTMLInputElement>('input')!;
    expect(input.value).toBe('reader');
    expect(api.diagnostics().calls).toBe(2);
    const setValue = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(input, 'docs');
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    // Supersede before async debounce elapses.
    setValue.call(input, 'reader.test');
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    await api.awaitIdle();
    expect(api.diagnostics().calls).toBe(3);
    const hit = [...doc.querySelectorAll<HTMLElement>('.MuiListItemButton-root')].find(
      (el) => el.textContent?.includes('reader.test.ts') && !el.closest('[data-review-commit]'),
    );
    expect(hit).toBeDefined();
    hit?.click();
    await api.awaitIdle();
    expect(doc.querySelector('[data-review-commit-patch]')?.textContent).toContain('reader.test.ts');
    const toggle = [...doc.querySelectorAll<HTMLElement>('button')].find((el) => el.textContent === 'Text');
    toggle?.click();
    setValue.call(input, 'selection');
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    await api.awaitIdle();
    expect(doc.querySelector('[data-review-text-results]')?.textContent).toContain('const selection = previous.path;');
  });

  it('reports missing service as typed render error and domain failures as view states', async () => {
    const { doc, api } = await open({ story: 'Missing' });
    expect(doc.querySelector('[data-frame-error="MissingService"]')?.getAttribute('data-service')).toBe(
      'matrix/ReviewData',
    );
    await api.mount({ story: 'RawAnnotation' });
    expect(doc.querySelector('[data-frame-error="MissingService"]')?.getAttribute('data-service')).toBe(
      'matrix/ReviewData',
    );
    await api.mount({ story: 'FailedRead' });
    expect(doc.querySelector('[data-review-commit]')?.textContent).toContain('Couldn’t load this commit');
    await api.mount({ story: 'DocumentError' });
    expect(doc.body.textContent).toContain('Couldn’t load this file');
    const button = [...doc.querySelectorAll('button')].find((el) => el.textContent?.includes('Try again'));
    button?.click();
    expect(api.diagnostics().trace).toContain('retry');
  });
});

describe('capture-mode time and isolation', () => {
  it('keeps Date/performance/Effect clock in sync and real microtasks/channels live', async () => {
    const { api, win } = await open({ story: 'SeededPatch' });
    const a = api.time();
    expect(api.effectTime()).toEqual({ date: a.date, monotonicMs: a.performance });
    let timer = false;
    let raf = false;
    win.setTimeout(() => {
      timer = true;
    }, 30);
    win.requestAnimationFrame(() => {
      raf = true;
    });
    await new Promise<void>((resolve) => win.queueMicrotask(resolve));
    await new Promise<void>((resolve) => {
      const channel = new win.MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage('ready');
    });
    expect(api.time()).toEqual(a);
    expect(timer).toBe(false);
    expect(raf).toBe(false);
    await api.awaitIdle();
    expect(timer).toBe(true);
    expect(raf).toBe(true);
    expect(api.effectTime().date).toBe(api.time().date);
    // The real DOM animation and bundled font/image barrier share this clock.
    const probe = win.document.createElement('div');
    const style = win.document.createElement('style');
    style.textContent = '@keyframes s1probe { from { opacity: 0; } to { opacity: .5; } }';
    win.document.head.append(style);
    probe.style.cssText = 'animation: s1probe 10s infinite; font-family: Roboto; position:absolute;';
    probe.textContent = 'Font ready';
    const img = win.document.createElement('img');
    img.src =
      'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="2" height="2"%3E%3Crect width="2" height="2" fill="green"/%3E%3C/svg%3E';
    probe.append(img);
    win.document.querySelector('#root')!.append(probe);
    await api.awaitIdle();
    expect(win.getComputedStyle(probe).opacity).toBe('0.5');
    expect(img.naturalWidth).toBe(2);
    expect(win.document.fonts.status).toBe('loaded');
    probe.remove();
    style.remove();
    api.startBusy();
    await expect(api.awaitIdle(120)).rejects.toMatchObject({
      _tag: 'IdleTimeout',
      busy: expect.arrayContaining(['stuck test request']),
    });
    api.stopBusy();
    await api.awaitIdle();
    const first = api.time();
    const second = await open({ story: 'SeededPatch' }, { epoch: EPOCH + 86400000 });
    expect(second.api.time().date - first.date).toBeGreaterThan(86000000);
    expect(api.time()).toEqual(first);
    expect(second.doc.querySelector('[data-review-commit-patch]')?.textContent).toContain('docs/review-navigation.md');
  });

  it('recycles the iframe element, not a capture document, when the frame is reassigned', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const pool = new FramePool(root, 2, '/s1/');
    pools.push(pool);
    const request = { story: 'Overview' as const, mode: 'capture' as const };
    await pool.show([{ id: 'one', ...request }]);
    const element = root.querySelector('iframe')!;
    const firstDocument = element.contentDocument;
    const first = await frameApi(element);
    const time = first.time().date;
    await pool.show([{ id: 'two', ...request }]);
    expect(root.querySelector('iframe')).toBe(element);
    expect(element.contentDocument).not.toBe(firstDocument);
    expect((await frameApi(element)).time().date).toBeLessThan(time + 1000);
    await pool.dispose();
    root.remove();
  });

  it('produces a stable scripted patch screenshot in another fresh realm', async () => {
    const { doc } = await open({ story: 'PlayedPatch' });
    expect(doc.querySelector('[data-review-commit-patch]')).not.toBeNull();
    await expect.element(page.getByTestId('frame-0')).toMatchScreenshot('review-played-patch', {
      comparatorName: 'pixelmatch',
      comparatorOptions: { allowedMismatchedPixels: 0, threshold: 0, includeAA: true },
    });
  });
});

describe('variant graph isolation and pool recycling', () => {
  it('renders base and two overriding nested views in separate same-origin iframe graphs', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const pool = new FramePool(root, 3, '/s1/');
    pools.push(pool);
    const request = { story: 'SeededPatch' as const, mode: 'canvas' as const };
    const base = { id: 'base', ...request };
    const amber = { id: 'amber', variant: 'amber', ...request };
    const blue = { id: 'blue', variant: 'blue', ...request };
    const initial = await pool.show([base, amber, blue]);
    expect(initial.tiles.map((t) => t.status)).toEqual(['live', 'live', 'live']);
    const child = (id: string) => root.querySelector<HTMLIFrameElement>(`iframe[data-frame="${id}"]`)!;
    const variant = (id: string) =>
      child(id).contentDocument?.querySelector('[data-review-commit-patch]')?.getAttribute('data-variant');
    expect(variant('base')).toBeNull();
    expect(variant('amber')).toBe('amber');
    expect(variant('blue')).toBe('blue');
    const baseWindow = child('base').contentWindow;
    const amberWindow = child('amber').contentWindow;
    const amberDocument = child('amber').contentDocument;
    child('amber').contentDocument?.querySelector('button')?.click();
    await (await frameApi(child('amber'))).awaitIdle();
    expect(child('amber').contentDocument?.querySelector('[data-review-commit]')).not.toBeNull();
    expect(variant('base')).toBeNull();
    expect(variant('blue')).toBe('blue');
    const switched = await pool.show([
      base,
      { ...amber, story: 'Overview' },
      { id: 'missing', variant: 'missing', ...request },
    ]);
    expect(child('base').contentWindow).toBe(baseWindow);
    expect(child('amber').contentWindow).toBe(amberWindow);
    expect(child('amber').contentDocument).toBe(amberDocument);
    expect(switched.tiles.find((t) => t.id === 'missing')?.status).toBe('error');
    expect(switched.tiles.find((t) => t.id === 'blue')?.status).toBe('thumbnail');
    expect(switched.slots).toHaveLength(3);
    expect(switched.slots.find((s) => s.id === 'missing')?.generation).toBe(2);
    expect(root.querySelector('[data-tile="missing"]')?.textContent).not.toBe('Snapshot not captured');
    const broken = await pool.show([base, amber, { id: 'broken', variant: 'broken', ...request }]);
    expect(broken.tiles.find((t) => t.id === 'broken')?.status).toBe('error');
    expect(broken.slots.find((s) => s.id === 'broken')?.generation).toBe(3);
    expect(variant('base')).toBeNull();
    expect(variant('amber')).toBe('amber');
    await pool.dispose();
    expect(root.querySelectorAll('iframe')).toHaveLength(0);
    root.remove();
  });
});
