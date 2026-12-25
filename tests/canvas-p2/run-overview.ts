import assert from 'node:assert/strict';
import { canvasUrl } from '../../shared/canvasNavigation';
import { realCanvas, realSidecar, untilValue } from './dev-harness';
import { localRender } from './local-render';
import { installVariants } from './variant-fixture';

const { f, browser, captures, close } = await localRender();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
try {
  const tree = f.tree();
  const v = installVariants(tree.root);
  for (const id of ['c', 'd', 'e', 'f', 'g'])
    v.put(`example/drafts/example/${id}.variant.tsx`, v.descriptor({ args: { title: id } }));
  const frames = Array.from({ length: 72 }, (_, i) => `frame('Example ${i}',Overview,{device:'iphone18Pro'})`);
  v.put(
    realCanvas,
    `import {canvas,section,frame,variants} from '@construct/core/canvas';import {Overview} from './task.stories';export default canvas({title:'Overview',sections:[section('Compare',[variants(Overview,'./drafts/example/*.variant.tsx')]),section('Examples',[${frames.join(',')}])]});`,
  );
  v.put(realSidecar, '{"version":1,"positions":[]}\n');
  const worker = f.dev(tree, 'overview-dev');
  await worker.ready();
  const canvas = f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  assert.equal(canvas.members.length, 80);
  const group = canvas.members.filter((m) => m.key[0] === 'comparison');
  assert.equal(group.length, 8);
  const batches: string[][] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/renders')) batches.push(r.postDataJSON().map((i: { memberId: string }) => i.memberId));
  });
  page.on('pageerror', (e) => console.error(e));
  await page.addInitScript(() => {
    const stats = { reads: 0, commits: 0, writes: 0 };
    Reflect.set(window, 'stats', stats);
    const surface = () => document.querySelector('[data-testid="construct-canvas-surface"]');
    // React refreshes the host node's props on each committed surface render.
    let last: unknown;
    Reflect.set(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberUnmount() {},
      onCommitFiberRoot() {
        const el = surface();
        const key = el && Object.keys(el).find((k) => k.startsWith('__reactProps'));
        const props = el && key && Reflect.get(el, key);
        if (props && props !== last) stats.commits++;
        last = props;
      },
    });
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function () {
      stats.reads++;
      return rect.call(this);
    };
    for (const [prototype, keys] of [
      [HTMLElement.prototype, ['offsetWidth', 'offsetHeight', 'offsetTop', 'offsetLeft']],
      [Element.prototype, ['clientWidth', 'clientHeight']],
    ] as const) {
      for (const key of keys) {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, key)!;
        Object.defineProperty(prototype, key, {
          ...descriptor,
          get() {
            stats.reads++;
            return descriptor.get!.call(this);
          },
        });
      }
    }
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      stats.writes++;
      write.call(this, key, value);
    };
  });
  await page.goto(canvasUrl(f.hostOrigin, { canvas: canvas.id }));
  const surface = page.getByTestId('construct-canvas-surface');
  await surface.waitFor();
  assert.equal(await page.locator('[data-canvas-member]').count(), 80);
  assert((await page.locator('[data-canvas-screen]').count()) < 80);
  const pool = page.getByTestId('canvas-pool');
  const slots = page.locator('iframe');
  assert.equal(await slots.count(), 0);
  await page.waitForFunction(() => document.querySelector('[data-freshness=current]'), undefined, { timeout: 60000 });
  assert.equal(batches[0]?.length, 80);
  assert.equal(new Set(batches[0]).size, 80);
  const before = await pool.evaluate((el) => el.style.transform);
  await page.mouse.move(20, 730);
  await page.evaluate(() => {
    const stats = Reflect.get(window, 'stats');
    if (!stats.commits) throw Error('Missing React commit probe');
    window.addEventListener(
      'pointerdown',
      () => {
        stats.reads = stats.commits = stats.writes = 0;
        const sources = () =>
          Array.from(document.querySelectorAll<HTMLImageElement>('img[data-freshness]'), (el) => el.src);
        const before = sources();
        Reflect.set(window, 'sameImages', () => JSON.stringify(before) === JSON.stringify(sources()));
      },
      { capture: true, once: true },
    );
  });
  await page.mouse.down();
  await page.mouse.move(60, 750, { steps: 6 });
  const pan = await page.evaluate(() => ({
    ...Reflect.get(window, 'stats'),
    sameImages: Reflect.get(window, 'sameImages')(),
    transform: document.querySelector<HTMLElement>('[data-testid="canvas-pool"]')!.style.transform,
  }));
  assert.notEqual(pan.transform, before);
  assert.deepEqual(pan, { commits: 0, reads: 0, writes: 0, sameImages: true, transform: pan.transform });
  await page.mouse.up();
  assert.equal(await slots.count(), 0);
  await surface.focus();
  await page.keyboard.press('ArrowRight');
  const ready = page.locator('iframe[data-pool-phase="ready"]');
  await ready.waitFor({ state: 'attached' });
  assert.equal(await slots.count(), 1);
  assert(
    await ready.evaluate(
      (el) =>
        el.hasAttribute('inert') &&
        el.getAttribute('aria-hidden') === 'true' &&
        getComputedStyle(el).visibility === 'hidden',
    ),
  );
  const identity = () =>
    ready.evaluate((el) => [el.getAttribute('data-document-id'), el.getAttribute('data-generation')]);
  const warm = await identity();
  assert(await surface.evaluate((el) => el === document.activeElement), 'Warm play must preserve keyboard focus');
  await page.keyboard.press('Enter');
  await surface.waitFor({ state: 'detached' });
  await ready.waitFor({ state: 'visible' });
  assert.deepEqual(await identity(), warm);
  assert.equal(await slots.count(), 1);
  await page.keyboard.press('Escape');
  await surface.waitFor();
  await ready.waitFor({ state: 'hidden' });
  assert.deepEqual(await identity(), warm);
  const compare = page.getByRole('button', { name: 'Compare live' });
  await compare.click();
  const capacity = Number(await pool.getAttribute('data-capacity'));
  assert(capacity > 0 && capacity <= 6);
  await ready.nth(capacity - 1).waitFor({ state: 'visible' });
  assert(
    await page.evaluate(() => document.activeElement?.tagName !== 'IFRAME'),
    'Compare play must preserve Host keyboard focus',
  );
  assert.deepEqual(
    await slots.evaluateAll((els) => els.map((el) => el.getAttribute('data-pool-member'))),
    group.slice(0, capacity).map((m) => m.id),
  );
  await page.keyboard.press('Escape');
  await slots.first().waitFor({ state: 'detached' });
  await compare.click();
  await ready.first().waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Stop comparing' }).click();
  await slots.first().waitFor({ state: 'detached' });
  await untilValue(() => (captures.length >= 80 ? true : undefined), 180000);
  await untilValue(() => (Reflect.get(f.renders, 'work').size === 0 ? true : undefined), 90000);
  await page.goto('about:blank');
  await worker.stop();
  captures.length = 0;
  batches.length = 0;
  await f.dev(tree, 'restart').ready();
  const admission = Promise.withResolvers<void>();
  await page.route('**/api/canvases/*?admit=1', async (route) => {
    await admission.promise;
    await route.continue();
  });
  await page.goto(canvasUrl(f.hostOrigin, { canvas: canvas.id }), { waitUntil: 'domcontentloaded' });
  try {
    await page.locator('[data-freshness=current]').first().waitFor();
    assert.equal(await page.getByTestId('construct-canvas-document').getAttribute('data-write-ready'), 'false');
  } finally {
    admission.resolve();
  }
  await page.waitForFunction(() => document.querySelector('[data-write-ready=true]'));
  await Bun.sleep(1500);
  assert.deepEqual(captures, []);
  assert.deepEqual(
    batches.map((b) => b.length),
    [80],
  );
  assert.equal(await slots.count(), 0);
  // Unrelated completions must never trigger a full state refresh.
  const currentImage = page.locator('[data-freshness=current]').first();
  const key = await currentImage.getAttribute('data-render-key');
  const member = await currentImage.evaluate(
    (el) => el.closest<HTMLElement>('[data-canvas-member]')!.dataset.canvasMember!,
  );
  assert(key);
  f.events.emit({ type: 'canvas-renders', id: canvas.id, keys: [key] });
  await untilValue(() => (batches.length === 2 ? true : undefined));
  assert.deepEqual(batches[1], [member]);
  const affected = group.find((m) => m.variant?.endsWith('g.variant.tsx'))!;
  v.put('example/drafts/example/g.variant.tsx', v.descriptor({ args: { title: 'changed' } }));
  await untilValue(() => (captures.length ? true : undefined), 30000);
  await untilValue(() => (Reflect.get(f.renders, 'work').size === 0 ? true : undefined), 60000);
  await Bun.sleep(1500);
  assert.deepEqual(captures, [affected.id]);
  console.log('80-member overview, pan, warm promotion and explicit comparison passed.');
} finally {
  await page.close();
  await close();
}
