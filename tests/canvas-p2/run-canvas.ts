// T6 exercises the built Host document, direct serving-dev layout writer,
// and internal frozen-thumbnail cache against actual renderer documents.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest } from '../../cli/main';
import { bootFor } from '../../packages/construct-core/src/admission';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import type { RenderRequest } from '../../packages/construct-core/src/preview-contract';
import { deviceFor } from '../../packages/device-catalogue/src';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { CanvasRenders } from '../../service/canvas-renders';
import type { IssuedJob, JobRunner } from '../../service/canvas-verifier';
import { runCdpVerification } from '../../service/canvas-verifier';
import { formats, validateImage } from '../../service/render-images';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { devHarness, realCanvas, realSidecar, untilFile } from './dev-harness';
import { storedRender } from './render-fixture';

const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
let jobs = 0,
  frozenJobs = 0,
  afterResult: (() => void) | undefined,
  alternate: JobRunner | undefined;
let lastEnvironment: { locale: string; zone: string; density: unknown } | undefined;
async function runner(job: IssuedJob) {
  jobs++;
  if (alternate) return alternate(job);
  const { boot } = job.config;
  const context = await browser.newContext({
    viewport: { width: boot.viewport.width, height: boot.viewport.height },
    deviceScaleFactor: boot.viewport.dpr,
    locale: boot.locale,
    timezoneId: boot.timeZone,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  try {
    const response = await page.goto(job.url, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200);
    assert(response?.headers()['content-security-policy']?.includes(`frame-src ${job.config.origin}`));
    assert(!response?.headers()['content-security-policy']?.includes('https://*'));
    if (job.config.mode === 'preview') {
      await page.waitForFunction(
        () => !!Reflect.get(window, '__constructJobFrozen') || !!Reflect.get(window, '__constructJobResult'),
        undefined,
        { timeout: job.config.deadlineMs * 2 + 5000 },
      );
      const frozen = await page.evaluate(() => Reflect.get(window, '__constructJobFrozen'));
      if (frozen) {
        assert.equal(frozen.jobId, job.config.jobId);
        assert.equal(frozen.documentId, job.config.documentId);
        const renderer = page.frames().find((fr) => fr !== page.mainFrame() && fr.url().startsWith(job.config.origin));
        assert(renderer);
        const read = () =>
          renderer.evaluate(() => {
            const diag = Reflect.get(window, '__constructDiagnostics') as
              | (() => { globals?: { density?: unknown } })
              | undefined;
            return {
              date: Date.now(),
              performance: performance.now(),
              locale: Intl.DateTimeFormat().resolvedOptions().locale,
              zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              density: diag?.().globals?.density,
            };
          });
        const first = await read();
        await Bun.sleep(100);
        const second = await read();
        assert.equal(second.date, first.date, 'Capture clock holds after freeze ACK');
        assert.equal(second.performance, first.performance);
        lastEnvironment = { locale: first.locale, zone: first.zone, density: first.density };
        const bytes = await page.screenshot({
          type: 'png',
          clip: { x: 0, y: 0, width: boot.viewport.width, height: boot.viewport.height },
          scale: 'css',
        });
        job.output = {
          images: [validateImage(Buffer.from(bytes), formats[0], boot.viewport.width, boot.viewport.height)],
          message: '',
        };
        frozenJobs++;
        await page.evaluate((id) => Reflect.set(window, '__constructJobContinue', id), job.config.jobId);
      }
    }
    await page.waitForFunction(() => !!Reflect.get(window, '__constructJobResult'), undefined, {
      timeout: job.config.deadlineMs * 2 + 5000,
    });
    const result = await page.evaluate(() => Reflect.get(window, '__constructJobResult'));
    if (result.status === 'pass') {
      const renderer = page.frames().find((fr) => fr !== page.mainFrame() && fr.url().startsWith(job.config.origin));
      const trace = await renderer?.evaluate(() => {
        const diag = Reflect.get(window, '__constructDiagnostics') as (() => { trace: string[] }) | undefined;
        return diag?.().trace ?? [];
      });
      assert(trace?.includes('beforeAll-release-end'), 'Coordinated document ACK follows async release');
    }
    afterResult?.();
    return result;
  } finally {
    await context.close();
  }
}
const f = await devHarness({ browserHost: true, runner });
const hostContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
const page = await hostContext.newPage();
const pageErrors: string[] = [];
const recentEvents: string[] = [];
const observe = (value: string) => {
  recentEvents.push(value);
  if (recentEvents.length > 50) recentEvents.shift();
};
page.on('console', (message) => {
  if (message.type() === 'error' || message.type() === 'warning')
    observe(`${message.type()}: ${message.text().slice(0, 240)}`);
});
page.on('response', (response) => {
  const url = new URL(response.url());
  if (response.request().isNavigationRequest() || url.pathname.startsWith('/api/canvases'))
    observe(`${response.request().method()} ${response.status()} ${url.pathname}`);
});

page.on('pageerror', (error) => pageErrors.push(error.message));
try {
  const legacy = await page.goto(`${f.hostOrigin}/`, { waitUntil: 'domcontentloaded' });
  const legacyCsp = legacy?.headers()['content-security-policy'];
  assert(legacyCsp?.includes('frame-src https://*.columbus.stormbird.xyz'));
  assert(legacyCsp?.includes("connect-src 'self';"));
  assert.equal((await fetch(`${f.hostOrigin}/canvas.html`)).status, 404);
  const tree = f.tree();
  const previewPath = path.join(tree.root, '.storybook/preview.tsx');
  fs.writeFileSync(
    previewPath,
    fs
      .readFileSync(previewPath, 'utf8')
      .replace(
        "globalTypes: { theme: { toolbar: { items: ['light', 'dark'] } } },",
        "globalTypes: { theme: { toolbar: { items: ['light', 'dark'] } }, density: { toolbar: { items: ['comfortable','compact'] } } },",
      )
      .replace(
        'initialGlobals: { theme: environment.options.theme },',
        "initialGlobals: { theme: environment.options.theme, density:'comfortable' },",
      )
      .replace(
        "globals: { theme: 'light' | 'dark' }",
        "globals: { theme: 'light' | 'dark'; density: 'comfortable' | 'compact' }",
      ),
  );
  const storyPath = path.join(tree.root, 'example/task.stories.tsx');
  const story = fs.readFileSync(storyPath, 'utf8');
  fs.writeFileSync(
    storyPath,
    `${story}
export const BadCleanup = meta.story({
  ...scene({fixtureName:'base',fixtures:Base}),
  args:{title:'Bad cleanup'},
  beforeEach:()=>()=>new Promise<void>(()=>{}),
});
`,
  );
  fs.writeFileSync(
    path.join(tree.root, 'example/bad-cleanup.canvas.ts'),
    `import {canvas,section,frame} from '@construct/core/canvas';import {BadCleanup} from './task.stories';export default canvas({title:'Bad cleanup',sections:[section('Main',[frame('Bad cleanup',BadCleanup,{device:'iphone18Pro'})])]});`,
  );
  const worker = f.dev(tree, 'canvas-dev');
  const ready = await worker.ready();
  const canvasId = f.registry.list().find((c) => c.path === realCanvas)!.id;
  const canvas = () => f.registry.detail(canvasId)!;
  const member = () => canvas().members.find((m) => m.title === 'Review queue')!;
  const request = (patch: Record<string, string> = {}, locale = 'en-GB', timeZone = 'UTC'): RenderRequest => {
    const m = member();
    return {
      memberId: m.id,
      sourceRevision: m.sourceRevision,
      priority: 'visible',
      graphDigest: m.graphDigest,
      assignment: { ...m.assignment, globals: patch },
      boot: bootFor(m, { locale, timeZone }),
    };
  };
  const current = (result: Awaited<ReturnType<typeof storedRender>>) => {
    assert.equal(result.status, 'current', JSON.stringify(result));
    if (result.status !== 'current') throw new Error('No current thumbnail');
    return result;
  };
  await page.getByText('Example states', { exact: true }).waitFor({ timeout: 20000 });
  assert.equal(await page.locator('iframe').count(), 0, 'Legacy home never admits v2');
  const requestA = request({ density: 'comfortable' }),
    requestB = request({ density: 'compact' }),
    requestC = request({ density: 'compact' }, 'fr-FR', 'Europe/Paris');
  const a = current(await storedRender(f, canvasId, requestA));
  const b = current(await storedRender(f, canvasId, requestB));
  const c = current(await storedRender(f, canvasId, requestC));
  assert.equal(new Set([a.key, b.key, c.key]).size, 3);
  assert.equal(new Set([a.receipt.digest, b.receipt.digest, c.receipt.digest]).size, 3);
  assert.equal(b.receipt.assignment.globals.density, 'compact');
  assert.equal(c.receipt.boot.locale, 'fr-FR');
  assert.equal(c.receipt.boot.timeZone, 'Europe/Paris');
  assert.deepEqual(lastEnvironment, { locale: 'fr-FR', zone: 'Europe/Paris', density: 'compact' });
  const count = jobs;
  const cached = current(await storedRender(f, canvasId, requestA));
  assert.equal(cached.key, a.key);
  assert.equal(cached.image.base64, a.image.base64);
  assert.equal(jobs, count, 'Only a verified complete request can hit the actual cache');
  const unsupported = await storedRender(f, canvasId, { ...requestA, boot: { ...requestA.boot, unsupported: true } });
  assert.equal(unsupported.status, 'unavailable');
  assert.equal(
    (
      await storedRender(f, canvasId, {
        ...requestA,
        boot: { ...requestA.boot, viewport: { ...requestA.boot.viewport, dpr: 50 } },
      })
    ).status,
    'unavailable',
  );
  assert.equal(jobs, count);
  console.log(
    'T6 cache receipts',
    JSON.stringify(
      [a, b, c].map((v) => ({
        key: v.key,
        receipt: v.receipt.digest,
        image: hashBytes(Buffer.from(v.image.base64, 'base64')),
        locale: v.receipt.boot.locale,
        zone: v.receipt.boot.timeZone,
        globals: v.receipt.assignment.globals,
      })),
    ),
  );

  // Actual production CDP path captures only the frozen frame rectangle.
  const profile = path.join(f.scratch, 'preview-chrome');
  fs.mkdirSync(profile);
  const chrome = Bun.spawn(
    [
      chromiumPath(),
      '--headless',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`,
      ...chromiumArgs,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  try {
    await untilFile(path.join(profile, 'DevToolsActivePort'));
    const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    alternate = (job) => runCdpVerification(`http://127.0.0.1:${port}`, job);
    const d = current(await storedRender(f, canvasId, request({ density: 'compact' }, 'de-DE', 'Europe/Berlin')));
    assert.notEqual(d.key, c.key);
    console.log(
      'T6 actual CDP thumbnail',
      JSON.stringify({
        key: d.key,
        receipt: d.receipt.digest,
        image: hashBytes(Buffer.from(d.image.base64, 'base64')),
      }),
    );
  } finally {
    alternate = undefined;
    chrome.kill();
    await chrome.exited;
  }

  const bad = f.registry.detail(f.registry.list().find((c) => c.path === 'example/bad-cleanup.canvas.ts')!.id)!;
  const badMember = bad.members[0]!;
  const beforeBad = frozenJobs;
  const failed = await storedRender(f, bad.id, {
    memberId: badMember.id,
    priority: 'visible',
    graphDigest: badMember.graphDigest,
    sourceRevision: badMember.sourceRevision,
    assignment: badMember.assignment,
    boot: bootFor(badMember),
  });
  assert.equal(
    frozenJobs,
    beforeBad + 3,
    `All three operational attempts froze before cleanup failed: ${JSON.stringify(failed)}`,
  );
  assert.equal(failed.status, 'unavailable');
  assert(!('image' in failed), 'No thumbnail is published without a document ACK');

  // A completed screenshot/ACK becomes stale if the source changes before
  // the service verifies/publishes it.
  const original = fs.readFileSync(storyPath, 'utf8');
  afterResult = () => fs.appendFileSync(storyPath, '\n// changed during capture receipt\n');
  const staleResult = await storedRender(f, canvasId, request({ density: 'comfortable' }, 'it-IT', 'Europe/Rome'));
  afterResult = undefined;
  assert.equal(staleResult.status, 'superseded');
  fs.writeFileSync(storyPath, original);
  await f.registry.poll();

  // A failed thumbnail must settle even if a live slot later covers it.
  const phoneId = member().id;
  await page.route('**/renders', async (route) => {
    const results = f.renders.batch(canvasId, route.request().postDataJSON())!;
    await route.fulfill({
      json: results.map((r: { memberId: string }) =>
        r.memberId === phoneId ? { ...r, status: 'unavailable', tiers: [] } : r,
      ),
    });
  });
  const navigated = page.waitForResponse(
    (r) => r.request().isNavigationRequest() && new URL(r.url()).searchParams.get('canvas') === canvasId,
  );
  await page.getByText('Example states', { exact: true }).click();
  const canvasResponse = await navigated;
  const csp = canvasResponse.headers()['content-security-policy'] ?? '';
  assert(csp.includes(`frame-src ${ready.origin}`));
  assert(csp.includes(`connect-src 'self' ${ready.origin}`));
  assert(!csp.includes('https://*'));
  const root = page.getByTestId('construct-canvas-document'),
    surface = page.getByTestId('construct-canvas-surface');
  await root.waitFor();
  await surface.waitFor();
  assert.equal(await page.locator('[data-section-id]').count(), canvas().sections.length);
  const groupBase = canvas().members.find((m) => m.key[0] === 'comparison' && m.variant === null)!;
  assert.equal(
    await page.getByTestId(`canvas-member-${groupBase.id}`).getAttribute('data-comparison-group'),
    canonicalJson(groupBase.key.slice(0, -1)),
  );
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="construct-canvas-document"]')?.getAttribute('data-write-ready') === 'true',
  );
  await page.locator('[data-testid="canvas-thumbnail"][data-freshness="current"]').first().waitFor({ timeout: 60000 });
  // T7 adds the real pool; T6 still tests the independent thumbnail and
  // layout path, with the same exact source policy.
  for (const iframe of await page.locator('iframe[data-pool-slot]').all()) {
    const src = await iframe.getAttribute('src');
    if (src) assert.equal(new URL(src).origin, ready.origin);
  }
  const phone = page.getByTestId(`canvas-member-${phoneId}`);
  await phone.getByText('Preview unavailable', { exact: true }).waitFor();
  assert.equal(await phone.getByRole('progressbar').count(), 0);
  await page.unroute('**/renders');
  let writes = 0;
  const layoutTraffic: string[] = [];
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/__construct/v2/layout' && req.method() === 'POST') writes++;
  });
  page.on('response', (response) => {
    if (response.url().includes('/layout'))
      layoutTraffic.push(`${response.request().method()} ${response.status()} ${new URL(response.url()).pathname}`);
  });
  const sidecar = path.join(tree.root, realSidecar);
  assert(!fs.existsSync(sidecar));
  const handle = page.getByTestId(`layout-handle-${member().id}`);
  const layoutRequest = request({ density: 'compact' });
  const priorLayoutPreview = current(await storedRender(f, canvasId, layoutRequest));
  const zoom = Number(await surface.getAttribute('data-zoom'));
  assert(zoom > 0 && zoom !== 1);
  const box = (await handle.boundingBox())!;
  const x = box.x + 12,
    y = box.y + Math.max(3, box.height / 2);
  console.log(
    'T6 drag start',
    JSON.stringify({
      box,
      x,
      y,
      zoom,
      hit: await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 240), { x, y }),
      writable: await root.getAttribute('data-write-ready'),
    }),
  );
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 45, y + 30, { steps: 5 });
  assert.equal(writes, 0);
  assert(!fs.existsSync(sidecar));
  await page.mouse.up();
  await Bun.sleep(750);
  console.log(
    'T6 drag result',
    JSON.stringify({
      writes,
      layoutTraffic,
      notice: await page
        .getByTestId('canvas-notice')
        .textContent({ timeout: 1000 })
        .catch(() => null),
      errors: pageErrors,
    }),
  );
  await untilFile(sidecar, 15000);
  await page.getByText('Layout saved', { exact: true }).waitFor();
  const persisted = fs.readFileSync(sidecar, 'utf8');
  const position = JSON.parse(persisted).positions.find(
    (p: { key: unknown }) => canonicalJson(p.key) === canonicalJson(member().key),
  );
  assert(Math.abs(position.x - 45 / zoom) < 1.5, JSON.stringify({ position, zoom }));
  assert(Math.abs(position.y - 30 / zoom) < 1.5);
  assert.equal(writes, 1, 'One direct serving-dev write at drag end');
  const persistedRevision = hashBytes(persisted);
  await f.registry.poll();
  // The graph identity and previously verified full request still match
  // after a layout-only commit (the earlier source round trip advanced
  // graph revisions, so use the current exact capture).
  const currentRequest = request({ density: 'compact' });
  assert.equal(canonicalJson(currentRequest), canonicalJson(layoutRequest));
  const layoutCached = current(await storedRender(f, canvasId, currentRequest));
  assert.equal(layoutCached.key, priorLayoutPreview.key);
  assert.equal(layoutCached.receipt.documentId, priorLayoutPreview.receipt.documentId);
  await page.mouse.move(1180, 100);
  await page.mouse.wheel(20, 40);
  await Bun.sleep(250);
  assert.equal(fs.readFileSync(sidecar, 'utf8'), persisted);
  assert.equal(writes, 1);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (rev) =>
      document.querySelector('[data-testid="construct-canvas-document"]')?.getAttribute('data-layout-revision') === rev,
    persistedRevision,
  );

  // Competing direct writer wins while a Host drag still owns the old
  // revision. End the gesture; no blind last-write-wins retry.
  const previous = canvas();
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + 12, h.y + Math.max(3, h.height / 2));
  await page.mouse.down();
  await page.mouse.move(h.x + 40, h.y + 25, { steps: 3 });
  const cap = await f.capability(canvasId);
  const competing = await fetch(new URL('/__construct/v2/layout', cap.origin), {
    method: 'POST',
    headers: { origin: f.hostOrigin, authorization: `Bearer ${cap.capability}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'edit',
      canvasId,
      semanticRevision: previous.semanticRevision,
      layoutRevision: previous.layout.revision,
      edits: [{ type: 'set-position', key: member().key, x: 333, y: 222 }],
    }),
  });
  assert.equal(competing.status, 200, await competing.text());
  const winner = fs.readFileSync(sidecar, 'utf8');
  await f.registry.poll();
  await page.mouse.up();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="canvas-notice"]')?.textContent?.includes('conflict'),
    undefined,
    { timeout: 15000 },
  );
  assert.equal(fs.readFileSync(sidecar, 'utf8'), winner);

  console.log('T6 competing writer conflict confirmed');
  // Actual focus route and existing DeviceStage; reload keeps focus.
  await page.getByRole('button', { name: 'Focus selected frame' }).click();
  await page.getByTestId('device-frame').waitFor();
  assert.equal(new URL(page.url()).hash, '#focus');
  await page.reload();
  await page.getByTestId('device-frame').waitFor();
  await page.keyboard.press('Escape');
  await surface.waitFor();
  await page.goto(
    canvasUrl(f.hostOrigin, { canvas: canvasId, frame: member().id, device: 'ipadPro11', o: 'l', shell: 'native' }),
  );
  await page.getByTestId('device-frame').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('frame'), member().id);
  assert.equal(new URL(page.url()).hash, '');
  await page.keyboard.press('Escape');
  await surface.waitFor();

  console.log('T6 focus and page routing confirmed');
  fs.writeFileSync(sidecar, 'invalid raw sidecar\n');
  await f.registry.poll();
  await page.getByText(/Invalid layout/).waitFor();
  const beforeInvalid = writes;
  const invalidHandle = (await handle.boundingBox())!;
  await page.mouse.move(invalidHandle.x + 10, invalidHandle.y + 4);
  await page.mouse.down();
  await page.mouse.move(invalidHandle.x + 35, invalidHandle.y + 24);
  await page.mouse.up();
  await Bun.sleep(200);
  assert.equal(writes, beforeInvalid);
  assert.equal(fs.readFileSync(sidecar, 'utf8'), 'invalid raw sidecar\n');
  fs.writeFileSync(sidecar, winner);
  await f.registry.poll();

  // Isolate route revocation from sudden renderer process loss. The
  // reachable old document can finish its ordered release before CSP
  // replacement; T7 separately exercises failed/no-ACK retirement.
  assert.deepEqual(await f.retire(worker.lease()), { sessionId: previous.sessionId, unregistered: true });
  assert.equal(canvas().status, 'offline');
  console.log('T6 service lease retired');
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="construct-canvas-document"]')?.getAttribute('data-policy-origin') ===
      'none',
    undefined,
    { timeout: 20000 },
  );
  await worker.stop();
  assert.equal(await root.getAttribute('data-write-ready'), 'false');
  const offlineWrites = writes;
  await surface.waitFor();
  const offlineHandle = (await handle.boundingBox())!;
  await page.mouse.move(offlineHandle.x + 10, offlineHandle.y + 4);
  await page.mouse.down();
  await page.mouse.move(offlineHandle.x + 40, offlineHandle.y + 20);
  await page.mouse.up();
  await Bun.sleep(200);
  assert.equal(writes, offlineWrites);
  await page
    .getByTestId('canvas-notice')
    .filter({ hasText: /Dev server is not running.*construct dev/ })
    .waitFor();
  assert.equal(await surface.getByRole('progressbar').count(), 0);
  await page.getByRole('button', { name: 'Choose source' }).click();
  await page
    .locator('[data-idx]')
    .filter({ hasText: 'Example states' })
    .getByText('Offline', { exact: true })
    .waitFor();
  await page.keyboard.press('Escape');

  // Use the declared devices, independent of the preceding page-mode override.
  await page.evaluate((id) => localStorage.removeItem(`construct-device-choices:${id}`), canvasId);
  await page.route('**/renders', async (route) => {
    await route.fulfill({
      json: f.renders
        .batch(canvasId, route.request().postDataJSON())!
        .map((r: object) => ({ ...r, status: 'unavailable', tiers: [] })),
    });
  });
  await page.reload();
  await surface.waitFor();
  for (const deltaY of [0, -65, 95]) {
    const prior = await surface.getAttribute('data-zoom');
    if (deltaY) {
      await surface.dispatchEvent('wheel', { ctrlKey: true, deltaY, clientX: 240, clientY: 240 });
      await page.waitForFunction((z) => document.querySelector('[data-zoom]')?.getAttribute('data-zoom') !== z, prior);
    }
    const scale = Number(await surface.getAttribute('data-zoom'));
    for (const m of canvas().members.filter((m) => m.key[0] !== 'comparison')) {
      const screen = page.getByTestId(`canvas-member-${m.id}`).locator('[data-canvas-screen]');
      const label = screen.getByTestId('preview-label');
      assert.equal(await label.textContent(), 'Offline');
      const metrics = await label.evaluate((el) => {
        const frame = el.closest('[data-canvas-screen]')!;
        const box = frame.getBoundingClientRect(),
          text = el.getBoundingClientRect();
        return {
          radius: parseFloat(getComputedStyle(frame).borderTopLeftRadius),
          width: box.width,
          font: parseFloat(getComputedStyle(el).fontSize),
          bottom: box.bottom - text.bottom,
          inside:
            text.left >= box.left && text.right <= box.right && text.top >= box.top && el.scrollWidth <= el.clientWidth,
          uniform:
            getComputedStyle(frame).backgroundColor ===
            getComputedStyle(el.parentElement!.parentElement!).backgroundColor,
        };
      });
      const device = deviceFor(m.device);
      assert.equal(metrics.radius, device.cornerRadius);
      assert(Math.abs(metrics.width - device.width * scale) < 1);
      assert(
        metrics.inside && metrics.bottom >= device.cornerRadius * scale && metrics.uniform,
        JSON.stringify(metrics),
      );
      assert(metrics.font * scale >= 12);
    }
  }
  assert.equal(await surface.getByRole('progressbar').count(), 0);
  const off = await fetch(canvasUrl(f.hostOrigin, { canvas: canvasId }));
  assert(off.headers.get('content-security-policy')?.includes("frame-src 'none'"));
  assert(!off.headers.get('content-security-policy')?.includes(ready.origin));
  assert.equal((await fetch(`${f.hostOrigin}/`)).headers.get('content-security-policy'), legacyCsp);
  const offlineRequest = request({ density: 'compact' });
  const reopened = new CanvasRenders(path.join(f.scratch, 'previews.sqlite'), f.registry, f.verifier, () => {});
  try {
    const offline = reopened.batch(canvasId, [offlineRequest])![0]!;
    assert.equal(offline.status, 'stale', 'Persistent last-good cache is explicitly stale while offline');
  } finally {
    await reopened.close();
  }
  assert.equal(fs.readFileSync(sidecar, 'utf8'), winner);
  // One tab receives the invalidation live. A second misses it while its event stream is down.
  const home = await hostContext.newPage();
  const listed = home.getByText('Example states', { exact: true });
  await home.goto(f.hostOrigin, { waitUntil: 'domcontentloaded' });
  await listed.waitFor();
  const missed = await hostContext.newPage();
  const reconnect = Promise.withResolvers<void>();
  let attempts = 0;
  await missed.route('**/api/events', async (route) => {
    if (++attempts === 1) return route.abort();
    await reconnect.promise;
    await route.continue();
  });
  try {
    await missed.goto(canvasUrl(f.hostOrigin, { canvas: canvasId }), { waitUntil: 'domcontentloaded' });
    await missed.getByTestId('construct-canvas-surface').waitFor();
    // A late invalidation is only a hint. A record present under the id must stay selected.
    const revalidated = page.waitForResponse(
      (response) => decodeURIComponent(new URL(response.url()).pathname) === `/api/canvases/${canvasId}`,
    );
    f.events.emit({ type: 'canvas-removed', id: canvasId });
    assert.equal((await revalidated).status(), 200);
    await surface.waitFor();
    const target = { op: 'canvas-remove', id: canvasId };
    const plan = (await agentRequest(f.sockPath, { ...target, dryRun: true })) as {
      revision: string;
      eligible: boolean;
    };
    assert(plan.eligible);
    assert.deepEqual(await agentRequest(f.sockPath, { ...target, confirm: true, revision: plan.revision }), {
      id: canvasId,
      outcome: 'removed',
    });
    await surface.waitFor({ state: 'detached' });
    await listed.waitFor({ state: 'detached' });
    assert.equal(await missed.getByTestId('construct-canvas-surface').count(), 1);
    reconnect.resolve();
    for (const tab of [page, missed]) {
      await tab.getByTestId('construct-canvas-surface').waitFor({ state: 'detached' });
      await tab.getByText('Canvas unavailable', { exact: true }).first().waitFor();
      assert.equal(await tab.getByTestId('canvas-thumbnail').count(), 0);
      assert.equal(await tab.locator('iframe').count(), 0);
    }
    assert(attempts > 1);
    assert.equal((await storedRender(f, canvasId, offlineRequest)).status, 'unavailable');
    assert.equal(fs.readFileSync(sidecar, 'utf8'), winner);
  } finally {
    reconnect.resolve();
    await missed.close();
    await home.close();
  }
  assert(!pageErrors.length, pageErrors.join('\n'));
  console.log(
    'T6 actual Host layout receipts',
    JSON.stringify({
      zoom,
      persisted: persistedRevision,
      competing: hashBytes(winner),
      writes,
      offlinePolicy: true,
      frozenJobs,
    }),
  );
  console.log(
    'T6 Canvas document, full-digest cache, actual freeze/async cleanup, direct drag/conflict/read-only and routing passed.',
  );
} catch (error) {
  console.error(
    'T6 Host failure',
    JSON.stringify({
      error: String(error),
      registry: f.registry.list().map((c) => ({ title: c.title, status: c.status })),
      recentEvents,
      pageErrors,
      url: page.url(),
      body: await page
        .locator('body')
        .textContent({ timeout: 1000 })
        .catch(() => '<unavailable>'),
      pool: await page
        .locator('[data-testid="canvas-pool"]')
        .evaluate((el) => ({
          count: el.getAttribute('data-slot-count'),
          slots: [...el.querySelectorAll('iframe')].map((frame) => ({
            member: frame.dataset.poolMember,
            phase: frame.dataset.poolPhase,
            generation: frame.dataset.generation,
          })),
        }))
        .catch(() => null),
    }),
  );
  throw error;
} finally {
  await hostContext.close();
  await f.dispose();
  await browser.close();
}
