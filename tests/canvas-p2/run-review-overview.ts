// The `?review=` overview: static images only, and a gesture path outside React.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { createFetchHandler, EventHub } from '../../service/http';
import { ReviewRegistry } from '../../service/reviews';
import { SnapshotService } from '../../service/snapshots';
import { ReviewStore } from '../../service/store';
import { snapshotFile } from '../../shared/canvas';
import { tmpdir } from '../fixtures';

const STORIES = 150;
const REVIEW = 'plain-site';
const dir = tmpdir('review-overview-');
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
const events = new EventHub();
const store = new ReviewStore(path.join(dir, 'reviews.sqlite'));
const stories = Array.from({ length: STORIES }, (_, i) => {
  const board = Math.floor(i / 30);
  return {
    ...{ id: `board-${board}--story-${i}`, title: `Board ${board}`, name: `Story ${i}`, exported: `Story${i}` },
    ...{ file: `src/b${board}.stories.tsx`, tags: [], devices: [] },
  };
});
const registry = new ReviewRegistry(
  store,
  (e) => events.emit(e),
  async () => ({ version: 1, buildId: '1'.repeat(64), stories }),
);
const snapshots = new SnapshotService(path.join(dir, 'snapshots'), null, () => undefined);
let handler: (request: Request) => Promise<Response>;
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: (request) => handler(request) });
const origin = `http://127.0.0.1:${server.port}`;
handler = createFetchHandler({
  registry,
  snapshots,
  hostDir: path.resolve(import.meta.dir, '../../host/dist'),
  hostOrigin: origin,
  csrfToken: 'review-overview-token',
  events,
});
try {
  const file = path.join(dir, 'construct.jsonc');
  fs.writeFileSync(file, JSON.stringify({ id: REVIEW, title: 'Plain site', site: 'https://plain.example.test' }));
  await registry.register(file, 'agent:1000');
  const detail = registry.detail(REVIEW)!;
  assert.equal(detail.state, 'ok');
  // Every other snapshot exists; the rest are reported as unavailable.
  const blank = await browser.newPage({ viewport: { width: 64, height: 48 } });
  await blank.setContent('<body style="background:#48f">');
  const image = await blank.screenshot({ type: 'png' });
  await blank.close();
  const names = snapshots.request(detail, 'light', []).failed;
  assert.equal(names.length, STORIES * 2);
  names.forEach((name, i) => {
    if (i % 2) return;
    const target = snapshots.file(REVIEW, detail.buildId!, name)!;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Chromium sniffs image bytes, so one PNG serves every tier here.
    for (const tier of ['l', 'm', 's'] as const) fs.writeFileSync(snapshotFile(target, tier), image);
  });

  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
  page.on('pageerror', (e) => {
    throw e;
  });
  await page.addInitScript(() => {
    const stats = { commits: 0 };
    Reflect.set(window, 'stats', stats);
    Reflect.set(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberUnmount() {},
      onCommitFiberRoot() {
        stats.commits++;
      },
    });
  });
  await page.goto(`${origin}/?review=${REVIEW}`);
  await page.locator('[data-shot="ready"] img').first().waitFor({ timeout: 20000 });
  await page.locator('[data-shot="none"]').first().waitFor();
  const structure = () =>
    page.evaluate(() => ({
      iframes: document.querySelectorAll('iframe').length,
      endless: document
        .getAnimations()
        .filter((a) => !Number.isFinite(Number(a.effect?.getComputedTiming().endTime ?? 0))).length,
      frames: document.querySelectorAll('[data-frame]').length,
    }));
  const first = await structure();
  assert.equal(first.iframes, 0);
  assert.equal(first.endless, 0);
  assert(first.frames > 0 && first.frames < STORIES, `mounted ${first.frames} frames`);

  // A pan within the mounted margin commits nothing.
  await page.waitForTimeout(500);
  const transform = () => page.locator('[data-world]').evaluate((el) => (el as HTMLElement).style.transform);
  const before = await transform();
  await page.mouse.move(700, 960);
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    Reflect.get(window, 'stats').commits = 0;
  });
  for (let i = 0; i < 12; i++) await page.mouse.wheel(20, 0);
  const during = await page.evaluate(
    () =>
      new Promise<{ commits: number }>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve({ ...Reflect.get(window, 'stats') }))),
      ),
  );
  assert.notEqual(await transform(), before);
  assert.equal(during.commits, 0, 'panning rendered React');
  await page.waitForTimeout(600);
  assert.equal((await structure()).iframes, 0);

  // Far away frames are mounted when the camera gets there.
  await page.mouse.wheel(4000, 0);
  await page.waitForTimeout(600);
  await page.locator('[data-frame]').first().waitFor();
  await page.mouse.wheel(-4240, 0);
  await page.waitForTimeout(600);

  // Opening a frame runs the app.
  await page
    .locator('[data-shot="ready"]')
    .first()
    .dblclick({ position: { x: 20, y: 20 } });
  await page.locator('iframe').waitFor({ state: 'attached' });
  assert.equal(await page.locator('iframe').count(), 1);

  // An installed iOS Host: the layout viewport misses the height of the status bar, the screen does not.
  const phone = await browser.newPage({
    viewport: { width: 402, height: 812 },
    screen: { width: 402, height: 874 },
    hasTouch: true,
    isMobile: true,
  });
  await phone.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  const cdp = await phone.context().newCDPSession(phone);
  await phone.goto(`${origin}/?review=${REVIEW}`);
  const canvas = phone.locator('[data-review-canvas]');
  await canvas.waitFor();
  const bottom = () => canvas.evaluate((el) => el.getBoundingClientRect().bottom);
  assert.equal(await bottom(), 812);
  // The insets settle after load, without a resize of the window.
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 62, bottom: 34 } });
  await phone.waitForFunction(
    () => document.querySelector('[data-review-canvas]')?.getBoundingClientRect().bottom === 874,
  );
  await phone.setViewportSize({ width: 402, height: 874 });
  await phone.waitForFunction(() => document.documentElement.style.getPropertyValue('--screen-gap') === '0px');
  assert.equal(await bottom(), 874);

  console.log(JSON.stringify({ reviewOverview: 'pass', ...first }));
} finally {
  await browser.close();
  server.stop(true);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
