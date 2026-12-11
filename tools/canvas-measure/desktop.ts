import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { type LayoutDocument, layoutSchema } from '../../packages/construct-core/src/layout-contract';
import { chromium, type Page } from '../../packages/node_modules/.bun/node_modules/playwright-core';
import { chromiumPath } from '../../packages/scripts/chromium';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { type BrowserSample, installMeter, type MeasureConfig, type meterFromWindow } from './meter';
import { canvas, HOST, type Owner, SOCKET, WORKLOAD } from './owner';

const pool = '[data-testid="canvas-pool"]';
const frame = 'iframe[data-pool-slot]';
const budget = 24_000;
export const sidecar = WORKLOAD.replace(/\.ts$/, '.layout.json');
export const variation = path.join(path.dirname(WORKLOAD), 'input.view.tsx');
type PoolState = ReturnType<ReturnType<typeof meterFromWindow>['snapshot']>;

function state(page: Page): Promise<PoolState> {
  return page.evaluate('window.constructMeasure.snapshot()');
}
async function sample(page: Page): Promise<BrowserSample> {
  return page.evaluate('window.constructMeasure.read()');
}
function mark(page: Page, label: string) {
  return page.evaluate((l) => Reflect.get(window, 'constructMeasure').mark(l), label) as Promise<number>;
}
async function settle(page: Page, ids: string[]) {
  await page.waitForFunction(
    (members) => {
      const s = Reflect.get(window, 'constructMeasure')?.snapshot();
      if (!s?.capacity || s.gesture) return false;
      const active = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')).filter(
        (el) => members.includes(el.dataset.poolMember ?? '') && getComputedStyle(el).visibility === 'visible',
      );
      return active.length === Math.min(s.capacity, members.length);
    },
    ids,
    { timeout: budget },
  );
  return state(page);
}
function usage(pid: number) {
  try {
    const status = fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8');
    return {
      pssKiB: Number(/^Pss:\s+(\d+)/m.exec(status)?.[1]),
      rssKiB: Number(/^Rss:\s+(\d+)/m.exec(status)?.[1]),
    };
  } catch {
    return { pssKiB: null, rssKiB: null };
  }
}
export function stats(raw: number[]) {
  const sorted = raw.filter(Number.isFinite).sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] ?? null;
  return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

async function dragSidecar(page: Page, member: Owner['workload']['members'][number], original: LayoutDocument) {
  const before = await canvas(WORKLOAD);
  const handle = page.getByTestId(`layout-handle-${member.id}`);
  const box = await handle.boundingBox();
  assert(box, 'Layout handle must be visible');
  const x = box.x + 12;
  const y = box.y + box.height / 2;
  const response = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/__construct/v2/layout' && r.request().method() === 'POST',
    { timeout: 12_000 },
  );
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 36, y + 18, { steps: 6 });
  await page.mouse.up();
  const saved = await response;
  assert.equal(saved.status(), 200);
  await page.getByText('Layout saved', { exact: true }).waitFor({ timeout: 8000 });
  const bytes = fs.readFileSync(sidecar);
  const changed = layoutSchema.parse(JSON.parse(bytes.toString('utf8')));
  const start = original.positions.find((p) => canonicalJson(p.key) === canonicalJson(member.key));
  const current = changed.positions.find((p) => canonicalJson(p.key) === canonicalJson(member.key));
  assert(start && current && current.x > start.x && current.y > start.y);
  const receipt = {
    responseStatus: saved.status(),
    source: new URL(saved.url()).origin,
    before: before.layout.revision,
    after: hashBytes(bytes),
    start,
    current,
  };
  const restored = Bun.spawnSync([process.execPath, 'cli/main.ts', 'layout', WORKLOAD, '--edit', '--json'], {
    env: { ...process.env, CONSTRUCT_SOCKET: SOCKET },
    stdin: Buffer.from(
      JSON.stringify({
        semanticRevision: before.semanticRevision,
        layoutRevision: receipt.after,
        edits: [{ type: 'set-position', ...start }],
      }),
    ),
    timeout: 15_000,
  });
  assert.equal(restored.exitCode, 0, restored.stdout.toString());
  assert.equal(
    canonicalJson(layoutSchema.parse(JSON.parse(fs.readFileSync(sidecar, 'utf8')))),
    canonicalJson(original),
  );
  return { ...receipt, cliRestore: hashBytes(fs.readFileSync(sidecar)) };
}

