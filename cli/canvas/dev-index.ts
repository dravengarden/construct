import { posix as path } from 'node:path';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { INDEX_BYTES, utf8Bytes } from '../../packages/construct-core/src/layout-contract';
import { type CanvasSource, type DevIndex, devIndexSchema } from '../../packages/construct-core/src/registry-contract';
import { CanvasInputError, canvasId, hashData } from '../../shared/canvasPaths';
import { diagnostic } from '../../shared/canvasSource';
import { resolveCanvas } from './static';
import type { Worktree } from './worktree';

export class DevIndexStore {
  private revision = 0;
  private fingerprint = '';
  private graphs = new Map<string, { digest: string; revision: number }>();
  constructor(
    readonly tree: Worktree,
    readonly incarnation: string,
  ) {}
  scan(): DevIndex {
    const canvases: CanvasSource[] = this.tree.discover().map((relative) => {
      try {
        return resolveCanvas(this.tree, relative, this.incarnation);
      } catch (error) {
        const diagnostics = [diagnostic(error, relative)];
        return {
          id: canvasId(this.tree, relative),
          path: relative,
          title: path.basename(relative),
          source: null,
          semanticRevision: hashData([relative, diagnostics]),
          layout: { state: 'missing', revision: 'missing', document: { version: 1, positions: [] } },
          previews: [],
          stories: [],
          variants: [],
          sections: [],
          members: [],
          status: 'invalid',
          diagnostics,
        };
      }
    });
    // Until T4 extends this with the full scoped import graph, the pinned
    // base Story/preview bytes are the graph revision inputs.
    const next = new Map<string, { digest: string; revision: number }>();
    for (const canvas of canvases)
      for (const member of canvas.members) {
        const story = canvas.stories.find((s) => s.path === member.story.module);
        const preview = canvas.previews.find((s) => s.path === member.preview);
        const descriptor = canvas.variants.find((s) => s.path === member.variant);
        const digest = hashData([story?.sha256 ?? null, preview?.sha256 ?? null, descriptor?.sha256 ?? null]);
        const prior = this.graphs.get(member.graphId);
        const current = {
          digest,
          revision: prior ? (prior.digest === digest ? prior.revision : prior.revision + 1) : 1,
        };
        next.set(member.graphId, current);
        member.graphRevision = current.revision;
      }
    const fingerprint = hashData(canvases);
    const revision = this.revision + (fingerprint === this.fingerprint ? 0 : 1);
    const result = { incarnation: this.incarnation, indexRevision: revision, canvases };
    if (utf8Bytes(canonicalJson(result)) > INDEX_BYTES || !devIndexSchema.safeParse(result).success)
      throw new CanvasInputError('OverLimit', this.tree.root, 'Invalid or oversized bounded worktree index');
    this.fingerprint = fingerprint;
    this.revision = revision;
    // Remember prior graph counters for remove/re-add within this incarnation.
    for (const [id, graph] of next) this.graphs.set(id, graph);
    return result;
  }
}
