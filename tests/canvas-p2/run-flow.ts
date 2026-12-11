import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import type { IndexedMember } from '../../packages/construct-core/src/registry-contract';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { browserHarness, diag, expectOutcome, readyFrame, testBridge } from './browser-harness';
import { realCanvas, untilValue } from './dev-harness';

const { f, browser, close, telemetry } = await browserHarness();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const host = await context.newPage(),
  test = await context.newPage();
try {
  const tree = f.tree(),
    file = path.join(tree.root, 'example/task.stories.tsx');
  fs.writeFileSync(
    file,
    fs.readFileSync(file, 'utf8') +
      `
export const NextScene=meta.story({
 ...scene({fixtureName:'base',fixtures:Base,atoms:[seed(selection,10)],alternatives,latency,failures,loaders:[loader('next')]}),
 args:{title:'Next Scene'},render:({title})=><ScreenConnector title={title}/>,
 beforeEach:before('next'),afterEach:after('next'),
 play:scriptPlay<StoryContext<{title:string}>>(step('next action',async(context,signal)=>{
   await pause(32,signal);recordTrace('flow:next');await context.userEvent.click(context.canvas.getByTestId('increment'));
 })),
});
export const FailingScene=meta.story({
 ...scene({fixtureName:'base',fixtures:Base,atoms:[seed(selection,3)]}),
 args:{title:'Failing Scene'},render:({title})=><ScreenConnector title={title}/>,
 play:scriptPlay<StoryContext<{title:string}>>(step('fail',async()=>{recordTrace('flow:failure');throw new Error('Expected flow failure')})),
});
export const TimeoutScene=meta.story({
 ...scene({fixtureName:'base',fixtures:Base,atoms:[seed(selection,7)]}),
 args:{title:'Timeout Scene'},render:({title})=><ScreenConnector title={title}/>,
 play:scriptPlay<StoryContext<{title:string}>>(step('timeout',async(context,signal)=>{
   recordTrace('flow:timeout-start');try{await pause(7000,signal);await context.userEvent.click(context.canvas.getByTestId('increment'));recordTrace('flow:timeout-late');}finally{recordTrace('flow:timeout-end');}
 })),
});
export const LongDelayed=meta.story({
 ...scene({fixtureName:'base',fixtures:Base,atoms:[seed(selection,2)]}),
 args:{title:'Hold Scene'},render:({title})=><ScreenConnector title={title}/>,
 play:scriptPlay<StoryContext<{title:string}>>(step('hold',async(context,signal)=>{
   recordTrace('flow:hold-start');try{await pause(5500,signal);await context.userEvent.click(context.canvas.getByTestId('increment'));recordTrace('flow:hold-late');}finally{recordTrace('flow:hold-end');}
 })),
});
export const SlowCloseScene=meta.story({
 ...scene({fixtureName:'base',fixtures:Base}),
 args:{title:'Slow close Scene'},render:({title})=><ScreenConnector title={title}/>,
 beforeEach:()=>async()=>{recordTrace('flow:close-start');await pause(900);recordTrace('flow:close-end');},
 play:scriptPlay<StoryContext<{title:string}>>(step('close',()=>recordTrace('flow:close-step'))),
});
export const UnsettledScript=meta.story({
 ...scene({fixtureName:'base',fixtures:Base}),args:{title:'Unsettled Script'},
 play:scriptPlay<StoryContext<{title:string}>>(step('unsettled',async()=>{recordTrace('flow:unsettled');await new Promise<void>(()=>{});})),
});
export const EmptyScript=meta.story({
 ...scene({fixtureName:'base',fixtures:Base}),args:{title:'Empty script'},
 play:scriptPlay<StoryContext<{title:string}>>(),
});
export const ArbitraryPlay=meta.story({
 ...scene({fixtureName:'base',fixtures:Base}),args:{title:'Arbitrary play'},
 play:async()=>{recordTrace('flow:arbitrary-play')},
});
`,
  );
  const flowPath = 'example/flows.canvas.ts',
    invalidPath = 'example/invalid-flow.canvas.ts';
  fs.writeFileSync(
    path.join(tree.root, flowPath),
    `import {canvas,section,frame} from '@construct/core/canvas';
 import {Overview,NextScene,Second,FailingScene,TimeoutScene,LongDelayed,SlowCloseScene} from './task.stories';
 export default canvas({title:'Scene flows',sections:[
 section('Main flow',[frame('First',Overview,{device:'iphone18Pro'}),frame('Next',NextScene,{device:'ipadPro11',fixture:'huge'}),frame('Done',Second,{device:'iphone18Pro',fixture:'empty'})],{flow:['First','Next','Done']}),
 section('Error flow',[frame('Fail',FailingScene,{device:'iphone18Pro'}),frame('After failure',Second,{device:'iphone18Pro'})],{flow:['Fail','After failure']}),
 section('Timeout flow',[frame('Timeout',TimeoutScene,{device:'iphone18Pro'}),frame('After timeout',Second,{device:'iphone18Pro'})],{flow:['Timeout','After timeout']}),
 section('Cancel flow',[frame('Hold',LongDelayed,{device:'iphone18Pro'}),frame('After hold',Second,{device:'iphone18Pro'})],{flow:['Hold','After hold']}),
 section('Typed terminal flow',[frame('Before typed terminal',Overview,{device:'iphone18Pro'}),frame('Typed terminal',NextScene,{device:'iphone18Pro',fixture:'huge'})],{flow:['Before typed terminal','Typed terminal']}),
 section('Closing flow',[frame('Slow close',SlowCloseScene,{device:'iphone18Pro'}),frame('After close',Second,{device:'iphone18Pro'})],{flow:['Slow close','After close']})
 ]});`,
  );
  fs.writeFileSync(
    path.join(tree.root, invalidPath),
    `import {canvas,section,frame} from '@construct/core/canvas';
 import {Pure,Second,Overview,EmptyScript,ArbitraryPlay,UnsettledScript} from './task.stories';
 export default canvas({title:'Invalid flows',sections:[
 section('Not a Scene',[frame('Pure nonterminal',Pure,{device:'iphone18Pro'}),frame('Pure end',Second,{device:'iphone18Pro'})],{flow:['Pure nonterminal','Pure end']}),
 section('No typed Script',[frame('No script',Second,{device:'iphone18Pro'}),frame('No script end',Second,{device:'iphone18Pro'})],{flow:['No script','No script end']}),
 section('Empty typed Script',[frame('Empty script',EmptyScript,{device:'iphone18Pro'}),frame('Empty end',Second,{device:'iphone18Pro'})],{flow:['Empty script','Empty end']}),
 section('Arbitrary terminal',[frame('Good first',Overview,{device:'iphone18Pro'}),frame('Arbitrary terminal',ArbitraryPlay,{device:'iphone18Pro'})],{flow:['Good first','Arbitrary terminal']}),
 section('Unsettled Script',[frame('Unsettled',UnsettledScript,{device:'iphone18Pro'}),frame('After unsettled',Second,{device:'iphone18Pro'})],{flow:['Unsettled','After unsettled']})
 ]});`,
  );
  const worker = f.dev(tree, 'flow-dev');
  await worker.ready();
  const canvasFor = (name: string) => f.registry.detail(f.registry.list().find((c) => c.path === name)!.id)!;
  const regular = canvasFor(realCanvas),
    main = canvasFor(flowPath),
    invalid = canvasFor(invalidPath);
  for (const c of [regular, main, invalid]) {
    const bad = c.members.filter((m) => m.status !== 'static-only');
    assert.equal(c.status, 'live', JSON.stringify(c.diagnostics));
    assert.equal(bad.length, 0, JSON.stringify(bad.map((m) => ({ title: m.title, diagnostics: m.diagnostics }))));
  }
  const flowMember = (title: string) => main.members.find((m) => m.title === title)!;
  const ordinary = regular.members.find((m) => m.title === 'Review queue')!;
  const bridge = testBridge(test);
  const direct = () => test.frames().find((fr) => fr !== test.mainFrame())!;
  async function testParent(id: string) {
    await test.goto(`${f.hostOrigin}/__test/pool?canvas=${encodeURIComponent(id)}`);
    await test.bringToFront();
    await test.waitForFunction(() => !!Reflect.get(window, '__constructTestBridge'));
  }
  await testParent(regular.id);
  await bridge('start', await admissionFor(regular, ordinary, bootFor(ordinary, { mode: 'canvas' })));
  expectOutcome(await bridge('ready'), true);
  const normal = await diag(direct());
  assert.equal(normal.selectionValue, 4);
  assert.equal(normal.trace.filter((v: string) => v === 'play:second').length, 1);
  expectOutcome(await bridge('command', { type: 'runScript' }), false, 'InvalidMode');
  expectOutcome(await bridge('document'), true);
  await testParent(invalid.id);
  for (const [title, tag] of [
    ['Pure nonterminal', 'InvalidFlowScene'],
    ['No script', 'InvalidFlowScript'],
    ['Empty script', 'InvalidFlowScript'],
    ['Arbitrary terminal', 'InvalidFlowScript'],
  ] as const) {
    const member = invalid.members.find((m) => m.title === title)!;
    assert.equal(member.status, 'static-only', JSON.stringify(member.diagnostics));
    await bridge(
      'start',
      await admissionFor(invalid, member, bootFor(member, { mode: 'canvas' }), {
        ...member.assignment,
        playMode: 'controlled',
      }),
    );
    expectOutcome(await bridge('ready'), false, tag);
    assert.deepEqual((await diag(direct())).acquired, []);
    assert(!(await diag(direct())).trace.includes('flow:arbitrary-play'));
    expectOutcome(await bridge('document'), true);
  }
  // Exact terminal negative admission has no generation or lifecycle;
  // the subsequent normal mount is the actual Scene and releases once.
  await testParent(main.id);
  const done = flowMember('Done');
  await bridge(
    'start',
    await admissionFor(main, done, bootFor(done, { mode: 'canvas' }), { ...done.assignment, playMode: 'controlled' }),
  );
  expectOutcome(await bridge('ready'), false, 'FlowTerminalNoPlay');
  assert.equal((await bridge('snapshot')).generation, 0);
  assert.deepEqual((await diag(direct())).acquired, []);
  assert(!(await diag(direct())).trace.includes('beforeAll'));
  expectOutcome(await bridge('document'), true);
  await bridge('start', await admissionFor(main, done, bootFor(done, { mode: 'canvas' })));
  expectOutcome(await bridge('ready'), true);
  assert.equal((await bridge('snapshot')).state.script, null);
  assert.deepEqual((await diag(direct())).acquired, ['empty']);
  expectOutcome(await bridge('document'), true);
  const terminalTrace = (await diag(direct())).trace;
  assert.equal(terminalTrace.filter((v: string) => v === 'beforeAll').length, 1);
  assert(terminalTrace.includes('beforeAll-release-end'));

  // A wrapper timing out does not establish settlement of an adopter
  // step that ignores cancellation. Actual document disposal must fail
  // rather than falsely acknowledging its release.
  await testParent(invalid.id);
  const unsettled = invalid.members.find((member) => member.title === 'Unsettled')!;
  await bridge(
    'start',
    await admissionFor(invalid, unsettled, bootFor(unsettled, { mode: 'canvas' }), {
      ...unsettled.assignment,
      playMode: 'controlled',
    }),
    20000,
  );
  expectOutcome(await bridge('ready'), true);
  expectOutcome(await bridge('command', { type: 'runScript' }), false, 'IdleTimeout');
  assert((await diag(direct())).trace.includes('flow:unsettled'));
  expectOutcome(await bridge('document'), false, 'IdleTimeout');
  assert(!(await bridge('snapshot')).events.some((event: { type: string }) => event.type === 'disposed'));
  await test.close();

  // Actual Host ordinary playback, normal vs explicitly controlled.
  await host.goto(`${canvasUrl(f.hostOrigin, { canvas: regular.id, frame: ordinary.id })}#focus`);
  await host.bringToFront();
  let renderer = await readyFrame(host, ordinary.id);
  const picker = host.getByRole('dialog', { name: 'Story' });
  const choose = async (button: string, item: string) => {
    await host.getByRole('button', { name: button, exact: true }).click();
    await picker.getByRole('menuitem', { name: item, exact: true }).click();
    await picker.waitFor({ state: 'hidden' });
  };
  // A mode change resets declared inputs, not a prior transient choice.
  await choose('Fixture', 'empty');
  renderer = await readyFrame(host, ordinary.id);
  await renderer.waitForFunction(() => Reflect.get(window, '__constructDiagnostics')().acquired.at(-1) === 'empty');
  await host.getByRole('button', { name: 'Script', exact: true }).click();
  assert(await picker.getByRole('menuitem', { name: 'Run Script' }).isDisabled());
  await picker.getByRole('menuitem', { name: 'Control playback' }).click();
  await picker.waitFor({ state: 'hidden' });
  await host.waitForFunction(() => document.querySelector('[aria-label="Script"]')?.textContent?.includes('0/2'));
  renderer = await readyFrame(host, ordinary.id);
  assert.equal((await diag(renderer)).selectionValue, 2);
  assert.equal((await diag(renderer)).acquired.at(-1), 'huge');
  await choose('Script', 'Step Script');
  await renderer.waitForFunction(() => Reflect.get(window, '__constructDiagnostics')().selectionValue === 3);
  await host.waitForFunction(() => document.querySelector('[aria-label="Script"]')?.textContent?.includes('1/2'));
  await choose('Script', 'Reset Script');
  await host.waitForFunction(() => document.querySelector('[aria-label="Script"]')?.textContent?.includes('0/2'));
  renderer = await readyFrame(host, ordinary.id);
  assert.equal((await diag(renderer)).selectionValue, 2);
  await choose('Script', 'Run Script');
  await host.waitForFunction(() => document.querySelector('[aria-label="Script"]')?.textContent?.includes('2/2'));
  assert.equal((await diag(renderer)).selectionValue, 4);
  await choose('Script', 'Normal play');
  await host.waitForFunction(() => document.querySelector('[aria-label="Script"]')?.textContent?.includes('Normal'));
  renderer = await readyFrame(host, ordinary.id);
  assert.equal((await diag(renderer)).selectionValue, 4);

  console.log('T11 ordinary Script and invalid Flow admissions passed');
  await host.goto(canvasUrl(f.hostOrigin, { canvas: main.id }));
  const waitProgress = async (title: string, part: string) => {
    try {
      await host.waitForFunction(
        ({ title, part }) => {
          const text = document.querySelector('[data-testid="flow-progress"]')?.textContent ?? '';
          return text.includes(title) && text.includes(part) && !text.includes('working');
        },
        { title, part },
        { timeout: 45000 },
      );
      console.log('T11 Flow progress', title, part);
    } catch (error) {
      console.error(
        'T11 progress failure',
        JSON.stringify({
          title,
          part,
          url: host.url(),
          progress: await host
            .getByTestId('flow-progress')
            .textContent({ timeout: 1000 })
            .catch(() => null),
          body: await host
            .locator('body')
            .textContent({ timeout: 1000 })
            .catch(() => null),
          slots: await host.locator('iframe[data-pool-slot]').evaluateAll((els) =>
            els.map((el) => ({
              member: el.getAttribute('data-pool-member'),
              phase: el.getAttribute('data-pool-phase'),
              document: el.getAttribute('data-document-id'),
              generation: el.getAttribute('data-generation'),
            })),
          ),
          latest: telemetry.slice(-15),
        }),
      );
      throw error;
    }
  };
  const scene = async (title: string) => {
    const member = flowMember(title),
      frame = await readyFrame(host, member.id);
    assert.equal(await host.locator('iframe[data-pool-slot]').count(), 1, 'Flow owns one live stage slot');
    return frame;
  };
  const doc = async (member: IndexedMember) =>
    host.locator(`iframe[data-pool-member="${member.id}"]`).getAttribute('data-document-id');
  await choose('Flow', 'Play Main flow');
  await waitProgress('First', '0/2');
  renderer = await scene('First');
  const firstDoc = await doc(flowMember('First'));
  const first = await diag(renderer);
  assert.equal(first.selectionValue, 2);
  assert.equal(first.args.title, 'Overview tasks');
  assert.deepEqual(first.acquired, ['base']);
  assert(!first.trace.some((v: string) => v.startsWith('play:')));
  await choose('Flow', 'Step Flow');
  await waitProgress('First', '1/2');
  assert.equal((await diag(renderer)).selectionValue, 3);
  assert.equal((await diag(renderer)).trace.filter((v: string) => v === 'before:preview').length, 1);
  await choose('Flow', 'Step Flow');
  await waitProgress('Next', '0/1');
  renderer = await scene('Next');
  const nextDoc = await doc(flowMember('Next')),
    next = await diag(renderer);
  assert.notEqual(nextDoc, firstDoc);
  assert.deepEqual(next.acquired, ['huge']);
  assert.equal(next.selectionValue, 10);
  assert.equal(next.args.title, 'Next Scene');
  assert(!next.trace.includes('flow:next'));
  await choose('Flow', 'Run Flow');
  await waitProgress('Done', 'Complete');
  renderer = await scene('Done');
  const doneDoc = await doc(done),
    finished = await diag(renderer);
  assert.notEqual(doneDoc, nextDoc);
  assert.deepEqual(finished.acquired, ['empty']);
  assert.equal(finished.selectionValue, 0);
  assert.equal(finished.args.title, 'Second story');
  assert.equal(finished.trace.filter((v: string) => v === 'beforeAll').length, 1);
  await choose('Flow', 'Reset Flow');
  await waitProgress('First', '0/2');
  renderer = await scene('First');
  assert.notEqual(await doc(flowMember('First')), firstDoc);
  assert.equal((await diag(renderer)).selectionValue, 2);
  await choose('Flow', 'Run Flow');
  await waitProgress('Done', 'Complete');
  await scene('Done');
  await choose('Flow', 'Stop Flow');
  await choose('Flow', 'Play Typed terminal flow');
  await waitProgress('Before typed terminal', '0/2');
  await choose('Flow', 'Run Flow');
  await waitProgress('Typed terminal', 'Complete');
  renderer = await scene('Typed terminal');
  const typedTerminal = await diag(renderer);
  assert.equal(typedTerminal.selectionValue, 11);
  assert.equal(typedTerminal.trace.filter((v: string) => v === 'flow:next').length, 1);
  await host.getByRole('button', { name: 'Flow', exact: true }).click();
  assert(await picker.getByRole('menuitem', { name: 'Run Flow' }).isDisabled());
  assert(await picker.getByRole('menuitem', { name: 'Step Flow' }).isDisabled());
  await picker.getByRole('menuitem', { name: 'Stop Flow' }).click();
  await picker.waitFor({ state: 'hidden' });

  // Cancel while awaited asynchronous Scene release is actually running.
  await choose('Flow', 'Play Closing flow');
  await waitProgress('Slow close', '0/1');
  renderer = await scene('Slow close');
  await choose('Flow', 'Run Flow');
  await renderer.waitForFunction(() =>
    Reflect.get(window, '__constructDiagnostics')().trace.includes('flow:close-start'),
  );
  await host.getByRole('button', { name: 'Back to Canvas' }).click();
  await host.waitForFunction(() => document.querySelector('[data-testid="flow-progress"]')?.textContent === 'Flow');
  await Bun.sleep(1200);
  assert.equal(new URL(host.url()).hash, '');
  assert.equal(new URL(host.url()).searchParams.get('frame'), null);

  // Real error leaves current Scene, no hidden advance.
  await choose('Flow', 'Play Error flow');
  await waitProgress('Fail', '0/1');
  renderer = await scene('Fail');
  await choose('Flow', 'Run Flow');
  await waitProgress('Fail', 'Stopped');
  assert((await diag(renderer)).trace.includes('flow:failure'));
  assert.equal(await host.locator(`iframe[data-pool-member="${flowMember('After failure').id}"]`).count(), 0);
  await host.getByRole('button', { name: 'Flow', exact: true }).click();
  assert(await picker.getByRole('menuitem', { name: 'Run Flow' }).isDisabled());
  await picker.getByText(/Expected flow failure/).waitFor();
  await picker.getByRole('menuitem', { name: 'Stop Flow' }).click();
  await picker.waitFor({ state: 'hidden' });

  // A timed out cooperative Script is cancelled and settled, never
  // publishes a late click or advances after its bounded error.
  await choose('Flow', 'Play Timeout flow');
  await waitProgress('Timeout', '0/1');
  renderer = await scene('Timeout');
  await choose('Flow', 'Run Flow');
  await waitProgress('Timeout', 'Stopped');
  const timeout = await diag(renderer);
  assert(timeout.trace.includes('flow:timeout-end'));
  assert(!timeout.trace.includes('flow:timeout-late'));
  assert.equal(timeout.selectionValue, 7);
  await Bun.sleep(1300);
  assert(!(await diag(renderer)).trace.includes('flow:timeout-late'));
  await host.getByRole('button', { name: 'Flow', exact: true }).click();
  await picker.getByText(/IdleTimeout/).waitFor();
  await picker.getByRole('menuitem', { name: 'Stop Flow' }).click();
  await picker.waitFor({ state: 'hidden' });

  // Reset during an actual delayed Script: one active command, fresh
  // first Scene only after awaited cancellation/document teardown.
  await choose('Flow', 'Play Cancel flow');
  await waitProgress('Hold', '0/1');
  renderer = await scene('Hold');
  const holdDoc = await doc(flowMember('Hold'));
  await choose('Flow', 'Run Flow');
  await renderer.waitForFunction(() =>
    Reflect.get(window, '__constructDiagnostics')().trace.includes('flow:hold-start'),
  );
  await host.getByRole('button', { name: 'Flow', exact: true }).click();
  assert(await picker.getByRole('menuitem', { name: 'Run Flow' }).isDisabled());
  assert(await picker.getByRole('menuitem', { name: 'Step Flow' }).isDisabled());
  await picker.getByRole('menuitem', { name: 'Reset Flow' }).click();
  await picker.waitFor({ state: 'hidden' });
  await waitProgress('Hold', '0/1');
  renderer = await scene('Hold');
  const resetDoc = await doc(flowMember('Hold'));
  assert.notEqual(resetDoc, holdDoc);
  assert.deepEqual((await diag(renderer)).acquired, ['base']);
  assert.equal((await diag(renderer)).selectionValue, 2);
  // Explicit navigation cancels the pending auto-advance.
  await choose('Flow', 'Run Flow');
  await renderer.waitForFunction(() =>
    Reflect.get(window, '__constructDiagnostics')().trace.includes('flow:hold-start'),
  );
  await host.getByRole('button', { name: 'Back to Canvas' }).click();
  await host.waitForFunction(() => document.querySelector('[data-testid="flow-progress"]')?.textContent === 'Flow');
  assert.equal(new URL(host.url()).hash, '');
  await choose('Flow', 'Play Cancel flow');
  await waitProgress('Hold', '0/1');
  renderer = await scene('Hold');
  await choose('Flow', 'Run Flow');
  await renderer.waitForFunction(() =>
    Reflect.get(window, '__constructDiagnostics')().trace.includes('flow:hold-start'),
  );
  const oldRevision = flowMember('Hold').sourceRevision;
  const flowFile = path.join(tree.root, flowPath);
  fs.writeFileSync(
    flowFile,
    fs
      .readFileSync(flowFile, 'utf8')
      .replace("frame('Hold',LongDelayed,{device:'iphone18Pro'})", "frame('Hold',LongDelayed,{device:'ipadPro11'})"),
  );
  const revisionDeadline = performance.now() + 5000;
  for (;;) {
    await f.registry.poll();
    if (canvasFor(flowPath).members.find((m) => m.title === 'Hold')?.sourceRevision !== oldRevision) break;
    assert(performance.now() < revisionDeadline, 'Actual source update must be observed during the pending Script');
    await Bun.sleep(40);
  }
  await waitProgress('Hold', 'Stopped');
  await Bun.sleep(500);
  assert.equal(await host.locator(`iframe[data-pool-member="${flowMember('After hold').id}"]`).count(), 0);

  // Coordinated navigation to a different Canvas while a Script is
  // active awaits actual document release, and cannot stage its successor.
  await scene('Hold');
  await choose('Flow', 'Reset Flow');
  await waitProgress('Hold', '0/1');
  renderer = await scene('Hold');
  const leaveDoc = await doc(flowMember('Hold'));
  await choose('Flow', 'Run Flow');
  await renderer.waitForFunction(() =>
    Reflect.get(window, '__constructDiagnostics')().trace.includes('flow:hold-start'),
  );
  await host.getByRole('button', { name: 'Choose source', exact: true }).click();
  await host.getByText('Example states', { exact: true }).click();
  await host.waitForURL((url) => url.searchParams.get('canvas') === regular.id);
  await host.getByTestId('construct-canvas-document').waitFor();
  assert.equal(await host.getByTestId('flow-progress').count(), 0);
  await host.close();

  // Actual Host telemetry records positive document ACKs preceding the
  // next navigation. The expected terminal probe is also closed, never
  // mislabeled a ready Frame.
  const disposed = (id: string | null) =>
    telemetry.findIndex((e) => e.event === 'host.canvas_document_disposed' && e.attrs?.document === id);
  const navigated = (id: string | null) =>
    telemetry.findIndex((e) => e.event === 'host.canvas_navigation' && e.attrs?.document === id);
  await untilValue(
    () =>
      disposed(firstDoc) >= 0 &&
      disposed(nextDoc) >= 0 &&
      navigated(doneDoc) >= 0 &&
      disposed(holdDoc) >= 0 &&
      navigated(resetDoc) >= 0 &&
      disposed(leaveDoc) >= 0
        ? true
        : undefined,
    15000,
  );
  assert(disposed(firstDoc) < navigated(nextDoc));
  assert(disposed(nextDoc) < navigated(doneDoc));
  assert(disposed(holdDoc) < navigated(resetDoc));
  console.log(
    'T11 actual flow receipt',
    hashBytes(
      JSON.stringify({
        first: first.acquired,
        next: next.acquired,
        done: finished.acquired,
        terminalTrace,
        ordinaryNormalOnce: true,
        typedTerminal: { acquired: typedTerminal.acquired, selection: typedTerminal.selectionValue },
        timeout: timeout.trace,
        uncooperativeNoAck: true,
        coordinatedLeave: true,
        orderedTeardown: true,
      }),
    ),
  );
  console.log(
    'T11 normal/controlled Script, linear Flow, actual no-play terminal, fresh declared inputs, timeout/abort/navigation/source cancellation passed.',
  );
} finally {
  await context.close();
  await close();
}
