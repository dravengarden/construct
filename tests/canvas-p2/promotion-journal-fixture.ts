import path from 'node:path';
import {
  type DirectoryTarget,
  directoryStamp,
  fileStamp,
  type TransactionChange,
} from '../../cli/canvas/promotion-journal';
import type { Worktree } from '../../cli/canvas/worktree';
import { hashBytes } from '../../shared/canvasPaths';
export const production = 'ui/panel.view.tsx';
export const draft = 'ui/drafts/brief/a.variant.tsx';
export const chosen = 'export const value="chosen";\n';
export const original = 'export const value="prior";\n';
export const descriptor = '// reviewed descriptor bytes\n';
export function transaction(tree: Worktree) {
  const changes: TransactionChange[] = [
    [production, Buffer.from(chosen)],
    [draft, null],
  ].map(([relative, bytes]) => {
    const file = relative as string;
    const replacement = bytes as Buffer | null;
    const { directory, name } = tree.parent(file);
    try {
      const before = directory.read(name)!;
      return {
        path: file,
        before: fileStamp(before),
        parent: directoryStamp(directory),
        after: replacement === null ? null : hashBytes(replacement),
        original: before,
        bytes: replacement,
      };
    } finally {
      directory.close();
    }
  });
  const dir = tree.directory(path.dirname(draft))!;
  const directories: DirectoryTarget[] = [{ path: path.dirname(draft), stamp: directoryStamp(dir) }];
  dir.close();
  return { changes, directories };
}
