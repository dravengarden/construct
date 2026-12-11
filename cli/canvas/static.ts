import { posix as path } from 'node:path';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import {
  INDEX_BYTES,
  type LayoutRead,
  layoutSchema,
  MAX_VARIANTS,
  utf8Bytes,
} from '../../packages/construct-core/src/layout-contract';
import type { CanvasSource, SourceText } from '../../packages/construct-core/src/registry-contract';
import { CanvasInputError, layoutPath, safePath } from '../../shared/canvasPaths';
import { diagnostic, projectCanvas, type StaticSourceProvider } from '../../shared/canvasSource';
import { type FileSnapshot, sourceText, type Worktree } from './worktree';

export function readLayoutBytes(relative: string, file: FileSnapshot | undefined): LayoutRead {
  if (!file) return { state: 'missing', revision: 'missing', document: { version: 1, positions: [] } };
  try {
    return {
      state: 'valid',
      revision: file.revision,
      document: layoutSchema.parse(JSON.parse(sourceText(file.bytes, relative))),
    };
  } catch (error) {
    return { state: 'invalid', revision: file.revision, diagnostics: [diagnostic(error, relative)] };
  }
}
export function readLayout(tree: Worktree, canvas: string) {
  const relative = layoutPath(canvas);
  return readLayoutBytes(relative, tree.read(relative, true));
}
export function ownerProvider(tree: Worktree): StaticSourceProvider {
  const cached = new Map<string, SourceText | undefined>();
  return {
    read(relative) {
      safePath(relative);
      if (cached.has(relative)) return cached.get(relative);
      const file = tree.read(relative, true);
      const result = file
        ? { path: relative, text: sourceText(file.bytes, relative), sha256: file.revision }
        : undefined;
      cached.set(relative, result);
      return result;
    },
    variants(directory) {
      const names = tree.list(directory, true).filter((entry) => entry.name.endsWith('.variant.tsx'));
      if (names.length > MAX_VARIANTS)
        throw new CanvasInputError('OverLimit', directory, 'Variant group exceeds 128 descriptors');
      // Include non-regular matching entries as local invalid diagnostics
      // rather than following them or silently reporting a valid group.
      return names.map((entry) => path.join(directory, entry.name));
    },
    checkModule(relative) {
      tree.read(relative);
    },
  };
}
export function resolveCanvas(
  tree: Worktree,
  relative: string,
  incarnation = 'offline',
  layout?: LayoutRead,
): CanvasSource {
  if (!relative.endsWith('.canvas.ts')) throw new CanvasInputError('InvalidCanvas', relative, 'Expected *.canvas.ts');
  if (relative.split('/').includes('drafts'))
    throw new CanvasInputError('InvalidCanvas', relative, 'Canvas must be outside drafts');
  const result = projectCanvas(tree, relative, incarnation, ownerProvider(tree), layout ?? readLayout(tree, relative));
  if (utf8Bytes(canonicalJson(result)) > INDEX_BYTES)
    throw new CanvasInputError('OverLimit', relative, 'Canvas index exceeds 5 MiB');
  return result;
}
