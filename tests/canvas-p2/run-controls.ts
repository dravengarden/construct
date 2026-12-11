import assert from 'node:assert/strict';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { browserHarness, diag, expectOutcome, readyFrame, testBridge } from './browser-harness';
import { installControls } from './control-fixture';

const { f, browser, close } = await browserHarness();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const test = await context.newPage(),
  host = await context.newPage();
try {
  const tree = f.tree();
  const path = installControls(tree.root);
  const worker = f.dev(tree, 'controls-dev');
  await worker.ready();
  const c = f.registry.detail(f.registry.list().find((c) => c.path === path)!.id)!;
  const member = (name: string) => c.members.find((m) => m.title === name)!;
  const control = member('Controls');
  assert.equal(control.status, 'static-only', JSON.stringify(control.diagnostics));
  assert(Array.isArray(control.bar) && control.bar.some((item) => item.id === 'danger'));
  assert.equal(member('Compatibility').bar, undefined);
  assert.equal(member('No controls').bar, false);
  const admission = await admissionFor(c, control, bootFor(control, { mode: 'canvas' }));
  await test.goto(`${f.hostOrigin}/__test/pool?canvas=${encodeURIComponent(c.id)}`);
  await test.waitForFunction(() => !!Reflect.get(window, '__constructTestBridge'));
  const bridge = testBridge(test);
  const state = async () => (await bridge('snapshot')).state;
  await bridge('start', admission);
  expectOutcome(await bridge('ready'), true);
  const frame = () => test.frames().find((fr) => fr !== test.mainFrame())!;
  const initial = await state();
  assert.equal(initial.runtime.settings.find((s: { key: string }) => s.key === 'selection').label, 'Selection');
  assert.equal(initial.runtime.appliedSettings.selection, 0);
  assert.equal(initial.argTargets.title.control, 'text');
  assert(!JSON.stringify(initial.runtime).includes('function'));
  const command = (body: unknown) => bridge('command', body);
  expectOutcome(await command({ type: 'setSetting', key: 'selection', value: 5 }), true);
  assert.equal((await state()).runtime.appliedSettings.selection, 4, 'ACK uses normalized atom read');
  assert.equal((await diag(frame())).selectionValue, 4);
  for (const body of [
    { type: 'setSetting', key: 'selection', value: 'wrong' },
    { type: 'setSetting', key: 'selection', value: 21 },
    { type: 'setSetting', key: 'steps', value: 3 },
    { type: 'setSetting', key: 'density', value: 'unknown' },
    { type: 'setSetting', key: 'missing', value: true },
    { type: 'invokeAction', action: 'disabled' },
    { type: 'invokeAction', action: 'missing' },
  ])
    expectOutcome(await command(body), false, 'InvalidTarget');
  expectOutcome(await command({ type: 'invokeAction', action: 'bump' }), true);
  assert.equal((await state()).runtime.appliedSettings.selection, 5);
  expectOutcome(await command({ type: 'invokeAction', action: 'fail' }), false, 'ReadUnavailable');
  assert.equal((await state()).runtime.appliedSettings.selection, 8);
  const beforeReports = (await bridge('snapshot')).events.filter(
    (e: { type: string }) => e.type === 'runtimeState',
  ).length;
  await frame().getByTestId('increment').click();
  await test.waitForFunction(
    () => Reflect.get(window, '__constructTestBridge').snapshot().state.runtime.appliedSettings.selection === 9,
  );
  assert(
    (await bridge('snapshot')).events.filter((e: { type: string }) => e.type === 'runtimeState').length > beforeReports,
  );
  const previous = await bridge('snapshot');
  expectOutcome(await command({ type: 'updateArgs', args: { title: 'Reset controls' } }), true);
  const reset = await bridge('snapshot');
  assert.equal(reset.generation, previous.generation + 1);
  assert.equal(reset.state.runtime.appliedSettings.selection, 0);
  assert.equal(reset.state.args.title, 'Reset controls');
  const slot = reset.state.fixtures.find((s: { choices: { name: string }[] }) =>
    s.choices.some((c) => c.name === 'huge'),
  ).slot;
  expectOutcome(await command({ type: 'setFixture', slot, name: 'huge' }), true);
  assert.equal((await diag(frame())).acquired.at(-1), 'huge');
  assert.deepEqual((await diag(frame())).released, ['base', 'base']);
  expectOutcome(await bridge('document'), true);

  // Actual endpoint receives one identical admitted request twice. A
  // correlated duplicate returns its receipt, not another action run.
  await bridge('rawStart', admission);
  await bridge('rawWait', 'ready');
  const generation = (await bridge('rawSnapshot')).find((e: { type: string }) => e.type === 'ready').generation;
  const request = { type: 'invokeAction', action: 'bump', generation, requestId: 'same-action' };
  await bridge('rawSend', request);
  await bridge('rawSend', request);
  await test.waitForFunction(
    () =>
      Reflect.get(window, '__constructTestBridge')
        .rawSnapshot()
        .filter((e: { requestId?: string; type: string }) => e.requestId === 'same-action' && e.type === 'applied')
        .length === 2,
  );
  assert.equal((await diag(frame())).selectionValue, 1);
  await bridge('rawSend', { ...request, action: 'fail' });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some(
        (e: { type: string; requestId?: string; error?: { tag: string } }) =>
          e.type === 'error' && e.requestId === 'same-action' && e.error?.tag === 'DuplicateRequest',
      ),
  );
  assert.equal((await diag(frame())).selectionValue, 1);
  await bridge('rawSend', { type: 'setSetting', key: 'steps', value: 3, generation, requestId: 'bad-step' });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some(
        (e: { type: string; requestId?: string; error?: { tag: string } }) =>
          e.type === 'error' && e.requestId === 'bad-step' && e.error?.tag === 'InvalidTarget',
      ),
  );
  await bridge('rawSend', { ...request, requestId: 'another-action' });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some((e: { type: string; requestId?: string }) => e.type === 'applied' && e.requestId === 'another-action'),
  );
  assert.equal((await diag(frame())).selectionValue, 2);
  await bridge('rawSend', request);
  await test.waitForFunction(
    () =>
      Reflect.get(window, '__constructTestBridge')
        .rawSnapshot()
        .filter((e: { type: string; requestId?: string }) => e.type === 'applied' && e.requestId === 'same-action')
        .length === 3,
  );
  const priorReceipts = (await bridge('rawSnapshot')).filter(
    (e: { type: string; requestId?: string }) => e.type === 'applied' && e.requestId === 'same-action',
  );
  assert(
    priorReceipts.every(
      (e: { state: { runtime: { appliedSettings: { selection: number } } } }) =>
        e.state.runtime.appliedSettings.selection === 1,
    ),
  );
  assert.equal((await diag(frame())).selectionValue, 2);
  await bridge('rawSend', { type: 'updateArgs', args: { title: 'Next generation' }, generation, requestId: 'reset' });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some((e: { type: string; requestId?: string }) => e.type === 'applied' && e.requestId === 'reset'),
  );
  await bridge('rawSend', { type: 'invokeAction', action: 'bump', generation, requestId: 'old' });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some(
        (e: { type: string; requestId?: string; error?: { tag: string } }) =>
          e.type === 'error' && e.requestId === 'old' && e.error?.tag === 'StaleGeneration',
      ),
  );
  assert.equal((await diag(frame())).selectionValue, 0);
  await bridge('rawSend', { type: 'dispose', scope: 'document', requestId: 'close' });
  await bridge('rawWait', 'disposed');
  const receipt = hashBytes(
    JSON.stringify({
      normalized: 4,
      failedActual: 8,
      reset: reset.state.runtime.appliedSettings,
      duplicateCount: 1,
      trace: (await diag(frame())).trace,
    }),
  );
  console.log('T8 actual typed controls receipt', receipt);
  await test.close();

  // Actual Host shares the Bar model across inline and overflow.
  await host.goto(`${canvasUrl(f.hostOrigin, { canvas: c.id, frame: control.id })}#focus`);
  let renderer = await readyFrame(host, control.id);
  const bar = host.getByLabel('Story Bar', { exact: true });
  await bar.waitFor();
  assert.equal(
    await host.getByRole('button', { name: 'Danger action', exact: true }).filter({ visible: true }).count(),
    0,
  );
  const increase = bar.getByRole('button', { name: 'Increase Selection' });
  await increase.click();
  await renderer.waitForFunction(() => Reflect.get(window, '__constructDiagnostics')().selectionValue === 1);
  await bar.getByRole('button', { name: 'More story controls' }).click();
  const panel = host.getByRole('dialog', { name: 'Story' });
  await panel.waitFor();
  await host.waitForFunction(
    () => document.querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')?.inert === true,
  );
  assert(await panel.getByRole('button', { name: 'Disabled action' }).isDisabled());
  await panel.getByRole('button', { name: 'Danger action' }).click();
  await panel.getByText('Apply this action?').waitFor();
  await panel.getByRole('button', { name: 'Confirm', exact: true }).click();
  await renderer.waitForFunction(() => Reflect.get(window, '__constructDiagnostics')().selectionValue === 2);
  await host.keyboard.press('Escape');
  await panel.waitFor({ state: 'hidden' });
  assert.equal(new URL(host.url()).hash, '#focus', 'One Escape closes the picker, not the Frame');
  await host.getByRole('button', { name: 'Fixture', exact: true }).click();
  await host.getByRole('menuitem', { name: 'huge', exact: true }).click();
  renderer = await readyFrame(host, control.id);
  await renderer.getByTestId('fixture').waitFor();
  assert.equal(await renderer.getByTestId('fixture').textContent(), 'huge');
  assert.equal((await diag(renderer)).selectionValue, 0);

  await host.goto(canvasUrl(f.hostOrigin, { canvas: c.id, frame: member('Compatibility').id }));
  await readyFrame(host, member('Compatibility').id);
  await host.locator('[data-dock-rows="2"]').waitFor();
  await host.getByRole('button', { name: 'More story controls' }).filter({ visible: true }).first().click();
  await host.getByRole('dialog', { name: 'Story' }).getByText('Runtime', { exact: true }).waitFor();
  await host.getByRole('dialog', { name: 'Story' }).getByText('Args', { exact: true }).waitFor();
  await host.goto(canvasUrl(f.hostOrigin, { canvas: c.id, frame: member('No controls').id }));
  await readyFrame(host, member('No controls').id);
  assert.equal(await host.getByLabel('Story Bar', { exact: true }).count(), 0);
  assert.equal(await host.getByRole('button', { name: 'Story', exact: true }).count(), 0);
  await host.getByRole('button', { name: 'Fixture', exact: true }).waitFor();
  console.log('T8 Host inline/overflow, explicit confirmation, Fixture reset, compatibility and false passed.');
} finally {
  await context.close();
  await close();
}
