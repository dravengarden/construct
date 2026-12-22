// End-to-end Avalonia WebAssembly conformance test:
// Real pinned .NET 10 + wasm-tools, real Construct.Avalonia SDK, real owner
// construct dev (pure-C# skipping Vite + mixed TS+C#), real CanvasRegistry,
// real CanvasVerifier + CanvasPreviewCache (policy v2, crisp 1x up to 1920px),
// real Host bundle in headless Chromium (0 live WASM in overview, Focus live
// interactive WASM + force-cache blobs + immediate disposeDocument on leave,
// desktop-only controls, mid-mount dispose, warm <=10s rebuild, MSBuild
// containment escape refusal, layout watcher & 409 staleness, zero orphan dotnet).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  buildDotnetEnv,
  evaluateAvaloniaProject,
  ProcessTracker,
  probeDotnetToolchain,
  resolveNugetPackagesDir,
} from '../../cli/canvas/avalonia';
import { startOwnerDev } from '../../cli/canvas/dev';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { Worktree } from '../../cli/canvas/worktree';
import { verifiedReceiptIdentity } from '../../packages/construct-core/src/canvas-bridge';
import { isAvaloniaPublicCanvas } from '../../packages/construct-core/src/registry-contract';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { admissionFor, type IssuedJob } from '../../service/canvas-verifier';
import { canvasUrl } from '../../shared/canvasNavigation';
import { devHarness, formatRoot, ownerCli, realTree, untilValue } from './dev-harness';

function copyConformanceAvalonia(destDir: string) {
  const srcDir = path.join(formatRoot, 'conformance/avalonia');
  fs.cpSync(srcDir, destDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== 'bin' && base !== 'obj';
    },
  });
}

function pngDimensions(base64: string): { width: number; height: number; bytes: number } {
  const buf = Buffer.from(base64, 'base64');
  assert(buf.length >= 24, 'PNG too short');
  assert(buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), 'Invalid PNG magic');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

function makePureAvaloniaRepo(parent: string, name: string) {
  const root = path.join(parent, name);
  fs.mkdirSync(root, { recursive: true });
  copyConformanceAvalonia(path.join(root, 'ui/App'));
  execFileSync('git', ['init', '-q', root], { stdio: 'ignore' });
  const realRoot = fs.realpathSync(root);
  const tree = Worktree.select(realRoot);
  const lock = new WorktreeMutationLock(tree);
  tree.close();
  return {
    root: realRoot,
    lock,
    cleanLock() {
      for (const suffix of ['.dev.json', '.fence.json', '.lock', '.index.lock', '.avalonia-build.lock'])
        fs.rmSync(path.join(lock.root, `${lock.key}${suffix}`), { force: true });
    },
  };
}

function findOrphanDotnetForCache(marker: string): string[] {
  try {
    const out = execFileSync('ps', ['-eo', 'pid,cmd'], { encoding: 'utf8' });
    return out
      .split('\n')
      .filter((line) => line.includes(marker) && !line.includes('ps -eo'))
      .map((l) => l.trim());
  } catch {
    return [];
  }
}

const browser = await chromium.launch({
  executablePath: chromiumPath(),
  args: chromiumArgs,
  headless: true,
});

