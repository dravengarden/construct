import { expect, test } from 'bun:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ScopedGraph } from '../../packages/construct-core/src/scoped-graph-types';
import { startDevVite } from '../../packages/scripts/dev-vite';
import { realCanvas, realTree } from '../../tests/canvas-p2/dev-harness';
import { ScopedGraphCompiler } from './scoped-graph';
import { resolveCanvas } from './static';
import { Worktree } from './worktree';

// The example's app runtime and Model import @construct/runtime; its preview and
// stories import @construct/core and @construct/react. The fixture also moves
// the Connector to the runtime's React subpath.
function fixture() {
  const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-packages-'));
  const real = realTree(scratch, 'repo');
  const connector = path.join(real.root, 'example/task.connector.tsx');
  fs.writeFileSync(
    connector,
    fs.readFileSync(connector, 'utf8').replace("'@construct/react'", "'@construct/runtime/react'"),
  );
  // A worktree's own copy, distinguishable from the format workspace's.
  const decoy = (name: string) => {
    const directory = path.join(real.root, 'node_modules/@construct', name);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(
      path.join(directory, 'package.json'),
      JSON.stringify({ name: `@construct/${name}`, type: 'module', exports: { '.': './index.js' } }),
    );
    fs.writeFileSync(path.join(directory, 'index.js'), 'export const decoy = true;');
    fs.writeFileSync(path.join(directory, 'index.d.ts'), 'export declare const decoy: true;');
  };
  const check = () => {
    const tree = Worktree.select(real.root);
    try {
      const canvas = resolveCanvas(tree, realCanvas, 'inc');
      const member = canvas.members.find((m) => m.status === 'static-only')!;
      const compiler = new ScopedGraphCompiler(tree, '');
      const graph = compiler.build(canvas, member);
      return {
        graph,
        authoring: graph.diagnostics,
        types: graph.complete ? compiler.checkTypes(canvas, member, graph) : [],
      };
    } finally {
      tree.close();
    }
  };
  return {
    root: real.root,
    scratch,
    decoy,
    check,
    close() {
      real.cleanLock();
      fs.rmSync(scratch, { recursive: true, force: true });
    },
  };
}

test('graph and type checks take every Construct package from one installation', () => {
  const f = fixture();
  try {
    const bare = f.check();
    expect(bare.graph.nodes.get('example/task.model.ts')?.text).toContain("'@construct/runtime'");
    expect(bare.graph.nodes.get('example/task.connector.tsx')?.text).toContain("'@construct/runtime/react'");
    expect([bare.authoring, bare.types]).toEqual([[], []]);
    // Only the production package is installed: still the format workspace.
    f.decoy('runtime');
    expect([f.check().authoring, f.check().types]).toEqual([[], []]);
    // A complete installation is the worktree's own choice.
    for (const name of ['core', 'react', 'device-catalogue']) f.decoy(name);
    expect(f.check().types.some((d) => d.message.includes('defineAppRuntime'))).toBe(true);
  } finally {
    f.close();
  }
}, 60000);

test('a local alias cannot shadow the runtime package', () => {
  const f = fixture();
  try {
    const config = path.join(f.root, 'tsconfig.json');
    const json = JSON.parse(fs.readFileSync(config, 'utf8'));
    json.compilerOptions.paths = { '@construct/runtime': ['./example/task.domain.ts'] };
    fs.writeFileSync(config, JSON.stringify(json));
    expect(f.check().authoring.map((d) => d.message)).toContain(
      'Local alias shadows shared package: @construct/runtime',
    );
  } finally {
    f.close();
  }
}, 60000);

test('the renderer serves the runtime package from the format workspace, not the worktree', async () => {
  const f = fixture();
  const formatRoot = path.resolve(import.meta.dir, '../../packages');
  let vite: Awaited<ReturnType<typeof startDevVite>> | undefined;
  try {
    f.decoy('runtime');
    const { graph } = f.check();
    vite = await startDevVite({
      root: f.root,
      formatRoot,
      cacheDir: path.join(f.scratch, 'cache'),
      hostOrigin: 'https://construct.columbus.stormbird.xyz',
      identity: () => ({}),
      index: () => ({}),
      frame: async () => undefined,
      layout: async () => new Response(null, { status: 403 }),
      graph: (scope): ScopedGraph | undefined => (scope === graph.scope ? graph : undefined),
      packages: () => [],
      changed: () => undefined,
    });
    for (const [file, source] of [
      ['example/task.model.ts', 'construct-runtime/src/index.ts'],
      ['example/task.connector.tsx', 'construct-runtime/src/react.ts'],
    ] as const) {
      const response = await fetch(
        `${vite.origin}/@fs${path.join(f.root, file)}?constructScope=${encodeURIComponent(graph.scope)}`,
      );
      const code = await response.text();
      expect(response.status).toBe(200);
      expect(code).toContain(source);
      expect(code).not.toContain('node_modules/@construct/runtime');
    }
  } finally {
    await vite?.close();
    f.close();
  }
}, 60000);
