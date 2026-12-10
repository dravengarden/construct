import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { type Browser, type CDPSession, chromium, type Page } from 'playwright';
import type { FramePool, TileRequest } from '../src/construct/pool';
import type {} from '../src/pool-entry';
import { browserContext, chromiumArgs, chromiumPath } from './chromium.ts';
import { startRenderer } from './local-servers.ts';

declare global {
  interface Window {
    __measurePool?: FramePool;
    __measureBusy?: boolean;
  }
}
const budgets = [2, 3, 6] as const;
const samples = 3;
const MB = 1024 * 1024;
const rounded = (n: number) => Math.round(n * 10) / 10;
const renderer = await startRenderer();
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });

async function memory(browser: Browser, cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await cdp.send('Memory.getDOMCounters');
  const system = await browser.newBrowserCDPSession();
  try {
    const processInfo = (await system.send('SystemInfo.getProcessInfo')).processInfo;
    const pss = processInfo.map((p) => {
      try {
        const data = readFileSync(`/proc/${p.id}/smaps_rollup`, 'utf8');
        const kb = Number(/^Pss:\s+(\d+) kB/m.exec(data)?.[1]);
        return Number.isFinite(kb) ? kb / 1024 : null;
      } catch {
        return null;
      }
    });
    return {
      usedJSHeapMiB: rounded(heap.usedSize / MB),
      totalJSHeapMiB: rounded(heap.totalSize / MB),
      ...dom,
      chromiumProcessPssMiB: pss.every((v) => v !== null)
        ? rounded(pss.reduce<number>((a, v) => a + (v ?? 0), 0))
        : null,
      chromiumProcesses: processInfo.length,
    };
  } finally {
    await system.detach();
  }
}

async function pan(page: Page, duration = 1500) {
  return page.evaluate(
    (duration) =>
      new Promise<{ p95Ms: number; longFrames: number; samples: number; maxMs: number; degrade: boolean }>(
        (resolve) => {
          const root = document.querySelector<HTMLElement>('#pool')!;
          const gaps: number[] = [];
          let prev = performance.now();
          const start = prev;
          function tick(now: number) {
            gaps.push(now - prev);
            prev = now;
            root.style.transform = `translate3d(${Math.sin((now - start) / 90) * 14}px, 0, 0)`;
            if (now - start < duration || (window.__measureBusy && now - start < 10000)) requestAnimationFrame(tick);
            else {
              root.style.transform = '';
              const sorted = gaps.toSorted((a, b) => a - b);
              const p95 = sorted[Math.floor(sorted.length * 0.95)]!;
              const longFrames = sorted.filter((g) => g > 50).length;
              resolve({
                p95Ms: p95,
                longFrames,
                samples: gaps.length,
                maxMs: sorted.at(-1)!,
                degrade: p95 > 34 || longFrames >= 4,
              });
            }
          }
          requestAnimationFrame(tick);
        },
      ),
    duration,
  );
}

type Inspection = ReturnType<FramePool['inspect']>;
function assertLive(info: Inspection, budget: number) {
  assert.equal(info.slots.length, budget);
  assert.equal(info.tiles.filter((t) => t.status === 'live').length, budget, JSON.stringify(info));
  assert(
    info.slots.every((slot) => slot.diagnostics?.wrappers === 1),
    'Exactly one provider per live document',
  );
}
async function show(page: Page, requests: TileRequest[]) {
  const start = performance.now();
  const info = await page.evaluate(async (requests) => {
    window.__measureBusy = true;
    try {
      return await window.__measurePool!.show(requests);
    } finally {
      window.__measureBusy = false;
    }
  }, requests);
  return { elapsedMs: rounded(performance.now() - start), info };
}

async function measureTier(budget: (typeof budgets)[number], parallelism: number = budget) {
  const context = await browser.newContext({ ...browserContext, viewport: { width: 1280, height: 1300 } });
  const page = await context.newPage();
  try {
    await page.goto(renderer.url);
    await page.waitForFunction(() => !!window.__s1Pool);
    await page.evaluate(
      ({ budget, parallelism }) => {
        window.__measurePool = window.__s1Pool!.pool(budget, parallelism);
      },
      { budget, parallelism },
    );
    const cdp = await context.newCDPSession(page);
    const baseline = await memory(browser, cdp);
    const requests: TileRequest[] = Array.from({ length: budget }, (_, i) => ({ id: `tile-${i}`, story: 'ManyFiles' }));
    const cold = await show(page, requests);
    assertLive(cold.info, budget);
    const liveMemory = await memory(browser, cdp);
    const stablePans = [await pan(page), await pan(page)];
    // Static thumbnails are actual screenshots of the previous live frames,
    // not a fabricated DOM preview. Their decoding is outside the live budget.
    for (const request of requests) {
      const png = await page.locator(`iframe[data-frame="${request.id}"]`).screenshot();
      await page.evaluate(({ id, src }) => window.__measurePool!.setThumbnail(id, src), {
        id: request.id,
        src: `data:image/png;base64,${png.toString('base64')}`,
      });
    }
    const swaps = [];
    for (let cycle = 0; cycle < samples; cycle++) {
      const next: TileRequest[] = requests.map((r) => ({
        id: r.id,
        story: cycle % 2 === 0 ? 'Overview' : 'ManyFiles',
        ...(cycle === 2 ? { fixture: 'large' as const } : {}),
        args: { title: `Cycle ${cycle}` },
      }));
      const [pacing, swap] = await Promise.all([pan(page), show(page, next)]);
      assertLive(swap.info, budget);
      assert(
        swap.info.slots.every((slot) => slot.generation === 1),
        'Warm swap should keep the same document',
      );
      assert(
        swap.info.slots.every(
          (slot) => slot.cleanup?.disposed && slot.cleanup.wrappers === 0 && slot.cleanup.busy.length === 0,
        ),
      );
      swaps.push({
        settleMs: swap.elapsedMs,
        pacing,
        slots: swap.info.slots.map((slot) => ({
          generation: slot.generation,
          acquired: slot.audit?.acquired,
          released: slot.audit?.released,
        })),
      });
    }
    const afterReuse = await memory(browser, cdp);
    // Replace one visible tile with a new tile and keep its real thumbnail.
    const evicted = requests[budget - 1]!;
    const evictRequests = requests
      .slice(0, budget - 1)
      .map((r) => ({ ...r, story: 'Overview' as const, fixture: 'large' as const, args: { title: 'Cycle 2' } }));
    const eviction = await show(page, [...evictRequests, { id: 'new', story: 'Overview' }, evicted]);
    assertLive(eviction.info, budget);
    const thumbnail = eviction.info.tiles.find((tile) => tile.id === evicted.id);
    assert.deepEqual(thumbnail, { id: evicted.id, status: 'thumbnail', hasSnapshot: true });
    assert(eviction.info.slots.every((slot) => slot.generation === 1));
    const receipts = await page.evaluate(() => window.__measurePool!.dispose());
    assert(
      receipts.every(
        (r) =>
          r.diagnostics?.disposed &&
          r.diagnostics.wrappers === 0 &&
          r.diagnostics.busy.length === 0 &&
          r.audit?.acquired === r.audit?.released,
      ),
      'All acquired fixture scopes released on final removal',
    );
    assert.equal(await page.locator('iframe').count(), 0);
    const afterDispose = await memory(browser, cdp);
    return {
      budget,
      parallelism,
      coldSettleMs: cold.elapsedMs,
      stablePans,
      swaps,
      evictionSettleMs: eviction.elapsedMs,
      thumbnail,
      memory: { baseline, live: liveMemory, afterReuse, afterDispose },
      finalScopes: receipts.map((r) => ({ acquired: r.audit?.acquired, released: r.audit?.released })),
    };
  } finally {
    await context.close();
  }
}

