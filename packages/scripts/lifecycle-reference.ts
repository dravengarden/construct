import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium, type Page } from 'playwright';
import type {} from '../conformance/.construct/preview';
import type {} from '../conformance/frame-session-entry';
import type { BridgeEvent } from '../construct-core/src/bridge';
import { browserContext, chromiumArgs, chromiumPath } from './chromium.ts';
import { startRenderer, startSite } from './local-servers.ts';

declare global {
  interface Window {
    __parityEvents?: BridgeEvent[];
    __parityPort?: MessagePort;
    __constructStoryStatus?: { finished: boolean; problems: unknown[] };
  }
}
const renderer = await startRenderer();
const site = await startSite();
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });

async function diagnostics(page: Page) {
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
// What Storybook did with the same Stories, recorded before its removal.
const reference = JSON.parse(readFileSync('evidence/csf-reference.json', 'utf8')) as {
  first: unknown;
  next: unknown;
};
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
  // Polled from outside: a capture page has its own clock.
  const finished = async (page: Page) => {
    for (const end = Date.now() + 30000; Date.now() < end; await new Promise((done) => setTimeout(done, 50)))
      if (await page.evaluate(() => window.__constructStoryStatus?.finished)) return;
    throw new Error('The built page did not finish');
  };
  const portable = await context.newPage();
  portable.on('pageerror', (error) => console.error('Frame page error', error));
  await connect(portable);
  const first = await diagnostics(portable);
  // The document and its beforeAll outlive the first Frame.
  await dispose(portable, 'frame');
  await portable.evaluate(() => window.__constructHarness!.mount({ story: 'Second', playMode: 'auto' }));
  const next = await diagnostics(portable);
  await dispose(portable, 'document', 2);
  const closed = await diagnostics(portable);

  const page = await context.newPage();
  await page.goto(`${site.url}/iframe.html?id=construct-task--overview`);
  await finished(page);
  const built = await diagnostics(page);
  // A fresh page uses the capture prelude before the app graph, and the actual
  // beforeAll/loaders/play/afterEach promises consume virtual time.
  const still = await context.newPage();
  await still.goto(`${site.url}/iframe.html?id=construct-task--overview&mode=capture`);
  await finished(still);
  const capture = await diagnostics(still);
  const problems = await still.evaluate(() => window.__constructStoryStatus?.problems);

  const report = { first, next, closed, built, capture };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/lifecycle.json', `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(comparable(first), reference.first);
  assert.deepEqual(comparable(next), reference.next);
  assert.deepEqual(comparable(built), reference.first);
  assert.deepEqual(comparable(capture), reference.first);
  assert.equal(next?.trace.filter((e) => e === 'beforeAll').length, 1);
  assert.deepEqual(closed?.trace.slice(-2), ['beforeAll-release-start', 'beforeAll-release-end']);
  assert.deepEqual(closed?.acquired, closed?.released);
  assert.equal(capture?.graphBoot.date, Date.UTC(2026, 5, 2, 12));
  assert.equal(capture?.preludeTime.date, capture?.graphBoot.date);
  assert(capture?.clock.steps && capture.clock.steps > 0);
  assert.deepEqual(problems, []);
  console.log('Frame, built page and capture match the recorded CSF reference; document release awaited: verified.');
  await context.close();
} finally {
  await browser.close();
  await renderer.close();
  await site.close();
}
