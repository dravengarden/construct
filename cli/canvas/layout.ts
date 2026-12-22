import { canonicalJson } from '../../packages/construct-core/src/identity';
import {
  canonicalLayout,
  decodeLayoutMutation,
  type LayoutDocument,
  type LayoutRead,
  layoutSchema,
} from '../../packages/construct-core/src/layout-contract';
import type { CanvasSource } from '../../packages/construct-core/src/registry-contract';
import {
  type CommitGrant,
  commitGrantSchema,
  type DevLease,
} from '../../packages/construct-core/src/registry-contract';

export { layoutPositions } from '../../packages/construct-core/src/layout-view';

import { CanvasInputError, canvasId, isAvaloniaCanvasPath, layoutPath } from '../../shared/canvasPaths';
import { semanticKeys } from '../../shared/canvasSource';
import type { AvaloniaDevManager } from './avalonia';
import type { FenceIdentity, WorktreeMutationLock } from './lock';
import { readLayoutBytes, resolveCanvas } from './static';
import { sameFile, type Worktree } from './worktree';

export interface LeaseWindow {
  value: DevLease;
  expiresAt: number;
}
export interface CommitRequest {
  op: 'dev-authorize-layout-commit';
  sessionId: string;
  incarnation: string;
  lease: string;
  writeFence: number;
  canvasId: string;
  semanticRevision: string;
  layoutRevision: string;
  mutationId: string;
}
export interface LayoutAuthority {
  current(): LeaseWindow | undefined;
  authorize(request: CommitRequest): Promise<CommitGrant | undefined>;
}
export interface LayoutWriterHooks {
  // Test-only pause/failure injection, never exposed through HTTP/CLI.
  prepared?(): Promise<void>;
  renamed?(): void;
}
export class LayoutConflict extends CanvasInputError {
  constructor(
    relative: string,
    message: string,
    readonly current: LayoutRead,
    readonly semanticRevision?: string,
  ) {
    super('Conflict', relative, message, true);
  }
}
function conflict(relative: string, message: string, current: LayoutRead, semanticRevision?: string): never {
  throw new LayoutConflict(relative, message, current, semanticRevision);
}
function mutationDocument(
  current: LayoutRead,
  mutation: NonNullable<ReturnType<typeof decodeLayoutMutation>>,
  canvas: CanvasSource,
): LayoutDocument {
  const relative = layoutPath(canvas.path);
  if (mutation.type === 'repair') {
    if (current.state !== 'invalid' || current.revision !== mutation.rawLayoutSha256)
      return conflict(
        relative,
        'Repair requires the exact current invalid raw-byte hash',
        current,
        canvas.semanticRevision,
      );
    return layoutSchema.parse(mutation.document);
  }
  if (current.state === 'invalid')
    return conflict(relative, 'Invalid sidecar is read-only until confirmed repair', current, canvas.semanticRevision);
  if (current.revision !== mutation.layoutRevision)
    return conflict(relative, 'Layout revision changed', current, canvas.semanticRevision);
  const active = new Set(semanticKeys(canvas).map(canonicalJson));
  const positions = new Map(current.document.positions.map((p) => [canonicalJson(p.key), p]));
  for (const edit of mutation.edits) {
    const key = canonicalJson(edit.key);
    if (edit.type === 'remove-key') positions.delete(key);
    else {
      if (!active.has(key))
        throw new CanvasInputError('InvalidKey', relative, 'Set-position requires a current semantic key');
      positions.set(key, { key: edit.key, x: edit.x, y: edit.y });
    }
  }
  return layoutSchema.parse({ version: 1, positions: [...positions.values()] });
}
function fenceOf(lease: DevLease): FenceIdentity {
  return { sessionId: lease.sessionId, incarnation: lease.incarnation, writeFence: lease.writeFence };
}
export class LayoutWriter {
  constructor(
    readonly tree: Worktree,
    readonly lock: WorktreeMutationLock,
    readonly authority: LayoutAuthority,
    readonly hooks: LayoutWriterHooks = {},
    readonly avalonia?: Pick<AvaloniaDevManager, 'getCanvas' | 'verifyLayoutPreCommit'>,
  ) {}
  private current() {
    const lease = this.authority.current();
    if (!lease?.value.writeReady || performance.now() >= lease.expiresAt)
      throw new CanvasInputError('StaleLease', this.tree.root, 'No current write-ready dev lease', true);
    return lease;
  }
  private resolveForLayout(relative: string, incarnation: string, layout: LayoutRead): CanvasSource {
    if (isAvaloniaCanvasPath(relative)) {
      const check = this.avalonia?.verifyLayoutPreCommit(relative);
      if (!check) return conflict(relative, 'Avalonia layout verification unavailable', layout);
      if (!check.ok) return conflict(relative, check.reason, layout);
      const canvas = this.avalonia?.getCanvas(relative);
      if (!canvas) return conflict(relative, 'Avalonia Canvas not currently indexed', layout);
      return { ...canvas, layout };
    }
    return resolveCanvas(this.tree, relative, incarnation, layout);
  }
  async write(relative: string, raw: unknown): Promise<LayoutRead> {
    const mutation = decodeLayoutMutation(raw);
    if (!mutation || mutation.canvasId !== canvasId(this.tree, relative))
      throw new CanvasInputError('InvalidMutation', relative, 'Invalid bounded layout mutation or Canvas identity');
    const destination = layoutPath(relative);
    return this.lock.withLock(async (held) => {
      const window = this.current();
      const lease = window.value;
      const fence = fenceOf(lease);
      held.assertFence(fence);
      const { directory: parent, name } = this.tree.parent(destination);
      let replacement: string | undefined,
        backup: string | undefined,
        renamed = false;
      try {
        const before = parent.read(name, true);
        const layout = readLayoutBytes(destination, before);
        const canvas = this.resolveForLayout(relative, lease.incarnation, layout);
        if (canvas.status !== 'static-only' || canvas.semanticRevision !== mutation.semanticRevision)
          return conflict(relative, 'Semantic revision changed or invalid Canvas', layout, canvas.semanticRevision);
        const document = mutationDocument(layout, mutation, canvas);
        const bytes = Buffer.from(canonicalLayout(document));
        if (before?.bytes.equals(bytes)) return layout;
        parent.assertWritable(before, name);
        replacement = parent.prepare(name, bytes, before);
        if (before) backup = parent.prepare(name, before.bytes, before);
        await this.hooks.prepared?.();
        const verify = () => {
          held.assertFence(fence);
          const actual = parent.read(name, true);
          if (!sameFile(before, actual))
            return conflict(
              destination,
              'Layout bytes or target permissions changed',
              readLayoutBytes(destination, actual),
            );
          parent.assertWritable(actual, name);
          const indexed = this.resolveForLayout(relative, lease.incarnation, readLayoutBytes(destination, actual));
          if (indexed.status !== 'static-only' || indexed.semanticRevision !== canvas.semanticRevision)
            return conflict(
              relative,
              'Semantic revision changed during preparation',
              readLayoutBytes(destination, actual),
              indexed.semanticRevision,
            );
        };
        verify();
        const request: CommitRequest = {
          op: 'dev-authorize-layout-commit',
          ...fence,
          lease: lease.lease,
          canvasId: mutation.canvasId,
          semanticRevision: canvas.semanticRevision,
          layoutRevision: layout.revision,
          mutationId: crypto.randomUUID(),
        };
        const started = performance.now();
        const decoded = commitGrantSchema.safeParse(await this.authority.authorize(request));
        if (!decoded.success)
          throw new CanvasInputError('StaleLease', relative, 'Commit authorization unavailable', true);
        const grant = decoded.data;
        for (const key of [
          'sessionId',
          'incarnation',
          'writeFence',
          'canvasId',
          'semanticRevision',
          'layoutRevision',
          'mutationId',
        ] as const)
          if (grant[key] !== request[key])
            throw new CanvasInputError('StaleGrant', relative, 'Commit grant does not match this one mutation', true);
        // A duration received over RPC is bounded conservatively by the local
        // time BEFORE the request, not the later response arrival.
        const deadline = Math.min(window.expiresAt, started + grant.validForMs);
        verify();
        if (performance.now() >= deadline)
          throw new CanvasInputError('ExpiredGrant', relative, 'Grant expired before final commit admission', true);
        // One admission, one prepared replacement. No await or re-use of the
        // grant after this point. Expiry governs admission, not rename time;
        // this same flock is held through completion OR rollback.
        parent.renameLayout(replacement, name);
        renamed = true;
        this.hooks.renamed?.();
        parent.flush();
        const persisted = parent.read(name);
        if (!persisted?.bytes.equals(bytes))
          return conflict(
            destination,
            'Persisted bytes differ from admitted replacement',
            readLayoutBytes(destination, persisted),
            canvas.semanticRevision,
          );
        return readLayoutBytes(destination, persisted);
      } catch (error) {
        if (renamed) {
          // Restore prior exact bytes (or absence) before releasing the lock.
          if (backup) {
            parent.renameLayout(backup, name);
            backup = undefined;
          } else parent.remove(name);
          parent.flush();
        }
        throw error;
      } finally {
        try {
          if (replacement) parent.remove(replacement);
          if (backup) parent.remove(backup);
        } finally {
          parent.close();
        }
      }
    });
  }
}
