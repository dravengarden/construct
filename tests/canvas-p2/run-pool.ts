// Real production Host + actual portable stories, and a local Host-origin
// exercise of the same client/pool to observe intermediate ACKs.
import assert from 'node:assert/strict';
import path from 'node:path';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import type { FrameAdmission } from '../../packages/construct-core/src/canvas-client';
import { chromium, type Frame, type Page } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { canvasDocumentPolicy, canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { devHarness, realCanvas, untilValue } from './dev-harness';
import { installVariants } from './variant-fixture';

const compiled = await Bun.build({
  entrypoints: [path.join(import.meta.dir, 'pool-browser-entry.ts')],
  target: 'browser',
  format: 'esm',
});
assert(compiled.success, String(compiled.logs));
const script = await compiled.outputs[0]!.text();
const hostEvents: { event: string; attrs?: { document?: string; member?: string } }[] = [];
const f = await devHarness({
  browserHost: true,
  async testFetch(request) {
    const pathname = new URL(request.url).pathname;
    if (pathname === '/api/telemetry' && request.method === 'POST') {
      // Keepalive from the retiring document may arrive after its CDP
      // target is gone. Observe the actual request at the local server.
      hostEvents.push(...((await request.clone().json()).events ?? []));
    }
    if (pathname === '/__test/pool.js') return new Response(script, { headers: { 'content-type': 'text/javascript' } });
    if (pathname === '/__test/pool')
      return new Response(
        '<!doctype html><html><body><script type="module" src="/__test/pool.js"></script></body></html>',
        {
          headers: { 'content-type': 'text/html' },
        },
      );
  },
});
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
const host = await context.newPage();
const test = await context.newPage();
const errors: string[] = [];
host.on('pageerror', (error) => errors.push(error.message));
test.on('pageerror', (error) => errors.push(error.message));
type Row = { member: string; document: string; generation: number; slot: string; phase: string; visible: boolean };
function rows(page: Page): Promise<Row[]> {
  return page.locator('iframe[data-pool-slot]').evaluateAll((els) =>
    els.map((el) => {
      const iframe = el as HTMLIFrameElement;
      return {
        member: iframe.dataset.poolMember!,
        document: iframe.dataset.documentId!,
        generation: Number(iframe.dataset.generation),
        slot: iframe.dataset.poolSlot!,
        phase: iframe.dataset.poolPhase!,
        visible: getComputedStyle(iframe).visibility === 'visible',
      };
    }),
  );
}
async function readyMembers(page: Page, members: string[]) {
  await page.waitForFunction(
    (ids) =>
      ids.every((id) =>
        [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-slot]')].some(
          (el) =>
            el.dataset.poolMember === id &&
            el.dataset.poolPhase === 'ready' &&
            getComputedStyle(el).visibility === 'visible',
        ),
      ),
    members,
    { timeout: 45000 },
  );
  return rows(page);
}
const diag = (frame: Frame) => frame.evaluate(() => Reflect.get(window, '__constructDiagnostics')());
const bridge = (method: string, ...args: unknown[]) =>
  test.evaluate(({ method, args }) => Reflect.get(window, '__constructTestBridge')[method](...args), { method, args });
