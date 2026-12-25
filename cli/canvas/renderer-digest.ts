import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Only relative names enter the digest so equivalent installations can share renders.
export function rendererDigest(formatRoot: string, projectRoot: string, worktreeRoot = projectRoot) {
  const hash = createHash('sha256');
  function add(root: string, file: string) {
    const bytes = fs.readFileSync(path.join(root, file));
    hash.update(JSON.stringify([file, bytes.length])).update(bytes);
  }
  for (const pkg of ['construct-core', 'construct-runtime', 'construct-react', 'device-catalogue']) {
    const dir = path.join(pkg, 'src');
    for (const name of fs.readdirSync(path.join(formatRoot, dir), { recursive: true, encoding: 'utf8' }).sort()) {
      const file = path.join(dir, name);
      if (fs.statSync(path.join(formatRoot, file)).isFile()) add(formatRoot, file);
    }
  }
  for (const file of ['scripts/dev-vite.ts', 'scripts/barrel-entry.ts', 'bun.lock']) add(formatRoot, file);
  const relative = path.relative(worktreeRoot, projectRoot);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative))
    throw new Error('Project outside worktree');
  for (let dir = relative; ; dir = path.dirname(dir)) {
    for (const file of [
      'bun.lock',
      'bun.lockb',
      'package-lock.json',
      'npm-shrinkwrap.json',
      'pnpm-lock.yaml',
      'yarn.lock',
    ]) {
      const key = path.join(dir, file);
      if (fs.existsSync(path.join(worktreeRoot, key))) add(worktreeRoot, key);
    }
    if (!dir || dir === '.') break;
  }
  return `sha256:${hash.digest('hex')}`;
}
