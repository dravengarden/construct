import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { type CommitRequest, LayoutConflict, LayoutWriter, layoutPositions } from '../../cli/canvas/layout';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { readLayout, resolveCanvas } from '../../cli/canvas/static';
import { Worktree } from '../../cli/canvas/worktree';
import { runCli } from '../../cli/main';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { canonicalLayout, type LayoutDocument } from '../../packages/construct-core/src/layout-contract';
import { canvasId, hashBytes } from '../../shared/canvasPaths';
import { semanticKeys, variantMaps } from '../../shared/canvasSource';
import { canvasPath, design, grant, leaseWindow, makeWorktree, sidecar, stories } from './worktree-fixture';

const doc = (x = 1): LayoutDocument => ({ version: 1, positions: [{ key: ['section', 'Main'], x, y: 2 }] });
const empty = canonicalLayout({ version: 1, positions: [] });
function edit(tree: ReturnType<typeof makeWorktree>['tree'], x = 3) {
  const canvas = resolveCanvas(tree, canvasPath);
  return {
    type: 'edit',
    canvasId: canvas.id,
    semanticRevision: canvas.semanticRevision,
    layoutRevision: canvas.layout.revision,
    edits: [{ type: 'set-position', key: ['section', 'Main'], x, y: 2 }],
  };
}
async function serving(f: ReturnType<typeof makeWorktree>) {
  const lock = new WorktreeMutationLock(f.tree, f.stateRoot);
  const window = leaseWindow();
  await lock.installFence(
    { sessionId: window.value.sessionId, incarnation: window.value.incarnation, writeFence: window.value.writeFence },
    async () => true,
  );
  let active = true,
    grants = 0;
  let authorize: ((r: CommitRequest) => Promise<ReturnType<typeof grant> | undefined>) | undefined;
  const authority = {
    current: () => (active ? window : undefined),
    authorize: async (r: CommitRequest) => {
      grants++;
      return authorize ? authorize(r) : active ? grant(r) : undefined;
    },
  };
  return {
    lock,
    window,
    authority,
    retire() {
      active = false;
    },
    get grants() {
      return grants;
    },
    override(fn: typeof authorize) {
      authorize = fn;
    },
    writer: new LayoutWriter(f.tree, lock, authority),
  };
}
describe('T1b owner worktree and static projection', () => {
  test('canonical relative/absolute aliases and stable opaque worktree-scoped identity', () => {
    const a = makeWorktree(),
      b = makeWorktree();
    let aliasTree: Worktree | undefined;
    try {
      fs.symlinkSync(a.root, path.join(a.scratch, 'alias'));
      aliasTree = Worktree.select(path.join(a.scratch, 'alias', 'ui'));
      expect(aliasTree.root).toBe(a.root);
      expect(aliasTree.explicit('design.canvas.ts', '.canvas.ts')).toBe(canvasPath);
      expect(aliasTree.explicit(path.join(a.scratch, 'alias', 'ui', 'design.canvas.ts'), '.canvas.ts')).toBe(
        canvasPath,
      );
      expect(canvasId(aliasTree, canvasPath)).toBe(canvasId(a.tree, canvasPath));
      expect(canvasId(b.tree, canvasPath)).not.toBe(canvasId(a.tree, canvasPath));
      expect(resolveCanvas(a.tree, canvasPath).title).toBe(resolveCanvas(b.tree, canvasPath).title);
      expect(a.tree.discover()).toEqual([canvasPath]);
    } finally {
      aliasTree?.close();
      a.dispose();
      b.dispose();
    }
  });
  test('rejects absent/outside/symlink/nonregular/oversized inputs and excludes nested worktrees without reading source content outside root', () => {
    const f = makeWorktree();
    try {
      const outside = path.join(f.scratch, 'outside.canvas.ts');
      fs.writeFileSync(outside, 'outside bytes');
      const before = fs.readFileSync(outside);
      fs.symlinkSync(outside, path.join(f.root, 'ui', 'link.canvas.ts'));
      fs.mkdirSync(path.join(f.scratch, 'outside-dir'));
      fs.symlinkSync(path.join(f.scratch, 'outside-dir'), path.join(f.root, 'nested'));
      f.put('ui/big.canvas.ts', Buffer.alloc(1024 * 1024 + 1));
      fs.mkdirSync(path.join(f.root, 'ui', 'notfile.canvas.ts'));
      execFileSync('mkfifo', [path.join(f.root, 'ui', 'fifo.canvas.ts')]);
      for (const p of [
        'ui/missing.canvas.ts',
        'ui/link.canvas.ts',
        'nested/no.canvas.ts',
        'ui/big.canvas.ts',
        'ui/notfile.canvas.ts',
        'ui/fifo.canvas.ts',
        '../outside.canvas.ts',
        'node_modules/a.canvas.ts',
      ])
        expect(() => f.tree.read(p)).toThrow();
      expect(() => f.tree.explicit(outside, '.canvas.ts')).toThrow();
      expect(() => f.tree.explicit('ui/link.canvas.ts', '.canvas.ts')).toThrow();
      for (const p of ['ui/big.canvas.ts', 'ui/notfile.canvas.ts', 'ui/fifo.canvas.ts'])
        fs.rmSync(path.join(f.root, p), { recursive: true, force: true });
      f.put('dist/ignored.canvas.ts', design());
      f.put('drafts/ignored.canvas.ts', design());
      execFileSync('git', ['init', '-q', path.join(f.root, 'subrepo')]);
      f.put('subrepo/ignored.canvas.ts', design());
      expect(f.tree.discover()).toEqual([canvasPath]);
      expect(() => f.tree.read('subrepo/ignored.canvas.ts')).toThrow('Nested Git worktree');
      expect(fs.readFileSync(outside)).toEqual(before);
      for (let i = 0; i < 128; i++) f.put(`extra-${i}.canvas.ts`, design());
      expect(() => f.tree.discover()).toThrow('128 Canvases');
    } finally {
      f.dispose();
    }
  });
  test('resolves explicit story and preview refs and sorted literal variants; rejects ambiguity, invalid maps, and limits', () => {
    const f = makeWorktree();
    try {
      f.put('ui/part.view.tsx', 'export const View=()=>null;');
      f.put('ui/drafts/brief/a/part.view.tsx', 'export const View=()=>null;');
      const descriptor = `import {defineVariant} from '@construct/core/variant';import {Base} from '../../screen.stories';export default defineVariant(Base,{fixture:'huge',modules:[{from:'../../part.view.tsx',to:'./a/part.view.tsx'}]});`;
      f.put('ui/drafts/brief/a.variant.tsx', descriptor);
      f.put(
        'ui/drafts/brief/z.variant.tsx',
        `import {defineVariant} from '@construct/core/variant';import {Base} from '../../screen.stories';export default defineVariant(Base,{fixture:'empty'});`,
      );
      const c = resolveCanvas(f.tree, canvasPath);
      expect(c.status).toBe('static-only');
      expect(c.members.map((m) => m.title)).toEqual(['First', 'Second', 'Base', 'a', 'z']);
      expect(c.members[3]?.assignment.fixture).toBe('huge');
      expect(c.members[3]?.bar).toBe(false);
      expect(c.members[3]?.preview).toBe('ui/preview.ts');
      expect(c.previews.map((s) => s.path)).toEqual(['ui/preview.ts']);
      expect(c.members[3]?.story.module).toBe('ui/screen.stories.tsx');
      f.put('ui/screen.stories.ts', stories);
      expect(resolveCanvas(f.tree, canvasPath).diagnostics[0]?.message).toContain('exactly one');
      fs.unlinkSync(path.join(f.root, 'ui/screen.stories.ts'));
      f.put('ui/drafts/brief/a.variant.tsx', descriptor.replace('./a/part.view.tsx', './z/part.view.tsx'));
      expect(resolveCanvas(f.tree, canvasPath).members[3]?.status).toBe('invalid');
      expect(() =>
        variantMaps('ui/drafts/brief/a.variant.tsx', {
          modules: [{ from: '../../part.view.tsx', to: '../../part.view.tsx' }],
        }),
      ).toThrow();
      for (let i = 0; i < 127; i++) f.put(`ui/drafts/brief/n${i}.variant.tsx`, descriptor);
      expect(resolveCanvas(f.tree, canvasPath).status).toBe('invalid');
    } finally {
      f.dispose();
    }
  });
  test('tuple keys survive reorder, rename changes only renamed key, stale layout entries retained', () => {
    const f = makeWorktree();
    try {
      const before = resolveCanvas(f.tree, canvasPath);
      const byTitle = (title: string) => before.members.find((m) => m.title === title)!;
      f.put(canvasPath, design(['Second', 'First']));
      const reordered = resolveCanvas(f.tree, canvasPath);
      expect(reordered.semanticRevision).not.toBe(before.semanticRevision);
      expect(reordered.members[1]?.id).toBe(byTitle('First').id);
      expect(reordered.members[1]?.sourceRevision).toBe(byTitle('First').sourceRevision);
      f.put(canvasPath, design(['Second', 'Renamed']));
      const renamed = resolveCanvas(f.tree, canvasPath);
      expect(renamed.members[0]?.id).toBe(byTitle('Second').id);
      expect(renamed.members[1]?.id).not.toBe(byTitle('First').id);
      const layout: LayoutDocument = {
        version: 1,
        positions: [
          { key: byTitle('First').key, x: 99, y: 99 },
          { key: ['section', 'Main'], x: 3, y: 4 },
        ],
      };
      const bytes = canonicalLayout(layout);
      f.put(sidecar, bytes);
      expect(layoutPositions(renamed, layout).map((p) => canonicalJson(p.key))).toEqual(
        semanticKeys(renamed).map(canonicalJson),
      );
      expect(layoutPositions(renamed, layout)[0]).toEqual(layout.positions[1] as LayoutDocument['positions'][number]);
      expect(readLayout(f.tree, canvasPath).revision).toBe(hashBytes(bytes));
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(bytes);
    } finally {
      f.dispose();
    }
  });
  test('offline CLI reports static-only, runtime unavailable online, and refuses offline edit/repair', async () => {
    const f = makeWorktree();
    const previousSocket = process.env.CONSTRUCT_SOCKET;
    process.env.CONSTRUCT_SOCKET = path.join(f.scratch, 'no-agent.sock');
    try {
      const out: string[] = [];
      const io = { cwd: path.join(f.root, 'ui'), out: (x: string) => out.push(x) };
      expect(await runCli(['check', 'design.canvas.ts', '--offline', '--json'], io)).toBe(0);
      expect(JSON.parse(out.pop()!)).toMatchObject(
        {
          status: 'static-only',
          fullyValid: false,
          static: { astPaths: 'pass' },
          runtime: 'not_run',
        },
        20000,
      );
      expect(await runCli(['check', 'design.canvas.ts', '--json'], io)).toBe(1);
      expect(JSON.parse(out.pop()!)).toMatchObject({ fullyValid: false, runtime: 'unavailable' });
      expect(await runCli(['layout', 'design.canvas.ts', '--json'], io)).toBe(0);
      expect(JSON.parse(out.pop()!)).toMatchObject(
        {
          writable: false,
          layout: { state: 'missing', revision: 'missing' },
        },
        20000,
      );
      expect(await runCli(['layout', 'design.canvas.ts', '--edit', '--json'], io)).toBe(1);
      expect(JSON.parse(out.pop()!).error.code).toBe('Offline');
      expect(await runCli(['layout', 'design.canvas.ts', '--repair', '--json'], io)).toBe(2);
      expect(await runCli(['layout', 'design.canvas.ts', '--repair', '--confirm', '--json'], io)).toBe(1);
      expect(fs.existsSync(path.join(f.root, sidecar))).toBe(false);
    } finally {
      if (previousSocket === undefined) delete process.env.CONSTRUCT_SOCKET;
      else process.env.CONSTRUCT_SOCKET = previousSocket;
      f.dispose();
    }
  }, 20000);
});
describe('T1b layout CAS, repair and one-use admission', () => {
  test('canonical CAS, no-op, stale entries, exact raw-byte repair and no offline writes', async () => {
    const f = makeWorktree();
    try {
      const s = await serving(f);
      const result = await s.writer.write(canvasPath, edit(f.tree));
      expect(result.state).toBe('valid');
      const raw = fs.readFileSync(path.join(f.root, sidecar));
      expect(result.revision).toBe(hashBytes(raw));
      expect(raw.toString()).toBe(canonicalLayout(doc(3)));
      const stat = fs.statSync(path.join(f.root, sidecar), { bigint: true });
      const count = s.grants;
      await s.writer.write(canvasPath, edit(f.tree));
      expect(s.grants).toBe(count);
      expect(fs.statSync(path.join(f.root, sidecar), { bigint: true }).mtimeNs).toBe(stat.mtimeNs);
      const stale = { ...edit(f.tree, 4), layoutRevision: 'missing' };
      await expect(s.writer.write(canvasPath, stale)).rejects.toBeInstanceOf(LayoutConflict);
      expect(fs.readFileSync(path.join(f.root, sidecar))).toEqual(raw);
      f.put(
        sidecar,
        canonicalLayout({
          version: 1,
          positions: [...doc().positions, { key: ['frame', 'Old', 'Deleted'], x: 10, y: 10 }],
        }),
      );
      const saved = await s.writer.write(canvasPath, edit(f.tree, 7));
      expect(saved.state === 'valid' && saved.document.positions.length).toBe(2);
      const invalid = Buffer.from([0xff, 0x7b, 0x00]);
      f.put(sidecar, invalid);
      const read = readLayout(f.tree, canvasPath);
      expect(read).toMatchObject({ state: 'invalid', revision: hashBytes(invalid) });
      await expect(s.writer.write(canvasPath, edit(f.tree))).rejects.toThrow('read-only');
      const canvas = resolveCanvas(f.tree, canvasPath);
      const repair = {
        type: 'repair',
        canvasId: canvas.id,
        semanticRevision: canvas.semanticRevision,
        rawLayoutSha256: hashBytes(invalid),
        confirmed: true,
        document: doc(8),
      };
      for (const bad of [
        { ...repair, confirmed: false },
        { ...repair, rawLayoutSha256: hashBytes('other') },
        { ...repair, document: { version: 1, positions: [{ key: ['section', 'Main'], x: Infinity, y: 1 }] } },
      ]) {
        await expect(s.writer.write(canvasPath, bad)).rejects.toThrow();
        expect(fs.readFileSync(path.join(f.root, sidecar))).toEqual(invalid);
      }
      expect((await s.writer.write(canvasPath, repair)).revision).toBe(hashBytes(canonicalLayout(doc(8))));
      s.retire();
      await expect(s.writer.write(canvasPath, edit(f.tree, 9))).rejects.toThrow('No current');
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(canonicalLayout(doc(8)));
    } finally {
      f.dispose();
    }
  });
  test('rechecks semantic/layout bytes, permissions and current fence under the lock before admission', async () => {
    const f = makeWorktree();
    try {
      const s = await serving(f);
      f.put(sidecar, empty);
      const initial = edit(f.tree);
      const changed = new LayoutWriter(f.tree, s.lock, s.authority, {
        async prepared() {
          f.put(sidecar, canonicalLayout(doc(19)));
        },
      });
      await expect(changed.write(canvasPath, initial)).rejects.toThrow('Layout bytes');
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(canonicalLayout(doc(19)));
      const semantic = new LayoutWriter(f.tree, s.lock, s.authority, {
        async prepared() {
          f.put(canvasPath, design(['Renamed']));
        },
      });
      await expect(semantic.write(canvasPath, edit(f.tree))).rejects.toThrow('Semantic revision');
      const permissions = new LayoutWriter(f.tree, s.lock, s.authority, {
        async prepared() {
          fs.chmodSync(path.join(f.root, sidecar), 0o444);
        },
      });
      await expect(permissions.write(canvasPath, edit(f.tree))).rejects.toThrow();
      fs.chmodSync(path.join(f.root, sidecar), 0o644);
      await s.lock.installFence({ sessionId: 'session-2', incarnation: 'inc-2', writeFence: 2 }, async () => true);
      await expect(s.writer.write(canvasPath, edit(f.tree))).rejects.toThrow('fence');
      await expect(
        s.lock.installFence({ sessionId: 'session-1', incarnation: 'inc-1', writeFence: 1 }, async () => true),
      ).rejects.toThrow('fence');
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(canonicalLayout(doc(19)));
    } finally {
      f.dispose();
    }
  });
  test('retirement before admission, expired grant, replay and failure rollback preserve bytes', async () => {
    const f = makeWorktree();
    try {
      const s = await serving(f);
      f.put(sidecar, empty);
      s.override(async (request) => {
        await Bun.sleep(25);
        return grant(request, 5);
      });
      await expect(s.writer.write(canvasPath, edit(f.tree))).rejects.toThrow('expired before');
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(empty);
      let prior: ReturnType<typeof grant> | undefined;
      s.override(async (request) => {
        prior = grant(request);
        return prior;
      });
      await s.writer.write(canvasPath, edit(f.tree, 4));
      s.override(async () => prior);
      await expect(s.writer.write(canvasPath, edit(f.tree, 5))).rejects.toThrow('does not match');
      s.override(undefined);
      const fail = new LayoutWriter(f.tree, s.lock, s.authority, {
        renamed() {
          throw new Error('injected disk failure');
        },
      });
      await expect(fail.write(canvasPath, edit(f.tree, 6))).rejects.toThrow('injected disk failure');
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(canonicalLayout(doc(4)));
      const retired = new LayoutWriter(f.tree, s.lock, s.authority, {
        async prepared() {
          s.retire();
        },
      });
      await expect(retired.write(canvasPath, edit(f.tree, 7))).rejects.toThrow('authorization unavailable');
      expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(canonicalLayout(doc(4)));
      expect(fs.readdirSync(path.join(f.root, 'ui')).filter((n) => n.startsWith('.construct-'))).toEqual([]);
    } finally {
      f.dispose();
    }
  });
});