const read = () => bridge('snapshot');
const trace = async () => diag(test.frames().find((fr) => fr !== test.mainFrame())!);
const expectOutcome = (value: { ok: boolean; tag?: string; message?: string }, ok: boolean, tag?: string) => {
  assert.equal(value.ok, ok, JSON.stringify(value));
  if (tag) assert.equal(value.tag, tag, JSON.stringify(value));
};
let navigations = 0;
host.on('request', (request) => {
  if (request.isNavigationRequest() && new URL(request.url()).pathname.startsWith('/__construct/v2/frame/'))
    navigations++;
  if (new URL(request.url()).pathname === '/api/telemetry') hostEvents.push(...(request.postDataJSON()?.events ?? []));
});
try {
  const legacy = await host.goto(f.hostOrigin);
  assert(legacy?.headers()['content-security-policy']?.includes('frame-src https://*.columbus.stormbird.xyz'));
  const tree = f.tree();
  const variant = installVariants(tree.root);
  variant.put(
    realCanvas,
    `import {canvas,section,variants} from '@construct/core/canvas';import {Overview} from './task.stories';export default canvas({title:'Pool states',sections:[section('Compare',[variants(Overview,'./drafts/example/*.variant.tsx')])]});`,
  );
  variant.put(
    'example/lifecycle.canvas.ts',
    `import {canvas,section,frame} from '@construct/core/canvas';import {Overview,Delayed,DelayedScript,BadCleanup} from './task.stories';export default canvas({title:'Lifecycle',sections:[section('Main',[frame('Overview',Overview,{device:'iphone18Pro'}),frame('Delayed',Delayed,{device:'iphone18Pro'}),frame('DelayedScript',DelayedScript,{device:'iphone18Pro'}),frame('BadCleanup',BadCleanup,{device:'iphone18Pro'})])]});`,
  );
  variant.put(
    'example/task.stories.tsx',
    variant.read('example/task.stories.tsx') +
      `\nexport const BadCleanup=meta.story({...scene({fixtureName:'base',fixtures:Base}),args:{title:'Bad cleanup'},beforeEach:()=>()=>new Promise<void>(()=>{})});\n`,
  );
  const worker = f.dev(tree, 'pool-dev');
  const dev = await worker.ready();
  const canvasId = f.registry.list().find((c) => c.path === realCanvas)!.id;
  const getCanvas = () => f.registry.detail(canvasId)!;
  const getMember = (name: string) =>
    getCanvas().members.find((m) => (name === 'base' ? !m.variant : m.variant?.endsWith(`/${name}.variant.tsx`)))!;
  const base = getMember('base'),
    a = getMember('a'),
    b = getMember('b');
  assert(base && a && b);
  await host.getByText('Pool states', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal(navigations, 0, 'Legacy document never admits v2');
  await host.evaluate(
    (id) => localStorage.setItem(`construct-camera:${id}`, JSON.stringify({ x: 60, y: 150, z: 0.25 })),
    canvasId,
  );
  const nextResponse = host.waitForResponse((r) => r.request().isNavigationRequest() && r.url().includes(`canvas=`));
  await host.getByText('Pool states', { exact: true }).click();
  const fresh = await nextResponse;
  assert(fresh.headers()['content-security-policy']?.includes(`frame-src ${dev.origin};`));
  assert(fresh.headers()['content-security-policy']?.includes(`connect-src 'self' ${dev.origin};`));
  const all = [base.id, a.id, b.id];
  await host.getByRole('button', { name: 'Compare live' }).click();
  const initial = await readyMembers(host, all);
  assert.equal(navigations, 3);
  assert(initial.length <= Number(await host.getByTestId('canvas-pool').getAttribute('data-capacity')));
  const byMember = (items: Row[], id: string) => items.find((row) => row.member === id)!;
  console.log('T7 real Host initial ready', JSON.stringify(initial));

  // Neither layout nor index title changes retire matching documents.
  const old = getCanvas(),
    cap = await f.capability(canvasId);
  const layout = await fetch(new URL('/__construct/v2/layout', cap.origin), {
    method: 'POST',
    headers: { origin: f.hostOrigin, authorization: `Bearer ${cap.capability}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      type: 'edit',
      canvasId,
      semanticRevision: old.semanticRevision,
      layoutRevision: old.layout.revision,
      edits: [{ type: 'set-position', key: base.key, x: 20, y: 15 }],
    }),
  });
  assert.equal(layout.status, 200, await layout.clone().text());
  const rev = (await layout.json()).revision;
  await f.registry.poll();
  await host.waitForFunction(
    (r) =>
      document.querySelector('[data-testid="construct-canvas-document"]')?.getAttribute('data-layout-revision') === r,
    rev,
  );
  variant.put(realCanvas, variant.read(realCanvas).replace('Pool states', 'Pool states renamed'));
  await host.getByText('Pool states renamed', { exact: true }).waitFor({ timeout: 30000 });
  assert.deepEqual(await rows(host), initial);
  assert.equal(navigations, 3);

  // Hold a genuine background pan while only A's private graph changes.
  await host.mouse.move(1380, 800);
  await host.mouse.down();
  await host.mouse.move(1360, 780, { steps: 4 });
  await host.waitForFunction(
    () => document.querySelector('[data-testid="canvas-pool"]')?.getAttribute('data-gesture') === 'true',
  );
  variant.put('example/drafts/example/a/leaf.tsx', variant.leaf('A_EDIT'));
  const deadline = performance.now() + 30000;
  while (getMember('a').graphRevision === a.graphRevision) {
    assert(performance.now() < deadline, 'A graph revision did not change');
    await Bun.sleep(50);
  }
  await Bun.sleep(300);
  assert.equal(navigations, 3, 'No expensive admission during pan');
  assert.equal(getMember('b').graphRevision, b.graphRevision);
  assert.equal(getMember('base').graphRevision, base.graphRevision);
  await host.mouse.up();
  await host.waitForFunction(
    ({ member, prior }) =>
      [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-slot]')].some(
        (el) =>
          el.dataset.poolMember === member &&
          el.dataset.documentId !== prior &&
          el.dataset.poolPhase === 'ready' &&
          getComputedStyle(el).visibility === 'visible',
      ),
    { member: a.id, prior: byMember(initial, a.id).document },
    { timeout: 45000 },
  );
  const afterHmr = await readyMembers(host, all);
  assert.deepEqual(byMember(afterHmr, b.id), byMember(initial, b.id));
  assert.deepEqual(byMember(afterHmr, base.id), byMember(initial, base.id));
  assert.equal(byMember(afterHmr, a.id).slot, byMember(initial, a.id).slot);
  const updated = host.frameLocator(`iframe[data-pool-member="${a.id}"]`).getByTestId('scope-leaf');
  assert((await updated.textContent())?.includes('A_EDIT_LEAF'));
  assert.equal(navigations, 4);

  // One actual live document can be reset after Frame-only ACK; beforeAll
  // remains until document close. Reject stale and unsupported commands.
  const lc = f.registry.detail(f.registry.list().find((c) => c.path === 'example/lifecycle.canvas.ts')!.id)!;
  const member = (name: string) => lc.members.find((m) => m.title === name)!;
  const admit = (name: string, controlled = false) => {
    const m = member(name);
    return admissionFor(lc, m, bootFor(m, { mode: 'canvas' }), {
      ...m.assignment,
      playMode: controlled ? 'controlled' : 'auto',
    });
  };
  await test.goto(`${f.hostOrigin}/__test/pool`);
  await test.waitForFunction(() => !!Reflect.get(window, '__constructTestBridge'));
  const first = await admit('Overview');
  await bridge('start', first);
  const initialReady = await bridge('ready');
  expectOutcome(initialReady, true);
  const original = await read();
  assert(original.features.includes('mountFrame'));
  assert((await trace()).trace.includes('play:second'));
  expectOutcome(await bridge('command', { type: 'updateArgs', args: [] }), false, 'InvalidCommand');
  expectOutcome(await bridge('frame', original.generation), true);
  assert((await read()).joined);
  let lifecycle = (await trace()).trace as string[];
  assert(lifecycle.includes('release-end:base'));
  assert(!lifecycle.includes('beforeAll-release-start'));
  const secondAssignment = { ...first.assignment, args: { title: 'Frame reuse' }, fixture: 'huge' };
  const second = await admissionFor(lc, member('Overview'), first.boot, secondAssignment);
  assert(await bridge('canReuse', second));
  expectOutcome(await bridge('mount', second), true);
  const reused = await read();
  assert.equal(reused.generation, original.generation + 1);
  assert.equal(reused.documentId, original.documentId);
  assert.equal(reused.state.args.title, 'Frame reuse');
  assert(reused.state.selection.some((s: { fixture: string }) => s.fixture === 'huge'));
  lifecycle = (await trace()).trace;
  assert.equal(lifecycle.filter((v) => v === 'beforeAll').length, 1);
  assert.deepEqual((await trace()).acquired, ['base', 'huge']);
  expectOutcome(await bridge('frame', original.generation), true);
  assert.equal((await read()).phase, 'ready');
  const differentBoot = await admissionFor(
    lc,
    member('Overview'),
    bootFor(member('Overview'), { mode: 'canvas', theme: 'dark' }),
    secondAssignment,
  );
  assert.equal(await bridge('canReuse', differentBoot), false);
  expectOutcome(await bridge('command', { type: 'updateArgs', args: { title: 'Reset args' } }), true);
  assert.equal((await read()).generation, reused.generation + 1);
  assert.equal((await read()).state.args.title, 'Reset args');
  expectOutcome(await bridge('document'), true);
  assert((await read()).joined);
  lifecycle = (await trace()).trace;
  assert(lifecycle.includes('release-end:huge'));
  assert(lifecycle.includes('beforeAll-release-end'));
  expectOutcome(await bridge('command', { type: 'awaitIdle' }), false, 'NotReady');
  console.log(
    'T7 same-document lifecycle receipt',
    hashBytes(JSON.stringify({ initial: original.generation, reused: reused.generation, trace: lifecycle })),
    lifecycle,
  );

  // The production pool itself uses that path for desired assignment
  // changes; off-gesture scheduling and different-boot navigation.
  await bridge('initPool', canvasDocumentPolicy(lc, f.hostOrigin));
  const desired = (admission: FrameAdmission) => ({
    canvas: lc,
    member: member('Overview'),
    boot: admission.boot,
    assignment: admission.assignment,
  });
  await bridge('poolDesired', [desired(first)], 1);
  await test.waitForFunction(
    () =>
      Reflect.get(window, '__constructTestBridge')
        .poolSnapshot()
        .slots.some((s: { admitted: boolean }) => s.admitted),
    undefined,
    { timeout: 30000 },
  );
  const pooled = (await bridge('poolSnapshot')).slots[0];
  await bridge('poolGesture', true);
  await bridge('poolDesired', [desired(second)], 1);
  await Bun.sleep(300);
  assert.equal(
    (await bridge('poolSnapshot')).events.filter((e: { type: string }) => e.type === 'navigation').length,
    1,
  );
  await bridge('poolGesture', false);
  await test.waitForFunction(
    (gen) =>
      Reflect.get(window, '__constructTestBridge')
        .poolSnapshot()
        .slots.some((s: { admitted: boolean; generation: number }) => s.admitted && s.generation > gen),
    pooled.generation,
    { timeout: 30000 },
  );
  const pooledReuse = (await bridge('poolSnapshot')).slots[0];
  assert.equal(pooledReuse.documentId, pooled.documentId);
  assert.equal(pooledReuse.slotId, pooled.slotId);
  await bridge('poolDesired', [desired(differentBoot)], 1);
  await test.waitForFunction(
    (id) =>
      Reflect.get(window, '__constructTestBridge')
        .poolSnapshot()
        .slots.some((s: { admitted: boolean; documentId: string }) => s.admitted && s.documentId !== id),
    pooled.documentId,
    { timeout: 30000 },
  );
  const pooledNext = await bridge('poolSnapshot');
  const ordered = pooledNext.events
    .filter((e: { type: string }) => e.type !== 'bridge')
    .map((e: { type: string }) => e.type);
  assert.deepEqual(ordered, ['navigation', 'frame-disposed', 'frame-reuse', 'document-disposed', 'navigation']);
  assert.equal(pooledNext.slots.length, 1);
  await bridge('poolClose');
  assert.equal((await bridge('poolSnapshot')).slots.length, 0);

  // Cancel actual loader, Script, and successor update, not elapsed
  // synthetic promises. The same document port is kept through ACK.
  await bridge('start', await admit('Delayed'));
  await test.waitForFunction(() => Reflect.get(window, '__constructTestBridge').snapshot().generation > 0);
  const waitTrace = async (marker: string) => {
    const renderer = test.frames().find((fr) => fr !== test.mainFrame())!;
    await renderer.waitForFunction((m) => Reflect.get(window, '__constructDiagnostics')?.().trace.includes(m), marker);
  };
  await waitTrace('loader:delayed-start');
  expectOutcome(await bridge('document'), true);
  assert((await trace()).trace.includes('loader:delayed-end'));
  assert(!(await read()).events.some((e: { type: string }) => e.type === 'ready'));

  await bridge('start', await admit('DelayedScript', true));
  expectOutcome(await bridge('ready'), true);
  const step = bridge('command', { type: 'runScript' });
  await waitTrace('script:delayed-start');
  expectOutcome(await bridge('command', { type: 'stepScript' }), false, 'NotReady');
  expectOutcome(await bridge('document'), true);
  expectOutcome(await step, false, 'Cancelled');
  assert((await trace()).trace.includes('script:delayed-end'));
  assert(!(await trace()).trace.includes('script:late-click'));

  await bridge('start', await admit('Delayed'));
  expectOutcome(await bridge('ready'), true);
  const reset = bridge('command', { type: 'updateArgs', args: { title: 'Retire successor' } });
  await test.waitForFunction(() => Reflect.get(window, '__constructTestBridge').snapshot().generation === 2);
  expectOutcome(await bridge('document'), true);
  expectOutcome(await reset, false, 'Cancelled');
  assert(
    !(await read()).events.some((e: { type: string; generation?: number }) => e.type === 'ready' && e.generation === 2),
  );

  // Nonterminating beforeEach cleanup is never a successful reuse.
  await bridge('start', await admit('BadCleanup'), 4500);
  expectOutcome(await bridge('ready'), true);
  expectOutcome(await bridge('document'), false);
  assert.equal((await read()).phase, 'failed');
  assert(!(await read()).events.some((e: { type: string }) => e.type === 'disposed'));
  // Capture documents advertise no interactive features. Keep the
  // real unsupported-feature assertion after all P2 live features land.
  await bridge('start', await admissionFor(lc, member('Overview'), bootFor(member('Overview'))));
  expectOutcome(await bridge('ready'), true);
  expectOutcome(
    await bridge('command', { type: 'setScroll', surface: 'root', x: 0, y: 0 }),
    false,
    'UnsupportedFeature',
  );
  expectOutcome(await bridge('document'), true);
  await test.close();

  // Real Host route loss: retire while old loopback renderer is available
  // for its async cleanup; pagehide flush carries the ordered ACK receipts.
  const staleCap = await f.capability(canvasId);
  await f.retire(worker.lease());
  await host.waitForFunction(
    () =>
      document.querySelector('[data-testid="construct-canvas-document"]')?.getAttribute('data-policy-origin') ===
      'none',
    undefined,
    { timeout: 30000 },
  );
  assert.equal(await host.getByTestId('construct-canvas-document').getAttribute('data-write-ready'), 'false');
  assert.equal((await rows(host)).length, 0);
  const revokedResponse = await fetch(canvasUrl(f.hostOrigin, { canvas: canvasId }));
  assert(revokedResponse.headers.get('content-security-policy')?.includes("frame-src 'none'"));
  assert(!revokedResponse.headers.get('content-security-policy')?.includes(dev.origin));
  assert.equal(
    (
      await fetch(new URL('/__construct/v2/layout', dev.origin), {
        method: 'POST',
        headers: {
          origin: f.hostOrigin,
          authorization: `Bearer ${staleCap.capability}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          type: 'edit',
          canvasId,
          semanticRevision: getCanvas().semanticRevision,
          layoutRevision: getCanvas().layout.revision,
          edits: [],
        }),
      })
    ).ok,
    false,
  );
  for (const row of [...afterHmr, byMember(initial, a.id)]) {
    await untilValue(
      () => hostEvents.find((e) => e.event === 'host.canvas_document_disposed' && e.attrs?.document === row.document),
      10000,
    );
  }
  const oldA = hostEvents.findIndex(
    (e) => e.event === 'host.canvas_document_disposed' && e.attrs?.document === byMember(initial, a.id).document,
  );
  const newA = hostEvents.findIndex(
    (e) => e.event === 'host.canvas_navigation' && e.attrs?.document === byMember(afterHmr, a.id).document,
  );
  assert(oldA >= 0 && newA > oldA);
  await worker.stop();
  const successor = f.dev(tree, 'pool-successor');
  const next = await successor.ready();
  assert.notEqual(next.sessionId, dev.sessionId);
  assert.notEqual(next.origin, dev.origin);
  await host.waitForFunction(
    (origin) =>
      document.querySelector('[data-testid="construct-canvas-document"]')?.getAttribute('data-policy-origin') ===
      origin,
    next.origin,
    { timeout: 30000 },
  );
  await host.getByRole('button', { name: 'Compare live' }).click();
  const successorRows = await readyMembers(host, all);
  assert(successorRows.every((row) => !afterHmr.some((prior) => prior.document === row.document)));
  assert(!errors.length, errors.join('\n'));
  console.log(
    'T7 live revision/CSP/pool receipt',
    JSON.stringify({
      initial,
      afterHmr,
      successor: successorRows,
      ordered,
      retired: hostEvents.filter((e) => e.event === 'host.canvas_document_disposed'),
      navigations,
    }),
  );
  console.log('T7 browser pool and actual lifecycle passed.');
} finally {
  await context.close();
  await f.dispose();
  await browser.close();
}
