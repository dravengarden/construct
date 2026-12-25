// Real pinned Chromium, actual owner Vite + P1 CSF graph, and the internal
// Host-origin parent built by the production Host bundle.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { verifiedReceiptIdentity } from '../../packages/construct-core/src/canvas-bridge';
import { verificationResultSchema } from '../../packages/construct-core/src/verification-job';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { admissionFor, type IssuedJob, type JobRunner, runCdpVerification } from '../../service/canvas-verifier';
import { hashBytes } from '../../shared/canvasPaths';
import { devHarness, ownerCli, realCanvas, untilFile } from './dev-harness';

const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
let lastTrace: string[] = [];
let lastJobUrl = '';
let afterResult: (() => void | Promise<void>) | undefined;
let alternateRunner: JobRunner | undefined;
async function runBrowserJob(job: IssuedJob) {
  if (alternateRunner) return alternateRunner(job);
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
    if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text());
  });
  page.on('requestfailed', (r) => errors.push(`${r.url()} ${r.failure()?.errorText}`));
  try {
    lastJobUrl = job.url;
    const response = await page.goto(job.url, { waitUntil: 'domcontentloaded' });
    assert.equal(response?.status(), 200);
    const csp = response?.headers()['content-security-policy'] ?? '';
    assert(csp.includes(`frame-src ${job.config.origin}`));
    assert(!csp.includes('https://*'));
    await page.waitForFunction(() => Reflect.get(window, '__constructJobResult') !== undefined, undefined, {
      timeout: job.config.deadlineMs * 2 + 5000,
    });
    const result = await page.evaluate(() => Reflect.get(window, '__constructJobResult'));
    const renderer = page
      .frames()
      .find((frame) => frame !== page.mainFrame() && frame.url().startsWith(job.config.origin));
    lastTrace = renderer
      ? await renderer
          .evaluate(() => {
            const diag = Reflect.get(window, '__constructDiagnostics');
            return typeof diag === 'function' ? (Reflect.apply(diag, undefined, []) as { trace: string[] }).trace : [];
          })
          .catch(() => [])
      : [];
    if ((result as { status?: string })?.status !== 'pass') {
      console.log('Verifier non-pass', JSON.stringify(result), errors.slice(-20));
      if (renderer)
        console.log(
          'Renderer body',
          await renderer
            .locator('body')
            .textContent()
            .catch(() => ''),
          'URL',
          renderer.url(),
        );
    }
    await afterResult?.();
    return result;
  } finally {
    await context.close();
  }
}
const f = await devHarness({ browserHost: true, runner: runBrowserJob });
try {
  const tree = f.tree();
  const worker = f.dev(tree, 'renderer');
  await worker.ready();
  const canvas = f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  const member = canvas.members[0]!;
  const check = await f.verifier.verify(canvas.id, member.id);
  console.log('T3b first receipt', JSON.stringify(check));
  assert.equal(check.runtime, 'pass');
  if (check.runtime !== 'pass') throw new Error(JSON.stringify(check));
  assert(await verifiedReceiptIdentity(check.receipt));
  assert(lastTrace.includes('beforeAll-release-end'), `Missing actual async release trace: ${lastTrace.join(', ')}`);
  assert.equal((await fetch(lastJobUrl)).status, 404, 'Job is one-use and retired');
  console.log('T3b document release trace', JSON.stringify(lastTrace));
  assert.equal(check.receipt.assignment.args.title, 'Overview tasks');
  assert(check.receipt.assignment.selection.some((s) => s.fixture === 'huge'));
  assert.equal(check.receipt.assignment.globals.theme, 'light');
  assert.equal((await fetch(`${f.hostOrigin}/canvas-job.html`)).status, 404);
  // A live job's expected identity cannot be replaced by the iframe URL.
  const admission = await admissionFor(canvas, member);
  const wrongIdentity = f.verifier.jobs.issue(
    { ...admission, identity: { ...admission.identity, bootId: hashBytes('wrong') } },
    1200,
  );
  try {
    const result = verificationResultSchema.parse(await runBrowserJob(wrongIdentity));
    assert.equal(result.status, 'unavailable');
  } finally {
    f.verifier.jobs.release(wrongIdentity.config.jobId);
  }
  // Same bytes, different parent origin: CSP and the renderer's exact
  // parent admission still apply. This local fixture never relaxes them.
  const wrongJob = f.verifier.jobs.issue(admission, 1200);
  const dist = path.resolve(import.meta.dir, '../../host/dist');
  const template = fs.readFileSync(path.join(dist, 'canvas-job.html'), 'utf8');
  const wrong = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const p = new URL(req.url).pathname;
      if (p === '/wrong')
        return new Response(
          template.replace(
            '<script type="application/json" id="construct-job"></script>',
            `<script type="application/json" id="construct-job">${JSON.stringify(wrongJob.config).replaceAll('<', '\\u003c')}</script>`,
          ),
          {
            headers: {
              'content-type': 'text/html',
              'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src ${admission.origin}; connect-src 'self'`,
            },
          },
        );
      if (/^\/assets\/[A-Za-z0-9_.-]+\.js$/.test(p))
        return new Response(Bun.file(path.join(dist, p)), { headers: { 'content-type': 'text/javascript' } });
      return new Response('Not found', { status: 404 });
    },
  });
  try {
    const result = verificationResultSchema.parse(
      await runBrowserJob({ ...wrongJob, url: `http://127.0.0.1:${wrong.port}/wrong` }),
    );
    assert.equal(result.status, 'unavailable');
    assert(!lastTrace.includes('beforeAll'));
  } finally {
    wrong.stop(true);
    f.verifier.jobs.release(wrongJob.config.jobId);
  }
  // An actual ready+idle+disposed receipt is stale if its source changes
  // before the verifier publishes it.
  const source = path.join(tree.root, 'example/task.stories.tsx');
  const original = fs.readFileSync(source, 'utf8');
  afterResult = () => fs.appendFileSync(source, '\n// revision changed during verification\n');
  const stale = await f.verifier.verify(canvas.id, member.id);
  assert.equal(stale.runtime, 'unavailable');
  assert(!('receipt' in stale));
  afterResult = undefined;
  fs.writeFileSync(source, original);
  await f.registry.poll();

  // Offline AST can accept a literal but nonexistent Fixture. The actual
  // renderer is the authority for applying it.
  function oneFrame(story: string, fixture?: string) {
    return `import {canvas,section,frame} from '@construct/core/canvas';import {${story}} from './task.stories';export default canvas({title:'Single',sections:[section('Main',[frame('Single',${story},{device:'iphone18Pro'${fixture ? `,fixture:${JSON.stringify(fixture)}` : ''}})])]});`;
  }
  fs.writeFileSync(path.join(tree.root, 'example/invalid.canvas.ts'), oneFrame('Overview', 'not-a-fixture'));
  fs.writeFileSync(path.join(tree.root, 'example/uncooperative.canvas.ts'), oneFrame('Uncooperative'));
  fs.writeFileSync(path.join(tree.root, 'example/single.canvas.ts'), oneFrame('Overview', 'huge'));
  await f.registry.poll();
  const lookup = (relative: string) => f.registry.detail(f.registry.list().find((c) => c.path === relative)!.id)!;
  const invalid = lookup('example/invalid.canvas.ts');
  assert.equal(invalid.members[0]!.status, 'static-only');
  const failed = await f.verifier.verify(invalid.id, invalid.members[0]!.id);
  assert.equal(failed.runtime, 'fail');
  assert(!('receipt' in failed));
  const stuck = lookup('example/uncooperative.canvas.ts');
  const nonsettling = await f.verifier.verify(stuck.id, stuck.members[0]!.id);
  assert.equal(nonsettling.runtime, 'unavailable');
  assert(!('receipt' in nonsettling));

  // Exercise the production CDP runner against a separate local locked
  // Chromium, not the real Hawk browser/service.
  const cdpProfile = path.join(f.scratch, 'cdp-profile');
  fs.mkdirSync(cdpProfile);
  const chrome = Bun.spawn(
    [
      chromiumPath(),
      '--headless',
      '--no-sandbox',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${cdpProfile}`,
      ...chromiumArgs,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  try {
    await untilFile(path.join(cdpProfile, 'DevToolsActivePort'));
    const port = fs.readFileSync(path.join(cdpProfile, 'DevToolsActivePort'), 'utf8').split('\n')[0]!;
    alternateRunner = (job) => runCdpVerification(`http://127.0.0.1:${port}`, job);
    const single = lookup('example/single.canvas.ts');
    const result = await f.verifier.verify(single.id, single.members[0]!.id);
    console.log('T3b CDP receipt', JSON.stringify(result));
    assert.equal(result.runtime, 'pass');
    if (result.runtime !== 'pass') throw new Error(JSON.stringify(result));
    assert(await verifiedReceiptIdentity(result.receipt));
    const frozen = f.verifier.jobs.issue(await admissionFor(single, single.members[0]!), 15000, 'preview');
    try {
      frozen.render = true;
      const captured = verificationResultSchema.parse(await alternateRunner(frozen));
      assert.equal(captured.status, 'pass');
      assert.deepEqual(
        frozen.output?.images.map((i) => i.info.tier),
        ['s', 'l'],
      );
    } finally {
      f.verifier.jobs.release(frozen.config.jobId);
    }
  } finally {
    alternateRunner = undefined;
    chrome.kill();
    await chrome.exited;
  }

  {
    const offlineResult = await ownerCli(tree.root, f.sockPath, [
      'check',
      'example/single.canvas.ts',
      '--offline',
      '--json',
    ]);
    assert.equal(offlineResult.exit, 0, offlineResult.stdout + offlineResult.stderr);
    const offline = JSON.parse(offlineResult.stdout);
    assert.equal(offline.runtime, 'not_run');
    assert.equal(offline.fullyValid, false);
    // Current scoped static checks and actual runtime receipt are both required.
    const onlineResult = await ownerCli(tree.root, f.sockPath, ['check', 'example/single.canvas.ts', '--json']);
    const online = JSON.parse(onlineResult.stdout);
    assert.equal(online.runtime, 'pass', JSON.stringify(online));
    assert.equal(online.fullyValid, true);
    assert.equal(onlineResult.exit, 0);
    assert.equal(online.static.types, 'pass');
    assert.equal(online.static.authoring, 'pass');
    assert(online.members[0].check.receipt.completed === 'document-disposed');
  }
  console.log(
    'T3b verifier conformance: real parent/CSF, exact identities, one-use job, stale/wrong parent/invalid Fixture/nonsettling negatives, actual CDP and selective CLI receipts passed.',
  );
} finally {
  await f.dispose();
  await browser.close();
}
