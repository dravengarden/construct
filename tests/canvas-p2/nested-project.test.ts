import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DevIndexStore } from '../../cli/canvas/dev-index';
import { projectRoot } from '../../cli/canvas/project-root';
import { ScopedGraphCompiler } from '../../cli/canvas/scoped-graph';
import { resolveCanvas } from '../../cli/canvas/static';
import { Worktree } from '../../cli/canvas/worktree';
import { ownerCli, realTree } from './dev-harness';
import { nestedCanvas, nestProject, project } from './nested-fixture';

function fixture() {
  const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-nested-'));
  const real = realTree(scratch, 'repo', project);
  const files = nestProject(real);
  const tree = Worktree.select(path.join(real.root, project));
  return {
    ...files,
    root: real.root,
    tree,
    async check(cwd = real.root, canvas = nestedCanvas) {
      const run = await ownerCli(cwd, path.join(scratch, 'no-agent.sock'), ['check', canvas, '--offline', '--json']);
      return { exit: run.exit, result: JSON.parse(run.stdout) };
    },
    close() {
      tree.close();
      real.cleanLock();
      fs.rmSync(scratch, { recursive: true, force: true });
    },
  };
}
describe('project root below the Git root', () => {
  test('is the nearest directory with both a manifest and a tsconfig, else the Git root', () => {
    const f = fixture();
    try {
      expect(f.tree.root).toBe(f.root);
      expect(projectRoot(f.tree, nestedCanvas)).toBe('web');
      expect(projectRoot(f.tree, 'server/a.canvas.ts')).toBe('');
      expect(projectRoot(f.tree, 'a.canvas.ts')).toBe('');
      // A lone manifest or config does not split the enclosing project.
      f.put('web/example/package.json', '{}');
      expect(projectRoot(f.tree, nestedCanvas)).toBe('web');
      f.put('web/example/tsconfig.json', '{}');
      expect(projectRoot(f.tree, nestedCanvas)).toBe('web/example');
      fs.rmSync(path.join(f.root, 'web/example/tsconfig.json'));
      fs.symlinkSync('../tsconfig.json', path.join(f.root, 'web/example/tsconfig.json'));
      expect(projectRoot(f.tree, nestedCanvas)).toBe('web');
    } finally {
      f.close();
    }
  });

  test('the real CLI checks aliases, types and Variants the same from any directory', async () => {
    const f = fixture();
    try {
      const fromRoot = await f.check();
      expect(fromRoot.result.diagnostics).toEqual([]);
      expect(fromRoot.exit).toBe(0);
      expect(fromRoot.result).toMatchObject({
        path: nestedCanvas,
        static: { astPaths: 'pass', types: 'pass', authoring: 'pass' },
      });
      expect(await f.check(path.join(f.root, 'web/example'), 'overview.canvas.ts')).toEqual(fromRoot);

      // Without any project files at the Git root, the layout is the same.
      fs.rmSync(path.join(f.root, 'package.json'));
      fs.rmSync(path.join(f.root, 'tsconfig.json'));
      expect(await f.check()).toEqual(fromRoot);

      // Types come from web/node_modules; nothing at the Git root supplies them.
      fs.renameSync(path.join(f.root, 'web/node_modules'), path.join(f.root, 'web/hidden'));
      const missing = await f.check();
      expect(missing.exit).toBe(2);
      expect(JSON.stringify(missing.result.diagnostics)).toContain('vite/client');
      // A hoisted installation between the project and the Git root is found.
      fs.renameSync(path.join(f.root, 'web/hidden'), path.join(f.root, 'node_modules'));
      expect((await f.check()).exit).toBe(0);
    } finally {
      f.close();
    }
  }, 120000);

  test('aliases cannot leave the worktree', async () => {
    const f = fixture();
    try {
      f.config({ '@/*': ['../../outside/*'] });
      const { exit, result } = await f.check();
      expect(exit).toBe(2);
      expect(result.static.authoring).toBe('fail');
      expect(JSON.stringify(result.diagnostics)).toContain('Alias leaves worktree');
    } finally {
      f.close();
    }
  }, 60000);

  test('scoped graphs use the project config and keep worktree-relative paths', () => {
    const f = fixture();
    try {
      const canvas = resolveCanvas(f.tree, nestedCanvas, 'inc');
      const compiler = new ScopedGraphCompiler(f.tree, projectRoot(f.tree, nestedCanvas));
      expect(compiler.defaultIncludesDrafts).toBe(false);
      const member = canvas.members.find((m) => m.title === 'a')!;
      const graph = compiler.build(canvas, member);
      expect(graph.diagnostics).toEqual([]);
      expect(graph.nodes.get('web/example/leaf-barrel.ts')?.edges[0]?.target).toBe(
        'web/example/drafts/example/a/leaf.tsx',
      );
      expect(graph.nodes.has('web/example/task.domain.ts')).toBe(true);
      expect(graph.nodes.has('server/task.domain.ts')).toBe(false);
      expect(compiler.checkTypes(canvas, member, graph)).toEqual([]);
      expect(compiler.snapshots().has('tsconfig.base.json')).toBe(true);
      expect(compiler.snapshots().has('tsconfig.json')).toBe(false);
    } finally {
      f.close();
    }
  }, 60000);

  test('the dev index compiles each Canvas in its project and rejects one Story in two', () => {
    const f = fixture();
    try {
      const store = new DevIndexStore(f.tree, 'inc');
      const nested = store.scan().canvases;
      expect(nested.map((c) => c.path)).toEqual([nestedCanvas]);
      expect(nested[0]!.members.flatMap((m) => m.diagnostics)).toEqual([]);
      f.put(
        'zoo.canvas.ts',
        `import {canvas,frame,section} from '@construct/core/canvas';import {Overview} from './web/example/task.stories';export default canvas({title:'Zoo',sections:[section('S',[frame('One',Overview,{device:'desktop-1512'})])]});`,
      );
      const [first, second] = store.scan().canvases;
      expect(first!.members.every((m) => m.status === 'static-only')).toBe(true);
      expect(second!.members[0]).toMatchObject({ status: 'invalid' });
      expect(second!.members[0]!.diagnostics[0]!.message).toContain('already served for project web');
    } finally {
      f.close();
    }
  }, 60000);
});
