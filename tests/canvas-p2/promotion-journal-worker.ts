import fs from 'node:fs';
import path from 'node:path';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { commitPromotion } from '../../cli/canvas/promotion-journal';
import { Worktree } from '../../cli/canvas/worktree';
import { transaction } from './promotion-journal-fixture';

const [root, state, signals] = process.argv.slice(2);
if (!root || !state || !signals) throw new Error('Missing test fixture arguments');
const tree = Worktree.select(root);
const lock = new WorktreeMutationLock(tree, state);
try {
  await lock.withLock((held) =>
    lock.publication(() => {
      const { changes, directories } = transaction(tree);
      commitPromotion(tree, held.state, held.key, changes, directories, {
        changed(index) {
          if (index !== 0) return;
          // Parent verifies the durable mid-transaction journal and the
          // publication gate, then terminates this isolated owner process.
          fs.writeFileSync(path.join(signals, 'mid-apply'), 'yes');
          const deadline = performance.now() + 15000;
          while (performance.now() < deadline) Bun.sleepSync(10);
          throw new Error('Test interruption deadline');
        },
      });
    }),
  );
} finally {
  tree.close();
}
