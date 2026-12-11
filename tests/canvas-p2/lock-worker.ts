// Separate process harness for the actual filesystem writer and kernel lock.
import fs from 'node:fs';
import path from 'node:path';
import { LayoutWriter } from '../../cli/canvas/layout';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { resolveCanvas } from '../../cli/canvas/static';
import { Worktree } from '../../cli/canvas/worktree';
import { monotonicMs } from '../../shared/canvasCapabilities';
import { canvasPath, grant, leaseWindow, sidecar } from './worktree-fixture';

const [mode, root, stateRoot, signals] = process.argv.slice(2);
if (!mode || !root || !stateRoot || !signals) throw new Error('Worker arguments missing');
const signal = (name: string, value = 'yes') => fs.writeFileSync(path.join(signals, name), value);
const tree = Worktree.select(root);
const lock = new WorktreeMutationLock(tree, stateRoot);
try {
  if (mode === 'hold') {
    await lock.withLock(async () => {
      signal('held', lock.key);
      const deadline = performance.now() + 10000;
      while (!fs.existsSync(path.join(signals, 'release'))) {
        if (performance.now() > deadline) throw new Error('hold deadline');
        await Bun.sleep(10);
      }
    });
  } else if (mode === 'successor') {
    signal('waiting');
    await lock.withLock((held) => {
      const bytes = fs.readFileSync(path.join(tree.root, sidecar), 'utf8');
      held.install({ sessionId: 'session-2', incarnation: 'inc-2', writeFence: 2 });
      signal('installed', bytes);
      signal('installed-clock', String(monotonicMs()));
    });
  } else if (mode === 'write' || mode === 'rollback') {
    const canvas = resolveCanvas(tree, canvasPath);
    const window = leaseWindow();
    let issuedAt = 0;
    const writer = new LayoutWriter(
      tree,
      lock,
      {
        current: () => window,
        async authorize(request) {
          issuedAt = performance.now();
          signal('authorized');
          return grant(request, 2000);
        },
      },
      {
        async prepared() {
          // Release the preparation barrier BEFORE requesting a grant.
          // The conservative grant clock starts before authorize(), not
          // when the fake registry returns it.
          signal('prepared');
          const deadline = performance.now() + 10000;
          while (!fs.existsSync(path.join(signals, 'release-authorize'))) {
            if (performance.now() > deadline) throw new Error('Grant preparation barrier timeout');
            await Bun.sleep(10);
          }
        },
        renamed() {
          signal('actual-rename', String(performance.now() - issuedAt));
          signal('actual-rename-clock', String(monotonicMs()));
          if (mode === 'rollback') throw new Error('injected failure after rename');
        },
      },
    );
    try {
      const result = await writer.write(canvasPath, {
        type: 'edit',
        canvasId: canvas.id,
        semanticRevision: canvas.semanticRevision,
        layoutRevision: canvas.layout.revision,
        edits: [{ type: 'set-position', key: ['section', 'Main'], x: 4, y: 5 }],
      });
      if (mode === 'rollback') throw new Error('Expected rollback');
      signal('settled', JSON.stringify(result));
    } catch (error) {
      if (mode !== 'rollback' || !(error instanceof Error) || error.message !== 'injected failure after rename')
        throw error;
      signal('settled', 'rolled-back');
    }
  } else throw new Error('Unknown worker mode');
} finally {
  tree.close();
}
