// An adopter whose project is web/ below the Git root: the actual CLI serves,
// checks and promotes through the registered renderer, from the Git root.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { browserHarness } from './browser-harness';
import { ownerCli } from './dev-harness';
import { nestedCanvas, nestProject } from './nested-fixture';

const { f, close } = await browserHarness();
try {
  const tree = f.tree('nested', 'web');
  const files = nestProject(tree);
  const absolute = (relative: string) => path.join(tree.root, relative);
  const read = (relative: string) => fs.readFileSync(absolute(relative), 'utf8');
  const view = 'web/example/task.view.tsx';
  const descriptor = 'web/example/drafts/promote/winner.variant.tsx';
  const promoted = files.outerOriginal.replace('BASE_OUTER', 'NESTED_OUTER');
  files.put('web/example/drafts/promote/winner/outer.tsx', promoted);
  files.put(descriptor, files.descriptor({ modules: [{ from: '../../task.view.tsx', to: './winner/outer.tsx' }] }));
  files.put(
    nestedCanvas,
    `import {canvas,section,variants} from '@construct/core/canvas';import {Overview} from './task.stories';export default canvas({title:'Nested',sections:[section('Compare',[variants(Overview,'./drafts/example/*.variant.tsx'),variants(Overview,'./drafts/promote/*.variant.tsx')])]});`,
  );
  const cli = async (args: string[], cwd = tree.root) => {
    const run = await ownerCli(cwd, f.sockPath, args);
    assert.equal(run.exit, 0, JSON.stringify({ args, ...run }));
    return JSON.parse(run.stdout);
  };

  const worker = f.dev(tree, 'nested-dev');
  await worker.ready();
  const listed = f.registry.list();
  assert.deepEqual(
    listed.map((canvas) => canvas.path),
    [nestedCanvas],
  );
  const checked = await cli(['check', nestedCanvas, '--json']);
  assert.equal(checked.runtime, 'pass', JSON.stringify(checked));
  assert.equal(checked.fullyValid, true);
  assert.equal(checked.id, listed[0]!.id);
  assert.equal(checked.members.length, 5);

  // Select from inside the project, apply from the Git root: one worktree,
  // one lock and one plan store.
  const plan = await cli(['promote', 'drafts/promote/winner.variant.tsx'], absolute('web/example'));
  assert.equal(plan.status, 'planned');
  assert.equal(read(view), files.outerOriginal);
  const inputs = plan.snapshot.inputs.map((input: { path: string }) => input.path);
  for (const input of ['tsconfig.base.json', 'web/package.json', 'web/tsconfig.json']) assert(inputs.includes(input));
  assert(!inputs.includes('tsconfig.json') && !inputs.includes('package.json'));
  assert.deepEqual(plan.snapshot.targets.map((target: { path: string }) => target.path).sort(), [
    descriptor,
    'web/example/drafts/promote/winner/outer.tsx',
    view,
  ]);
  const applied = await cli(['promote', descriptor, '--apply', '--plan-digest', plan.planDigest]);
  assert.equal(applied.status, 'applied');
  assert.equal(applied.refresh.runtime, 'pass', JSON.stringify(applied));
  assert.equal(read(view), promoted);
  assert(!fs.existsSync(absolute('web/example/drafts/promote')));
  assert(fs.existsSync(absolute('web/example/drafts/example/a.variant.tsx')));
  assert(!fs.existsSync(absolute('example')));
  await worker.stop();
  console.log('Nested web/ project: dev, runtime check, scoped Variants, plan and apply passed.');
} finally {
  await close();
}
