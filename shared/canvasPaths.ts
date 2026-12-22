import { createHash } from 'node:crypto';
import { posix as path } from 'node:path';
import { canonicalJson, relativePathSchema } from '../packages/construct-core/src/identity';
import type { LayoutKey } from '../packages/construct-core/src/layout-contract';

const excluded = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'out',
  'obj',
  'target',
  'coverage',
  '.cache',
  'cache',
  '.next',
  '.vite',
  '.turbo',
  '.direnv',
  '.bun',
  '.pnpm',
  '.yarn',
  'generated',
]);
export class CanvasInputError extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
    message: string,
    readonly operational = false,
  ) {
    super(message);
    this.name = code;
  }
}
export const excludedComponent = (part: string) => excluded.has(part);
export function safePath(value: string): string {
  if (!relativePathSchema.safeParse(value).success || value.split('/').some(excludedComponent))
    throw new CanvasInputError(
      'UnsafePath',
      value,
      'Expected contained canonical source path outside dependency/build/cache/Git trees',
    );
  return value;
}
export function relativeRef(from: string, specifier: string): string {
  if (!/^\.\.?\//.test(specifier) || specifier.includes('\\') || specifier.includes('\0'))
    throw new CanvasInputError('InvalidReference', from, 'Expected a literal relative module reference');
  // Check the normalized destination and refuse even a syntactic dependency
  // traversal such as node_modules/../source.
  if (specifier.split('/').some(excludedComponent))
    throw new CanvasInputError('UnsafePath', from, 'Reference traverses an excluded directory');
  return safePath(path.normalize(path.join(path.dirname(from), specifier)));
}
export function hashBytes(bytes: string | Uint8Array) {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}
export function hashData(value: unknown) {
  return hashBytes(canonicalJson(value));
}
export function opaqueId(kind: string, value: unknown) {
  return `${kind}:${hashData(value).slice(7)}`;
}
export type WorktreeIdentity = { ownerUid: number; root: string };
export const worktreeId = (tree: WorktreeIdentity) => opaqueId('worktree', [tree.ownerUid, tree.root]);
export const canvasId = (tree: WorktreeIdentity, relative: string) =>
  opaqueId('canvas', [tree.ownerUid, tree.root, safePath(relative)]);
export const entryId = (canvas: string, key: LayoutKey) => opaqueId(key[0], [canvas, key]);
export const isWebCanvasPath = (relative: string) => relative.endsWith('.canvas.ts');
export const isAvaloniaCanvasPath = (relative: string) => relative.endsWith('.canvas.cs');
export const isCanvasPath = (relative: string) => isWebCanvasPath(relative) || isAvaloniaCanvasPath(relative);
export function canvasStem(relative: string): string {
  if (isWebCanvasPath(relative)) return relative.slice(0, -'.canvas.ts'.length);
  if (isAvaloniaCanvasPath(relative)) return relative.slice(0, -'.canvas.cs'.length);
  throw new CanvasInputError('InvalidCanvas', relative, 'Expected *.canvas.ts or *.canvas.cs');
}
export function assertNoCanvasBasenameCollision(paths: readonly string[]) {
  const seen = new Map<string, string>();
  for (const relative of paths) {
    const stem = canvasStem(relative);
    const existing = seen.get(stem);
    if (existing && existing !== relative)
      throw new CanvasInputError(
        'CanvasCollision',
        relative,
        `Sibling Canvas basename collision: ${existing} and ${relative} would share ${layoutPath(relative)}`,
      );
    seen.set(stem, relative);
  }
}
export function layoutPath(canvas: string) {
  safePath(canvas);
  if (!isCanvasPath(canvas)) throw new CanvasInputError('InvalidCanvas', canvas, 'Expected *.canvas.ts or *.canvas.cs');
  return `${canvas.slice(0, -3)}.layout.json`;
}
