import assert from 'node:assert/strict';
import { canvasUrl } from '../../shared/canvasNavigation';
import { browserHarness } from './browser-harness';
import { realCanvas, realSidecar } from './dev-harness';
import { installVariants } from './variant-fixture';

const { f, browser, close } = await browserHarness();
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
  await f.dev(tree, 'overview-dev').ready();
  const canvas = f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  assert.equal(canvas.members.length, 80);
  const group = canvas.members.filter((m) => m.key[0] === 'comparison');
  assert.equal(group.length, 8);
  await page.route('**/preview', (route) => route.fulfill({ json: { status: 'unavailable', message: 'No image' } }));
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
  const before = await pool.evaluate((el) => el.style.transform);
  await page.mouse.move(20, 730);
  await page.evaluate(() => {
    const stats = Reflect.get(window, 'stats');
    if (!stats.commits) throw Error('Missing React commit probe');
    window.addEventListener(
      'pointerdown',
      () => {
        stats.reads = stats.commits = stats.writes = 0;
      },
      { capture: true, once: true },
    );
  });
  await page.mouse.down();
  await page.mouse.move(60, 750, { steps: 6 });
  const pan = await page.evaluate(() => ({
    ...Reflect.get(window, 'stats'),
    transform: document.querySelector<HTMLElement>('[data-testid="canvas-pool"]')!.style.transform,
  }));
  assert.notEqual(pan.transform, before);
  assert.deepEqual(pan, { commits: 0, reads: 0, writes: 0, transform: pan.transform });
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
  console.log('80-member overview, pan, warm promotion and explicit comparison passed.');
} finally {
  await page.close();
  await close();
}
