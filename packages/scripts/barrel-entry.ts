import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PackageEdge } from '../construct-core/src/scoped-graph-types';

export type Roots = Map<string, PackageEdge['names']>;

// The optimizer sees JavaScript after TypeScript erasure. Use its full
// entry metadata, never a declaration file or a narrowed re-export.
export type RuntimeExports = Map<string, ReadonlySet<string> | 'full'>;
export function runtimeNames(
  names: PackageEdge['names'],
  exports: ReadonlySet<string> | 'full' | undefined,
): PackageEdge['names'] {
  if (names === 'full' || exports === 'full') return 'full';
  return exports ? names.filter((name) => exports.has(name)) : names;
}

export function extend(roots: Roots, file: string, names: PackageEdge['names']) {
  const old = roots.get(file);
  if (old === 'full') return false;
  if (names === 'full') {
    roots.set(file, names);
    return true;
  }
  const union = [...new Set([...(old ?? []), ...names])].sort();
  if (old?.length === union.length) return false;
  roots.set(file, union);
  return true;
}

export function sideEffectFree(file: string) {
  const parts = file.split('/node_modules/').at(-1)!.split('/');
  const dir = file.slice(0, file.length - parts.join('/').length);
  const manifest = path.join(dir, ...parts.slice(0, parts[0]?.startsWith('@') ? 2 : 1), 'package.json');
  return fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest, 'utf8')).sideEffects === false;
}

export function barrelEntry(cacheDir: string, file: string, names: string[]) {
  const code = `export {${names.map((name) => JSON.stringify(name)).join(',')}} from ${JSON.stringify(file)};`;
  const id = createHash('sha256').update(code).digest('hex');
  fs.mkdirSync(cacheDir, { recursive: true });
  const entry = path.join(cacheDir, `barrel-${id}.mjs`);
  fs.writeFileSync(entry, code);
  return entry;
}
