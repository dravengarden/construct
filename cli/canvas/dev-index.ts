import { posix as path } from 'node:path';
import type { AuthoringDiagnostic } from '../../packages/construct-core/src/authoring';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { INDEX_BYTES, utf8Bytes } from '../../packages/construct-core/src/layout-contract';
import {
  type CanvasSource,
  type DevIndex,
  devIndexSchema,
  isAvaloniaCanvasSource,
} from '../../packages/construct-core/src/registry-contract';
import { CanvasInputError, canvasId, hashData, isAvaloniaCanvasPath } from '../../shared/canvasPaths';
import { diagnostic } from '../../shared/canvasSource';
import type { AvaloniaDevManager } from './avalonia';
import { projectRoot } from './project-root';
import { GraphCache, graphScope, packageEdges, type ScopedGraph, ScopedGraphCompiler } from './scoped-graph';
import { readLayout, resolveCanvas } from './static';
import type { Worktree } from './worktree';

export class DevIndexStore {
  private revision = 0;
  private fingerprint = '';
  private history = new Map<string, { digest: string; revision: number }>();
  private current = new Map<string, ScopedGraph>();
  private typeCache = new Map<string, AuthoringDiagnostic[]>();
  private graphs = new GraphCache();
  private last?: DevIndex;
  constructor(
    readonly tree: Worktree,
    readonly incarnation: string,
    readonly avalonia?: AvaloniaDevManager,
  ) {}
  graph(scope: string) {
    // Only a complete locked publication replaces this map. A transform
    // served while promotion holds the mutation lock uses the old snapshot.
    return this.current.get(scope);
  }
  packages() {
    return packageEdges(this.current.values());
  }
  snapshot() {
    return this.last;
  }
  scan(): DevIndex {
    const discovered = this.tree.discover();
    this.avalonia?.syncDiscoveredCanvases(discovered.filter(isAvaloniaCanvasPath));
    const canvases: CanvasSource[] = discovered.map((relative) => {
      if (isAvaloniaCanvasPath(relative)) {
        const built = this.avalonia?.getCanvas(relative);
        if (built) return built;
        const diagnostics = [{ path: relative, message: 'Avalonia Canvas build snapshot not available' }];
        return {
          renderer: 'avalonia-wasm' as const,
          overviewMode: 'thumbnail' as const,
          id: canvasId(this.tree, relative),
          path: relative,
          project: 'unknown.csproj',
          title: path.basename(relative),
          source: null,
          avaloniaManifest: null,
          semanticRevision: hashData(['avalonia-wasm', relative, diagnostics]),
          layout: readLayout(this.tree, relative),
          previews: [],
          stories: [],
          variants: [],
          sections: [],
          members: [],
          status: 'invalid' as const,
          diagnostics,
        };
      }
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
    this.graphs.begin();
    const compilers = new Map<string, ScopedGraphCompiler>();
    const built = new Map<string, { graph: ScopedGraph; project: string }>();
    const next = new Map<string, ScopedGraph>();
    for (const canvas of canvases) {
      if (isAvaloniaCanvasSource(canvas) || !canvas.members.length) continue;
      const project = projectRoot(this.tree, canvas.path);
      let compiler = compilers.get(project);
      if (!compiler) {
        compiler = new ScopedGraphCompiler(this.tree, project, this.typeCache, this.graphs);
        compilers.set(project, compiler);
      }
      for (const member of canvas.members) {
        if (member.status !== 'static-only') continue;
        const shared = built.get(member.graphId);
        // One Story has one graph identity, so it cannot be compiled under
        // the configuration of two projects at once.
        if (shared && shared.project !== project) {
          member.status = 'invalid';
          member.diagnostics = [
            {
              path: canvas.path,
              message: `Story ${member.story.module} is already served for project ${shared.project || '.'}; reference it from Canvases of one project`,
            },
          ];
          continue;
        }
        let graph = shared?.graph ?? compiler.build(canvas, member);
        built.set(member.graphId, { graph, project });
        const typeDiagnostics = member.variant ? compiler.checkTypes(canvas, member, graph) : [];
        if (graph.diagnostics.length || typeDiagnostics.length) {
          member.status = 'invalid';
          member.diagnostics = [...graph.diagnostics, ...typeDiagnostics].slice(0, 64).map((d) => ({
            path: d.path.startsWith('/') ? canvas.path : d.path,
            message: (d.hint ? `${d.message}. ${d.hint}` : d.message).slice(0, 4096),
            line: d.line,
            column: d.column,
          }));
          continue;
        }
        const prior = this.history.get(member.graphId);
        const revision = prior
          ? prior.digest === graph.digest && this.current.has(graphScope(member.graphId, prior.revision))
            ? prior.revision
            : prior.revision + 1
          : 1;
        const scope = graphScope(member.graphId, revision);
        graph = { ...graph, revision, scope };
        next.set(scope, graph);
        member.graphRevision = revision;
        member.graphDigest = graph.digest;
      }
    }
    this.graphs.end();
    const fingerprint = hashData(canvases);
    const revision = this.revision + (fingerprint === this.fingerprint ? 0 : 1);
    const result = { incarnation: this.incarnation, indexRevision: revision, canvases };
    if (utf8Bytes(canonicalJson(result)) > INDEX_BYTES || !devIndexSchema.safeParse(result).success)
      throw new CanvasInputError('OverLimit', this.tree.root, 'Invalid or oversized bounded worktree index');
    this.fingerprint = fingerprint;
    this.revision = revision;
    this.current = next;
    this.last = result;
    for (const graph of next.values())
      this.history.set(graph.graphId, { digest: graph.digest, revision: graph.revision });
    return result;
  }
}
