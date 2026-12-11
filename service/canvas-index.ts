import { posix as path } from 'node:path';
import { canonicalJson } from '../packages/construct-core/src/identity';
import { INDEX_BYTES } from '../packages/construct-core/src/layout-contract';
import {
  type CanvasSource,
  type DevIndex,
  decodeDevIndex,
  type SourceText,
} from '../packages/construct-core/src/registry-contract';
import { CanvasInputError, canvasId, hashBytes, safePath, type WorktreeIdentity } from '../shared/canvasPaths';
import { projectCanvas } from '../shared/canvasSource';

export type DevReadEndpoint = '/__construct/v2/identity' | '/__construct/v2/index';
export type DevFetcher = (origin: string, endpoint: DevReadEndpoint) => Promise<unknown>;
export const boundedDevFetch: DevFetcher = async (origin, endpoint) => {
  // Callers independently verify the exact route receipt before invoking
  // this fixed read-only transport. No arbitrary paths or redirects.
  const response = await fetch(new URL(endpoint, origin), {
    redirect: 'error',
    signal: AbortSignal.timeout(endpoint.endsWith('/index') ? 10000 : 2500),
    headers: { accept: 'application/json' },
  });
  if (!response.ok || !response.body) throw new Error('Dev read endpoint unavailable');
  if (Number(response.headers.get('content-length') ?? 0) > INDEX_BYTES) {
    await response.body.cancel();
    throw new Error('Dev response exceeds 5 MiB');
  }
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > INDEX_BYTES) throw new Error('Dev response exceeds 5 MiB');
      chunks.push(next.value);
    }
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
};
function invalid(relative: string, message: string): never {
  throw new CanvasInputError('InvalidIndex', relative, message);
}
function supplied(tree: WorktreeIdentity, incarnation: string, declared: CanvasSource): CanvasSource {
  if (declared.id !== canvasId(tree, declared.path))
    return invalid(declared.path, 'Canvas identity does not match registered worktree/path');
  const files = new Map<string, SourceText>();
  for (const source of [
    ...(declared.source ? [declared.source] : []),
    ...declared.previews,
    ...declared.stories,
    ...declared.variants,
  ]) {
    safePath(source.path);
    if (files.has(source.path) || source.sha256 !== hashBytes(source.text))
      return invalid(declared.path, 'Duplicate or mismatched source bytes/hash');
    files.set(source.path, source);
  }
  if (declared.source && declared.source.path !== declared.path)
    return invalid(declared.path, 'Canvas source path mismatch');
  if (declared.status !== 'static-only') {
    // Failure data cannot introduce a new live projection. The registry will
    // retain its own last-good material, if any, with this local status.
    return { ...declared, sections: [], members: [] };
  }
  const variantPaths = new Set([
    ...declared.variants.map((v) => v.path),
    ...declared.members.flatMap((m) => (m.variant ? [m.variant] : [])),
  ]);
  const recomputed = projectCanvas(
    tree,
    declared.path,
    incarnation,
    {
      read: (relative) => files.get(relative),
      variants: (dir) => [...variantPaths].filter((p) => path.dirname(p) === dir).sort(),
    },
    declared.layout,
  );
  if (
    recomputed.status !== 'static-only' ||
    recomputed.semanticRevision !== declared.semanticRevision ||
    canonicalJson(recomputed.sections) !== canonicalJson(declared.sections) ||
    recomputed.members.length !== declared.members.length
  )
    return invalid(declared.path, 'Supplied Canvas AST, semantic revision or members do not match');
  // All positive metadata comes from the non-executing AST projection.
  // A filesystem/graph failure reported by the owner may only downgrade.
  const members = recomputed.members.map((member, index) => {
    const claimed = declared.members[index]!;
    if (
      claimed.id !== member.id ||
      canonicalJson(claimed.key) !== canonicalJson(member.key) ||
      canonicalJson(claimed.story) !== canonicalJson(member.story) ||
      claimed.variant !== member.variant ||
      claimed.preview !== member.preview ||
      claimed.title !== member.title ||
      claimed.device !== member.device ||
      claimed.theme !== member.theme
    )
      return invalid(declared.path, 'Member reference/identity mismatch');
    if (claimed.status === 'static-only' || claimed.status === 'building') {
      if (
        member.status !== 'static-only' ||
        claimed.sourceRevision !== member.sourceRevision ||
        claimed.graphId !== member.graphId ||
        canonicalJson(claimed.assignment) !== canonicalJson(member.assignment) ||
        canonicalJson(claimed.bar ?? null) !== canonicalJson(member.bar ?? null)
      )
        return invalid(declared.path, 'Member source revision, assignment or annotation mismatch');
      return {
        ...member,
        graphRevision: claimed.graphRevision,
        graphDigest: claimed.graphDigest,
        status: claimed.status,
      };
    }
    return { ...member, status: claimed.status, diagnostics: claimed.diagnostics };
  });
  // Reject arbitrary source text not corresponding to an indexed reference.
  const expected = new Set([
    recomputed.source?.path,
    ...recomputed.previews.map((v) => v.path),
    ...recomputed.stories.map((v) => v.path),
    ...recomputed.variants.map((v) => v.path),
  ]);
  if ([...files.keys()].some((key) => !expected.has(key)))
    return invalid(declared.path, 'Unreferenced supplied source text');
  return { ...recomputed, members };
}
export function verifyDevIndex(tree: WorktreeIdentity, incarnation: string, raw: unknown): DevIndex {
  const parsed = decodeDevIndex(raw);
  if (!parsed || parsed.incarnation !== incarnation)
    return invalid('index.canvas.ts', 'Malformed, oversized or mismatched dev index');
  return { ...parsed, canvases: parsed.canvases.map((canvas) => supplied(tree, incarnation, canvas)) };
}
