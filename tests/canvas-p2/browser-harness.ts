// Real local browser/CSF fixtures. The test parent is not a product route.
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium, type Frame, type Page } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import type { IssuedJob } from '../../service/canvas-verifier';
import { formats, validateImage } from '../../service/render-images';
import { devHarness } from './dev-harness';

export async function browserHarness() {
  const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
  const compiled = await Bun.build({
    entrypoints: [path.join(import.meta.dir, 'pool-browser-entry.ts')],
    target: 'browser',
    format: 'esm',
  });
  assert(compiled.success, String(compiled.logs));
  const script = await compiled.outputs[0]!.text();
  async function runner(job: IssuedJob) {
    const { boot } = job.config;
    const context = await browser.newContext({
      viewport: { width: boot.viewport.width, height: boot.viewport.height },
      deviceScaleFactor: boot.viewport.dpr,
      locale: boot.locale,
      timezoneId: boot.timeZone,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    try {
      await page.goto(job.url, { waitUntil: 'domcontentloaded' });
      if (job.config.mode === 'preview') {
        await page.waitForFunction(
          () => !!Reflect.get(window, '__constructJobFrozen') || !!Reflect.get(window, '__constructJobResult'),
          undefined,
          { timeout: job.config.deadlineMs * 2 + 5000 },
        );
        const frozen = await page.evaluate(() => Reflect.get(window, '__constructJobFrozen'));
        if (frozen) {
          assert.equal(frozen.jobId, job.config.jobId);
          const bytes = await page.screenshot({
            type: 'png',
            clip: { x: 0, y: 0, width: boot.viewport.width, height: boot.viewport.height },
            scale: 'css',
          });
          job.output = {
            images: [validateImage(Buffer.from(bytes), formats[0], boot.viewport.width, boot.viewport.height)],
            message: '',
          };
          await page.evaluate((id) => Reflect.set(window, '__constructJobContinue', id), job.config.jobId);
        }
      }
      await page.waitForFunction(() => !!Reflect.get(window, '__constructJobResult'), undefined, {
        timeout: job.config.deadlineMs * 2 + 5000,
      });
      const result = await page.evaluate(() => Reflect.get(window, '__constructJobResult'));
      return result;
    } finally {
      await context.close();
    }
  }
  const telemetry: { event: string; attrs?: { document?: string; member?: string } }[] = [];
  const f = await devHarness({
    browserHost: true,
    runner,
    async testFetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/api/telemetry' && request.method === 'POST') {
        const batch = (await request.clone().json()) as { events?: typeof telemetry };
        telemetry.push(...(batch.events ?? []));
      }
      if (url.pathname === '/__test/pool.js')
        return new Response(script, { headers: { 'content-type': 'text/javascript' } });
      if (url.pathname === '/__test/pool') {
        const canvas = f.registry.detail(url.searchParams.get('canvas') ?? '');
        if (!canvas?.origin || canvas.status !== 'live') return new Response('Not admitted', { status: 404 });
        return new Response(
          '<!doctype html><html><body><script type="module" src="/__test/pool.js"></script></body></html>',
          {
            headers: {
              'content-type': 'text/html',
              'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-src ${canvas.origin}; connect-src 'self' ${canvas.origin}`,
            },
          },
        );
      }
    },
  });
  return {
    f,
    browser,
    telemetry,
    async close() {
      await f.dispose();
      await browser.close();
    },
  };
}
export const diag = (frame: Frame) => frame.evaluate(() => Reflect.get(window, '__constructDiagnostics')());
export function testBridge(page: Page) {
  return (method: string, ...args: unknown[]) =>
    page.evaluate(({ method, args }) => Reflect.get(window, '__constructTestBridge')[method](...args), {
      method,
      args,
    });
}
export function expectOutcome(value: { ok: boolean; tag?: string; message?: string }, ok: boolean, tag?: string) {
  assert.equal(value.ok, ok, JSON.stringify(value));
  if (tag) assert.equal(value.tag, tag, JSON.stringify(value));
}
export async function readyFrame(page: Page, memberId: string) {
  const locator = page.locator(`iframe[data-pool-member="${memberId}"][data-pool-phase="ready"]`);
  await locator.waitFor({ timeout: 45000, state: 'visible' });
  const frame = await (await locator.elementHandle())?.contentFrame();
  assert(frame);
  return frame;
}
