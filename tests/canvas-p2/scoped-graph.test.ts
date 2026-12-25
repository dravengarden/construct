import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DevIndexStore } from '../../cli/canvas/dev-index';
import { packageEdges, ScopedGraphCompiler } from '../../cli/canvas/scoped-graph';
import { resolveCanvas } from '../../cli/canvas/static';
import { Worktree } from '../../cli/canvas/worktree';
import { realCanvas, realTree } from './dev-harness';
import { installVariants } from './variant-fixture';

function fixture() {
  const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-scope-'));
  const real = realTree(scratch, 'repo');
  const files = installVariants(real.root);
  const tree = Worktree.select(real.root);
  return {
    scratch,
    real,
    tree,
    files,
    close() {
      tree.close();
      real.cleanLock();
      fs.rmSync(scratch, { recursive: true, force: true });
    },
  };
}
describe('T4 verified effective scoped graphs', () => {
  test('aliases, reexports, nested replacements, literal lazy imports and styles/assets have verified inherited roles and native types', () => {
    const f = fixture();
    try {
      const canvas = resolveCanvas(f.tree, realCanvas, 'inc');
      const compiler = new ScopedGraphCompiler(f.tree, '');
      const base = canvas.members.find((m) => m.key[0] === 'comparison' && m.variant === null)!;
      const a = canvas.members.find((m) => m.title === 'a')!,
        b = canvas.members.find((m) => m.title === 'b')!;
      expect(a.status).toBe('static-only');
      expect(b.status).toBe('static-only');
      const baseGraph = compiler.build(canvas, base);
      expect(baseGraph.diagnostics).toEqual([]);
      expect(compiler.checkTypes(canvas, base, baseGraph)).toEqual([]);
      for (const member of [a, b]) {
        const graph = compiler.build(canvas, member);
        expect(graph.diagnostics).toEqual([]);
        const dir = member.variant!.replace(/\.variant\.tsx$/, '');
        expect(graph.nodes.get(`${dir}/outer.tsx`)?.role).toBe('view');
        expect(graph.nodes.get(`${dir}/leaf.tsx`)?.logicalPath).toBe('example/leaf.view.tsx');
        expect(graph.nodes.has('example/task.view.tsx')).toBe(false);
        expect(graph.nodes.has('example/leaf.view.tsx')).toBe(false);
        expect(graph.nodes.get('example/leaf-barrel.ts')?.edges[0]?.target).toBe(`${dir}/leaf.tsx`);
        expect(graph.nodes.has(`${dir}/nested.css`)).toBe(true);
        expect(graph.nodes.has(`${dir}/leaf.svg`)).toBe(true);
        expect(graph.nodes.has(`${dir}/lazy.view.tsx`)).toBe(true);
        expect(compiler.checkTypes(canvas, member, graph)).toEqual([]);
      }
      expect(baseGraph.digest).not.toBe(compiler.build(canvas, a).digest);
      expect(compiler.build(canvas, a).digest).not.toBe(compiler.build(canvas, b).digest);
      expect(compiler.defaultIncludesDrafts).toBe(false);
    } finally {
      f.close();
    }
  }, 60000);
  test('type-compatible replacements cannot evade inherited View/Model rules; wrong native args and missing logical roles fail', () => {
    const f = fixture();
    try {
      const { put, read, descriptor } = f.files;
      put(
        'example/drafts/example/bad-view/outer.tsx',
        `import {selection} from '@/task.model';void selection;\n${f.files.outerOriginal}`,
      );
      put(
        'example/drafts/example/bad-view.variant.tsx',
        descriptor({ modules: [{ from: '../../task.view.tsx', to: './bad-view/outer.tsx' }] }),
      );
      const model = read('example/task.model.ts')
        .replaceAll("'./app-runtime'", "'@/app-runtime'")
        .replaceAll("'./task.service'", "'@/task.service'");
      put('example/drafts/example/bad-model/model.ts', `import {useState} from 'react';void useState;\n${model}`);
      put(
        'example/drafts/example/bad-model.variant.tsx',
        descriptor({ modules: [{ from: '../../task.model.ts', to: './bad-model/model.ts' }] }),
      );
      put('example/drafts/example/bad-args.variant.tsx', descriptor({ args: { title: 123 } }));
      put('example/drafts/example/bad-types/leaf.tsx', 'export const Leaf=42;export const lazyMarker=0;');
      put(
        'example/drafts/example/bad-types.variant.tsx',
        descriptor({ modules: [{ from: '../../leaf.view.tsx', to: './bad-types/leaf.tsx' }] }),
      );
      put('example/drafts/example/bad-helper/outer.tsx', `import './unclassified';\n${f.files.outerOriginal}`);
      put('example/drafts/example/bad-helper/unclassified.ts', 'export const x=1;');
      put(
        'example/drafts/example/bad-helper.variant.tsx',
        descriptor({ modules: [{ from: '../../task.view.tsx', to: './bad-helper/outer.tsx' }] }),
      );
      const canvas = resolveCanvas(f.tree, realCanvas, 'inc'),
        compiler = new ScopedGraphCompiler(f.tree, '');
      for (const [title, pattern] of [
        ['bad-view', 'view cannot import model'],
        ['bad-model', 'model cannot import UI framework'],
      ] as const) {
        const member = canvas.members.find((m) => m.title === title)!;
        const graph = compiler.build(canvas, member);
        expect(graph.complete).toBe(true);
        expect(graph.diagnostics.map((d) => d.message).join(' ')).toContain(pattern);
        // The replacement really is assignable; the authoring graph, not
        // an incidental TS mismatch, is what rejects the role violation.
        expect(compiler.checkTypes(canvas, member, graph)).toEqual([]);
      }
      const args = canvas.members.find((m) => m.title === 'bad-args')!;
      expect(compiler.checkTypes(canvas, args, compiler.build(canvas, args)).length).toBeGreaterThan(0);
      const types = canvas.members.find((m) => m.title === 'bad-types')!;
      const incompatible = compiler.build(canvas, types);
      expect(incompatible.complete).toBe(true);
      expect(compiler.checkTypes(canvas, types, incompatible).length).toBeGreaterThan(0);
      const helper = canvas.members.find((m) => m.title === 'bad-helper')!;
      expect(
        compiler
          .build(canvas, helper)
          .diagnostics.map((d) => d.message)
          .join(' '),
      ).toContain('explicit logical layer');
    } finally {
      f.close();
    }
  }, 60000);
  test('a Scene may render a Frame directly; its replacement keeps the Frame role and rules', () => {
    const f = fixture();
    try {
      const { put } = f.files;
      const sheet = (extra = '') =>
        `import type {ReactNode} from 'react';import {useContext,useEffect,useRef} from 'react';import {Depth} from './depth';${extra}
export function Sheet({title,children}:{title:string;children:ReactNode}){const root=useRef<HTMLDivElement>(null);const depth=useContext(Depth);useEffect(()=>{root.current?.focus();},[]);return <Depth.Provider value={depth+1}><div ref={root} tabIndex={-1} aria-label={title}>{children}</div></Depth.Provider>;}`;
      put('example/depth.ts', "import {createContext} from 'react';export const Depth=createContext(0);");
      put('example/sheet.frame.tsx', sheet());
      put(
        'example/sheet.stories.tsx',
        `import {emptyFixture,scene} from '@construct/core';import preview from '../.storybook/preview';import {Sheet} from './sheet.frame';import {TaskBadgeView} from './task.view';
const meta=preview.meta({title:'Sheet',component:Sheet,args:{title:'Sheet'}});export default meta;
export const Open=meta.story({...scene({fixtureName:'none',fixtures:emptyFixture()}),args:{children:null},render:(args)=><Sheet {...args}><TaskBadgeView title="Content" status="Open"/></Sheet>});`,
      );
      const variant = (id: string, extra: string) => {
        put(`example/drafts/sheet/${id}/sheet.tsx`, sheet(extra).replace("'./depth'", "'@/depth'"));
        put(
          `example/drafts/sheet/${id}.variant.tsx`,
          `import {defineVariant} from '@construct/core/variant';import {Open} from '../../sheet.stories';export default defineVariant(Open,{modules:[{from:'../../sheet.frame.tsx',to:'./${id}/sheet.tsx'}]});`,
        );
      };
      variant('good', '');
      variant('bad', "import {selection} from '@/task.model';void selection;");
      put(
        'example/sheet.canvas.ts',
        "import {canvas,frame,section,variants} from '@construct/core/canvas';import {Open} from './sheet.stories';export default canvas({title:'Sheet',sections:[section('Open',[frame('Sheet',Open,{device:'iphone18Pro'}),variants(Open,'./drafts/sheet/*.variant.tsx')])]});",
      );
      const canvas = resolveCanvas(f.tree, 'example/sheet.canvas.ts', 'inc');
      const compiler = new ScopedGraphCompiler(f.tree, '');
      const graphOf = (title: string) => {
        const member = canvas.members.find((m) => m.title === title)!;
        return { member, graph: compiler.build(canvas, member) };
      };
      for (const title of ['Sheet', 'good']) {
        const { member, graph } = graphOf(title);
        expect(graph.diagnostics).toEqual([]);
        expect(compiler.checkTypes(canvas, member, graph)).toEqual([]);
      }
      expect(graphOf('good').graph.nodes.get('example/drafts/sheet/good/sheet.tsx')?.role).toBe('frame');
      const { graph } = graphOf('bad');
      expect(graph.diagnostics.map((d) => d.message)).toEqual([
        expect.stringContaining('frame cannot import model: @/task.model'),
      ]);
      expect(graph.diagnostics[0]?.hint).toContain('reaches the Frame as props');
    } finally {
      f.close();
    }
  }, 60000);
  test('effective revision counters isolate replacement edits, glob add/rename/remove and actual shared consumers', () => {
    const f = fixture();
    try {
      const store = new DevIndexStore(f.tree, 'test-inc');
      const members = () => store.scan().canvases.find((c) => c.path === realCanvas)!.members;
      const byTitle = (values: ReturnType<typeof members>, title: string) => values.find((m) => m.title === title)!;
      const before = members();
      expect(before.every((m) => m.status === 'static-only')).toBe(true);
      const aPath = 'example/drafts/example/a/leaf.tsx';
      f.files.put(aPath, f.files.read(aPath).replace('A_LEAF', 'A_EDIT'));
      const edited = members();
      expect(byTitle(edited, 'a').graphRevision).toBeGreaterThan(byTitle(before, 'a').graphRevision);
      expect(byTitle(edited, 'b').graphRevision).toBe(byTitle(before, 'b').graphRevision);
      expect(byTitle(edited, 'Base').graphRevision).toBe(byTitle(before, 'Base').graphRevision);
      expect(store.graph(`${byTitle(before, 'a').graphId}@${byTitle(before, 'a').graphRevision}`)).toBeUndefined();
      f.files.put('example/drafts/example/c.variant.tsx', f.files.descriptor({ fixture: 'base' }));
      const added = members();
      expect(byTitle(added, 'c')).toBeDefined();
      expect(byTitle(added, 'a').graphRevision).toBe(byTitle(edited, 'a').graphRevision);
      fs.renameSync(
        path.join(f.real.root, 'example/drafts/example/c.variant.tsx'),
        path.join(f.real.root, 'example/drafts/example/d.variant.tsx'),
      );
      const renamed = members();
      expect(byTitle(renamed, 'd').id).not.toBe(byTitle(added, 'c').id);
      expect(renamed.some((m) => m.title === 'c')).toBe(false);
      fs.unlinkSync(path.join(f.real.root, 'example/drafts/example/d.variant.tsx'));
      const removed = members();
      expect(removed.some((m) => m.title === 'd')).toBe(false);
      f.files.put('example/leaf-barrel.ts', `${f.files.read('example/leaf-barrel.ts')}\n// shared edge revision\n`);
      const shared = members();
      for (const title of ['Base', 'a', 'b'])
        expect(byTitle(shared, title).graphRevision).toBeGreaterThan(byTitle(removed, title).graphRevision);
    } finally {
      f.close();
    }
  }, 90000);
  test('a scan reuses a graph until a file it read or looked for changes', () => {
    const f = fixture();
    try {
      const store = new DevIndexStore(f.tree, 'reuse-inc');
      const base = () => {
        const member = store
          .scan()
          .canvases.find((c) => c.path === realCanvas)!
          .members.find((m) => m.title === 'Base')!;
        return { member, graph: store.graph(`${member.graphId}@${member.graphRevision}`) };
      };
      const first = base();
      const again = base();
      expect(again.graph!.nodes).toBe(first.graph!.nodes);
      const members = store.snapshot()!.canvases.find((c) => c.path === realCanvas)!.members;
      const graphs = members.flatMap((m) => store.graph(`${m.graphId}@${m.graphRevision}`) ?? []);
      const modules = new Set(graphs.map((g) => JSON.stringify([g.storyPath, g.previewPath, g.mappings])));
      expect(new Set(graphs.map((g) => g.nodes)).size).toBeLessThanOrEqual(modules.size + 1);
      // A new file can win resolution over the one a graph already uses.
      const importer = first.graph!.nodes.get('example/leaf-barrel.ts')!.edges[0]!;
      expect(importer.target).toBe('example/leaf.view.tsx');
      f.files.put('example/leaf.view.ts', 'export const Leaf=()=>null;export const lazyMarker=0;');
      const shadowed = base();
      expect(shadowed.graph!.nodes.get('example/leaf-barrel.ts')!.edges[0]!.target).toBe('example/leaf.view.ts');
      fs.unlinkSync(path.join(f.real.root, 'example/leaf.view.ts'));
      expect(base().graph!.digest).toBe(first.graph!.digest);
      // A mistake is reported and its correction is seen.
      const view = f.files.read('example/task.view.tsx');
      f.files.put('example/task.view.tsx', `import './absent';\n${view}`);
      const broken = base();
      expect(broken.member.status).toBe('invalid');
      expect(base().member.status).toBe('invalid');
      f.files.put('example/absent.ts', 'export {};');
      expect(base().member.diagnostics?.some((d) => d.message.includes('Unverified local import'))).not.toBe(true);
      f.files.put('example/task.view.tsx', view);
      expect(base().member.status).toBe('static-only');
    } finally {
      f.close();
    }
  }, 60000);
});

test('package edge metadata preserves named aliases and conservative full imports', () => {
  const f = fixture();
  try {
    fs.appendFileSync(
      path.join(f.real.root, 'example/leaf.view.tsx'),
      `
 import {One as Local,type T,Two} from 'icons';
 import type {Only} from 'icons';
 import {type Extra} from 'icons';
 export type {Third} from 'icons';
 type Ref = import('icons').Ref;
 export {Three as Public} from 'icons';
 import * as All from 'icons';
 import Default from 'icons';
 import 'icons';
 export * from 'icons';
 export const load=()=>import('icons');
 `,
    );
    const canvas = resolveCanvas(f.tree, realCanvas, 'inc');
    const base = canvas.members.find((m) => m.key[0] === 'comparison' && m.variant === null)!;
    const graph = new ScopedGraphCompiler(f.tree, '').build(canvas, base);
    expect(graph.diagnostics).toEqual([]);
    expect(
      packageEdges([graph])
        .filter((edge) => edge.module === 'icons')
        .map((edge) => edge.names),
    ).toEqual([['One', 'Two'], ['Three'], 'full', 'full', 'full', 'full', 'full']);
  } finally {
    f.close();
  }
});
