import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  type MemberCheck,
  memberCheckSchema,
  verifiedReceiptIdentity,
} from '../../packages/construct-core/src/canvas-bridge';
import { matchesAssignment } from '../../packages/construct-core/src/canvas-client';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { decodeLayoutMutation, MUTATION_BYTES } from '../../packages/construct-core/src/layout-contract';
import { type CanvasSource, publicCanvasSchema } from '../../packages/construct-core/src/registry-contract';
import { canvasIdSchema } from '../../shared/canvasNavigation';
import { CanvasInputError, canvasId, isAvaloniaCanvasPath } from '../../shared/canvasPaths';
import { diagnostic } from '../../shared/canvasSource';
import { checkAvaloniaCanvasStatic } from './avalonia';
import { findControl, layoutError, submitControl } from './control';
import { layoutPositions } from './layout';
import { WorktreeMutationLock } from './lock';
import { projectRoot } from './project-root';
import { ScopedGraphCompiler, staticGraphChecks } from './scoped-graph';
import { readLayout, resolveCanvas } from './static';
import { Worktree } from './worktree';

type Io = { out: (text: string) => void; cwd: string };
type AgentRequest = (request: unknown) => Promise<unknown>;
export async function runtimeChecks(
  canvas: CanvasSource,
  agent: AgentRequest,
  graphDigests: ReadonlyMap<string, string>,
): Promise<MemberCheck[]> {
  const unavailable = (message: string): MemberCheck[] =>
    canvas.members.map((m) => ({ memberId: m.id, static: 'pass', runtime: 'unavailable', diagnostics: [message] }));
  try {
    const current = publicCanvasSchema.parse(await agent({ op: 'canvas-show', id: canvas.id }));
    if (current.status !== 'live' || !current.sessionId || current.semanticRevision !== canvas.semanticRevision)
      return unavailable('Registered Canvas is not the current local semantic revision');
    const checks: MemberCheck[] = [];
    for (const member of canvas.members) {
      const live = current.members.find((m) => m.id === member.id);
      if (!live || live.sourceRevision !== member.sourceRevision || graphDigests.get(member.id) !== live.graphDigest) {
        checks.push({
          memberId: member.id,
          static: 'pass',
          runtime: 'unavailable',
          diagnostics: ['Registered member source/effective graph differs'],
        });
        continue;
      }
      const result = memberCheckSchema.parse(await agent({ op: 'canvas-check', id: canvas.id, memberId: member.id }));
      if (result.memberId !== member.id) return unavailable('Unrelated member receipt');
      if (result.runtime === 'pass') {
        const receipt = await verifiedReceiptIdentity(result.receipt);
        if (
          !receipt ||
          receipt.identity.sessionId !== current.sessionId ||
          receipt.identity.canvasId !== canvas.id ||
          receipt.identity.sourceRevision !== live.sourceRevision ||
          receipt.identity.graphId !== live.graphId ||
          receipt.identity.graphRevision !== live.graphRevision ||
          canonicalJson(receipt.assignment.story) !== canonicalJson(member.story) ||
          receipt.assignment.variant !== member.variant ||
          receipt.assignment.playMode !== member.assignment.playMode ||
          !matchesAssignment({ ...receipt.assignment, story: member.assignment.story }, member.assignment)
        )
          return unavailable('Runtime receipt does not match current declared inputs');
      }
      checks.push(result);
    }
    const latest = publicCanvasSchema.parse(await agent({ op: 'canvas-show', id: canvas.id }));
    if (
      latest.status !== 'live' ||
      latest.sessionId !== current.sessionId ||
      latest.semanticRevision !== current.semanticRevision ||
      current.members.some((m) => {
        const fresh = latest.members.find((n) => n.id === m.id);
        return (
          !fresh ||
          fresh.sourceRevision !== m.sourceRevision ||
          fresh.graphId !== m.graphId ||
          fresh.graphRevision !== m.graphRevision ||
          fresh.graphDigest !== m.graphDigest ||
          fresh.status !== m.status
        );
      })
    )
      return unavailable('Source changed during runtime checks');
    return checks;
  } catch (error) {
    return unavailable(error instanceof Error ? error.message : String(error));
  }
}
export async function checkCanvas(file: string, offline: boolean, json: boolean, io: Io, agent?: AgentRequest) {
  let tree: Worktree | undefined;
  let avaloniaCacheDir: string | undefined;
  try {
    tree = Worktree.select(io.cwd);
    const relative = tree.explicit(file, ['.canvas.ts', '.canvas.cs']);
    if (isAvaloniaCanvasPath(relative)) {
      const lock = new WorktreeMutationLock(tree);
      avaloniaCacheDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-avalonia-check-'));
      const beforeSource = tree.read(relative);
      const checked = await checkAvaloniaCanvasStatic(tree, lock, relative, avaloniaCacheDir);
      const canvas = checked.canvas;
      const invalid =
        canvas.status !== 'static-only' ||
        canvas.members.some((m) => m.status === 'invalid' || m.status === 'missing') ||
        canvas.layout.state === 'invalid' ||
        checked.diagnostics.length > 0;
      let checks: MemberCheck[] = [];
      if (!offline && !invalid && agent) {
        checks = await runtimeChecks(canvas, agent, checked.digests);
        const afterSource = tree.read(relative);
        if (!afterSource || !beforeSource || afterSource.revision !== beforeSource.revision)
          checks = canvas.members.map((m) => ({
            memberId: m.id,
            static: 'pass',
            runtime: 'unavailable',
            diagnostics: ['Local source changed during runtime checks'],
          }));
      }
      const runtime =
        offline || invalid
          ? 'not_run'
          : checks.some((c) => c.static === 'fail' || c.runtime === 'fail')
            ? 'fail'
            : canvas.members.length > 0 &&
                checks.length === canvas.members.length &&
                checks.every((c) => c.runtime === 'pass')
              ? 'pass'
              : 'unavailable';
      const fullyValid = !offline && !invalid && runtime === 'pass';
      const result = {
        kind: 'canvas',
        renderer: 'avalonia-wasm',
        id: canvas.id,
        path: relative,
        status: invalid || runtime === 'fail' ? 'invalid' : runtime === 'pass' ? 'runtime-verified' : 'static-only',
        fullyValid,
        static: {
          astPaths: invalid ? 'fail' : 'pass',
          types: invalid ? 'fail' : 'pass',
          authoring: invalid ? 'fail' : 'pass',
        },
        runtime,
        semanticRevision: canvas.semanticRevision,
        layout: canvas.layout,
        diagnostics: [
          ...canvas.diagnostics,
          ...checked.diagnostics,
          ...canvas.members.flatMap((m) => m.diagnostics),
          ...(canvas.layout.state === 'invalid' ? canvas.layout.diagnostics : []),
        ],
        members: canvas.members.map((m) => ({
          id: m.id,
          story: m.story,
          variant: m.variant,
          status: m.status,
          sourceRevision: m.sourceRevision,
          runtime: offline || invalid ? 'not_run' : (checks.find((c) => c.memberId === m.id)?.runtime ?? 'unavailable'),
          ...(checks.find((c) => c.memberId === m.id) ? { check: checks.find((c) => c.memberId === m.id)! } : {}),
        })),
      };
      io.out(
        json
          ? JSON.stringify(result, null, 2)
          : `${result.status}: ${relative}\nRenderer validity: ${result.runtime}\n${result.diagnostics.map((d) => `${d.path}: ${d.message}`).join('\n')}`,
      );
      return invalid || runtime === 'fail' ? 2 : offline || fullyValid ? 0 : 1;
    }
    const canvas = resolveCanvas(tree, relative);
    const astInvalid =
      canvas.status !== 'static-only' ||
      canvas.members.some((m) => m.status === 'invalid' || m.status === 'missing') ||
      canvas.layout.state === 'invalid';
    const staticResult = astInvalid
      ? { authoring: [], types: [], digests: new Map<string, string>() }
      : staticGraphChecks(tree, canvas);
    const invalid = astInvalid || staticResult.authoring.length > 0 || staticResult.types.length > 0;
    let checks: MemberCheck[] = [];
    if (!offline && !invalid && agent) {
      checks = await runtimeChecks(canvas, agent, staticResult.digests);
      const after = resolveCanvas(tree, relative);
      const compiler = new ScopedGraphCompiler(tree, projectRoot(tree, relative));
      const currentGraphs = new Map(
        after.members.filter((m) => m.status === 'static-only').map((m) => [m.id, compiler.build(after, m).digest]),
      );

      if (
        after.semanticRevision !== canvas.semanticRevision ||
        [...staticResult.digests].some(([id, digest]) => currentGraphs.get(id) !== digest) ||
        canonicalJson(after.members.map((m) => [m.id, m.sourceRevision])) !==
          canonicalJson(canvas.members.map((m) => [m.id, m.sourceRevision]))
      )
        checks = canvas.members.map((m) => ({
          memberId: m.id,
          static: 'pass',
          runtime: 'unavailable',
          diagnostics: ['Local source changed during runtime checks'],
        }));
    }
    const runtime =
      offline || invalid
        ? 'not_run'
        : checks.some((c) => c.static === 'fail' || c.runtime === 'fail')
          ? 'fail'
          : canvas.members.length > 0 &&
              checks.length === canvas.members.length &&
              checks.every((c) => c.runtime === 'pass')
            ? 'pass'
            : 'unavailable';
    const fullyValid = !offline && !invalid && runtime === 'pass';
    const result = {
      kind: 'canvas',
      id: canvas.id,
      path: relative,
      status: invalid || runtime === 'fail' ? 'invalid' : runtime === 'pass' ? 'runtime-verified' : 'static-only',
      fullyValid,
      static: {
        astPaths: astInvalid ? 'fail' : 'pass',
        types: astInvalid ? 'not_run' : staticResult.types.length ? 'fail' : 'pass',
        authoring: astInvalid ? 'not_run' : staticResult.authoring.length ? 'fail' : 'pass',
      },
      runtime,
      semanticRevision: canvas.semanticRevision,
      layout: canvas.layout,
      diagnostics: [
        ...canvas.diagnostics,
        ...staticResult.authoring,
        ...staticResult.types,
        ...canvas.members.flatMap((m) => m.diagnostics),
        ...(canvas.layout.state === 'invalid' ? canvas.layout.diagnostics : []),
      ],
      members: canvas.members.map((m) => ({
        id: m.id,
        story: m.story,
        variant: m.variant,
        status: m.status,
        sourceRevision: m.sourceRevision,
        runtime: offline || invalid ? 'not_run' : (checks.find((c) => c.memberId === m.id)?.runtime ?? 'unavailable'),
        ...(checks.find((c) => c.memberId === m.id) ? { check: checks.find((c) => c.memberId === m.id)! } : {}),
      })),
    };
    io.out(
      json
        ? JSON.stringify(result, null, 2)
        : `${result.status}: ${relative}\nRenderer validity: ${result.runtime}\n${result.diagnostics.map((d) => `${d.path}: ${d.message}${'hint' in d && d.hint ? `. ${d.hint}` : ''}`).join('\n')}`,
    );
    return invalid || runtime === 'fail' ? 2 : offline || fullyValid ? 0 : 1;
  } catch (error) {
    const result = {
      kind: 'canvas',
      status: 'invalid',
      fullyValid: false,
      static: { astPaths: 'fail', types: 'not_run', authoring: 'not_run' },
      runtime: 'not_run',
      diagnostics: [diagnostic(error, file)],
    };
    io.out(json ? JSON.stringify(result, null, 2) : result.diagnostics[0]!.message);
    return error instanceof CanvasInputError && error.operational ? 1 : 2;
  } finally {
    if (avaloniaCacheDir) fs.rmSync(avaloniaCacheDir, { recursive: true, force: true });
    tree?.close();
  }
}
export async function layoutCanvas(file: string, flags: Map<string, string | true>, json: boolean, io: Io) {
  let tree: Worktree | undefined;
  let avaloniaCacheDir: string | undefined;
  try {
    tree = Worktree.select(io.cwd);
    const relative = tree.explicit(file, ['.canvas.ts', '.canvas.cs']);
    if (flags.has('edit') || flags.has('repair')) {
      if (!json || (flags.has('edit') && flags.has('repair')) || (flags.has('repair') && !flags.has('confirm')))
        throw new CanvasInputError('InvalidMutation', relative, 'Use --edit --json or --repair --confirm --json');
      const descriptor = await findControl(new WorktreeMutationLock(tree));
      if (!descriptor)
        throw new CanvasInputError('Offline', relative, 'No serving registered dev writer available', true);
      const chunks: Uint8Array[] = [];
      let size = 0;
      const reader = Bun.stdin.stream().getReader();
      try {
        for (;;) {
          const next = await reader.read();
          if (next.done) break;
          size += next.value.byteLength;
          if (size > MUTATION_BYTES) throw new CanvasInputError('OverLimit', relative, 'Layout stdin exceeds 64 KiB');
          chunks.push(next.value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      const input: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
      if (!input || typeof input !== 'object' || Array.isArray(input))
        throw new CanvasInputError('InvalidMutation', relative, 'Expected bounded layout JSON object');
      const type = flags.has('repair') ? 'repair' : 'edit';
      const id = canvasId(tree, relative);
      const value = { type, canvasId: id, ...input, ...(type === 'repair' ? { confirmed: true } : {}) };
      const mutation = decodeLayoutMutation(value);
      if (
        !mutation ||
        mutation.type !== type ||
        mutation.canvasId !== id ||
        (type === 'repair' && Reflect.get(input, 'confirmed') === false)
      )
        throw new CanvasInputError('InvalidMutation', relative, 'Invalid layout mutation for this Canvas');
      const result = await submitControl(descriptor, mutation);
      io.out(JSON.stringify(result, null, 2));
      return 0;
    }
    const layout = readLayout(tree, relative);
    let canvas: CanvasSource;
    if (isAvaloniaCanvasPath(relative)) {
      avaloniaCacheDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-avalonia-layout-'));
      canvas = (await checkAvaloniaCanvasStatic(tree, new WorktreeMutationLock(tree), relative, avaloniaCacheDir))
        .canvas;
    } else {
      canvas = resolveCanvas(tree, relative, 'offline', layout);
    }
    const result = {
      kind: 'canvas-layout',
      canvasId: canvas.id,
      semanticRevision: canvas.semanticRevision,
      layout,
      positions: layout.state === 'invalid' ? [] : layoutPositions(canvas, layout.document),
      writable: false,
      diagnostics: canvas.diagnostics,
    };
    io.out(json ? JSON.stringify(result, null, 2) : `${relative}: ${layout.state} (${layout.revision})`);
    return layout.state === 'invalid' || canvas.status !== 'static-only' ? 2 : 0;
  } catch (error) {
    const result = {
      kind: 'canvas-layout',
      error: { ...layoutError(error), ...diagnostic(error, file) },
    };
    io.out(json ? JSON.stringify(result, null, 2) : result.error.message);
    return error instanceof CanvasInputError && error.operational ? 1 : 2;
  } finally {
    if (avaloniaCacheDir) fs.rmSync(avaloniaCacheDir, { recursive: true, force: true });
    tree?.close();
  }
}

export function lookupCanvasId(selector: string, cwd: string) {
  if (canvasIdSchema.safeParse(selector).success) return selector;
  const tree = Worktree.select(cwd);
  try {
    return canvasId(tree, tree.explicit(selector, ['.canvas.ts', '.canvas.cs']));
  } finally {
    tree.close();
  }
}