const worker = path.resolve(import.meta.dir, 'lock-worker.ts');
async function until(file: string, timeout = 5000) {
  const deadline = performance.now() + timeout;
  while (!fs.existsSync(file)) {
    if (performance.now() > deadline) throw new Error(`Timed out waiting for ${path.basename(file)}`);
    await Bun.sleep(10);
  }
}
type Child = ReturnType<typeof Bun.spawn>;
async function finish(child: Child) {
  const exit = await child.exited;
  if (exit !== 0)
    throw new Error(
      `Worker failed (${exit}): ${child.stderr ? await new Response(child.stderr as ReadableStream).text() : ''}`,
    );
}
describe('T1b cross-process lock and amended expiry semantics', () => {
  test('canonical alias processes contend on one persistent lock, including a successor fence', async () => {
    const f = makeWorktree();
    const children: Child[] = [];
    try {
      const lock = new WorktreeMutationLock(f.tree, f.stateRoot);
      const alias = path.join(f.scratch, 'alias');
      fs.symlinkSync(f.root, alias);
      f.put(sidecar, empty);
      const owner = Bun.spawn([process.execPath, worker, 'hold', alias, f.stateRoot, f.scratch], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      children.push(owner);
      await until(path.join(f.scratch, 'held'));
      expect(fs.readFileSync(path.join(f.scratch, 'held'), 'utf8')).toBe(lock.key);
      const successor = Bun.spawn([process.execPath, worker, 'successor', f.root, f.stateRoot, f.scratch], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      children.push(successor);
      await until(path.join(f.scratch, 'waiting'));
      await Bun.sleep(50);
      expect(fs.existsSync(path.join(f.scratch, 'installed'))).toBe(false);
      fs.writeFileSync(path.join(f.scratch, 'release'), 'yes');
      await Promise.all(children.map(finish));
      await lock.withLock((held) => expect(held.fence()?.writeFence).toBe(2));
    } finally {
      for (const child of children) {
        if (child.exitCode === null) child.kill();
        await child.exited;
      }
      f.dispose();
    }
  }, 15000);
  for (const mode of ['write', 'rollback'] as const)
    test(`valid admission, delayed real rename beyond expiry: ${mode} settles before successor fence`, async () => {
      const f = makeWorktree();
      const children: Child[] = [];
      try {
        const s = await serving(f);
        f.put(sidecar, empty);
        const trace = path.join(f.scratch, 'trace');
        const owner = Bun.spawn(
          [
            'strace',
            '-f',
            '-tt',
            '-T',
            '-e',
            'trace=renameat',
            '-e',
            'inject=renameat:delay_enter=3500ms:when=1',
            '-o',
            trace,
            process.execPath,
            worker,
            mode,
            f.root,
            f.stateRoot,
            f.scratch,
          ],
          { stdout: 'pipe', stderr: 'pipe' },
        );
        children.push(owner);
        await until(path.join(f.scratch, 'prepared'));
        const successor = Bun.spawn([process.execPath, worker, 'successor', f.root, f.stateRoot, f.scratch], {
          stdout: 'pipe',
          stderr: 'pipe',
        });
        children.push(successor);
        await until(path.join(f.scratch, 'waiting'));
        // Deterministic barrier: successor requests the lock before the
        // grant exists, rather than relying on a scheduler-sensitive sleep.
        expect(fs.existsSync(path.join(f.scratch, 'installed'))).toBe(false);
        fs.writeFileSync(path.join(f.scratch, 'release-authorize'), 'yes');
        await Promise.all(children.map(finish));
        expect(Number(fs.readFileSync(path.join(f.scratch, 'installed-clock'), 'utf8'))).toBeGreaterThanOrEqual(
          Number(fs.readFileSync(path.join(f.scratch, 'actual-rename-clock'), 'utf8')),
        );
        const traceText = fs.readFileSync(trace, 'utf8');
        expect(traceText).toContain('design.canvas.layout.json');
        expect(traceText).toContain('(DELAYED)');
        expect(Number(fs.readFileSync(path.join(f.scratch, 'actual-rename'), 'utf8'))).toBeGreaterThan(2000);
        const expected =
          mode === 'write'
            ? canonicalLayout({ version: 1, positions: [{ key: ['section', 'Main'], x: 4, y: 5 }] })
            : empty;
        expect(fs.readFileSync(path.join(f.scratch, 'installed'), 'utf8')).toBe(expected);
        expect(fs.readFileSync(path.join(f.root, sidecar), 'utf8')).toBe(expected);
        await s.lock.withLock((held) => expect(held.fence()?.writeFence).toBe(2));
        await expect(s.writer.write(canvasPath, edit(f.tree, 9))).rejects.toThrow('fence');
        console.log(
          `T1b delayed ${mode}: grant=2000ms actualRename=${fs.readFileSync(path.join(f.scratch, 'actual-rename'), 'utf8')}ms successor read SHA-256=${hashBytes(expected)}`,
        );
      } finally {
        for (const child of children) {
          if (child.exitCode === null) child.kill();
          await child.exited;
        }
        f.dispose();
      }
    }, 30000);
});
