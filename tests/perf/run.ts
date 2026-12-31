// The built Host in a real browser: slow work, a pan, a slow tap and a story
// load must come out of `construct perf` with their cause.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { type PerfSection, perfReport } from '../../cli/perf';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { createFetchHandler, EventHub } from '../../service/http';
import { ReviewRegistry } from '../../service/reviews';
import { SnapshotService } from '../../service/snapshots';
import { StallSources } from '../../service/stall-sources';
import { ReviewStore } from '../../service/store';
import { Telemetry } from '../../service/telemetry';
import { tmpdir } from '../fixtures';

const SITE = 'https://plain.example.test';
const dir = tmpdir('construct-perf-');
const events = new EventHub();
const telemetry = new Telemetry(path.join(dir, 'telemetry'));
const stories = Array.from({ length: 24 }, (_, i) => ({
  ...{ id: `board--story-${i}`, title: 'Board', name: `Story ${i}`, exported: `Story${i}` },
  ...{ file: 'src/board.stories.tsx', tags: [], devices: [] },
}));
const registry = new ReviewRegistry(
  new ReviewStore(path.join(dir, 'reviews.sqlite')),
  (e) => events.emit(e),
  async () => ({ version: 1, buildId: '1'.repeat(64), stories }),
);
let handler: (req: Request) => Promise<Response>;
const server = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: (req) => handler(req) });
const origin = `http://127.0.0.1:${server.port}`;
handler = createFetchHandler({
  registry,
  telemetry,
  snapshots: new SnapshotService(path.join(dir, 'snapshots'), null, () => undefined),
  hostDir: path.resolve(import.meta.dir, '../../host/dist'),
  hostOrigin: origin,
  csrfToken: 'perf-token',
  events,
});
const file = path.join(dir, 'construct.jsonc');
fs.writeFileSync(file, JSON.stringify({ id: 'demo', title: 'Demo', site: SITE }));
await registry.register(file, 'agent:1000');

const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
try {
  const visit = async (automated: boolean) => {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const page = await context.newPage();
    if (!automated) await page.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => false }));
    await page.route(`${SITE}/**`, (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: '<p>Story</p><script>const t=Date.now();while(Date.now()-t<120);</script>',
      }),
    );
    await page.goto(`${origin}/?review=demo`);
    await page.locator('[data-frame]').first().waitFor();
    return { context, page };
  };
  const { context, page } = await visit(false);

  // A pan in which the page is blocked twice.
  await page.mouse.move(600, 700);
  for (let i = 0; i < 40; i++) {
    await page.mouse.wheel(12, 0);
    if (i % 20 === 10)
      await page.evaluate(() => {
        const t = performance.now();
        while (performance.now() - t < 150);
      });
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(400);

  // A tap whose handler is slow.
  await page.evaluate(() =>
    addEventListener(
      'click',
      function slowTap() {
        const t = performance.now();
        while (performance.now() - t < 230);
      },
      { once: true, capture: true },
    ),
  );
  const frame = page.locator('[data-frame]').first();
  await frame.click();
  await page.waitForTimeout(1200);
  await frame.dblclick();
  await page.locator('iframe').waitFor();
  await page.waitForTimeout(1500);
  await page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
  await page.waitForTimeout(500);
  await context.close();

  // The same page under automation stays out of the report.
  const robot = await visit(true);
  // A drag of which a busy page saw only the start and the end still moves the canvas.
  const [before, after] = await robot.page.evaluate(async () => {
    const surface = document.querySelector<HTMLElement>('[data-review-canvas]')!;
    const top = () => document.querySelector('[data-frame]')!.getBoundingClientRect().top;
    surface.setPointerCapture = () => {}; // refuses the id of a synthetic pointer
    const from = top();
    for (const [type, clientY] of [
      ['pointerdown', 700],
      ['pointerup', 640],
    ] as const)
      surface.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerId: 9, pointerType: 'touch', clientX: 600, clientY }),
      );
    await new Promise((done) => setTimeout(done, 300));
    return [from, top()];
  });
  assert.equal(Math.round(after! - before!), -60);
  await robot.page.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
  await robot.page.waitForTimeout(300);
  await robot.context.close();
} finally {
  await browser.close();
}
telemetry.stop();
server.stop(true);

const report = perfReport(path.join(dir, 'telemetry'), '1h');
const rows = (name: string) => {
  const s = report.find((x) => x.name === name) as PerfSection;
  assert(s.complete, `${name}: ${s.reasons}`);
  return s.rows.map((r) => Object.fromEntries(s.columns.map((c, i) => [c, r[i]])));
};
const show = (name: string) => JSON.stringify(rows(name), null, 1);

const pan = rows('smoothness').find((r) => r.gesture === 'pan' && r.view === 'overview');
assert(pan && Number(pan.worst_ms) >= 100 && Number(pan.hitch_pct) > 2, show('smoothness'));
const stalls = rows('stalls');
assert(stalls.every((r) => r.engine === 'blink' && r.form === 'desktop'));
assert(
  stalls.some((r) => r.during === 'gesture'),
  show('stalls'),
);
const tap = rows('interactions').find((r) => Number(r.worst_ms) >= 230);
assert(tap && tap.part === 'frame' && Number(tap.handler_ms) > Number(tap.input_ms), show('interactions'));
assert(
  rows('loads').some((r) => r.event === 'perf.frame_load' && r.mode === 'focus' && r.n === 1),
  show('loads'),
);
const builds = rows('builds');
assert(builds.length === 1 && Number(builds[0]!.stall_ms_per_min) > 0, show('builds'));
assert.equal(Number(builds[0]!.slow_interactions), 1);

// A position in the real build is named by file and line.
const assets = path.resolve(import.meta.dir, '../../host/dist/assets');
const read = (f: string) => fs.readFileSync(path.join(assets, f), 'utf8');
const script = fs.readdirSync(assets).find((f) => f.endsWith('.js') && read(f).includes('construct-boards-open'))!;
const position = read(script).indexOf('construct-boards-open');
assert(position > 0);
const named = new StallSources(path.dirname(assets)).name({
  ...{ level: 'info', source: 'host', event: 'perf.stall' },
  attrs: { script_src: `/assets/${script}`, script_pos: position },
});
assert.match(String(named.attrs?.script_at), /src\/App\.tsx:\d+$/);
fs.rmSync(dir, { recursive: true, force: true });
console.log('perf: ok');
