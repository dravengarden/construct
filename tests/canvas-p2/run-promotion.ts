// Actual user CLI plans, separate registered renderer receipts, owner-local
// candidate parent/Chromium, and concurrent apply from two owner processes.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { PromotionPlan } from '../../cli/canvas/promotion';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { chromium } from '../../packages/node_modules/playwright';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import type { IssuedJob } from '../../service/canvas-verifier';
import { hashBytes } from '../../shared/canvasPaths';
import { devHarness, ownerCli, realCanvas, realSidecar } from './dev-harness';
import { installOwn } from './worktree-fixture';

const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
let lastTrace: string[] = [];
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
    assert.equal((await page.goto(job.url, { waitUntil: 'domcontentloaded' }))?.status(), 200);
    await page.waitForFunction(() => Reflect.get(window, '__constructJobResult') !== undefined, undefined, {
      timeout: job.config.deadlineMs * 2 + 5000,
    });
    const result = await page.evaluate(() => Reflect.get(window, '__constructJobResult'));
    const renderer = page
      .frames()
      .find((frame) => frame !== page.mainFrame() && frame.url().startsWith(job.config.origin));
    lastTrace = renderer
      ? await renderer
          .evaluate(() => {
            const diag = Reflect.get(window, '__constructDiagnostics');
            return typeof diag === 'function' ? (Reflect.apply(diag, undefined, []) as { trace: string[] }).trace : [];
          })
          .catch(() => [])
      : [];
    if (result?.status !== 'pass') console.log('T5 winner verifier non-pass', JSON.stringify(result));
    else assert(lastTrace.includes('beforeAll-release-end'));
    return result;
  } finally {
    await context.close();
  }
}
const f = await devHarness({ browserHost: true, runner });
try {
  const tree = f.tree(),
    absolute = (relative: string) => path.join(tree.root, relative),
    put = (relative: string, value: string) => {
      fs.mkdirSync(path.dirname(absolute(relative)), { recursive: true });
      fs.writeFileSync(absolute(relative), value);
    },
    read = (relative: string) => fs.readFileSync(absolute(relative), 'utf8');
  const prod = 'example/task.view.tsx';
  const original = read(prod);
  installOwn(tree.root, 'vite');
  put(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        jsx: 'react-jsx',
        moduleResolution: 'Bundler',
        target: 'ES2022',
        baseUrl: '.',
        paths: { '~/*': ['*'] },
        types: ['vite/client'],
      },
      exclude: ['**/drafts/**', 'node_modules', 'dist'],
    }),
  );
  put(
    'example/task.stories.tsx',
    read('example/task.stories.tsx').replace(
      "  afterEach: after('extend'),",
      `  afterEach: async context => {
    await after('extend')();
    const marker = context.canvasElement.querySelector('[data-testid="promoted-marker"]');
    if (marker) recordTrace('promoted:' + marker.textContent);
  },`,
    ),
  );
  const groups = ['one', 'two', 'inputs', 'guard', 'unmapped', 'invalid', 'bad-types', 'materialized'];
  put(
    realCanvas,
    `import {canvas,section,variants} from '@construct/core/canvas';import {Overview} from './task.stories';export default canvas({title:'Promotion',sections:[section('Compare',[${groups.map((group) => `variants(Overview,"./drafts/${group}/*.variant.tsx")`).join(',')}])]});`,
  );
  const descriptor = (options: unknown) =>
    `import {defineVariant} from '@construct/core/variant';import {Overview} from '../../task.stories';export default defineVariant(Overview,${JSON.stringify(options)});`;
  const draft = (brief: string, id = 'winner') => `example/drafts/${brief}/${id}.variant.tsx`;
  const companion = (brief: string, id = 'winner') => `example/drafts/${brief}/${id}/view.tsx`;
  // A Frame component is replaced and promoted like any other layer.
  const panel = 'example/panel.frame.tsx';
  const frame = (label: string) =>
    `import type { ReactNode } from 'react';import { useLayoutEffect, useRef, useState } from 'react';
export function PanelFrame({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  useLayoutEffect(() => setMeasuredWidth(root.current?.clientWidth ?? 0), []);
  return <div ref={root} data-panel="${label}" data-width={measuredWidth}>{children}</div>;
}
`;
  put(panel, frame('BASE'));
  put(
    'example/task.connector.tsx',
    `import { PanelFrame } from './panel.frame';\n${read('example/task.connector.tsx')
      .replace('<SceneView title={title}>', '<SceneView title={title}><PanelFrame>')
      .replace('</SceneView>', '</PanelFrame></SceneView>')}`,
  );
  const frameCompanion = (brief: string) => `example/drafts/${brief}/winner/panel.frame.tsx`;
  const map = [{ from: '../../task.view.tsx', to: './winner/view.tsx' }];
  const frameMap = { from: '../../panel.frame.tsx', to: './winner/panel.frame.tsx' };
  const view = (label: string, source = original) =>
    source
      .replace("from './task.domain'", "from '~/example/task.domain'")
      .replace('<header>', `<div data-testid="promoted-marker">${label}</div><header>`);
  for (const [brief, label] of [
    ['one', 'ONE'],
    ['two', 'TWO'],
  ] as const) {
    put(companion(brief), view(label));
    put(frameCompanion(brief), frame(label));
    put(draft(brief), descriptor({ modules: [...map, frameMap] }));
  }
  put(draft('one', 'other'), descriptor({ fixture: 'empty' }));
  put(draft('inputs'), descriptor({ args: { title: 'Input only' } }));
  put(realSidecar, '{"version":1,"positions":[]}\n');
  put('notes.txt', 'staged note');
  execFileSync('git', ['-C', tree.root, 'add', 'notes.txt'], { stdio: 'ignore' });
  put('notes.txt', 'unrelated dirty note');
  const gitIndex = hashBytes(fs.readFileSync(absolute('.git/index')));
  const sidecar = read(realSidecar);
  let worker = f.dev(tree, 'promotion-dev');
  await worker.ready();
  const canvas = () => f.registry.detail(f.registry.list().find((c) => c.path === realCanvas)!.id)!;
  const selected = async (brief: string, extra: string[] = []) =>
    ownerCli(tree.root, f.sockPath, ['promote', draft(brief), '--canvas', realCanvas, ...extra]);
  const response = (brief: string, result: Awaited<ReturnType<typeof selected>>) => {
    try {
      return JSON.parse(result.stdout);
    } catch (cause) {
      throw new Error(JSON.stringify({ brief, ...result }), { cause });
    }
  };
  const plan = async (brief: string) => {
    const result = await selected(brief);
    const data = response(brief, result);
    assert.equal(result.exit, 0, JSON.stringify({ data, stderr: result.stderr }));
    assert.equal(data.status, 'planned');
    console.log(
      'T5 reviewed plan',
      JSON.stringify({
        brief,
        digest: data.planDigest,
        candidateBytes: data.candidateContentDigest,
        winner: data.winner.digest,
        candidate: data.candidate.digest,
        targets: data.snapshot.targets.map((t: { path: string }) => t.path),
      }),
    );
    return data as PromotionPlan & { planDigest: string; status: 'planned' };
  };
  const reject = async (brief: string, code: string, extra: string[] = []) => {
    const result = await selected(brief, extra);
    assert.notEqual(result.exit, 0, result.stdout);
    const data = response(brief, result);
    assert.equal(data.error.code, code, JSON.stringify(data));
    return data;
  };
  const inputs = await reject('inputs', 'InputPromotionRequired');
  assert(inputs.intended.args.title === 'Input only');
  put('example/drafts/one/unknown.txt', 'not a reviewed source');
  await reject('one', 'InvalidPromotion');
  fs.unlinkSync(absolute('example/drafts/one/unknown.txt'));
  const first = await plan('one');
  assert.equal(read(prod), original);
  assert.equal(read(draft('one')), descriptor({ modules: [...map, frameMap] }));
  assert.equal(hashBytes(fs.readFileSync(absolute('.git/index'))), gitIndex);
  const missing = await ownerCli(tree.root, path.join(f.scratch, 'missing-agent.sock'), [
    'promote',
    draft('one'),
    '--canvas',
    realCanvas,
    '--apply',
    '--plan-digest',
    first.planDigest,
  ]);
  assert.notEqual(missing.exit, 0);
  assert.equal(read(prod), original);
  assert(fs.existsSync(absolute(draft('one'))));
  await f.retire(worker.lease());
  await reject('one', 'StaleReceipt', ['--apply', '--plan-digest', first.planDigest]);
  assert.equal(read(prod), original);
  assert(fs.existsSync(absolute(draft('one'))));
  await worker.stop();
  worker = f.dev(tree, 'promotion-successor');
  await worker.ready();
  // Exact plan becomes stale even if only permissions change.
  fs.chmodSync(absolute(prod), 0o444);
  await reject('one', 'PromotionConflict', ['--apply', '--plan-digest', first.planDigest]);
  assert.equal(read(prod), original);
  assert(fs.existsSync(absolute(draft('one'))));
  fs.chmodSync(absolute(prod), first.snapshot.targets.find((t) => t.path === prod)!.before.mode);
  const a = await plan('one'),
    b = await plan('two');
  assert.equal(
    a.snapshot.targets.find((t) => t.path === prod)!.before.sha256,
    b.snapshot.targets.find((t) => t.path === prod)!.before.sha256,
  );
  assert.equal(read(prod), original);
  // Actual two processes at the same old originals. Loser revalidates
  // after acquiring the worktree-wide lock, not just before starting.
  const outcomes = await Promise.all([
    selected('one', ['--apply', '--plan-digest', a.planDigest]),
    selected('two', ['--apply', '--plan-digest', b.planDigest]),
  ]);
  const win = outcomes.findIndex((r) => r.exit === 0),
    lose = 1 - win;
  assert(win >= 0, JSON.stringify(outcomes));
  assert.notEqual(outcomes[lose]!.exit, 0);
  const winning = win === 0 ? 'one' : 'two',
    losing = win === 0 ? 'two' : 'one';
  const applied = JSON.parse(outcomes[win]!.stdout),
    refused = JSON.parse(outcomes[lose]!.stdout);
  assert.equal(applied.status, 'applied');
  assert.equal(applied.refresh.runtime, 'pass', JSON.stringify(applied));
  assert.equal(refused.error.code, 'PromotionConflict', JSON.stringify(refused));
  assert.equal(read(prod), view(winning.toUpperCase()));
  assert.equal(read(panel), frame(winning.toUpperCase()));
  assert(!fs.existsSync(absolute(`example/drafts/${winning}`)));
  assert(fs.existsSync(absolute(draft(losing))));
  assert.equal(read(companion(losing)), view(losing.toUpperCase()));
  assert.equal(read(realSidecar), sidecar);
  assert.equal(read('notes.txt'), 'unrelated dirty note');
  assert.equal(hashBytes(fs.readFileSync(absolute('.git/index'))), gitIndex);
  assert(lastTrace.includes(`promoted:${winning.toUpperCase()}`), JSON.stringify(lastTrace));
  console.log(
    'T5 concurrent outcome',
    JSON.stringify({
      winning,
      losing,
      success: applied.planDigest,
      refusal: refused.error,
      production: hashBytes(read(prod)),
      receipt: applied.refresh.receipt.digest,
    }),
  );

  // These are real static or runtime preflight failures; none consumes
  // any of the reviewed drafts or changes the new production bytes.
  const promoted = read(prod);
  put(companion('guard'), view('GUARD'));
  put(draft('guard'), descriptor({ modules: map, args: { title: 'Not materialized' } }));
  await f.registry.poll();
  const mismatch = await reject('guard', 'InputPromotionRequired');
  assert.equal(mismatch.intended.winner.args.title, 'Not materialized');
  assert.notEqual(mismatch.intended.winner.args.title, mismatch.intended.candidate.args.title);
  put(companion('unmapped'), `import {label} from './helper.view';void label;\n${view('PRIVATE')}`);
  put('example/drafts/unmapped/winner/helper.view.tsx', 'export const label="private";');
  put(draft('unmapped'), descriptor({ modules: map }));
  await f.registry.poll();
  const unmapped = await reject('unmapped', 'InvalidCandidate');
  assert(unmapped.error.message.includes('Unmapped private import'));
  put(companion('invalid'), view('INVALID'));
  put(draft('invalid'), descriptor({ modules: map, fixture: 'not-a-fixture' }));
  await f.registry.poll();
  await reject('invalid', 'WinnerUnavailable');
  put(companion('bad-types'), 'export const TaskListView=0;');
  put(draft('bad-types'), descriptor({ modules: map }));
  await f.registry.poll();
  await reject('bad-types', 'InvalidPromotion');
  assert.equal(read(prod), promoted);
  for (const brief of ['guard', 'unmapped', 'invalid', 'bad-types', 'inputs'])
    assert(fs.existsSync(absolute(draft(brief))));
  assert.equal(read(realSidecar), sidecar);
  assert.equal(hashBytes(fs.readFileSync(absolute('.git/index'))), gitIndex);
  assert.equal(canvas().status, 'live');
  await worker.stop();

  // Q2 positive: explicit replacements materialize both the chosen Story
  // args and the actual scoped Fixture default. The replacement Story's
  // literal preview reference remains valid after relocation; no codemod.
  const mapped = f.tree('materialized-inputs');
  const mappedPath = (relative: string) => path.join(mapped.root, relative);
  const mread = (relative: string) => fs.readFileSync(mappedPath(relative), 'utf8');
  const mput = (relative: string, bytes: string) => {
    fs.mkdirSync(path.dirname(mappedPath(relative)), { recursive: true });
    fs.writeFileSync(mappedPath(relative), bytes);
  };
  installOwn(mapped.root, 'vite');
  mput('tsconfig.json', read('tsconfig.json'));
  mput(
    realCanvas,
    `import {canvas,section,variants} from '@construct/core/canvas';import {Overview} from './task.stories';export default canvas({title:'Materialized',sections:[section('Compare',[variants(Overview,'./drafts/materialized/*.variant.tsx')])]});`,
  );
  const originalStory = mread('example/task.stories.tsx');
  const story = originalStory
    .replaceAll(/from '\.\/(task[^']+)'/g, "from '~/example/$1'")
    .replace("from '../trace'", "from '~/trace'")
    .replace(
      "fixtureName: 'base',\n    fixtures: Base,",
      "fixtureName: 'huge',\n    fixtures: alternatives.huge.layer,",
    )
    .replace('    alternatives,\n    latency,', '    alternatives: { empty: alternatives.empty },\n    latency,')
    .replace("args: { title: 'Overview tasks' }", "args: { title: 'Materialized tasks' }");
  const preview = mread('.storybook/preview.tsx')
    .replaceAll(/from '\.\.\/([^']+)'/g, "from '~/$1'")
    .replaceAll(/import '\.\.\/([^']+)'/g, "import '~/$1'");
  const brief = 'example/drafts/materialized/winner';
  mput(`${brief}/example/task.stories.tsx`, story);
  mput(`${brief}/.storybook/preview.tsx`, preview);
  mput(
    draft('materialized'),
    descriptor({
      args: { title: 'Materialized tasks' },
      fixture: 'huge',
      modules: [
        { from: '../../task.stories.tsx', to: './winner/example/task.stories.tsx' },
        { from: '../../../.storybook/preview.tsx', to: './winner/.storybook/preview.tsx' },
      ],
    }),
  );
  const mappedDev = f.dev(mapped, 'materialized-dev');
  await mappedDev.ready();
  const mappedPlanResult = await ownerCli(mapped.root, f.sockPath, [
    'promote',
    draft('materialized'),
    '--canvas',
    realCanvas,
  ]);
  const materialized = JSON.parse(mappedPlanResult.stdout) as PromotionPlan & { planDigest: string };
  assert.equal(mappedPlanResult.exit, 0, JSON.stringify({ materialized, stderr: mappedPlanResult.stderr }));
  assert.equal(materialized.candidate.assignment.variant, null);
  assert.equal(materialized.candidate.assignment.args.title, 'Materialized tasks');
  assert(materialized.candidate.assignment.selection.some((s) => s.fixture === 'huge'));
  assert.equal(
    canonicalJson(materialized.winner.assignment.selection),
    canonicalJson(materialized.candidate.assignment.selection),
  );
  assert.equal(mread('example/task.stories.tsx'), originalStory);
  const mappedApply = await ownerCli(mapped.root, f.sockPath, [
    'promote',
    draft('materialized'),
    '--canvas',
    realCanvas,
    '--apply',
    '--plan-digest',
    materialized.planDigest,
  ]);
  const final = JSON.parse(mappedApply.stdout);
  assert.equal(mappedApply.exit, 0, JSON.stringify(final));
  assert.equal(final.refresh.runtime, 'pass');
  assert.equal(final.refresh.receipt.assignment.variant, null);
  assert.equal(final.refresh.receipt.assignment.args.title, 'Materialized tasks');
  assert(final.refresh.receipt.assignment.selection.some((s: { fixture: string }) => s.fixture === 'huge'));
  assert(lastTrace.includes('acquire:huge') && !lastTrace.includes('acquire:base'), JSON.stringify(lastTrace));
  assert.equal(mread('example/task.stories.tsx'), story);
  assert(!fs.existsSync(mappedPath('example/drafts/materialized')));
  console.log(
    'T5 materialized inputs',
    JSON.stringify({
      plan: materialized.planDigest,
      bytes: materialized.candidateContentDigest,
      winner: materialized.winner.digest,
      candidate: materialized.candidate.digest,
      promoted: final.refresh.receipt.digest,
    }),
  );
  console.log(
    'T5 non-mutating plan, actual input guard, unknown files, permission and concurrent conflict, renderer/type/unmapped negatives passed.',
  );
} finally {
  await f.dispose();
  await browser.close();
}
