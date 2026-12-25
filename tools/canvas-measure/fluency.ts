import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from '../../packages/node_modules/.bun/node_modules/playwright-core';
import { canvasUrl } from '../../shared/canvasNavigation';
import { realCanvas, untilValue } from '../../tests/canvas-p2/dev-harness';
import { localRender } from '../../tests/canvas-p2/local-render';

const [out, source] = process.argv.slice(2);
if (!out) throw Error('Expected output directory and optional adopter worktree');
const count = source ? 78 : 80;
const save = (name: string, value: unknown) =>
  fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(value, null, 2));
function prepare(root: string) {
  if (!source) {
    const frames = Array.from(
      { length: 80 },
      (_, i) => `frame('Frame ${i}',${i ? 'Overview' : 'NoBar'},{device:'iphone18Pro'})`,
    );
    fs.writeFileSync(
      path.join(root, realCanvas),
      `import {canvas,section,frame} from '@construct/core/canvas';import {Overview} from './task.stories';import {NoBar} from './plain.stories';export default canvas({title:'Synthetic',sections:[section('Examples',[${frames.join(',')}])]});`,
    );
    return;
  }
  for (const name of fs.readdirSync(root)) if (name !== '.git') fs.rmSync(path.join(root, name), { recursive: true });
  const files = [...new Bun.Glob('**/*.canvas.ts').scanSync({ cwd: source, onlyFiles: true })].filter(
    (p) =>
      !p.includes('node_modules/') &&
      fs.readFileSync(path.join(source, p), 'utf8').match(/\bframe\s*\(/g)?.length === count,
  );
  assert.equal(files.length, 1);
  const project = files[0]!.split('/')[0]!;
  assert(fs.lstatSync(path.join(source, project)).isDirectory());
  execFileSync('cp', ['-a', '--reflink=auto', path.join(source, project), root]);
  for (const p of new Bun.Glob('**/*.canvas.ts').scanSync({ cwd: root }))
    if (p !== files[0] && !p.includes('node_modules/')) fs.unlinkSync(path.join(root, p));
}
type Trace = { name: string; ts: number; dur: number; pid: number; tid: number; ph: string };
async function gesture(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const events: Trace[] = [];
  cdp.on('Tracing.dataCollected', (data) => events.push(...(data.value as unknown as Trace[])));
  await cdp.send('Tracing.start', {
    categories: 'disabled-by-default-devtools.timeline,blink.user_timing',
    transferMode: 'ReportEvents',
  });
  const times = await page.getByTestId('construct-canvas-surface').evaluate(async (el) => {
    const times: number[] = [];
    for (let i = 0; i <= 240; i++) {
      times.push(await new Promise<number>((resolve) => requestAnimationFrame(resolve)));
      performance.mark(`gesture-${i}`);
      if (i === 240) break;
      const zoom = i >= 120;
      el.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: 960,
          clientY: 540,
          ctrlKey: zoom,
          deltaY: (zoom ? 0.6 : 3) * (i % 60 < 30 ? 1 : -1),
        }),
      );
    }
    return times;
  });
  const done = new Promise<void>((resolve) => cdp.once('Tracing.tracingComplete', () => resolve()));
  await cdp.send('Tracing.end');
  await done;
  await cdp.detach();
  const marks = events.filter((e) => e.name.startsWith('gesture-')).sort((a, b) => a.ts - b.ts);
  assert.equal(marks.length, 241);
  const tasks = events.filter(
    (e) => e.pid === marks[0]!.pid && e.tid === marks[0]!.tid && e.name === 'RunTask' && e.ph === 'X',
  );
  assert(tasks.length > 0);
  const spans = events
    .filter(
      (e) => e.pid === marks[0]!.pid && e.tid === marks[0]!.tid && e.ph === 'X' && e.name !== 'RunTask' && e.dur >= 100,
    )
    .map(({ ts, dur, name }) => ({ ts, dur, name }));
  const work = marks
    .slice(1)
    .map(
      (m, i) =>
        tasks.reduce((sum, t) => sum + Math.max(0, Math.min(m.ts, t.ts + t.dur) - Math.max(marks[i]!.ts, t.ts)), 0) /
        1000,
    );
  return { spans, work, interval: times.slice(1, 121).map((t, i) => t - times[i]!), tasks, marks };
}
async function run(n: number) {
  const { f, browser, captures, close } = await localRender();
  const raw: Record<string, unknown> = {
    load: os.loadavg(),
    browser: browser.version(),
    count,
    viewport: [1920, 1080],
    dpr: 1,
  };
  const fillChecks: { member: number; runtime: string; duration: number }[] = [];
  raw.fillChecks = fillChecks;
  const execute = f.verifier.execute.bind(f.verifier);
  f.verifier.execute = async (...args) => {
    const start = performance.now();
    const result = await execute(...args);
    fillChecks.push({
      member: captures.indexOf(args[2]),
      runtime: result.check.runtime,
      duration: performance.now() - start,
    });
    return result;
  };
  const sample = () => save(`run-${n}`, raw);
  try {
    const tree = f.tree();
    prepare(tree.root);
    const worker = f.dev(tree, 'initial');
    await worker.ready();
    const canvas = f.registry.detail(f.registry.list()[0]!.id)!;
    assert.equal(canvas.members.length, count);
    const url = canvasUrl(f.hostOrigin, { canvas: canvas.id });
    const newPage = () => browser.newPage({ viewport: { width: 1920, height: 1080 }, colorScheme: 'light' });
    const fill = await newPage();
    await fill.goto(url);
    const idle = () => untilValue(() => (Reflect.get(f.renders, 'work').size === 0 ? true : undefined), 300000);
    await untilValue(() => (captures.length >= count ? true : undefined), 300000);
    await idle();
    console.log(n, 'filled', captures.length);
    assert.equal(captures.length, count);
    await fill.close();
    f.verifier.execute = execute;
    await worker.stop();
    captures.length = 0;
    await f.dev(tree, 'restart').ready();
    const page = await newPage();
    const batches: number[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/renders')) batches.push(r.postDataJSON().length);
    });
    await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
    raw.loadBeforeOpen = os.loadavg();
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const screens = [...document.querySelectorAll('[data-canvas-screen]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight;
      });
      if (!screens.length || screens.some((el) => !el.querySelector('img[data-freshness=current]'))) return false;
      if (!Reflect.get(window, 'decoded'))
        Reflect.set(
          window,
          'decoded',
          Promise.all(screens.map((el) => el.querySelector('img')!.decode())).then(() => performance.now()),
        );
      return true;
    });
    const open = await page.evaluate(() => Reflect.get(window, 'decoded') as Promise<number>);
    const iframes = await page.locator('iframe').count();
    await Bun.sleep(1500);
    const restart = captures.length;
    Object.assign(raw, { open, iframes, restart, batches });
    sample();
    const movement = await gesture(page);
    Object.assign(raw, movement);
    sample();
    await Bun.sleep(350);
    const surface = page.getByTestId('construct-canvas-surface');
    await surface.focus();
    const ready = page.locator('iframe[data-pool-phase=ready]');
    const transfer = [];
    for (let i = 0; i < 2; i++) {
      const previous = (await ready.count()) ? await ready.getAttribute('data-document-id') : null;
      await page.keyboard.press('ArrowRight');
      await page.waitForFunction(
        (id) =>
          [...document.querySelectorAll('iframe[data-pool-phase=ready]')].some(
            (e) => e.getAttribute('data-document-id') !== id,
          ),
        previous,
      );
      const frame = await (await ready.last().elementHandle())!.contentFrame();
      transfer.push(
        await frame!.evaluate(() => {
          const scripts = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(
            (e) => e.initiatorType === 'script' || (e.initiatorType === 'link' && /\.[cm]?js/.test(e.name)),
          );
          return {
            requests: scripts.length,
            decoded: scripts.reduce((s, e) => s + e.decodedBodySize, 0),
            bytes: scripts.reduce((s, e) => s + e.transferSize, 0),
          };
        }),
      );
      if (i === 0) {
        await page.evaluate(() =>
          window.addEventListener('keydown', () => performance.mark('enter'), { once: true, capture: true }),
        );
        await page.keyboard.press('Enter');
        await ready.waitFor({ state: 'visible' });
        raw.warm = await page.evaluate(() => performance.measure('stage', 'enter').duration);
        await page.keyboard.press('Escape');
        await surface.focus();
      }
    }
    raw.transfer = transfer;
    sample();
    await page.keyboard.press('Escape');
    const first = canvas.members[0]!;
    assert('module' in first.story);
    const story = path.join(tree.root, first.story.module);
    assert(fs.realpathSync(story).startsWith(tree.root + path.sep));
    const image = page.getByTestId(`canvas-member-${first.id}`).locator('img[data-freshness=current]');
    const key = await image.getAttribute('data-render-key');
    const previousImage = await image.getAttribute('src');
    const original = fs.readFileSync(story, 'utf8');
    // An actual visual Story edit exercises the new image fetch and decode.
    const declaration = new RegExp(`(export\\s+const\\s+${first.story.exported}\\s*=\\s*\\w+\\.story\\(\\{)`);
    assert(declaration.test(original));
    const edited = original.replace(
      declaration,
      '$1 decorators: [(Story) => <div style={{borderTop:"12px solid red"}}><Story /></div>],',
    );
    const start = performance.now();
    const timeline: [string, number][] = [];
    raw.timeline = timeline;
    page.on('response', (response) => {
      const p = new URL(response.url()).pathname;
      if (p.startsWith('/api/canvas'))
        timeline.push([
          p.split('/').length === 5 ? 'state' : p.startsWith('/api/canvas-renders') ? 'image' : 'index',
          performance.now() - start,
        ]);
    });
    fs.writeFileSync(story, edited);
    await page.waitForFunction(
      ({ id, key, previousImage }) => {
        const img = document.querySelector<HTMLImageElement>(
          `[data-canvas-member="${id}"] img[data-freshness=current]`,
        );
        return (
          img &&
          img.dataset.renderKey !== key &&
          img.getAttribute('src') !== previousImage &&
          img.complete &&
          img.naturalWidth > 0
        );
      },
      { id: first.id, key, previousImage },
      { timeout: 90000 },
    );
    const edit = performance.now() - start;
    await idle();
    Object.assign(raw, { edit, loadEnd: os.loadavg(), captures: captures.length });
    console.log(n, { open, warm: raw.warm, transfer, edit, restart, iframes });
    return {
      open,
      warm: Number(raw.warm),
      edit,
      restart,
      iframes,
      transfer,
      work: movement.work,
      interval: movement.interval,
    };
  } finally {
    sample();
    await close();
  }
}
// Isolate Playwright transports, browser profiles and owner lifetimes.
const childRun = Number(process.env.FLUENCY_RUN);
if (childRun) {
  const result = await run(childRun);
  save(`result-${childRun}`, result);
  process.exit(0);
}
const runs: Awaited<ReturnType<typeof run>>[] = [];
for (let i = 1; i <= 3; i++) {
  execFileSync(process.execPath, process.argv.slice(1), {
    env: { ...process.env, FLUENCY_RUN: String(i) },
    stdio: 'inherit',
  });
  runs.push(JSON.parse(fs.readFileSync(path.join(out!, `result-${i}.json`), 'utf8')));
  const summary: Record<string, unknown> = { runs: i, transfer: runs.map((r) => r.transfer) };
  for (const metric of ['open', 'work', 'interval', 'warm', 'edit', 'restart', 'iframes'] as const) {
    const values = runs.flatMap((r) => r[metric]).sort((a, b) => a - b);
    summary[metric] = {
      p95: values[Math.ceil(values.length * 0.95) - 1],
      p99: values[Math.ceil(values.length * 0.99) - 1],
      max: values.at(-1),
      samples: values.length,
    };
  }
  save('summary', summary);
}
