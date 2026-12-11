// Execute the actual construct-design examples in an isolated adopter
// worktree, using the same local X1 fake and renderer as the P2 gate.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { browserHarness } from './browser-harness';
import { ownerCli, realCanvas, realSidecar } from './dev-harness';

const { f, close } = await browserHarness();
try {
  const tree = f.tree('design-skill');
  const compact = 'example/drafts/brief/compact.variant.tsx';
  const empty = 'example/drafts/brief/empty.variant.tsx';
  const original = 'example/task.view.tsx';
  const companion = 'example/drafts/brief/compact/task.view.tsx';
  const absolute = (relative: string) => path.join(tree.root, relative);
  const read = (relative: string) => fs.readFileSync(absolute(relative), 'utf8');
  const put = (relative: string, text: string) => {
    fs.mkdirSync(path.dirname(absolute(relative)), { recursive: true });
    fs.writeFileSync(absolute(relative), text);
  };
  const skill = fs.readFileSync(path.resolve(import.meta.dir, '../../skills/construct-design/SKILL.md'), 'utf8');
  const examples = [...skill.matchAll(/^```(?:ts|tsx) file=([^\n]+)\n([\s\S]*?)^```$/gm)];
  assert.deepEqual(
    examples.map((match) => match[1]),
    [realCanvas, compact, empty],
  );
  for (const match of examples) put(match[1]!, match[2]!);
  const tsconfig = JSON.parse(read('tsconfig.json'));
  Object.assign(tsconfig.compilerOptions, { baseUrl: '.', paths: { '~/*': ['*'] } });
  put('tsconfig.json', JSON.stringify(tsconfig));
  const base = read(original);
  const draft = base
    .replace("from './task.domain'", "from '~/example/task.domain'")
    .replace('CONSTRUCT / EXAMPLE', 'CONSTRUCT / COMPACT');
  assert.notEqual(draft, base);
  put(companion, draft);
  const cli = (args: string[]) => ownerCli(tree.root, f.sockPath, args);
  const successful = async (args: string[]) => {
    const result = await cli(args);
    assert.equal(result.exit, 0, JSON.stringify({ args, stdout: result.stdout, stderr: result.stderr }));
    return JSON.parse(result.stdout);
  };
  // Only the injected test worker may start dev. Never invoke the
  // production route adapter from this gate, even after X1 delivery.
  assert.equal(f.registry.list().length, 0);
  const offline = await successful(['check', realCanvas, '--offline', '--json']);
  assert.deepEqual(offline.static, { astPaths: 'pass', types: 'pass', authoring: 'pass' });
  assert.equal(offline.runtime, 'not_run');
  assert.equal(offline.fullyValid, false);
  assert.deepEqual(offline.members.flatMap((member: { variant: string | null }) => member.variant ?? []).sort(), [
    compact,
    empty,
  ]);
  const layout = await successful(['layout', realCanvas, '--json']);
  assert.equal(layout.layout.state, 'missing');
  assert.equal(layout.writable, false);

  const worker = f.dev(tree, 'design-skill-dev');
  await worker.ready();
  const online = await successful(['check', realCanvas, '--json']);
  assert.equal(online.runtime, 'pass');
  assert.equal(online.fullyValid, true);
  assert(online.members.every((member: { runtime: string }) => member.runtime === 'pass'));
  const listed = await successful(['list', '--canvas', '--json']);
  assert(listed.some((canvas: { id: string }) => canvas.id === online.id));
  const shown = await successful(['show', '--canvas', realCanvas, '--json']);
  assert.equal(shown.id, online.id);
  const opened = await successful(['open', '--canvas', realCanvas, '--no-navigate', '--json']);
  const url = new URL(opened.url);
  assert.equal(url.origin, f.hostOrigin);
  assert.equal(url.searchParams.get('canvas'), online.id);
  assert.match(opened.deepLink, /^construct:\/\//);

  const inputOnly = await cli(['promote', empty, '--canvas', realCanvas]);
  assert.notEqual(inputOnly.exit, 0);
  assert.equal(JSON.parse(inputOnly.stdout).error.code, 'InputPromotionRequired');
  assert(fs.existsSync(absolute(empty)));
  const plan = await successful(['promote', compact, '--canvas', realCanvas]);
  assert.equal(plan.status, 'planned');
  assert.equal(plan.candidate.assignment.variant, null);
  assert.equal(read(original), base);
  assert(fs.existsSync(absolute(compact)));
  const promoted = await successful([
    'promote',
    compact,
    '--canvas',
    realCanvas,
    '--apply',
    '--plan-digest',
    plan.planDigest,
  ]);
  assert.equal(promoted.status, 'applied');
  assert.equal(promoted.refresh.runtime, 'pass');
  assert(read(original).includes('CONSTRUCT / COMPACT'));
  assert(!fs.existsSync(absolute(compact)));
  assert(!fs.existsSync(absolute(empty)));
  assert(!fs.existsSync(absolute(companion)));
  assert(!fs.existsSync(absolute(realSidecar)));
  const rechecked = await successful(['check', realCanvas, '--json']);
  assert.equal(rechecked.fullyValid, true);
  assert(rechecked.members.every((member: { variant: string | null }) => member.variant === null));
  console.log(
    'T14b construct-design example receipt',
    JSON.stringify({
      offline: offline.static,
      runtimeMembers: online.members.length,
      winner: plan.winner.digest,
      candidate: plan.candidate.digest,
      plan: plan.planDigest,
      refresh: promoted.refresh.runtime,
      recheck: rechecked.runtime,
    }),
  );
} finally {
  await close();
}
