import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type Frame, type Page } from 'playwright';
import type {} from '../conformance/.storybook/preview';
import type {} from '../conformance/frame-session-entry';
import type { BridgeEvent } from '../construct-core/src/bridge';
import { browserContext, chromiumArgs, chromiumPath } from './chromium.ts';
import { startRenderer, startStorybook } from './local-servers.ts';

declare global {
  interface Window {
    __parityEvents?: BridgeEvent[];
    __parityPort?: MessagePort;
  }
}
const renderer = await startRenderer();
const storybook = await startStorybook();
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });

async function diagnostics(page: Page | Frame) {
  return page.evaluate(() => window.__constructDiagnostics?.());
}
async function connect(page: Page, story = 'Overview', mode = 'canvas') {
  await page.goto(`${renderer.url}/conformance/frame.html?mode=${mode}`);
  await page.waitForFunction(() => !!window.__constructHarness);
  await page.evaluate((story) => {
    const channel = new MessageChannel();
    window.__parityEvents = [];
    window.__parityPort = channel.port1;
    channel.port1.onmessage = (e) => window.__parityEvents!.push(e.data);
    window.postMessage(
      { type: 'construct-init', protocol: 2, documentId: 'parity', assignment: { story, playMode: 'auto' } },
      location.origin,
      [channel.port2],
    );
  }, story);
  await page.waitForFunction(() => window.__parityEvents?.some((e) => e.type === 'ready'), undefined, {
    timeout: 30000,
  });
}
async function dispose(page: Page, scope: 'frame' | 'document', generation = 1) {
  const requestId = `dispose-${scope}-${generation}`;
  await page.evaluate(
    ({ requestId, scope, generation }) => {
      window.__parityPort!.postMessage({
        protocol: 2,
        documentId: 'parity',
        requestId,
        type: 'dispose',
        scope,
        ...(scope === 'frame' ? { generation } : {}),
      });
    },
    { requestId, scope, generation },
  );
  await page.waitForFunction(
    (requestId) => window.__parityEvents?.some((e) => e.type === 'disposed' && e.requestId === requestId),
    requestId,
    { timeout: 30000 },
  );
}
function comparable(s: Awaited<ReturnType<typeof diagnostics>>) {
  assert(s);
  return {
    trace: s.trace.filter((e) => !e.startsWith('acquire:') && !e.startsWith('release-')),
    acquired: s.acquired,
    released: s.released,
    marker: s.marker,
    title: s.title,
    text: s.text,
    decorators: s.decorators,
    metadata: s.metadata,
    args: s.args,
    globals: s.globals,
    loaded: s.loaded,
  };
}
try {
  const context = await browser.newContext({ ...browserContext, viewport: { width: 1100, height: 820 } });
  const native = await context.newPage();
  const portable = await context.newPage();
  native.on('pageerror', (error) => console.error('native page error', error));
  portable.on('pageerror', (error) => console.error('portable page error', error));
  await native.goto(`${storybook.url}/?path=/story/construct-task--overview`);
  const iframe = native.locator('#storybook-preview-iframe');
  await iframe.waitFor({ timeout: 30000 });
  const preview = await (await iframe.elementHandle())?.contentFrame();
  assert(preview, 'Native Manager preview iframe');
  await preview.waitForFunction(() => window.__constructDiagnostics?.().trace.includes('after:preview'), undefined, {
    timeout: 30000,
  });
  await connect(portable);
  const firstNative = await diagnostics(preview);
  const firstPortable = await diagnostics(portable);
  // Native Manager switch keeps the document and beforeAll alive.
  const next = native.locator('[data-item-id="construct-task--second"]');
  if (await next.count()) await next.click();
  else await native.getByText('Second', { exact: true }).first().click();
  await preview.waitForFunction(
    () => window.__constructDiagnostics?.().trace.filter((e) => e === 'after:preview').length === 2,
    undefined,
    { timeout: 30000 },
  );
  await dispose(portable, 'frame');
  await portable.evaluate(() => window.__constructHarness!.mount({ story: 'Second', playMode: 'auto' }));
  const nextNative = await diagnostics(preview);
  const nextPortable = await diagnostics(portable);
  await dispose(portable, 'document', 2);
  const closedPortable = await diagnostics(portable);

  // A fresh *native* preview uses the capture prelude before the app graph,
  // and actual beforeAll/loaders/play/afterEach promises consume virtual time.
  const capture = await context.newPage();
  capture.on('pageerror', (error) => console.error('capture native page error', error));
  await capture.goto(`${storybook.url}/iframe.html?id=construct-task--overview&viewMode=story&mode=capture`);
  await capture.waitForFunction(() => window.__constructDiagnostics?.().trace.includes('after:preview'), undefined, {
    timeout: 30000,
  });
  const captureNative = await diagnostics(capture);
  // Exercise Storybook's actual document-annotation reconfiguration cleanup,
  // not an unload guarantee. Its returned async beforeAll release is awaited.
  await capture.evaluate(async () => {
    const engine = (
      window as unknown as {
        __STORYBOOK_PREVIEW__: {
          getProjectAnnotations: () => unknown;
          onGetProjectAnnotationsChanged: (input: { getProjectAnnotations: () => unknown }) => Promise<void>;
        };
      }
    ).__STORYBOOK_PREVIEW__;
    await engine.onGetProjectAnnotationsChanged({ getProjectAnnotations: engine.getProjectAnnotations });
  });
  const captureReconfigured = await diagnostics(capture);

  const report = {
    firstNative,
    firstPortable,
    nextNative,
    nextPortable,
    closedPortable,
    captureNative,
    captureReconfigured,
  };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/lifecycle.json', `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(comparable(firstPortable), comparable(firstNative));
  assert.deepEqual(comparable(nextPortable), comparable(nextNative));
  assert.equal(nextPortable?.trace.filter((e) => e === 'beforeAll').length, 1);
  assert.deepEqual(closedPortable?.trace.slice(-2), ['beforeAll-release-start', 'beforeAll-release-end']);
  assert.deepEqual(closedPortable?.acquired, closedPortable?.released);
  assert.equal(captureNative?.graphBoot.date, Date.UTC(2026, 5, 2, 12));
  assert.equal(captureNative?.preludeTime.date, captureNative?.graphBoot.date);
  assert(captureNative?.trace.includes('play:second'));
  assert(captureNative?.clock.steps && captureNative.clock.steps > 0);
  assert.deepEqual(captureNative?.nativeErrors, []);
  assert(captureReconfigured?.trace.includes('beforeAll-release-end'));
  console.log(
    'Native Manager / composeStory parity, capture prelude and timer lifecycle, awaited document release: verified.',
  );
  await context.close();
} finally {
  await browser.close();
  await renderer.close();
  await storybook.close();
}
