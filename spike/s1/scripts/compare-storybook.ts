import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium, type Frame, type Page } from 'playwright';
import type {} from '../src/construct/frame-protocol';
import type {} from '../src/construct/lifecycle';
import { browserContext, chromiumArgs, chromiumPath } from './chromium.ts';
import { startRenderer, startStorybook } from './local-servers.ts';

const renderer = await startRenderer();
const storybook = await startStorybook();
const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });

async function state(page: Page | Frame) {
  return page.evaluate(() => {
    const diagnostic = window.__s1Diagnostics?.();
    const patch = document.querySelector('[data-review-commit-patch]');
    return {
      diagnostic,
      theme: document.querySelector('[data-theme]')?.getAttribute('data-theme'),
      title: document.querySelector('[data-scene-title]')?.getAttribute('data-scene-title'),
      text: patch?.textContent?.trim(),
      overview: document.querySelector('[data-review-commit]')?.textContent?.trim(),
      decorators: [...document.querySelectorAll('[data-lifecycle-decorator]')].map((el) =>
        el.getAttribute('data-lifecycle-decorator'),
      ),
    };
  });
}

try {
  const context = await browser.newContext({ ...browserContext, viewport: { width: 1100, height: 820 } });
  const native = await context.newPage();
  const portable = await context.newPage();
  await native.goto(`${storybook.url}/?path=/story/matrix-review--played-patch`);
  const iframe = native.locator('#storybook-preview-iframe');
  await iframe.waitFor({ timeout: 30000 });
  const nativeFrame = await (await iframe.elementHandle())!.contentFrame();
  if (!nativeFrame) throw new Error('Native Storybook preview iframe not found');
  await nativeFrame.waitForFunction(() => window.__s1Diagnostics?.().trace.includes('afterEach:preview'), undefined, {
    timeout: 30000,
  });
  await portable.goto(`${renderer.url}/frame.html?mode=canvas`);
  await portable.waitForFunction(() => !!window.__s1Frame || !!window.__s1FrameError);
  await portable.evaluate(() => window.__s1Frame!.mount({ story: 'PlayedPatch' }));
  const nativeFirst = await state(nativeFrame);
  const portableFirst = await state(portable);
  const comparable = (s: typeof nativeFirst) => ({
    theme: s.theme,
    title: s.title,
    text: s.text,
    overview: s.overview,
    decorators: s.decorators,
    marker: s.diagnostic?.marker,
    calls: s.diagnostic?.calls,
    wrappers: s.diagnostic?.wrappers,
    // Decorator function invocation counts may vary with framework re-render.
    // Check first occurrence order and final DOM wrapper order separately.
    lifecycle: s.diagnostic?.trace.filter((e) => !e.startsWith('decorator:')),
    decoratorOrder: [...new Set(s.diagnostic?.trace.filter((e) => e.startsWith('decorator:')))],
  });

  // Use the real manager's sidebar to navigate, retaining the same preview realm.
  const overview = native.locator('[data-item-id="matrix-review--overview"]');
  if (await overview.count()) await overview.click();
  else await native.getByText('Overview', { exact: true }).first().click();
  await nativeFrame.waitForFunction(
    () => {
      const trace = window.__s1Diagnostics?.().trace ?? [];
      return (
        trace.lastIndexOf('afterEach:preview') > trace.lastIndexOf('cleanup:preview') &&
        trace.includes('cleanup:preview') &&
        document.querySelector('[data-scene-title="Overview"]') &&
        document.querySelector('[data-review-commit]')?.textContent?.includes('3 changed files')
      );
    },
    undefined,
    { timeout: 30000 },
  );
  await portable.evaluate(() => window.__s1Frame!.mount({ story: 'Overview' }));
  const nativeNext = await state(nativeFrame);
  const portableNext = await state(portable);
  await portable.evaluate(() => window.__s1Frame!.shutdown());
  const portableClosed = await portable.evaluate(() => window.__s1Diagnostics?.());

  const nativeReconfigured = await nativeFrame.evaluate(async () => {
    const engine = (
      window as unknown as {
        __STORYBOOK_PREVIEW__: {
          getProjectAnnotations: () => unknown;
          onGetProjectAnnotationsChanged: (input: { getProjectAnnotations: () => unknown }) => Promise<void>;
        };
      }
    ).__STORYBOOK_PREVIEW__;
    await engine.onGetProjectAnnotationsChanged({ getProjectAnnotations: engine.getProjectAnnotations });
    return window.__s1Diagnostics?.();
  });
  const reinitTrace = nativeReconfigured?.trace ?? [];
  const beforeAllTeardown = reinitTrace.indexOf('cleanup:beforeAll');
  assert(beforeAllTeardown > 0 && reinitTrace[beforeAllTeardown + 1] === 'beforeAll:preview');
  const report = { nativeFirst, portableFirst, nativeNext, portableNext, portableClosed, nativeReconfigured };
  mkdirSync('artifacts', { recursive: true });
  writeFileSync('artifacts/lifecycle.json', `${JSON.stringify(report, null, 2)}\n`);
  assert.deepEqual(comparable(portableFirst), comparable(nativeFirst));
  assert.deepEqual(comparable(portableNext), comparable(nativeNext));
  assert.equal(portableClosed?.disposed, true);
  assert.equal(portableClosed?.wrappers, 0);
  assert.deepEqual(portableClosed?.trace.slice(-4), [
    'cleanup:story',
    'cleanup:meta',
    'cleanup:preview',
    'cleanup:beforeAll',
  ]);
  console.log(
    'Native Storybook and composeStory: same two story states, hook traces, wrapper order and switch teardowns.',
  );
  await context.close();
} finally {
  await browser.close();
  await renderer.close();
  await storybook.close();
}