try {
  // Complete optimization and module transforms before timing documents.
  const warmup = await browser.newContext(browserContext);
  const warmPage = await warmup.newPage();
  await warmPage.goto(`${renderer.url}/frame.html?mode=canvas`);
  await warmPage.waitForFunction(() => !!window.__s1Frame);
  await warmPage.evaluate(async () => {
    await window.__s1Frame!.mount({ story: 'Overview' });
    await window.__s1Frame!.shutdown();
  });
  await warmup.close();
  const tiers = [];
  for (const [budget, parallelism] of [...budgets.map((b) => [b, b] as const), [6, 2] as const]) {
    const tier = await measureTier(budget, parallelism);
    tiers.push(tier);
    console.log(
      JSON.stringify({
        budget,
        parallelism,
        cold: tier.coldSettleMs,
        swap: tier.swaps.map((s) => s.settleMs),
        pans: tier.stablePans,
        swapPans: tier.swaps.map((s) => s.pacing),
        memory: tier.memory,
        scopes: tier.finalScopes,
      }),
    );
  }
  const context = await browser.newContext({ ...browserContext, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(renderer.url);
  await page.waitForFunction(() => !!window.__s1Pool);
  const variants = await page.evaluate(async () => {
    const pool = window.__s1Pool!.pool(3);
    const request = { story: 'SeededPatch' as const };
    const info = await pool.show([
      { id: 'base', ...request },
      { id: 'amber', variant: 'amber', ...request },
      { id: 'blue', variant: 'blue', ...request },
    ]);
    const views = [...document.querySelectorAll('iframe')].map((frame) => ({
      id: frame.dataset.frame,
      variant: frame.contentDocument?.querySelector('[data-review-commit-patch]')?.getAttribute('data-variant'),
    }));
    await pool.dispose();
    return { discovered: window.__s1Pool!.variants.toSorted(), info, views };
  });
  assert.deepEqual(variants.discovered, ['amber', 'blue', 'broken', 'missing']);
  assert.deepEqual(variants.views, [
    { id: 'base', variant: null },
    { id: 'amber', variant: 'amber' },
    { id: 'blue', variant: 'blue' },
  ]);
  const localIds = renderer.moduleIds().filter((id) => !id.includes('/node_modules/') && !id.startsWith('\0'));
  const graph = {
    base: localIds.filter((id) => !id.includes('s1variant=')).length,
    amber: localIds.filter((id) => id.endsWith('s1variant=amber')).length,
    blue: localIds.filter((id) => id.endsWith('s1variant=blue')).length,
    patchIds: localIds
      .filter((id) => id.includes('CommitPatch.view.tsx') || /\/(?:amber|blue)\.variant\.tsx\?/.test(id))
      .map((id) => id.replace(process.cwd(), '.')),
  };
  await context.close();

  const report = {
    environment: {
      chromium: browser.version(),
      path: chromiumPath(),
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      ramGiB: Math.round(totalmem() / 1024 ** 3),
      viewport: [1280, 1300],
      headless: true,
      launchArgs: chromiumArgs,
    },
    methodology:
      'Fresh browser context per tier, one warmed Vite dev server; 80-file commit scene, 390x600 iframes, two 1500ms rAF pan samples and three warm replacements under pan (at least 1500ms and until replacement settles). Compare concurrent admission with six live documents and two concurrent admissions. Heap after explicit GC is renderer-wide; PSS sums isolated Chromium process tree; no physical devices or production Host blur.',
    tiers,
    variantGraph: graph,
    discoveredVariants: variants.discovered,
    renderedVariants: variants.views,
  };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/pool-measurements.json', `${JSON.stringify(report, null, 2)}\n`);
} finally {
  await browser.close();
  await renderer.close();
}
