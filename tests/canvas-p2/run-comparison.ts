import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import type { CanvasMountAssignment } from '../../packages/construct-core/src/assignment';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { browserHarness, diag, expectOutcome, readyFrame, testBridge } from './browser-harness';
import { realCanvas, realSidecar } from './dev-harness';
import { installVariants } from './variant-fixture';

const { f, browser, close } = await browserHarness();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'light' });
const host = await context.newPage(),
  test = await context.newPage();
try {
  const tree = f.tree(),
    put = (name: string, text: string) => fs.writeFileSync(path.join(tree.root, name), text),
    read = (name: string) => fs.readFileSync(path.join(tree.root, name), 'utf8');
  put(
    'example/task.view.tsx',
    read('example/task.view.tsx')
      .replace('readonly title: string;', 'readonly title: string;\n  readonly scrollRef?: React.Ref<HTMLDivElement>;')
      .replace(
        '<div className="items" data-testid="task-count">',
        '<div ref={props.scrollRef} tabIndex={0} className="items" data-testid="task-count" style={{height:120,overflow:"auto"}}>',
      )
      .replace(
        '{children}\n    </main>',
        '{children}<div data-testid="root-scroll-anchor" tabIndex={0} style={{height:1900}}>Root scroll</div>\n    </main>',
      ),
  );
  put(
    'example/task.connector.tsx',
    read('example/task.connector.tsx')
      // The production package registers with the surfaces the Frame provides.
      .replace(/^/, "import { useScrollSurface } from '@construct/runtime/react';\n")
      .replace(
        '  const result = useConstructResult(tasks);',
        '  const scrollRef=useScrollSurface("tasks");\n  const result = useConstructResult(tasks);',
      )
      .replace('      title={title}', '      title={title}\n      scrollRef={scrollRef}'),
  );
  put(
    'example/task.stories.tsx',
    read('example/task.stories.tsx')
      .replace('import { emptyFixture,', 'import { bindAction, emptyFixture,')
      .replace(
        "import type { StoryContext } from '@construct/react/story';",
        "import type { StoryContext } from '@construct/react/story';\nimport { Effect } from 'effect';",
      )
      .replace(
        '    parameters: { construct: { bar: false } },',
        `    controls:{actions:[bindAction({key:'slow',label:'Slow action'},registry=>Effect.gen(function*(){
      recordTrace('group-action-start');yield* Effect.sleep(1200);registry.update(selection,n=>n+1);recordTrace('group-action-end');
    }))]},
    parameters:{construct:{bar:[{type:'Bar',id:'root',children:['slow']},{type:'Action',id:'slow',label:'Slow action',action:'slow'}]}},`,
      ),
  );
  const fixtureSource = read('example/task.fixtures.ts')
    .replace('import { effectFixture,', 'import { type FixtureDefinition, effectFixture,')
    .replace('export const alternatives = {', 'export const alternatives:Record<string,FixtureDefinition> = {');
  put('example/task.fixtures.ts', fixtureSource);
  const v = installVariants(tree.root);
  v.put(
    'example/drafts/example/a/fixtures.ts',
    fixtureSource
      .replace("  empty: { layer: tasksFixture('empty', { count: 0 }) },\n", '')
      .replace("from '../trace'", "from '../../../../trace'")
      .replace("from './task.domain'", "from '@/task.domain'")
      .replace("from './task.service'", "from '@/task.service'"),
  );
  v.put(
    'example/drafts/example/a.variant.tsx',
    v.descriptor({
      args: { title: 'A tasks' },
      fixture: 'huge',
      modules: [...v.maps('a'), { from: '../../task.fixtures.ts', to: './a/fixtures.ts' }],
    }),
  );

  // A is a real scoped module/args alternative; B is Fixture-only.
  v.put('example/drafts/example/b.variant.tsx', v.descriptor({ fixture: 'empty' }));
  // Same typed View props, but A intentionally does not expose the optional named surface.
  v.put(
    'example/drafts/example/a/outer.tsx',
    v.read('example/drafts/example/a/outer.tsx').replace('ref={props.scrollRef}', ''),
  );
  v.put(
    realCanvas,
    `import {canvas,section,variants} from '@construct/core/canvas';import {Overview} from './task.stories';export default canvas({title:'Compare states',sections:[section('Compare',[variants(Overview,'./drafts/example/*.variant.tsx')])]});`,
  );
  v.put(realSidecar, '{"version":1,"positions":[]}\n');
  const sidecar = read(realSidecar);
  const worker = f.dev(tree, 'comparison-dev');
  await worker.ready();
  const c = f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  const base = c.members.find((m) => !m.variant)!,
    a = c.members.find((m) => m.variant?.endsWith('/a.variant.tsx'))!,
    b = c.members.find((m) => m.variant?.endsWith('/b.variant.tsx'))!;
  const members = [base, a, b];
  assert(
    members.every((m) => m.status === 'static-only'),
    JSON.stringify(members.map((m) => m.diagnostics)),
  );
  await host.goto(f.hostOrigin);
  await host.evaluate(
    (id) => localStorage.setItem(`construct-camera:${id}`, JSON.stringify({ x: 60, y: 150, z: 0.25 })),
    c.id,
  );
  await host.goto(canvasUrl(f.hostOrigin, { canvas: c.id }));
  await host.bringToFront();
  const startComparison = () => host.getByRole('button', { name: 'Compare live' }).click();
  await startComparison();
  const ready = async () => Promise.all(members.map((m) => readyFrame(host, m.id)));
  async function provider(id: string, name: string) {
    const deadline = performance.now() + 45000;
    for (;;) {
      try {
        const fr = await readyFrame(host, id),
          value = await diag(fr);
        if (value.acquired.at(-1) === name) return value;
      } catch {}
      assert(performance.now() < deadline, `Provider not applied: ${id} ${name}`);
      await Bun.sleep(50);
    }
  }
  const audits = async (names: string[]) => Promise.all(members.map((m, i) => provider(m.id, names[i]!)));
  const initial = await audits(['base', 'huge', 'empty']);
  console.log('T10 initial providers', JSON.stringify(initial.map((v) => v.acquired)));
  assert.deepEqual(
    initial.map((v) => v.acquired),
    [['base'], ['huge'], ['empty']],
  );
  assert.deepEqual(
    initial.map((v) => v.args.title),
    ['Overview tasks', 'A tasks', 'Overview tasks'],
  );
  const status = (id: string) => host.getByTestId(`canvas-member-${id}`).getAttribute('data-fixture-sync-status');
  assert.deepEqual(await Promise.all(members.map((m) => status(m.id))), ['declared', 'declared', 'declared']);
  await host.getByTestId(`layout-handle-${base.id}`).click();
  const picker = host.getByRole('dialog', { name: 'Story' });
  const choose = async (label: string) => {
    await host.getByRole('button', { name: 'Fixture sync', exact: true }).click();
    await picker.getByRole('menuitem', { name: label, exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
  };
  const waitGroup = async (expected: string) => {
    console.log('T10 wait group', expected);
    try {
      await host.waitForFunction(
        ({ ids, expected }) =>
          ids.every(
            (id) =>
              document.querySelector(`[data-canvas-member="${id}"]`)?.getAttribute('data-fixture-sync-status') ===
              expected,
          ),
        { ids: members.map((m) => m.id), expected },
        { timeout: 45000 },
      );
    } catch (error) {
      console.log(
        'T10 group diagnostic',
        JSON.stringify(
          await host.evaluate(() => ({
            url: location.href,
            members: [...document.querySelectorAll<HTMLElement>('[data-canvas-member]')].map((e) => ({
              id: e.dataset.canvasMember,
              fixture: e.dataset.fixtureSyncStatus,
              scroll: e.dataset.scrollSyncStatus,
            })),
            slots: [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-slot]')].map((e) => ({
              member: e.dataset.poolMember,
              phase: e.dataset.poolPhase,
              gen: e.dataset.generation,
              visible: getComputedStyle(e).visibility,
            })),
            text: document.body.textContent.slice(0, 3000),
            capacity: document.querySelector('[data-testid="canvas-pool"]')?.getAttribute('data-capacity'),
            tier: document.documentElement.dataset.constructTier,
          })),
        ),
      );
      throw error;
    }
  };
  const clearAndSettle = async () => {
    const before = await host.locator('iframe[data-pool-phase="ready"]').evaluateAll((els) =>
      els
        .filter(
          (el) =>
            document
              .querySelector(`[data-canvas-member="${(el as HTMLIFrameElement).dataset.poolMember}"]`)
              ?.getAttribute('data-fixture-sync-status') === 'applied',
        )
        .map((el) => ({
          member: (el as HTMLIFrameElement).dataset.poolMember,
          document: (el as HTMLIFrameElement).dataset.documentId,
          generation: (el as HTMLIFrameElement).dataset.generation,
        })),
    );
    await choose('Clear Fixture override');
    await host.waitForFunction(
      (prior) =>
        prior.every((row) =>
          [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')].some(
            (el) =>
              el.dataset.poolMember === row.member &&
              (el.dataset.documentId !== row.document || el.dataset.generation !== row.generation) &&
              getComputedStyle(el).visibility === 'visible',
          ),
        ),
      before,
      { timeout: 45000 },
    );
  };
  // One actual type-compatible scoped Fixture catalogue lacks empty.
  // A compatible group action must not touch that member or claim success.
  await choose('slot-2 · empty');
  await host.waitForFunction(
    ({ base, a, b }) => {
      const status = (id: string) =>
        document.querySelector(`[data-canvas-member="${id}"]`)?.getAttribute('data-fixture-sync-status');
      return status(base) === 'applied' && status(b) === 'applied' && status(a) === 'incompatible';
    },
    { base: base.id, a: a.id, b: b.id },
    { timeout: 30000 },
  );
  assert.deepEqual((await diag(await readyFrame(host, a.id))).acquired, ['huge']);
  await provider(base.id, 'empty');
  await provider(b.id, 'empty');
  await clearAndSettle();
  await audits(['base', 'huge', 'empty']);
  // Busy real Model action in a staged member. Group choice waits for
  // that operation; the next fresh Frame gets only the selected provider.
  await host.getByRole('button', { name: 'Focus selected frame' }).click();
  const staged = await readyFrame(host, base.id);
  await host.getByLabel('Story Bar', { exact: true }).getByRole('button', { name: 'Slow action' }).click();
  await staged.waitForFunction(() =>
    Reflect.get(window, '__constructDiagnostics')().trace.includes('group-action-start'),
  );
  await choose('slot-2 · huge');
  const afterBusy = await provider(base.id, 'huge');
  console.log('T10 busy action settled', JSON.stringify(afterBusy.acquired));
  assert.equal(afterBusy.trace.filter((t: string) => t === 'group-action-start').length, 1);
  assert(afterBusy.trace.includes('group-action-end'));
  assert(afterBusy.trace.indexOf('group-action-end') < afterBusy.trace.lastIndexOf('release-start:base'));
  assert.equal(afterBusy.selectionValue, 4, 'Group reset does not retain transient action state');
  await host.getByRole('button', { name: 'Back to Canvas' }).click();
  await startComparison();
  await waitGroup('applied');
  await audits(['huge', 'huge', 'huge']);
  await clearAndSettle();
  const restored = await audits(['base', 'huge', 'empty']);
  console.log('T10 restored declared', JSON.stringify(restored.map((v) => v.acquired)));
  await waitGroup('declared');

  // A preset is a single replace-before-acquisition admission, never
  // acquire a default then switch to the preset.
  await choose('slot-2 · huge · Latency slow');
  await waitGroup('applied');
  const slow = await audits(['huge-slow', 'huge-slow', 'huge-slow']);
  for (let i = 0; i < 3; i++) assert.equal(slow[i]!.acquired.length, restored[i]!.acquired.length + 1);
  await choose('slot-2 · base · Failure unavailable');
  await waitGroup('applied');
  const failed = await audits(['failure', 'failure', 'failure']);
  for (let i = 0; i < 3; i++) assert.equal(failed[i]!.acquired.length, slow[i]!.acquired.length + 1);
  assert(failed.every((v) => v.text.includes('Tasks unavailable')));
  await clearAndSettle();
  await audits(['base', 'huge', 'empty']);

  // Focus retires siblings. Zoom alone no longer changes admission.
  const zoom = async (label: string) => {
    await host.getByRole('button', { name: /^[0-9]+%$/ }).click();
    await host.getByRole('menuitem', { name: label, exact: true }).click();
  };
  await zoom('Zoom to selection');
  await host.getByRole('button', { name: 'Focus selected frame' }).click();
  await host.locator(`iframe[data-pool-member="${b.id}"]`).waitFor({ state: 'detached', timeout: 30000 });
  await choose('slot-2 · huge');
  await provider(base.id, 'huge');
  await host.getByRole('button', { name: 'Back to Canvas' }).click();
  assert.equal(await status(b.id), 'pending');
  await host.getByRole('button', { name: 'Fixture sync' }).click();
  assert.equal(await picker.getByTestId('group-fixture-status').textContent(), 'Mixed / pending');
  await host.keyboard.press('Escape');
  await picker.waitFor({ state: 'hidden' });
  await zoom('Zoom to fit');
  await startComparison();
  await waitGroup('applied');
  const admitted = await audits(['huge', 'huge', 'huge']);
  console.log('T10 offscreen readmitted', JSON.stringify(admitted.map((v) => v.acquired)));
  assert.deepEqual(
    admitted[2]!.acquired,
    ['huge'],
    'Offscreen Fixture-only member never acquired its overridden default',
  );
  assert.equal(admitted[2]!.args.title, 'Overview tasks');

  // Actual trusted user scroll on a registered surface, with an intentionally
  // missing sibling surface. No action/Script replay and no scroll echo.
  const frames = await ready();
  const fraction = async (fr: (typeof frames)[number], surface: string) =>
    fr.evaluate((surface) => {
      const el = surface === 'root' ? document.scrollingElement : document.querySelector('[data-testid="task-count"]');
      if (!el) return 0;
      return el.scrollHeight > el.clientHeight ? el.scrollTop / (el.scrollHeight - el.clientHeight) : 0;
    }, surface);
  const scrollInput = async (fr: (typeof frames)[number], selector: string) => {
    // Chromium's local scaled cross-origin CDP wheel delivers the trusted
    // event but does not always perform the default scroll. Use a real
    // native keyboard PageDown on the focusable surface, not scrollTop
    // injection, to verify the Host's user-driven synchronization.
    await fr.evaluate(() => {
      Reflect.set(window, '__testScrollKey', null);
      document.addEventListener(
        'keydown',
        (event) => {
          Reflect.set(window, '__testScrollKey', { trusted: event.isTrusted, key: event.key });
        },
        { once: true, capture: true },
      );
    });
    await fr.getByTestId(selector).press('PageDown');
    assert.deepEqual(await fr.evaluate(() => Reflect.get(window, '__testScrollKey')), {
      trusted: true,
      key: 'PageDown',
    });
  };
  async function waitFraction(fr: (typeof frames)[number], surface: string, expected: number) {
    const deadline = performance.now() + 15000;
    while (Math.abs((await fraction(fr, surface)) - expected) > 0.025) {
      assert(performance.now() < deadline, `Scroll not synchronized: ${surface}`);
      await Bun.sleep(50);
    }
  }
  await scrollInput(frames[0]!, 'task-count');
  await frames[0]!.waitForFunction(() => {
    const el = document.querySelector('[data-testid="task-count"]');
    return !!el && el.scrollTop > 0;
  });
  await Bun.sleep(400);
  const named = await fraction(frames[0]!, 'tasks');
  console.log('T10 named fraction', named);
  assert(named > 0);
  await waitFraction(frames[2]!, 'tasks', named);
  await host.waitForFunction(
    (id) =>
      document.querySelector(`[data-canvas-member="${id}"]`)?.getAttribute('data-scroll-sync-status') === 'unsynced',
    a.id,
    { timeout: 15000 },
  );
  await scrollInput(frames[0]!, 'root-scroll-anchor');
  await frames[0]!.waitForFunction(() => Number(document.scrollingElement?.scrollTop) > 0);
  await Bun.sleep(400);
  const root = await fraction(frames[0]!, 'root');
  console.log('T10 root fraction', root);
  assert(root > 0);
  await waitFraction(frames[1]!, 'root', root);
  await waitFraction(frames[2]!, 'root', root);
  await Bun.sleep(300);
  assert(
    Math.abs((await fraction(frames[0]!, 'root')) - root) < 0.025,
    'Applied sibling scroll never echoes into origin',
  );
  assert((await Promise.all(frames.map(diag))).every((v) => v.selectionValue === 4));

  // A retired member restores the desired scroll on its own fresh ready
  // generation, and still acquires only the active selected provider.
  await zoom('Zoom to selection');
  await host.getByRole('button', { name: 'Focus selected frame' }).click();
  await host.locator(`iframe[data-pool-member="${b.id}"]`).waitFor({ state: 'detached', timeout: 30000 });
  await host.getByRole('button', { name: 'Back to Canvas' }).click();
  await zoom('Zoom to fit');
  await startComparison();
  const rejoined = await readyFrame(host, b.id);
  await waitFraction(rejoined, 'root', root);
  await waitFraction(rejoined, 'tasks', named);
  assert.deepEqual((await diag(rejoined)).acquired, ['huge']);
  await clearAndSettle();
  await audits(['base', 'huge', 'empty']);
  await waitGroup('declared');

  // Shared explicit device/appearance applies to all members, not the
  // selected Story alone, and never mutates the layout sidecar.
  const chooseDevice = async (label: string) => {
    await host.getByRole('button', { name: 'Device', exact: true }).click();
    await picker.getByRole('menuitem', { name: label, exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
  };
  await chooseDevice('iPad Pro 11"');
  await chooseDevice('Landscape');
  await chooseDevice('PWA');
  await chooseDevice('Dark');
  await host.waitForFunction(
    (ids) =>
      ids.every((id) => {
        const el = [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')].find(
          (el) => el.dataset.poolMember === id,
        );
        if (!el) return false;
        const boot = JSON.parse(new URL(el.src).searchParams.get('boot') ?? '{}');
        return (
          boot.device === 'ipadPro11' &&
          boot.orientation === 'landscape' &&
          boot.shell === 'pwa' &&
          boot.theme === 'dark'
        );
      }),
    members.map((m) => m.id),
    { timeout: 45000 },
  );
  assert.equal(read(realSidecar), sidecar);
  await choose('slot-2 · huge');
  await waitGroup('applied');
  await host.reload();
  await startComparison();
  const newSession = await audits(['base', 'huge', 'empty']);
  assert.deepEqual(
    newSession.map((v) => v.acquired),
    [['base'], ['huge'], ['empty']],
  );
  await waitGroup('declared');
  const persistedBoots = await host
    .locator('iframe[data-pool-phase="ready"]')
    .evaluateAll((els) =>
      els.map((el) => JSON.parse(new URL((el as HTMLIFrameElement).src).searchParams.get('boot') ?? '{}')),
    );
  assert.equal(persistedBoots.length, 3);
  assert(
    persistedBoots.every(
      (boot) =>
        boot.device === 'ipadPro11' &&
        boot.orientation === 'landscape' &&
        boot.shell === 'pwa' &&
        boot.theme === 'dark',
    ),
  );
  await host.close();

  // Real endpoint validates an unknown overlay slot before acquiring any
  // provider; applied scroll report is correlated and produces no user echo.
  await test.goto(`${f.hostOrigin}/__test/pool?canvas=${encodeURIComponent(c.id)}`);
  await test.bringToFront();
  await test.waitForFunction(() => !!Reflect.get(window, '__constructTestBridge'));
  const bridge = testBridge(test);
  const invalid: CanvasMountAssignment = {
    ...b.assignment,
    selectionOverrides: [{ slot: 'unknown', fixture: 'huge' }],
  };
  await bridge('start', await admissionFor(c, b, bootFor(b, { mode: 'canvas' }), invalid));
  expectOutcome(await bridge('ready'), false, 'InvalidFixture');
  const actual = test.frames().find((fr) => fr !== test.mainFrame())!;
  assert.deepEqual((await diag(actual)).acquired, []);
  expectOutcome(await bridge('document'), true);
  const valid: CanvasMountAssignment = { ...b.assignment, selectionOverrides: [{ slot: 'slot-2', fixture: 'huge' }] };
  await bridge('start', await admissionFor(c, b, bootFor(b, { mode: 'canvas' }), valid));
  expectOutcome(await bridge('ready'), true);
  expectOutcome(
    await bridge('command', { type: 'setScroll', surface: 'missing-surface', x: 0, y: 0.5 }),
    false,
    'InvalidTarget',
  );
  expectOutcome(await bridge('command', { type: 'setScroll', surface: 'root', x: 2, y: 0.5 }), false, 'InvalidCommand');
  const result = await bridge('command', { type: 'setScroll', surface: 'root', x: 0, y: 0.5 });
  expectOutcome(result, true);
  await Bun.sleep(180);
  const events = (await bridge('snapshot')).events;
  assert(
    events.some(
      (e: { type: string; cause?: string; requestId?: string }) =>
        e.type === 'scroll' && e.cause === 'applied' && e.requestId === result.value.requestId,
    ),
  );
  assert(!events.some((e: { type: string; cause?: string }) => e.type === 'scroll' && e.cause === 'user'));
  expectOutcome(await bridge('document'), true);
  console.log(
    'T10 comparison receipt',
    hashBytes(
      JSON.stringify({
        initial: initial.map((v) => v.acquired),
        restored: restored.map((v) => v.acquired.at(-1)),
        slow: slow.map((v) => v.acquired.at(-1)),
        failed: failed.map((v) => v.acquired.at(-1)),
        offscreen: admitted[2]!.acquired,
        root,
        named,
        applied: result.value.state.scroll,
      }),
    ),
  );
  console.log(
    'T10 declared Fixture-only Variant, explicit sync/clear, busy/offscreen acquisition, preset, group geometry and correlated root/named scroll passed.',
  );
} finally {
  await context.close();
  await close();
}
