import { posix as path } from 'node:path';
import type { Worktree } from './worktree';

// The adopter project that owns a Canvas: the nearest directory between the
// Canvas and the Git root that holds both package.json and tsconfig.json as
// regular files, else the Git root. A lone manifest or config (a nested
// workspace package, a tooling override) keeps the enclosing project. The
// result is worktree-relative, with '' for the Git root. It selects only
// configuration and dependencies: identity, locks and containment stay with
// the Git worktree.
export function projectRoot(tree: Worktree, canvas: string): string {
  for (const directory of ancestors(path.dirname(canvas))) {
    if (directory === '') break;
    const files = new Set(
      tree
        .list(directory)
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name),
    );
    if (files.has('package.json') && files.has('tsconfig.json')) return directory;
  }
  return '';
}
// The directory itself, then each parent, ending with '' for the Git root.
export function ancestors(directory: string): string[] {
  const parts = directory === '' || directory === '.' ? [] : directory.split('/');
  return [...parts.map((_, i) => parts.slice(0, parts.length - i).join('/')), ''];
}
