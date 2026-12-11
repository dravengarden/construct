// Three simultaneously admitted real documents share pinned framework packages,
// while every reachable local renderer import follows its own effective graph.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { MemberCheck } from '../../packages/construct-core/src/canvas-bridge';
import type { IndexedMember } from '../../packages/construct-core/src/registry-contract';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { admissionFor, type IssuedJob } from '../../service/canvas-verifier';
import { devHarness, ownerCli, realCanvas } from './dev-harness';
import { installVariants } from './variant-fixture';

const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
const traces = new Map<string, string[]>();
let active = 0,
  maxActive = 0;
async function runner(job: IssuedJob) {
  const boot = job.config.boot;
  const context = await browser.newContext({
    viewport: { width: boot.viewport.width, height: boot.viewport.height },
    deviceScaleFactor: boot.viewport.dpr,
    locale: boot.locale,
    timezoneId: boot.timeZone,
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors: string[] = [],
    requested: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('request', (request) => requested.push(request.url()));
  active++;
  maxActive = Math.max(active, maxActive);
  try {
    assert.equal((await page.goto(job.url, { waitUntil: 'domcontentloaded' }))?.status(), 200);
    await page.waitForFunction(() => Reflect.get(window, '__constructJobResult') !== undefined, undefined, {
      timeout: job.config.deadlineMs * 2 + 5000,
    });
    const result = await page.evaluate(() => Reflect.get(window, '__constructJobResult'));
    const renderer = page
      .frames()
      .find((frame) => frame !== page.mainFrame() && frame.url().startsWith(job.config.origin));
    const trace = renderer
      ? await renderer
          .evaluate(() => {
            const diag = Reflect.get(window, '__constructDiagnostics');
            return typeof diag === 'function' ? (Reflect.apply(diag, undefined, []) as { trace: string[] }).trace : [];
          })
          .catch(() => [])
      : [];
    traces.set(job.config.identity.graphId, trace);
    if (result?.status !== 'pass')
      console.log(
        'Variant verifier non-pass',
        JSON.stringify(result),
        errors.slice(-10),
        await renderer
          ?.locator('body')
          .textContent()
          .catch(() => ''),
      );
    else {
      assert(
        requested.some((url) => url.includes('.construct-glob-')),
        'Actual generated glob module fetched',
      );
      assert(!requested.some((url) => /\.variant\.tsx(?:\?|$)/.test(url)), 'Literal globs stay lazy');
      assert(trace.includes('beforeAll-release-end'), 'Document release ACK follows real teardown');
      assert(
        !errors.some((e) => /Invalid hook call|unverified effective import|retired scoped/i.test(e)),
        errors.join('\n'),
      );
    }
    return result;
  } finally {
    active--;
    await context.close();
  }
}

const f = await devHarness({ browserHost: true, runner });
try {
  const tree = f.tree();
  const files = installVariants(tree.root);
  // One real group; the fixture also contains several other named Frames.
  const worker = f.dev(tree, 'variants');
  const ready = await worker.ready();
  const canvas = () => f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  const get = (title: string) => canvas().members.find((m) => m.title === title)!;
  const assertReceipt = (
    check: MemberCheck,
    member: IndexedMember,
    label: string,
    fixture: string,
    color: string,
    leaf = `${label}_LEAF`,
  ) => {
    assert.equal(check.runtime, 'pass', JSON.stringify(check));
    if (check.runtime !== 'pass') throw new Error('No real receipt');
    assert(
      check.receipt.assignment.selection.some((s) => s.fixture === fixture),
      JSON.stringify(check.receipt.assignment),
    );
    const trace = traces.get(member.graphId) ?? [];
    const marker = trace.find((s) => s.startsWith('scope:'));
    assert(
      marker?.startsWith(`scope:${label}_OUTER|${leaf}|${color}|${label}_LAZY|data:image/svg+xml;base64,`),
      JSON.stringify(trace),
    );
    const asset = Buffer.from(marker.split('base64,')[1]!, 'base64').toString();
    assert(asset.includes(`<title>${label}</title>`));
    console.log(
      'T4 scoped receipt',
      JSON.stringify({
        label,
        graph: member.graphId,
        revision: member.graphRevision,
        digest: member.graphDigest,
        receipt: check.receipt.digest,
        marker,
      }),
    );
  };
  const original = ['Base', 'a', 'b'].map(get);
  const checks = await Promise.all(original.map((m) => f.verifier.verify(canvas().id, m.id)));
  assert.equal(maxActive, 3, 'Three live independent document jobs overlapped');
  assertReceipt(checks[0]!, original[0]!, 'BASE', 'base', 'rgb(17, 34, 51)');
  assertReceipt(checks[1]!, original[1]!, 'A', 'huge', 'rgb(34, 68, 102)');
  assertReceipt(checks[2]!, original[2]!, 'B', 'empty', 'rgb(51, 102, 153)');
  assert.equal(new Set(original.map((m) => m.graphId)).size, 3);
  const old = await admissionFor(canvas(), original[1]!);

  const refresh = async (predicate: () => boolean) => {
    const deadline = performance.now() + 30000;
    do {
      await f.registry.poll();
      if (canvas().status === 'live' && predicate()) return;
      await Bun.sleep(50);
    } while (performance.now() < deadline);
    throw new Error(
      'Registry did not publish changed scope: ' +
        JSON.stringify(canvas().members.map((m) => [m.title, m.status, m.graphRevision, m.diagnostics])),
    );
  };
  const aPath = 'example/drafts/example/a/leaf.tsx';
  files.put(aPath, files.read(aPath).replace('A_LEAF', 'A_EDIT'));
  await refresh(() => get('a')?.graphRevision > original[1]!.graphRevision);
  assert.equal(get('b').graphRevision, original[2]!.graphRevision);
  assert.equal(get('Base').graphRevision, original[0]!.graphRevision);
  assert.equal((await fetch(old.url)).status, 409);
  assertReceipt(await f.verifier.verify(canvas().id, get('a').id), get('a'), 'A', 'huge', 'rgb(34, 68, 102)', 'A_EDIT');

  // Descriptor metadata addition/removal/rename regenerates the actual lazy
  // module; existing scope revisions remain untouched by a new alternative.
  const c = 'example/drafts/example/c.variant.tsx',
    d = 'example/drafts/example/d.variant.tsx';
  files.put(c, files.descriptor({ fixture: 'huge' }));
  await refresh(() => !!get('c'));
  assertReceipt(await f.verifier.verify(canvas().id, get('c').id), get('c'), 'BASE', 'huge', 'rgb(17, 34, 51)');
  assert.equal(get('b').graphRevision, original[2]!.graphRevision);
  fs.renameSync(path.join(tree.root, c), path.join(tree.root, d));
  await refresh(() => !!get('d') && !get('c'));
  assertReceipt(await f.verifier.verify(canvas().id, get('d').id), get('d'), 'BASE', 'huge', 'rgb(17, 34, 51)');
  fs.unlinkSync(path.join(tree.root, d));
  await refresh(() => !get('d'));
  const beforeShared = ['Base', 'a', 'b'].map(get);
  files.put('example/leaf-barrel.ts', `${files.read('example/leaf-barrel.ts')}\n// shared graph dependency changed\n`);
  await refresh(() =>
    ['Base', 'a', 'b'].every((title, i) => get(title).graphRevision > beforeShared[i]!.graphRevision),
  );
  assertReceipt(await f.verifier.verify(canvas().id, get('b').id), get('b'), 'B', 'empty', 'rgb(51, 102, 153)');

  files.put(c, files.descriptor({ fixture: 'not-a-fixture' }));
  await refresh(() => !!get('c'));
  assert.equal(get('c').status, 'static-only');
  const wrong = await f.verifier.verify(canvas().id, get('c').id);
  assert.equal(wrong.runtime, 'fail', JSON.stringify(wrong));
  assert(!('receipt' in wrong));
  // Point the actual CLI only at our isolated service. A literal Fixture
  // name and native args can typecheck, but cannot make a runtime pass.
  {
    const offlineResult = await ownerCli(tree.root, f.sockPath, ['check', realCanvas, '--offline', '--json']);
    assert.equal(offlineResult.exit, 0, offlineResult.stdout + offlineResult.stderr);
    const offline = JSON.parse(offlineResult.stdout);
    assert.equal(offline.static.types, 'pass');
    assert.equal(offline.runtime, 'not_run');
    assert.equal(offline.fullyValid, false);
    const onlineResult = await ownerCli(tree.root, f.sockPath, ['check', realCanvas, '--json']);
    const online = JSON.parse(onlineResult.stdout);
    assert.equal(onlineResult.exit, 2, JSON.stringify(online));
    assert.equal(online.static.types, 'pass');
    assert.equal(online.runtime, 'fail');
    assert.equal(online.fullyValid, false);
  }
  // Graph failure remains a local status tile; sibling still has a fresh
  // renderer receipt. The negative replacement is native-type compatible.
  files.put(
    'example/drafts/example/b/outer.tsx',
    `import {selection} from '@/task.model';void selection;\n${files.read('example/drafts/example/b/outer.tsx')}`,
  );
  await refresh(() => get('b')?.status === 'invalid');
  assert(get('b').diagnostics.some((d) => d.message.includes('view cannot import model')));
  assert.equal((await f.verifier.verify(canvas().id, get('b').id)).runtime, 'not_run');
  assertReceipt(await f.verifier.verify(canvas().id, get('a').id), get('a'), 'A', 'huge', 'rgb(34, 68, 102)', 'A_EDIT');
  assert.equal(ready.sessionId, canvas().sessionId);
  console.log(
    'T4 three concurrent scoped browser jobs, isolated edits/glob changes/shared revisions, actual invalid Fixture and local logical-role error passed.',
  );
} finally {
  await f.dispose();
  await browser.close();
}
