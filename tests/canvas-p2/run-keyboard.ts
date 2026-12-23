import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import { frameGeometry, keyboardPlan } from '../../packages/device-catalogue/src';
import { canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import { browserHarness, diag, expectOutcome, readyFrame, testBridge } from './browser-harness';
import { realCanvas } from './dev-harness';

const { f, browser, close } = await browserHarness();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const test = await context.newPage(),
  host = await context.newPage();
try {
  const tree = f.tree();
  const file = path.join(tree.root, 'example/task.view.tsx');
  fs.writeFileSync(
    file,
    fs
      .readFileSync(file, 'utf8')
      .replace(
        '<div className="meta">',
        '<label>Search<input data-testid="search" aria-label="Search tasks"/></label><div className="meta">',
      ),
  );
  const worker = f.dev(tree, 'keyboard-dev');
  await worker.ready();
  const c = f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  const member = c.members.find((m) => m.title === 'Review queue')!;
  const bridge = testBridge(test);
  const directFrame = () => test.frames().find((fr) => fr !== test.mainFrame())!;
  await test.goto(`${f.hostOrigin}/__test/pool?canvas=${encodeURIComponent(c.id)}`);
  await test.bringToFront();
  await test.waitForFunction(() => !!Reflect.get(window, '__constructTestBridge'));
  const boot = bootFor(member, { mode: 'canvas' });
  await bridge('start', await admissionFor(c, member, boot));
  expectOutcome(await bridge('ready'), true);
  let renderer = directFrame();
  await renderer.getByTestId('search').click();
  await renderer.getByTestId('search').fill('local-only input text');
  await test.waitForFunction(
    () => Reflect.get(window, '__constructTestBridge').snapshot().state.focus.editable === true,
  );
  const before = (await bridge('snapshot')).events;
  assert(before.some((e: { type: string; editable?: boolean }) => e.type === 'focus' && e.editable));
  assert(before.some((e: { type: string }) => e.type === 'outsidePress'));
  assert(!JSON.stringify(before).includes('local-only input text'));
  const send = (layout: string, heightOverride: number | null) =>
    bridge('command', { type: 'setKeyboard', layout, heightOverride });
  const first = await send('ios-en', null);
  expectOutcome(first, true);
  const plan = keyboardPlan(boot.device, boot.orientation, boot.shell, 'ios-en', null);
  const s = first.value.state.keyboard;
  assert.deepEqual(s, { layout: plan.layout, height: plan.height, overlap: plan.overlap, viewport: plan.viewport });
  const measured = () =>
    renderer.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      visual: visualViewport?.height,
      // What the same insets are in standard CSS. No page can set env(), so a
      // Frame has them only as variables.
      env: (() => {
        const probe = document.body.appendChild(document.createElement('div'));
        probe.style.cssText =
          'padding-bottom: env(safe-area-inset-bottom, 1px); padding-top: var(--construct-safe-area-bottom, env(safe-area-inset-bottom, 1px))';
        const { paddingBottom, paddingTop } = getComputedStyle(probe);
        probe.remove();
        return { standard: paddingBottom, withVariable: paddingTop };
      })(),
      overlap: document.documentElement.style.getPropertyValue('--construct-keyboard-overlap'),
      safe: Object.fromEntries(
        ['top', 'right', 'bottom', 'left'].map((side) => [
          side,
          document.documentElement.style.getPropertyValue(`--construct-safe-area-${side}`),
        ]),
      ),
    }));
  const applied = await measured();
  assert.equal(applied.height - (applied.visual ?? 0), s.overlap);
  assert.equal(applied.overlap, `${s.overlap}px`);
  expectOutcome(await send('unknown', null), false, 'InvalidCommand');
  expectOutcome(await send('ios-en', boot.viewport.height + 1), false, 'InvalidTarget');
  expectOutcome(await send('none', 120), false, 'InvalidTarget');
  const manual = await send('ios-zh', 200);
  expectOutcome(manual, true);
  assert.equal(manual.value.state.keyboard.overlap, 244);
  expectOutcome(await send('none', null), true);
  assert.equal((await measured()).height, (await measured()).visual);
  expectOutcome(await bridge('document'), true);

  // Native shell actually resizes its iframe and has zero extra overlap.
  const nativeBoot = bootFor(member, { mode: 'canvas', shell: 'native' });
  await bridge('start', await admissionFor(c, member, nativeBoot));
  expectOutcome(await bridge('ready'), true);
  renderer = directFrame();
  const native = await send('ios-en', null);
  expectOutcome(native, true);
  const nativePlan = keyboardPlan(nativeBoot.device, nativeBoot.orientation, nativeBoot.shell, 'ios-en', null);
  assert.deepEqual(native.value.state.keyboard, {
    layout: nativePlan.layout,
    height: nativePlan.height,
    overlap: 0,
    viewport: nativePlan.viewport,
  });
  const nativeMeasured = await measured();
  assert.equal(nativeMeasured.height, nativeBoot.viewport.height - nativePlan.height);
  assert.equal(nativeMeasured.visual, nativeMeasured.height);
  assert.equal(nativeMeasured.overlap, '0px');
  const generation = (await bridge('snapshot')).generation;
  expectOutcome(await bridge('command', { type: 'updateArgs', args: { title: 'Viewport reset' } }), true);
  const reset = await bridge('snapshot');
  assert.equal(reset.generation, generation + 1);
  assert.equal(reset.state.keyboard.layout, 'none');
  assert.equal((await measured()).height, nativeBoot.viewport.height);
  expectOutcome(await bridge('document'), true);

  const tabletBoot = bootFor(member, {
    mode: 'canvas',
    device: 'ipadPro11',
    orientation: 'landscape',
    shell: 'pwa',
    theme: 'dark',
  });
  await bridge('start', await admissionFor(c, member, tabletBoot));
  expectOutcome(await bridge('ready'), true);
  renderer = directFrame();
  const floating = await send('ipad-floating', null);
  expectOutcome(floating, true);
  assert.equal(floating.value.state.keyboard.overlap, 0);
  const hardware = await send('hardware', null);
  expectOutcome(hardware, true);
  assert.equal(hardware.value.state.keyboard.height, 55);
  assert.equal(hardware.value.state.keyboard.overlap, 55);
  const tabletMeasured = await measured();
  const geometry = frameGeometry(tabletBoot.device, tabletBoot.orientation, tabletBoot.shell).geometry;
  assert.deepEqual(
    tabletMeasured.safe,
    Object.fromEntries(Object.entries(geometry.safe).map(([k, v]) => [k, `${v}px`])),
  );
  assert.equal(geometry.safe.bottom, 20);
  assert.deepEqual(tabletMeasured.env, { standard: '0px', withVariable: '20px' });
  assert.equal(await renderer.evaluate(() => document.documentElement.dataset.constructTheme), 'dark');
  expectOutcome(await bridge('document'), true);

  // Actual renderer independently validates height as well as the Host.
  await bridge('rawStart', await admissionFor(c, member, boot));
  await bridge('rawWait', 'ready');
  const gen = (await bridge('rawSnapshot')).find((e: { type: string }) => e.type === 'ready').generation;
  await bridge('rawSend', {
    type: 'setKeyboard',
    layout: 'ios-en',
    heightOverride: boot.viewport.height + 1,
    requestId: 'oversized-height',
    generation: gen,
  });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some(
        (e: { requestId?: string; type: string; error?: { tag: string } }) =>
          e.requestId === 'oversized-height' && e.type === 'error' && e.error?.tag === 'InvalidTarget',
      ),
  );
  await bridge('rawSend', {
    type: 'updateArgs',
    args: { title: 'New generation' },
    generation: gen,
    requestId: 'new-gen',
  });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some((e: { type: string; requestId?: string }) => e.type === 'applied' && e.requestId === 'new-gen'),
  );
  await bridge('rawSend', {
    type: 'setKeyboard',
    layout: 'ios-en',
    heightOverride: null,
    generation: gen,
    requestId: 'old-keyboard',
  });
  await test.waitForFunction(() =>
    Reflect.get(window, '__constructTestBridge')
      .rawSnapshot()
      .some(
        (e: { type: string; requestId?: string; error?: { tag: string } }) =>
          e.type === 'error' && e.requestId === 'old-keyboard' && e.error?.tag === 'StaleGeneration',
      ),
  );
  assert.equal(await directFrame().evaluate(() => innerHeight - Number(visualViewport?.height)), 0);
  await bridge('rawSend', { type: 'dispose', scope: 'document', requestId: 'close' });
  await bridge('rawWait', 'disposed');
  console.log(
    'T9 actual keyboard receipt',
    hashBytes(
      JSON.stringify({
        applied: s,
        native: native.value.state.keyboard,
        tablet: hardware.value.state.keyboard,
        viewport: nativeMeasured,
      }),
    ),
    JSON.stringify({ applied: s, native: native.value.state.keyboard, tablet: hardware.value.state.keyboard }),
  );
  await test.close();

  // Built Host: focus-following keyboard, measured chrome, explicit mode,
  // device/orientation/shell/theme resets, and picker ownership.
  await host.goto(`${canvasUrl(f.hostOrigin, { canvas: c.id, frame: member.id })}#focus`);
  await host.bringToFront();
  renderer = await readyFrame(host, member.id);
  await renderer.getByTestId('search').click();
  await host.waitForFunction(
    (h) => document.querySelector('[data-testid="keyboard"]')?.getAttribute('data-applied') === String(h),
    plan.overlap,
    { timeout: 15000 },
  );
  assert.equal((await measured()).height - (await measured()).visual!, plan.overlap);
  const iframe = host.locator(`iframe[data-pool-member="${member.id}"]`);
  const firstDoc = await iframe.getAttribute('data-document-id');
  await host.getByRole('button', { name: 'Device', exact: true }).click();
  const picker = host.getByRole('dialog', { name: 'Story' });
  await picker.waitFor();
  await host.waitForFunction(
    () => document.querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')?.inert === true,
  );
  await picker.getByRole('menuitem', { name: 'Native', exact: true }).click();
  await host.waitForFunction(
    ({ id, old }) =>
      [...document.querySelectorAll<HTMLIFrameElement>('iframe[data-pool-slot]')].some(
        (el) => el.dataset.poolMember === id && el.dataset.documentId !== old && el.dataset.poolPhase === 'ready',
      ),
    { id: member.id, old: firstDoc },
    { timeout: 30000 },
  );
  renderer = await readyFrame(host, member.id);
  assert.equal((await diag(renderer)).title, 'Overview tasks');
  assert.equal((await diag(renderer)).acquired.at(-1), 'huge');
  await renderer.getByTestId('search').click();
  await host.waitForFunction(
    (h) => document.querySelector('[data-testid="keyboard"]')?.getAttribute('data-applied') === String(h),
    nativePlan.height,
    { timeout: 15000 },
  );
  assert.equal((await measured()).height, nativePlan.viewport.height);
  assert.equal((await measured()).visual, nativePlan.viewport.height);
  assert.equal(await iframe.evaluate((el) => el.clientHeight), nativePlan.viewport.height);
  // Pinned mode and menu close from a trusted click on the active backdrop.
  await host.getByRole('button', { name: 'Software keyboard' }).click();
  await picker.getByRole('menuitem', { name: 'Always show' }).click();
  await picker.waitFor({ state: 'hidden' });
  await host.getByRole('button', { name: 'Device', exact: true }).click();
  const deviceMenu = picker.filter({ has: host.getByRole('menuitem', { name: 'Landscape', exact: true }) });
  const backdrop = host.locator('.MuiPopover-root').filter({ has: deviceMenu }).locator('.MuiBackdrop-root');
  await backdrop.click({ position: { x: 4, y: 4 } });
  await picker.waitFor({ state: 'hidden' });
  await host.waitForFunction(
    () => document.querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')?.inert === false,
  );
  const nativeDoc = await iframe.getAttribute('data-document-id');
  await host.getByRole('button', { name: 'Device', exact: true }).click();
  await picker.getByRole('menuitem', { name: 'Landscape', exact: true }).click();
  await host.waitForFunction(
    (old) => document.querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')?.dataset.documentId !== old,
    nativeDoc,
    { timeout: 30000 },
  );
  renderer = await readyFrame(host, member.id);
  await host.getByRole('button', { name: 'Device', exact: true }).click();
  await picker.getByRole('menuitem', { name: 'Dark', exact: true }).click();
  await host.waitForFunction(
    () =>
      document
        .querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')
        ?.src.includes('%22theme%22%3A%22dark%22'),
    undefined,
    { timeout: 30000 },
  );
  renderer = await readyFrame(host, member.id);
  assert.equal(await renderer.evaluate(() => document.documentElement.dataset.constructTheme), 'dark');
  await host.getByRole('button', { name: 'Device', exact: true }).click();
  await picker.getByRole('menuitem', { name: 'iPad Pro 11"', exact: true }).click();
  await host.waitForFunction(
    () =>
      document
        .querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')
        ?.src.includes('%22device%22%3A%22ipadPro11%22'),
    undefined,
    { timeout: 30000 },
  );
  renderer = await readyFrame(host, member.id);
  await host.getByRole('button', { name: 'Device', exact: true }).click();
  await picker.getByRole('menuitem', { name: 'PWA', exact: true }).click();
  await host.waitForFunction(
    () =>
      document
        .querySelector<HTMLIFrameElement>('iframe[data-pool-phase="ready"]')
        ?.src.includes('%22shell%22%3A%22pwa%22'),
    undefined,
    { timeout: 30000 },
  );
  renderer = await readyFrame(host, member.id);
  const ipadGeometry = frameGeometry('ipadPro11', 'landscape', 'pwa').geometry;
  assert.equal((await measured()).width, ipadGeometry.viewport.width);
  assert.equal((await measured()).height, ipadGeometry.viewport.height);

  // Local touch-browser conformance uses actual pointer input; physical
  // iOS/WKWebView acceptance is deliberately T13, not emulation evidence.
  const touch = await browser.newContext({
    viewport: { width: 430, height: 932 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  try {
    const page = await touch.newPage();
    await page.goto(canvasUrl(f.hostOrigin, { canvas: c.id, frame: member.id }));
    const fr = await readyFrame(page, member.id);
    await fr.evaluate(() => {
      document.addEventListener(
        'pointerdown',
        (event) => Reflect.set(window, '__testTouch', { trusted: event.isTrusted, type: event.pointerType }),
        { once: true },
      );
    });
    await fr.getByTestId('search').tap();
    assert.deepEqual(await fr.evaluate(() => Reflect.get(window, '__testTouch')), { trusted: true, type: 'touch' });
    await fr.getByTestId('search').fill('touch input');
    assert.equal(await fr.getByTestId('search').inputValue(), 'touch input');
    assert.equal(await page.getByRole('button', { name: 'Software keyboard' }).count(), 0);
    assert.equal(
      await fr.evaluate(() => document.documentElement.style.getPropertyValue('--construct-keyboard-overlap')),
      '',
    );
    assert.equal(await fr.evaluate(() => devicePixelRatio), 2);
  } finally {
    await touch.close();
  }
  console.log(
    'T9 actual Host geometry, focus/keyboard applied viewport and local touch input passed (physical acceptance pending).',
  );
} finally {
  await context.close();
  await close();
}