async function runAvaloniaBrowserJob(job: IssuedJob) {
  const boot = job.config.boot;
  const context = await browser.newContext({
    viewport: { width: boot.viewport.width, height: boot.viewport.height },
    deviceScaleFactor: boot.viewport.dpr,
    locale: boot.locale,
    timezoneId: boot.timeZone,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('requestfailed', (r) => errors.push(`REQFAIL ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`);
  });
  try {
    const response = await page.goto(job.url, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200, `Job page returned ${response?.status()}`);
    let image: { mime: 'image/png'; base64: string } | undefined;
    const deadline = performance.now() + job.config.deadlineMs * (job.config.mode === 'preview' ? 3 : 2) + 5000;
    for (;;) {
      assert(performance.now() < deadline, `Avalonia job timed out; errors=${JSON.stringify(errors.slice(-10))}`);
      if (job.config.mode === 'preview' && !image) {
        const frozen = (await page.evaluate(() => Reflect.get(window, '__constructJobFrozen') ?? null)) as {
          jobId: string;
          documentId: string;
        } | null;
        if (frozen?.jobId === job.config.jobId && frozen.documentId === job.config.documentId) {
          const maxEdge = job.config.overviewMode === 'thumbnail' ? 1920 : 512;
          const scale = Math.min(
            1,
            maxEdge / (Math.max(boot.viewport.width, boot.viewport.height) * boot.viewport.dpr),
          );
          const cdp = await context.newCDPSession(page);
          try {
            const shot = (await cdp.send('Page.captureScreenshot', {
              format: 'png',
              captureBeyondViewport: false,
              clip: { x: 0, y: 0, width: boot.viewport.width, height: boot.viewport.height, scale },
            })) as { data: string };
            image = { mime: 'image/png', base64: shot.data };
          } finally {
            await cdp.detach();
            await page.evaluate((id) => {
              Reflect.set(window, '__constructJobContinue', id);
            }, job.config.jobId);
          }
        }
      }
      const result = await page.evaluate(() => Reflect.get(window, '__constructJobResult') ?? null);
      if (result) {
        if ((result as { status?: string }).status !== 'pass') {
          console.error('Avalonia verifier non-pass:', JSON.stringify(result), 'errors:', errors.slice(-10));
        }
        return job.config.mode === 'preview' && image && (result as { status?: string }).status === 'pass'
          ? { ...(result as object), image }
          : result;
      }
      await Bun.sleep(50);
    }
  } finally {
    await context.close();
  }
}

const f = await devHarness({ browserHost: true, runner: runAvaloniaBrowserJob });
const pureRepo = makePureAvaloniaRepo(f.scratch, 'pure-avalonia');
const mixedParent = fs.mkdtempSync(path.join(tmpdir(), 'construct-av-containment-'));

try {
  // ---------------------------------------------------------------------------
  // 1. Pure-C# construct dev (skips Vite completely!) + online construct check
  // ---------------------------------------------------------------------------
  console.log('[1/7] Starting pure-C# construct dev (no Vite)...');
  const dev = f.dev(pureRepo, 'pure-avalonia-dev');
  const ready = await dev.ready();
  assert(ready.origin.startsWith('http://127.0.0.1:'), `Unexpected dev origin: ${ready.origin}`);

  const canvasSummary = await untilValue(() => f.registry.list().find((c) => c.path === 'ui/App/Connect.canvas.cs'));
  const canvas = () => f.registry.detail(canvasSummary.id)!;
  assert(isAvaloniaPublicCanvas(canvas()), 'Expected AvaloniaPublicCanvas');
  assert(!('avaloniaManifest' in canvas()), 'avaloniaManifest must be stripped from PublicCanvas');
  assert.equal(
    canvas().status,
    'live',
    `Expected live canvas, got ${canvas().status}: ${JSON.stringify(canvas().diagnostics)}`,
  );
  assert.equal(canvas().members.length, 6, `Expected 6 expanded frames, got ${canvas().members.length}`);
  console.log(
    `  Registered ${canvas().title}: ${canvas()
      .members.map((m) => m.title)
      .join(', ')}`,
  );

  // Offline check
  const offlineRes = await ownerCli(pureRepo.root, f.sockPath, [
    'check',
    'ui/App/Connect.canvas.cs',
    '--offline',
    '--json',
  ]);
  assert.equal(offlineRes.exit, 0, offlineRes.stdout + offlineRes.stderr);
  const offlineJson = JSON.parse(offlineRes.stdout);
  assert.equal(offlineJson.renderer, 'avalonia-wasm');
  assert.equal(offlineJson.runtime, 'not_run');
  assert.equal(offlineJson.fullyValid, false);

  // Online check: boots real .NET 10 WASM in Chromium, verifies ReadyAsync/ctx.Track & RuntimeReceipt!
  console.log('[2/7] Running online construct check (real WASM runtime verification)...');
  const onlineRes = await ownerCli(pureRepo.root, f.sockPath, ['check', 'ui/App/Connect.canvas.cs', '--json']);
  assert.equal(onlineRes.exit, 0, onlineRes.stdout + onlineRes.stderr);
  const onlineJson = JSON.parse(onlineRes.stdout);
  assert.equal(onlineJson.runtime, 'pass', JSON.stringify(onlineJson));
  assert.equal(onlineJson.fullyValid, true);
  for (const m of onlineJson.members) {
    assert.equal(m.runtime, 'pass');
    assert(await verifiedReceiptIdentity(m.check.receipt), `Invalid receipt for ${m.id}`);
  }
  console.log(`  Online check verified all ${onlineJson.members.length} Avalonia WASM frames.`);

  // ---------------------------------------------------------------------------
  // 2. Crisp 1x overview screenshot (policy v2, 1280x800, <= 1 MiB) + determinism
  // ---------------------------------------------------------------------------
  console.log('[3/7] Verifying crisp 1x overview preview capture (policy v2) & determinism...');
  const idleMember = canvas().members.find((m) => m.title === 'Idle · Light')!;
  const idleAdmission = await admissionFor(canvas(), idleMember);
  const previewReq = {
    memberId: idleMember.id,
    sessionId: canvas().sessionId,
    sourceRevision: idleMember.sourceRevision,
    graphId: idleMember.graphId,
    graphRevision: idleMember.graphRevision,
    assignment: idleMember.assignment,
    boot: idleAdmission.boot,
  };
  const preview1 = await f.previews.get(canvas().id, previewReq);
  assert.equal(preview1.status, 'current', JSON.stringify(preview1));
  if (preview1.status !== 'current') throw new Error('Expected current preview');
  const dims1 = pngDimensions(preview1.image.base64);
  assert.equal(dims1.width, 1280, `Expected crisp 1x width 1280, got ${dims1.width}`);
  assert.equal(dims1.height, 800, `Expected crisp 1x height 800, got ${dims1.height}`);
  assert(dims1.bytes <= 1024 * 1024, `PNG exceeded 1 MiB: ${dims1.bytes}`);

  // Second direct verifier capture proves repeated capture determinism in Software2D mode.
  const capture2 = await f.verifier.capture(canvas().id, previewReq);
  assert.equal(capture2.check.runtime, 'pass');
  assert(capture2.image, 'Second capture missing image');
  const dims2 = pngDimensions(capture2.image!.base64);
  assert.equal(dims2.width, 1280);
  assert.equal(dims2.height, 800);
  assert.equal(capture2.image!.base64, preview1.image.base64, 'Repeated Software2D capture must be pixel-identical');
  console.log(
    `  Crisp 1x preview verified: ${dims1.width}x${dims1.height}, ${dims1.bytes} bytes, pixel-deterministic.`,
  );

  // ---------------------------------------------------------------------------
  // 3. Real Host browser: 0 live WASM in overview, Focus live WASM, cached blobs,
  //    desktop-only controls, no clipboard-read, immediate disposeDocument on leave
  // ---------------------------------------------------------------------------
  console.log(
    '[4/7] Verifying Host overview (0 WASM iframes), Focus live WASM, force-cache blobs, and immediate dispose...',
  );
  const profileDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-av-profile-'));
  const hostContext = await chromium.launchPersistentContext(profileDir, {
    executablePath: chromiumPath(),
    headless: true,
    viewport: { width: 1440, height: 900 },
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = hostContext.pages()[0] ?? (await hostContext.newPage());
  const blobResponses: Array<{ url: string; status: number; cacheControl: string }> = [];
  page.on('response', (res) => {
    if (res.url().includes('/__construct/v2/avalonia/') && res.url().includes('/b/')) {
      blobResponses.push({
        url: res.url(),
        status: res.status(),
        cacheControl: res.headers()['cache-control'] ?? '',
      });
    }
  });
  const pageLogs: string[] = [];
  page.on('console', (m) => pageLogs.push(`[console:${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => pageLogs.push(`[pageerror] ${e.message}`));
  try {
    // Open Canvas overview with phone URL/localStorage preference injected to test desktop fallback too.
    await page.goto(canvasUrl(f.hostOrigin, { canvas: canvas().id }), { waitUntil: 'domcontentloaded' });
    await page.getByTestId(`canvas-member-${idleMember.id}`).waitFor({ timeout: 20_000 });
    // Wait for thumbnail image to render in overview.
    await page
      .getByTestId(`canvas-member-${idleMember.id}`)
      .getByTestId('canvas-thumbnail')
      .waitFor({ timeout: 30_000 });
    assert.equal(await page.locator('iframe').count(), 0, 'Overview must mount ZERO live WASM iframes');

    // Exercise mid-mounting dispose(scope: "document") cancellation: enter Focus and leave before ready.
    await page.getByTestId(`canvas-member-${idleMember.id}`).click();
    await page.getByRole('button', { name: 'Focus selected frame' }).click();
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 1, undefined, { timeout: 20_000 });
    await page.getByRole('button', { name: 'Back to Canvas' }).click();
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 0, undefined, { timeout: 15_000 });

    // Open Focus on idleMember: admits 1 live WASM iframe on demand and waits for ready.
    const beforeFirst = blobResponses.length;
    await page.getByRole('button', { name: 'Focus selected frame' }).click();
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 1, undefined, { timeout: 20_000 });
    const iframe = page.locator('iframe').first();
    const allowAttr = (await iframe.getAttribute('allow')) ?? '';
    assert(!allowAttr.includes('clipboard-read'), `Avalonia iframe must not delegate clipboard-read: ${allowAttr}`);
    // Wait for live WASM slot to reach ready phase.
    await page.waitForFunction(() => document.querySelector('iframe')?.dataset.poolPhase === 'ready', undefined, {
      timeout: 30_000,
    });

    // Check Device picker shows ONLY desktop devices + Appearance (no Orientation, no Shell, no iPhone).
    await page.getByRole('button', { name: 'Device' }).click();
    await page.getByText('Desktop 1920', { exact: false }).waitFor({ timeout: 5000 });
    assert.equal(
      await page.getByText('Orientation', { exact: true }).count(),
      0,
      'Avalonia picker must hide Orientation',
    );
    assert.equal(await page.getByText('Shell', { exact: true }).count(), 0, 'Avalonia picker must hide Shell');
    assert.equal(
      await page.getByText('iPhone', { exact: false }).count(),
      0,
      'Avalonia picker must hide mobile devices',
    );
    await page.keyboard.press('Escape');

    const firstFrame = page.frames().find((fr) => fr.url().includes('/__construct/v2/frame/'));
    assert(firstFrame, 'Expected live Avalonia iframe frame handle');
    const firstPerfBlobs = await firstFrame.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => e.name.includes('/__construct/v2/avalonia/') && e.name.includes('/b/'))
        .map((e) => {
          const r = e as PerformanceResourceTiming;
          return { name: r.name, transferSize: r.transferSize, encodedBodySize: r.encodedBodySize };
        }),
    );
    assert(
      firstPerfBlobs.length > 5,
      `Expected >5 immutable /b/ blob loads on first Focus, got ${firstPerfBlobs.length}`,
    );
    const firstHttpBlobs = blobResponses.slice(beforeFirst);
    assert(
      firstHttpBlobs.every((r) => r.cacheControl.includes('immutable')),
      'All /b/ blobs must carry Cache-Control: immutable',
    );

    // Leave Focus back to Canvas -> must immediately disposeDocument and remove iframe!
    await page.getByRole('button', { name: 'Back to Canvas' }).click();
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 0, undefined, { timeout: 10_000 });

    // Re-enter Focus (second load) -> verify cached /b/ blobs hit browser cache (transferSize === 0)!
    await page.getByRole('button', { name: 'Focus selected frame' }).click();
    await page.waitForFunction(() => document.querySelector('iframe')?.dataset.poolPhase === 'ready', undefined, {
      timeout: 30_000,
    });
    const secondFrame = page.frames().find((fr) => fr.url().includes('/__construct/v2/frame/'));
    assert(secondFrame, 'Expected second live Avalonia iframe frame handle');
    const secondPerfBlobs = await secondFrame.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((e) => e.name.includes('/__construct/v2/avalonia/') && e.name.includes('/b/'))
        .map((e) => {
          const r = e as PerformanceResourceTiming;
          return { name: r.name, transferSize: r.transferSize, encodedBodySize: r.encodedBodySize };
        }),
    );
    const cachedCount = secondPerfBlobs.filter((b) => b.transferSize === 0).length;
    const totalTransferBytes = secondPerfBlobs.reduce((sum, b) => sum + b.transferSize, 0);
    console.log(
      `  Second Focus load: ${cachedCount}/${secondPerfBlobs.length} /b/ blobs served from browser cache (transfer=${totalTransferBytes} bytes).`,
    );
    assert(
      cachedCount > 0 && cachedCount === secondPerfBlobs.length,
      `Expected all unchanged WASM blobs to hit browser cache on second load, got ${cachedCount}/${secondPerfBlobs.length}`,
    );

    // Leave Focus cleanly again.
    await page.getByRole('button', { name: 'Back to Canvas' }).click();
    await page.waitForFunction(() => document.querySelectorAll('iframe').length === 0, undefined, { timeout: 10_000 });

    // Verify phone URL parameter falls back to desktop device in Focus/Page without crashing.
    await page.goto(
      `${canvasUrl(f.hostOrigin, { canvas: canvas().id, frame: idleMember.id, device: 'iphone18Pro', o: 'l', shell: 'native' })}#focus`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForFunction(() => document.querySelector('iframe')?.dataset.poolPhase === 'ready', undefined, {
      timeout: 30_000,
    });
    assert(
      !page.url().includes('iphone18Pro') && !page.url().includes('o=l') && !page.url().includes('shell=native'),
      `Phone/landscape/native URL should sanitize back to desktop portrait browser: ${page.url()}`,
    );
  } catch (err) {
    const diag = await page
      .evaluate(() => ({
        url: location.href,
        iframes: [...document.querySelectorAll('iframe')].map((f) => ({
          src: f.src,
          phase: f.dataset.poolPhase,
          slot: f.dataset.poolSlot,
        })),
        text: document.body.textContent.slice(0, 500),
      }))
      .catch(() => null);
    console.error('[4/7] Failure diagnostics:', JSON.stringify({ diag, logs: pageLogs.slice(-30) }, null, 2));
    throw err;
  } finally {
    await hostContext.close();
    fs.rmSync(profileDir, { recursive: true, force: true });
  }

  // ---------------------------------------------------------------------------
  // 4. Independent *.canvas.layout.json edit + C# pre-commit staleness 409
  // ---------------------------------------------------------------------------
  console.log('[5/7] Verifying independent layout edit (no C# rebuild) and pre-commit 409 staleness...');
  const revBeforeLayout = canvas().members[0]!.graphRevision;
  const layoutEditPayload = JSON.stringify({
    semanticRevision: canvas().semanticRevision,
    layoutRevision: canvas().layout.revision,
    edits: [{ type: 'set-position', key: idleMember.key, x: 120, y: 240 }],
  });
  const cap = await f.capability(canvas().id);
  const layoutPost = await fetch(new URL('/__construct/v2/layout', cap.origin), {
    method: 'POST',
    headers: {
      origin: f.hostOrigin,
      'content-type': 'application/json',
      authorization: `Bearer ${cap.capability}`,
    },
    body: JSON.stringify({
      type: 'edit',
      canvasId: canvas().id,
      ...JSON.parse(layoutEditPayload),
    }),
  });
  assert.equal(layoutPost.status, 200, `Layout edit failed: ${await layoutPost.text()}`);
  const sidecarPath = path.join(pureRepo.root, 'ui/App/Connect.canvas.layout.json');
  assert(fs.existsSync(sidecarPath), 'Layout sidecar was not written');
  const sidecarBeforeStale = fs.readFileSync(sidecarPath, 'utf8');
  await Bun.sleep(300);
  assert.equal(canvas().members[0]!.graphRevision, revBeforeLayout, 'Layout edit must NOT change graphRevision');

  // Now edit ConnectView.axaml (warm edit-to-pixels measurement <= 10s) AND test immediate 409 staleness!
  console.log(
    '[6/7] Measuring warm XAML edit-to-pixels rebuild (<= 10s), compile error resilience, and 409 staleness...',
  );
  const xamlPath = path.join(pureRepo.root, 'ui/App/Views/ConnectView.axaml');
  const originalXaml = fs.readFileSync(xamlPath, 'utf8');
  const priorIndexRev = canvas().indexRevision;
  const priorGraphRev = canvas().members[0]!.graphRevision;
  const editStart = performance.now();
  fs.writeFileSync(xamlPath, originalXaml.replace('Construct Avalonia Conformance', 'Construct Avalonia Warm Edit'));

  // Immediately attempt a layout commit while C# source is dirty/rebuilding -> must 409 without mutating sidecar!
  const staleCap = await f.capability(canvas().id);
  const stalePost = await fetch(new URL('/__construct/v2/layout', staleCap.origin), {
    method: 'POST',
    headers: {
      origin: f.hostOrigin,
      'content-type': 'application/json',
      authorization: `Bearer ${staleCap.capability}`,
    },
    body: JSON.stringify({
      type: 'edit',
      canvasId: canvas().id,
      semanticRevision: canvas().semanticRevision,
      layoutRevision: canvas().layout.revision,
      edits: [{ type: 'set-position', key: idleMember.key, x: 999, y: 999 }],
    }),
  });
  assert.equal(stalePost.status, 409, `Expected 409 on dirty Avalonia layout write, got ${stalePost.status}`);
  assert.equal(fs.readFileSync(sidecarPath, 'utf8'), sidecarBeforeStale, 'Stale 409 write must not mutate sidecar');

  // Wait for warm rebuild to publish new graphRevision + indexRevision via immediate coalesced dev-renew.
  await untilValue(
    () =>
      canvas().indexRevision > priorIndexRev && canvas().members[0]!.graphRevision > priorGraphRev ? true : undefined,
    20_000,
  );
  const warmMs = Math.round(performance.now() - editStart);
  console.log(`  Warm XAML incremental rebuild published in ${warmMs} ms (target <= 10000 ms).`);
  assert(warmMs <= 10_000, `Warm rebuild exceeded 10 s target: ${warmMs} ms`);

  // Introduce compile error -> status becomes invalid with diagnostics, then restore cleanly.
  const canvasFile = path.join(pureRepo.root, 'ui/App/Connect.canvas.cs');
  const originalCanvasCs = fs.readFileSync(canvasFile, 'utf8');
  fs.writeFileSync(canvasFile, originalCanvasCs.replace('desktop-1280', 'iphone-15-pro'));
  await untilValue(() => (canvas().status === 'invalid' ? true : undefined), 20_000);
  assert(
    canvas().diagnostics.some((d) => d.message.includes('CONSTRUCT007')),
    `Expected CONSTRUCT007 diagnostic, got ${JSON.stringify(canvas().diagnostics)}`,
  );
  fs.writeFileSync(canvasFile, originalCanvasCs);
  await untilValue(() => (canvas().status === 'live' ? true : undefined), 20_000);

  // Stop pure-C# dev cleanly and verify zero orphan dotnet processes.
  await dev.stop();

  // ---------------------------------------------------------------------------
  // 5. MSBuild worktree containment escape (ancestor Directory.Build.props) +
  //    Mixed TS+C# worktree Vite server.fs.deny + early AbortSignal cancellation
  // ---------------------------------------------------------------------------
  console.log('[7/7] Verifying MSBuild containment escape refusal, mixed Vite deny, and early abort cleanup...');
  // Ancestor Directory.Build.props placed ABOVE worktree root must be rejected!
  fs.writeFileSync(path.join(mixedParent, 'Directory.Build.props'), '<Project></Project>');
  const escapedRepoDir = path.join(mixedParent, 'escaped-repo');
  fs.mkdirSync(escapedRepoDir, { recursive: true });
  copyConformanceAvalonia(path.join(escapedRepoDir, 'ui/App'));
  execFileSync('git', ['init', '-q', escapedRepoDir], { stdio: 'ignore' });
  const escapedTree = Worktree.select(fs.realpathSync(escapedRepoDir));
  const evalCache = fs.mkdtempSync(path.join(tmpdir(), 'construct-eval-'));
  try {
    const tracker = new ProcessTracker();
    const nuget = resolveNugetPackagesDir();
    const env = buildDotnetEnv(evalCache, nuget);
    const tc = await probeDotnetToolchain(path.join(escapedTree.root, 'ui/App'), env, tracker);
    let escapedFailed = false;
    try {
      await evaluateAvaloniaProject(
        escapedTree,
        'ui/App/ConstructConformance.csproj',
        tc,
        env,
        [tc.dotnetRoot, nuget, evalCache],
        tracker,
      );
    } catch (err) {
      escapedFailed = /escapes canonical worktree/i.test(String(err));
    }
    assert(escapedFailed, 'MSBuild evaluation must fail closed on ancestor Directory.Build.props above worktree root');
  } finally {
    escapedTree.close();
    fs.rmSync(evalCache, { recursive: true, force: true });
  }

  // Mixed worktree: Vite must deny direct reads to bin/, obj/, _framework/, and *.canvas.cs.
  const mixedTree = realTree(f.scratch, 'mixed-ts-cs');
  copyConformanceAvalonia(path.join(mixedTree.root, 'ui/App'));
  const mixedDev = f.dev(mixedTree, 'mixed-dev');
  const mixedReady = await mixedDev.ready();
  try {
    for (const forbidden of [
      `/@fs${mixedTree.root}/ui/App/Connect.canvas.cs`,
      `/@fs${mixedTree.root}/ui/App/bin/Debug/net10.0-browser/wwwroot/_construct/manifest.json`,
      `/@fs${mixedTree.root}/ui/App/obj/project.assets.json`,
    ]) {
      const resp = await fetch(`${mixedReady.origin}${forbidden}`);
      assert(resp.status === 403 || resp.status === 404, `Vite must deny ${forbidden}, got ${resp.status}`);
    }
  } finally {
    await mixedDev.stop();
    mixedTree.cleanLock();
  }

  // Early AbortSignal cancellation before initial build completes leaves zero orphan processes.
  const abortCtrl = new AbortController();
  abortCtrl.abort();
  let aborted = false;
  try {
    await startOwnerDev(pureRepo.root, {
      routes: f.route,
      origin: (ep) => `http://${ep.host}:${ep.port}`,
      agent: async () => ({}),
      hostOrigin: f.hostOrigin,
      signal: abortCtrl.signal,
    });
  } catch {
    aborted = true;
  }
  assert(aborted, 'Pre-aborted startOwnerDev must fail cleanly without starting servers');
  assert.equal(findOrphanDotnetForCache('construct-dev-').length, 0, 'Zero orphan dotnet processes should remain');

  console.log('Avalonia E2E conformance passed all 7 suites cleanly.');
} finally {
  await f.dispose();
  pureRepo.cleanLock();
  fs.rmSync(mixedParent, { recursive: true, force: true });
  await browser.close();
}