export async function measureDesktop(owner: Owner, scratch: string, dir: string, config: MeasureConfig, run: number) {
  assert(
    Buffer.byteLength(path.join(scratch, 'playwright_chromiumdev_profile-XXXXXX', 'SingletonSocket')) < 104,
    'Use a shorter TMPDIR for Chromium',
  );
  const output = path.join(dir, 'raw.jsonl');
  const record = (kind: string, data: unknown) =>
    fs.appendFileSync(output, `${JSON.stringify({ kind, at: new Date().toISOString(), data })}\n`, { mode: 0o600 });
  const launch = { executablePath: chromiumPath(), headless: true, args: ['--window-size=1920,1080'] };
  record('chromium-launch', { ...launch, transport: 'Playwright pipe', viewport: null });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let page: Page | undefined;
  const hmr = fs.readFileSync(variation);
  let wroteHmr = false;
  try {
    browser = await chromium.launch(launch);
    const browserCDP = await browser.newBrowserCDPSession();
    const context = await browser.newContext({ viewport: null });
    await context.exposeBinding(
      '__constructMeasureArchive',
      ({ page: attached, frame: source }, raw: BrowserSample) => {
        if (source === attached.mainFrame() && raw.canvas && config.canvases.includes(raw.canvas))
          record('document-archive', raw);
      },
    );
    await context.addInitScript(installMeter, config);
    page = await context.newPage();
    page.setDefaultTimeout(12_000);
    const openPage = page;
    const cdp = await context.newCDPSession(page);
    record('browser', await browserCDP.send('Browser.getVersion'));
    let navs = 0;
    const lifecycle: unknown[] = [];
    page.on('pageerror', (error) => record('page-error', error.message.slice(0, 400)));
    page.on('framenavigated', (navigated) => {
      if (navigated === openPage.mainFrame()) record('host-navigation', navigated.url());
    });
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin === owner.active.origin && url.pathname.startsWith('/__construct/v2/frame/')) {
        navs++;
        record('frame-navigation', { path: url.pathname, number: navs });
      }
      if (url.origin === HOST && url.pathname === '/api/telemetry') {
        const events = request.postDataJSON()?.events as
          | { event: string; attrs?: Record<string, unknown> }[]
          | undefined;
        for (const event of events ?? [])
          if (event.event.startsWith('host.canvas_') || event.event === 'host.tier_degraded') lifecycle.push(event);
      }
    });
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (response.status() >= 400 || url.pathname === '/__construct/v2/layout')
        record('http', { path: url.pathname, status: response.status(), method: response.request().method() });
      if (url.origin === HOST && url.pathname === `/api/canvases/${encodeURIComponent(owner.workload.id)}`)
        void response
          .json()
          .then(({ canvas }) => {
            if (canvas)
              record('host-source', {
                status: canvas.status,
                session: canvas.sessionId,
                origin: canvas.origin,
                revision: canvas.indexRevision,
              });
          })
          .catch(() => undefined);
    });
    async function memory(label: string) {
      const { processInfo } = await browserCDP.send('SystemInfo.getProcessInfo');
      const processes = processInfo.map(({ type, id }) => ({ type, pid: id, ...usage(id) }));
      const sum = (field: 'pssKiB' | 'rssKiB') => processes.reduce((n, item) => n + (item[field] ?? 0), 0);
      record('memory', {
        label,
        pssKiB: sum('pssKiB'),
        rssKiB: sum('rssKiB'),
        unavailable: processes.filter((p) => p.pssKiB === null).length,
        processes,
        hostJs: await cdp.send('Runtime.getHeapUsage').catch(() => null),
      });
    }
    const groups = ['Queue A', 'Queue B', 'Scoped alternatives'].map((name) =>
      owner.workload.members.filter((m) => m.key[1] === name).map((m) => m.id),
    );
    const url = canvasUrl(HOST, { canvas: owner.workload.id });
    await memory('blank');
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: budget });
    assert.equal(response?.status(), 200);
    const csp = response?.headers()['content-security-policy'];
    assert(csp?.includes(`frame-src ${owner.active.origin};`));
    record('host-document', { url, csp, status: response?.status() });
    try {
      await settle(page, groups[0]!);
      record('cold', { settledMs: await mark(page, 'cold-settled'), state: await state(page) });
      record('cold-observer', await sample(page));
    } catch (error) {
      record('failed-sample', { operation: 'cold', budget, error: String(error), observer: await sample(page) });
    }
    await memory('initial-live');
    const firstInput = fs.readFileSync(sidecar);
    async function pan(delta: number, steps: number, label: string, during?: () => void) {
      const start = await mark(openPage, label);
      const documentTime = await openPage.evaluate(() => performance.timeOrigin);
      await openPage.mouse.move(24, 420);
      const started = await state(openPage);
      for (let i = 0; i < steps; i++) {
        const chunk = Math.round(((i + 1) * delta) / steps) - Math.round((i * delta) / steps);
        await openPage.mouse.wheel(0, chunk);
        if (i === 4 && during) during();
        await Bun.sleep(55);
      }
      await openPage.waitForFunction(
        (selector) => document.querySelector(selector)?.getAttribute('data-gesture') === 'false',
        pool,
      );
      const raw = await sample(openPage);
      const reopened = raw.timeOrigin !== documentTime;
      const gestures = raw.pans.filter((gesture) => reopened || gesture.start >= start);
      record('gesture', { label, start, documentTime, reopened, gestures, dropped: raw.dropped });
      return {
        started,
        documentTime: raw.timeOrigin,
        ended: gestures.at(-1)?.end,
        gaps: gestures.flatMap((g) => g.gaps),
        reopened,
      };
    }
    // Four independent reassignment cycles per browser, across three
    // fresh browser profiles and owner Vite caches.
    for (let cycle = 0; cycle < 4; cycle++) {
      const next = (cycle + 1) % 2;
      const delta = next === 1 ? 1287 : -1287;
      const hmrAt =
        cycle === 0
          ? () => {
              assert(fs.readFileSync(variation).equals(hmr));
              fs.writeFileSync(variation, `${hmr.toString('utf8')}\n// T12 run ${config.batch}\n`);
              wroteHmr = true;
              record('queued-hmr', { cycle, revision: hashBytes(fs.readFileSync(variation)) });
            }
          : undefined;
      const panResult = await pan(delta, 34, `pan-${cycle + 1}`, hmrAt);
      try {
        const after = await settle(page, groups[next]!);
        const settleClock = await page.evaluate(
          (label) => ({
            at: Number(Reflect.get(window, 'constructMeasure').mark(label)),
            origin: performance.timeOrigin,
          }),
          `settled-${cycle + 1}`,
        );
        const reopened = panResult.reopened || settleClock.origin !== panResult.documentTime;
        const gone = panResult.started.frames.filter(
          (f) => f.document && !after.frames.some((a) => a.document === f.document),
        );
        record('reassignment', {
          cycle,
          reopened,
          settleMs:
            reopened || panResult.ended == null || settleClock.at < panResult.ended
              ? null
              : settleClock.at - panResult.ended,
          gone,
          newReady: after.frames.filter((f) => f.phase === 'ready'),
          pan: { ...stats(panResult.gaps), over50: panResult.gaps.filter((g) => g > 50).length },
        });
      } catch (error) {
        record('failed-sample', {
          operation: 'reassignment',
          cycle,
          budget,
          error: String(error),
          state: await state(page),
        });
      }
      await memory(`cycle-${cycle + 1}`);
    }
    assert(fs.readFileSync(sidecar).equals(firstInput), 'Camera gestures must preserve the sidecar');
    await pan(-1700, 24, 'retire-all-unselected');
    try {
      await page.waitForFunction(
        (selector) => document.querySelector(selector)?.getAttribute('data-slot-count') === '0',
        pool,
      );
      await memory('empty-pool-after-evictions');
    } catch (error) {
      record('failed-sample', {
        operation: 'empty-pool-after-evictions',
        error: String(error),
        state: await state(page),
      });
    }
    await pan(1700, 24, 'restore-first-queue');
    await settle(page, groups[0]!);
    if (run === 1) {
      try {
        const first = owner.workload.members.find((m) => m.id === groups[0]![0])!;
        record(
          'layout-write',
          await dragSidecar(page, first, layoutSchema.parse(JSON.parse(firstInput.toString('utf8')))),
        );
      } catch (error) {
        record('failed-sample', { operation: 'layout-write', error: String(error) });
      }
    }

    // Observe actual bad-pan step-down under explicit main-thread load.
    // Raw normal-gesture samples above precede this fault injection.
    await mark(page, 'degradation-injection-start');
    const injection = await page.evaluate(() =>
      window.setInterval(() => {
        if (document.querySelector('[data-testid="canvas-pool"]')?.getAttribute('data-gesture') === 'true') {
          const end = performance.now() + 78;
          while (performance.now() < end) {}
        }
      }, 115),
    );
    const preDegrade = await state(page);
    try {
      await pan(8, 20, 'injected-pan-1');
      await pan(-8, 20, 'injected-pan-2');
    } finally {
      await page.evaluate((id) => clearInterval(id), injection);
    }
    const postDegrade = await state(page);
    record('degradation', { before: preDegrade.tier, after: postDegrade.tier, capacity: postDegrade.capacity });
    await memory('degraded-live');

    // Move to the real scoped alternatives and apply the existing controls.
    try {
      await pan(2574, 36, 'comparison-pan');
      const compare = owner.workload.members.find((m) => m.key[0] === 'comparison' && m.key[5] === 'base')!;
      await page.getByTestId(`layout-handle-${compare.id}`).click();
      await settle(page, groups[2]!);
      const painted = [];
      for (const id of groups[2]!) {
        const member = owner.workload.members.find((m) => m.id === id)!;
        if (!(await page.locator(`iframe[data-pool-member="${id}"][data-pool-phase="ready"]`).count())) continue;
        const label = await page
          .frameLocator(`iframe[data-pool-member="${id}"]`)
          .locator('label')
          .first()
          .textContent();
        painted.push({ title: member.title, label, graphId: member.graphId });
      }
      record('scoped-variants', painted);
      const menu = page.getByRole('dialog', { name: 'Story' });
      for (const [button, label] of [
        ['Fixture sync', /^slot-\d+ · huge$/],
        ['Device', 'iPad Pro 11"'],
      ] as const) {
        const at = await mark(page, `change-${button}`);
        await page.mouse.move(24, 420);
        await page.mouse.down();
        const oldNavs = navs;
        try {
          await page.mouse.move(40, 422, { steps: 5 });
          assert((await state(page)).gesture);
          // Programmatic button activation lets the real pointer stay
          // captured on the Canvas while a queued control changes.
          await page.getByRole('button', { name: button, exact: true }).evaluate((el) => (el as HTMLElement).click());
          await menu.getByRole('menuitem', { name: label, exact: true }).evaluate((el) => (el as HTMLElement).click());
          await Bun.sleep(350);
          record('swap-during-gesture', {
            button,
            gesture: (await state(page)).gesture,
            newNavigations: navs - oldNavs,
          });
        } finally {
          await page.mouse.up();
        }
        await menu.waitFor({ state: 'hidden' });
        await page.waitForFunction(
          ({ ids, check }) =>
            ids.some((id) => {
              const node = document.querySelector(`[data-canvas-member="${id}"]`);
              if (check === 'Fixture sync') return node?.getAttribute('data-fixture-sync-status') === 'applied';
              const iframe = document.querySelector<HTMLIFrameElement>(
                `iframe[data-pool-member="${id}"][data-pool-phase="ready"]`,
              );
              if (!iframe) return false;
              return JSON.parse(new URL(iframe.src).searchParams.get('boot') ?? '{}').device === 'ipadPro11';
            }),
          { ids: groups[2]!, check: button },
          { timeout: budget },
        );
        const settled = await settle(page, groups[2]!);
        record('swap', {
          button,
          label: String(label),
          elapsedMs: (await mark(page, `settled-${button}`)) - at,
          state: settled,
        });
      }
    } catch (error) {
      record('failed-sample', { operation: 'comparison-swaps', error: String(error), state: await state(page) });
    }
    // Move the live set completely out of the viewport. Refocus via
    // the normal route after retaining the pool's actual disposal events.
    await pan(3500, 24, 'retire-offscreen');
    await page.waitForFunction(
      (selector) => !document.querySelector(`${selector}[data-pool-phase="retiring"]`),
      frame,
      { timeout: budget },
    );
    await memory('after-offscreen-retirement');
    const raw = await sample(page);
    record('browser-observer', raw);
    const show = await page.evaluate(() => Reflect.get(window, 'constructMeasure').snapshot());
    record('final-pool', { navs, show, lifecycle });

    // Verify the existing same-origin telemetry ingestion once, using an
    // explicitly labelled Hawk run for the physical-device bootstrap.
    if (run === 1) {
      try {
        record('upload', await page.evaluate('window.constructMeasure.upload("hawk-chrome-probe")'));
      } catch (error) {
        record('failed-sample', { operation: 'upload', error: String(error) });
      }
    }

    const first = owner.workload.members[0]!;
    const focus = `${canvasUrl(HOST, { canvas: owner.workload.id, frame: first.id })}#focus`;
    await page.goto(focus, { waitUntil: 'domcontentloaded', timeout: budget });
    await settle(page, [first.id]);
    const input = page.frameLocator(`iframe[data-pool-member="${first.id}"]`).getByRole('searchbox');
    const started = performance.now();
    await input.fill('t12');
    record('input', { elapsedMs: performance.now() - started, reachedRenderer: (await input.inputValue()) === 't12' });

    if (run === 1) {
      const fault = owner.fault.members[0]!;
      const bad = canvasUrl(HOST, { canvas: owner.fault.id, frame: fault.id });
      await page.goto(bad, { waitUntil: 'domcontentloaded', timeout: budget });
      try {
        await page.getByTestId('frame-error-toast').waitFor({ timeout: budget });
        record('intentional-failure', {
          toast: await page.getByTestId('frame-error-toast').textContent(),
          observer: await sample(page),
        });
      } catch (error) {
        record('failed-sample', { operation: 'intentional-loader-timeout', budget, error: String(error) });
      }
    }
    await page.goto(HOST, { waitUntil: 'domcontentloaded' });
    await memory('post-disposal-host');
    record('observed-host-events', lifecycle);
  } catch (error) {
    record('failed-sample', { operation: 'desktop-run', error: String(error) });
    if (page)
      await sample(page).then(
        (raw) => record('failure-observer', raw),
        () => undefined,
      );
    throw error;
  } finally {
    if (wroteHmr) fs.writeFileSync(variation, hmr);
    await browser?.close().catch(() => undefined);
  }
}
