import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { commitPromotion } from '../../cli/canvas/promotion-journal';
import { untilFile } from './dev-harness';
import { chosen, descriptor, draft, original, production, transaction } from './promotion-journal-fixture';
import { makeWorktree } from './worktree-fixture';

function fixture() {
  const f = makeWorktree();
  f.put(production, original);
  f.put(draft, descriptor);
  fs.chmodSync(path.join(f.root, production), 0o640);
  const lock = new WorktreeMutationLock(f.tree, f.stateRoot);
  return { ...f, lock, journal: path.join(lock.root, `${lock.key}.promotion`) };
}
describe('T5 durable worktree promotion transaction', () => {
  test('mid-apply failure restores exact bytes/modes and leaves no active journal; success removes only known private tree', async () => {
    const f = fixture();
    try {
      f.put('ui/unrelated.txt', 'keep dirty');
      await expect(
        f.lock.withLock((held) =>
          f.lock.publication(() => {
            const { changes, directories } = transaction(f.tree);
            commitPromotion(f.tree, held.state, held.key, changes, directories, {
              changed(index) {
                if (index === 0) throw new Error('injected mid-apply I/O failure');
              },
            });
          }),
        ),
      ).rejects.toThrow('injected mid-apply');
      expect(fs.readFileSync(path.join(f.root, production), 'utf8')).toBe(original);
      expect(fs.statSync(path.join(f.root, production)).mode & 0o777).toBe(0o640);
      expect(fs.readFileSync(path.join(f.root, draft), 'utf8')).toBe(descriptor);
      expect(fs.existsSync(f.journal)).toBe(false);
      await f.lock.withLock((held) =>
        f.lock.publication(() => {
          const { changes, directories } = transaction(f.tree);
          commitPromotion(f.tree, held.state, held.key, changes, directories);
        }),
      );
      expect(fs.readFileSync(path.join(f.root, production), 'utf8')).toBe(chosen);
      expect(fs.statSync(path.join(f.root, production)).mode & 0o777).toBe(0o640);
      expect(fs.existsSync(path.join(f.root, path.dirname(draft)))).toBe(false);
      expect(fs.readFileSync(path.join(f.root, 'ui/unrelated.txt'), 'utf8')).toBe('keep dirty');
      expect(fs.existsSync(f.journal)).toBe(false);
    } finally {
      f.dispose();
    }
  });
  test('process dies after first real write; no partial publication and next reader recovers under the lock', async () => {
    const f = fixture();
    const child = Bun.spawn(
      [process.execPath, path.join(import.meta.dir, 'promotion-journal-worker.ts'), f.root, f.stateRoot, f.scratch],
      { stdout: 'pipe', stderr: 'pipe' },
    );
    const childError = new Response(child.stderr).text();
    try {
      await untilFile(path.join(f.scratch, 'mid-apply'));
      expect(fs.existsSync(path.join(f.journal, 'manifest.json'))).toBe(true);
      expect(fs.readFileSync(path.join(f.journal, 'before-0'), 'utf8')).toBe(original);
      expect(fs.readFileSync(path.join(f.root, production), 'utf8')).toBe(chosen);
      expect(
        await f.lock.indexSnapshot(() => {
          throw new Error('partial publication');
        }),
      ).toEqual({ acquired: false });
      child.kill('SIGKILL');
      expect(await child.exited).not.toBe(0);
      expect(fs.existsSync(f.journal)).toBe(true);
      const result = await f.lock.indexSnapshot(
        () => [
          fs.readFileSync(path.join(f.root, production), 'utf8'),
          fs.readFileSync(path.join(f.root, draft), 'utf8'),
        ],
        true,
      );
      expect(result).toEqual({ acquired: true, value: [original, descriptor] });
      expect(fs.statSync(path.join(f.root, production)).mode & 0o777).toBe(0o640);
      expect(fs.existsSync(f.journal)).toBe(false);
      expect((await childError).trim()).toBe('');
    } finally {
      if (child.exitCode === null) child.kill('SIGKILL');
      await child.exited;
      f.dispose();
    }
  }, 30000);
});
