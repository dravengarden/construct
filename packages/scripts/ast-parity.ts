import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import type {} from '../conformance/.storybook/preview';
import type {} from '../conformance/frame-session-entry';
import type { BridgeEvent } from '../construct-core/src/bridge';
import type { EffectiveAnnotation, indexCanvas } from '../construct-core/src/indexer';
import { browserContext, chromiumArgs, chromiumPath } from './chromium.ts';
import { startRenderer, startStorybook } from './local-servers.ts';

declare global {
  interface Window {
    __astEvents?: BridgeEvent[];
    __astPort?: MessagePort;
  }
}
const binary = 'dist/index-canvas';
const previewPath = 'conformance/.storybook/preview.tsx';
const taskPath = 'conformance/example/task.stories.tsx';
const plainPath = 'conformance/example/plain.stories.tsx';
const canvasPath = 'conformance/example/overview.canvas.ts';
const metadata = (path: string): Record<string, EffectiveAnnotation> =>
  JSON.parse(execFileSync(binary, ['--bars', previewPath, path], { encoding: 'utf8' }));
const task = metadata(taskPath),
  plain = metadata(plainPath);
const indexed: ReturnType<typeof indexCanvas> = JSON.parse(execFileSync(binary, [canvasPath], { encoding: 'utf8' }));
const projection = {
  title: indexed.title,
  sections: indexed.sections.map((group) => ({
    title: group.title,
    entries: group.entries.map((entry) => {
      const { at, story, ...rest } = entry;
      return { ...rest, story: { module: story.module, exported: story.exported } };
    }),
  })),
};

const renderer = await startRenderer(),
  storybook = await startStorybook();
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
const receipts: unknown[] = [];
try {
  const context = await browser.newContext({ ...browserContext, viewport: { width: 1000, height: 800 } });
  const cases = [
    { name: 'Overview', id: 'construct-task--overview', expected: task.Overview },
    { name: 'Second', id: 'construct-task--second', expected: task.Second },
    { name: 'ArrayAfterFalse', id: 'construct-task--array-after-false', expected: task.ArrayAfterFalse },
    { name: 'DirectDisabled', id: 'construct-task--direct-disabled', expected: task.DirectDisabled },
    { name: 'Pure', id: 'construct-task--pure', expected: task.Pure },
    { name: 'Async', id: 'construct-task--async', expected: task.Async },
    { name: 'NoBar', id: 'construct-plain--no-bar', expected: plain.NoBar },
  ];
  for (const entry of cases) {
    const native = await context.newPage(),
      portable = await context.newPage();
    await native.goto(`${storybook.url}/iframe.html?id=${entry.id}&viewMode=story`);
    await native.waitForFunction(() => window.__constructDiagnostics?.().trace.includes('after:preview'), undefined, {
      timeout: 30000,
    });
    await portable.goto(`${renderer.url}/conformance/frame.html?mode=canvas`);
    await portable.waitForFunction(() => !!window.__constructHarness);
    await portable.evaluate((story) => {
      const c = new MessageChannel();
      window.__astEvents = [];
      window.__astPort = c.port1;
      c.port1.onmessage = (e) => window.__astEvents!.push(e.data);
      window.postMessage(
        { type: 'construct-init', protocol: 2, documentId: 'ast-parity', assignment: { story, playMode: 'auto' } },
        location.origin,
        [c.port2],
      );
    }, entry.name);
    await portable.waitForFunction(() => window.__astEvents?.some((e) => e.type === 'ready'), undefined, {
      timeout: 30000,
    });
    const nativeMetadata = await native.evaluate(() => window.__constructDiagnostics?.().metadata);
    const portableMetadata = await portable.evaluate(() => window.__constructDiagnostics?.().metadata);
    assert.deepEqual(nativeMetadata, entry.expected, `Native ${entry.name}`);
    assert.deepEqual(portableMetadata, entry.expected, `Portable ${entry.name}`);
    const readDom = () => ({
      scene: document.querySelector('.scene h1')?.textContent ?? null,
      tasks: document.querySelector('[data-testid="tasks"]')?.textContent ?? null,
      badges: [...document.querySelectorAll('.task-badge')].map((element) => element.textContent),
    });
    const nativeDom = await native.evaluate(readDom);
    const portableDom = await portable.evaluate(readDom);
    assert(nativeDom.scene || nativeDom.tasks || nativeDom.badges.length, `Rendered example: ${entry.name}`);
    assert.deepEqual(nativeDom, portableDom, `Native/portable DOM: ${entry.name}`);
    if (entry.name === 'Pure') assert.deepEqual(nativeDom.badges, ['Pure viewReview']);
    if (entry.name === 'Async') assert(nativeDom.tasks?.includes('3 tasks'), 'Async Model settled');
    if (entry.name === 'Overview') {
      assert.equal(nativeDom.scene, 'Overview tasks');
      assert(nativeDom.tasks?.includes('Selection 4'), 'Full Scene play completed');
    }
    const evaluated = await portable.evaluate(() => window.__constructHarness!.canvasProjection());
    assert.deepEqual(evaluated, projection, 'Compiled index vs Vite-evaluated Canvas');
    receipts.push({
      story: entry.name,
      static: entry.expected,
      native: nativeMetadata,
      portable: portableMetadata,
      nativeDom,
      portableDom,
    });
    await portable.evaluate(() =>
      window.__astPort!.postMessage({
        type: 'dispose',
        scope: 'document',
        protocol: 2,
        documentId: 'ast-parity',
        requestId: 'close',
      }),
    );
    await portable.waitForFunction(
      () => window.__astEvents?.some((e) => e.type === 'disposed' && e.scope === 'document'),
      undefined,
      { timeout: 30000 },
    );
    await native.close();
    await portable.close();
  }
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/canvas-index.json', `${JSON.stringify(indexed, null, 2)}\n`);
  writeFileSync(
    'artifacts/ast-parity.json',
    `${JSON.stringify({ metadata: receipts, canvas: projection }, null, 2)}\n`,
  );
  console.log(
    'Compiled Canvas AST matches Vite values; annotations and DOM match both consumers (7 cases, pure/async/full Scene).',
  );
  await context.close();
} finally {
  await browser.close();
  await renderer.close();
  await storybook.close();
}
