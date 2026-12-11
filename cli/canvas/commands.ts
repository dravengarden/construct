import { decodeLayoutMutation, MUTATION_BYTES } from '../../packages/construct-core/src/layout-contract';
import { canvasIdSchema } from '../../shared/canvasNavigation';
import { CanvasInputError, canvasId } from '../../shared/canvasPaths';
import { diagnostic } from '../../shared/canvasSource';
import { findControl, layoutError, submitControl } from './control';
import { layoutPositions } from './layout';
import { WorktreeMutationLock } from './lock';
import { readLayout, resolveCanvas } from './static';
import { Worktree } from './worktree';

type Io = { out: (text: string) => void; cwd: string };
export async function checkCanvas(file: string, offline: boolean, json: boolean, io: Io) {
  let tree: Worktree | undefined;
  try {
    tree = Worktree.select(io.cwd);
    const relative = tree.explicit(file, '.canvas.ts');
    const canvas = resolveCanvas(tree, relative);
    const invalid =
      canvas.status !== 'static-only' ||
      canvas.members.some((m) => m.status === 'invalid' || m.status === 'missing') ||
      canvas.layout.state === 'invalid';
    const result = {
      kind: 'canvas',
      id: canvas.id,
      path: relative,
      status: invalid ? 'invalid' : 'static-only',
      fullyValid: false,
      static: { astPaths: invalid ? 'fail' : 'pass', types: 'not_run', authoring: 'not_run' },
      runtime: offline ? 'not_run' : 'unavailable',
      semanticRevision: canvas.semanticRevision,
      layout: canvas.layout,
      diagnostics: [
        ...canvas.diagnostics,
        ...canvas.members.flatMap((m) => m.diagnostics),
        ...(canvas.layout.state === 'invalid' ? canvas.layout.diagnostics : []),
      ],
      members: canvas.members.map((m) => ({
        id: m.id,
        story: m.story,
        variant: m.variant,
        status: m.status,
        sourceRevision: m.sourceRevision,
        runtime: offline ? 'not_run' : 'unavailable',
      })),
    };
    io.out(
      json
        ? JSON.stringify(result, null, 2)
        : `${result.status}: ${relative}\nRenderer validity: ${result.runtime}\n${result.diagnostics.map((d) => `${d.path}: ${d.message}`).join('\n')}`,
    );
    return invalid ? 2 : offline ? 0 : 1;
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
    tree?.close();
  }
}
export async function layoutCanvas(file: string, flags: Map<string, string | true>, json: boolean, io: Io) {
  let tree: Worktree | undefined;
  try {
    tree = Worktree.select(io.cwd);
    const relative = tree.explicit(file, '.canvas.ts');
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
    const canvas = resolveCanvas(tree, relative, 'offline', layout);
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
    tree?.close();
  }
}

export function lookupCanvasId(selector: string, cwd: string) {
  if (canvasIdSchema.safeParse(selector).success) return selector;
  const tree = Worktree.select(cwd);
  try {
    return canvasId(tree, tree.explicit(selector, '.canvas.ts'));
  } finally {
    tree.close();
  }
}
