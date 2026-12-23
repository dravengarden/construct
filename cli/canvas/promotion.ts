// Explicit plan/apply. A reviewed plan is cached only in the owner-private
// mutation state, never in the worktree or service registry.
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  memberCheckSchema,
  type RuntimeReceipt,
  runtimeReceiptSchema,
  verifiedReceiptIdentity,
} from '../../packages/construct-core/src/canvas-bridge';
import { matchesAssignment } from '../../packages/construct-core/src/canvas-client';
import { canonicalJson, digestSchema, relativePathSchema } from '../../packages/construct-core/src/identity';
import {
  type CanvasSource,
  type IndexedMember,
  publicCanvasSchema,
} from '../../packages/construct-core/src/registry-contract';
import { wireKey } from '../../packages/construct-core/src/wire';
import { CanvasInputError, hashBytes, hashData, isWebCanvasPath, safePath, worktreeId } from '../../shared/canvasPaths';
import { type CandidateSource, candidateFiles, verifyCandidate } from './candidate';
import { layoutError } from './control';
import { type LockedWorktree, WorktreeMutationLock } from './lock';
import { projectRoot } from './project-root';
import {
  commitPromotion,
  type DirectoryTarget,
  directoryStamp,
  directoryTargetSchema,
  fileStamp,
  fileStampSchema,
  type TransactionChange,
  type TransactionHooks,
  type TransactionTarget,
  transactionTargetSchema,
  verifiedTarget,
} from './promotion-journal';
import { ScopedGraphCompiler } from './scoped-graph';
import { resolveCanvas } from './static';
import { type FileSnapshot, sourceText, Worktree } from './worktree';

type Agent = (request: unknown) => Promise<unknown>;
const inputSchema = z.strictObject({ path: relativePathSchema, stamp: fileStampSchema });
const snapshotSchema = z.strictObject({
  version: z.literal(1),
  worktreeId: wireKey,
  canvasPath: relativePathSchema,
  canvasId: wireKey,
  memberId: wireKey,
  baseId: wireKey,
  descriptor: relativePathSchema,
  semanticRevision: digestSchema,
  sourceRevision: digestSchema,
  graphDigest: digestSchema,
  maps: z
    .array(z.strictObject({ from: relativePathSchema, to: relativePathSchema }))
    .min(1)
    .max(128),
  inputs: z.array(inputSchema).max(4096),
  targets: z.array(transactionTargetSchema).min(1).max(4096),
  directories: z.array(directoryTargetSchema).max(4096),
});
const planSchema = z.strictObject({
  snapshot: snapshotSchema,
  winner: runtimeReceiptSchema,
  candidate: runtimeReceiptSchema,
  candidateContentDigest: digestSchema,
});
export type PromotionPlan = z.infer<typeof planSchema>;
type SnapshotRecord = z.infer<typeof snapshotSchema>;
type Snapshot = {
  record: SnapshotRecord;
  source: CandidateSource;
  member: IndexedMember;
  files: Map<string, FileSnapshot>;
};
const equal = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const sorted = <T extends { path: string }>(values: T[]) => values.sort((a, b) => a.path.localeCompare(b.path));
class InputPromotionRequired extends CanvasInputError {
  constructor(
    readonly intended: unknown,
    relative: string,
  ) {
    super(
      'InputPromotionRequired',
      relative,
      'Materialize the declared args/Fixture inputs with explicit checked source replacements before deleting drafts',
    );
  }
}
function invalid(relative: string, message: string): never {
  throw new CanvasInputError('InvalidPromotion', relative, message);
}
function conflict(relative: string, message: string): never {
  throw new CanvasInputError('PromotionConflict', relative, message, true);
}
function select(tree: Worktree, selector: string, qualifier?: string) {
  const explicit =
    selector.includes('/') || selector.endsWith('.variant.tsx') ? tree.explicit(selector, '.variant.tsx') : undefined;
  const paths =
    qualifier && !qualifier.startsWith('canvas:')
      ? [tree.explicit(qualifier, '.canvas.ts')]
      : tree.discover().filter(isWebCanvasPath);
  const matches: { canvas: CanvasSource; member: IndexedMember }[] = [];
  for (const relative of paths) {
    const canvas = resolveCanvas(tree, relative);
    if (qualifier?.startsWith('canvas:') && canvas.id !== qualifier) continue;
    for (const member of canvas.members) {
      if (
        member.variant &&
        (member.id === selector ||
          member.variant === explicit ||
          (!explicit && path.basename(member.variant, '.variant.tsx') === selector))
      )
        matches.push({ canvas, member });
    }
  }
  if (matches.length !== 1)
    return invalid(
      selector,
      matches.length
        ? 'Ambiguous Variant; select its Canvas and member id'
        : 'Variant is not a current indexed descriptor',
    );
  return matches[0]!;
}
function target(tree: Worktree, relative: string, after: string | null): TransactionTarget {
  const { directory, name } = tree.parent(relative);
  try {
    const before = directory.read(name)!;
    directory.assertWritable(before, name);
    return { path: relative, before: fileStamp(before), parent: directoryStamp(directory), after };
  } finally {
    directory.close();
  }
}
function briefContents(tree: Worktree, canvas: CanvasSource, member: IndexedMember, compiler: ScopedGraphCompiler) {
  const brief = path.posix.dirname(member.variant!);
  const descriptors = canvas.members.filter((m) => m.variant && path.posix.dirname(m.variant) === brief);
  const known = new Set<string>(),
    companions = new Set<string>();
  for (const current of descriptors) {
    const descriptor = current.variant!;
    if (current.status !== 'static-only')
      return invalid(descriptor, 'Cannot establish the exact deletion set for an invalid descriptor');
    known.add(descriptor);
    const companion = descriptor.slice(0, -'.variant.tsx'.length);
    companions.add(companion);
    const graph = compiler.build(canvas, current);
    if (!graph.complete) return invalid(descriptor, 'Cannot establish the exact private graph for this brief');
    for (const node of graph.nodes.values()) if (node.path.startsWith(`${companion}/`)) known.add(node.path);
  }
  const files: string[] = [],
    directories: DirectoryTarget[] = [];
  function visit(relative: string) {
    if (relative !== brief && !companions.has(relative) && ![...known].some((file) => file.startsWith(`${relative}/`)))
      return invalid(relative, 'Unknown directory in the planned brief deletion scope');
    const dir = tree.directory(relative)!;
    try {
      dir.assertWritable();
      const stamp = directoryStamp(dir);
      if (stamp.uid !== tree.ownerUid) return invalid(relative, 'Brief contains a non-owned directory');
      const { directory: parent } = tree.parent(relative);
      try {
        parent.assertWritable();
      } finally {
        parent.close();
      }
      directories.push({ path: relative, stamp });
      for (const entry of dir.entries()) {
        const child = safePath(path.posix.join(relative, entry.name));
        if (entry.isDirectory()) visit(child);
        else if (entry.isFile() && known.has(child)) files.push(child);
        else return invalid(child, 'Unknown, nonregular or non-owned file in the planned brief deletion scope');
        if (files.length + directories.length > 4096) return invalid(brief, 'Brief deletion set exceeds bounded plan');
      }
    } finally {
      dir.close();
    }
  }
  visit(brief);
  if (files.length !== known.size || files.some((file) => !known.has(file)))
    return invalid(brief, 'Reviewed private graph and directory contents disagree');
  return { files: files.sort(), directories: sorted(directories) };
}
function snapshot(tree: Worktree, canvas: CanvasSource, member: IndexedMember): Snapshot {
  if (
    canvas.status !== 'static-only' ||
    member.status !== 'static-only' ||
    !member.variant ||
    member.key[0] !== 'comparison'
  )
    return invalid(canvas.path, 'Expected one valid comparison Variant');
  const base = canvas.members.find(
    (m) => m.variant === null && m.key[0] === 'comparison' && equal(m.key.slice(0, -1), member.key.slice(0, -1)),
  );
  if (!base) return invalid(canvas.path, 'Comparison base is missing');
  const project = projectRoot(tree, canvas.path);
  const compiler = new ScopedGraphCompiler(tree, project);
  const graph = compiler.build(canvas, member);
  if (!graph.mappings.length) throw new InputPromotionRequired(member.assignment, member.variant);
  const types = compiler.checkTypes(canvas, member, graph);
  if (graph.diagnostics.length || types.length)
    return invalid(
      member.variant,
      [...graph.diagnostics, ...types]
        .slice(0, 8)
        .map((d) => `${d.path}:${d.line} ${d.message}`)
        .join('; '),
    );
  compiler.file(canvas.path);
  // Both files that select this project, so the candidate overlay finds it again.
  compiler.file(path.posix.join(project, 'package.json'));
  compiler.file(path.posix.join(project, 'tsconfig.json'));
  const selected = compiler.snapshots();
  const source = {
    graph,
    root: tree.root,
    project,
    member,
    files: new Map([...selected].map(([file, data]) => [file, data.bytes])),
  };
  const brief = briefContents(tree, canvas, member, compiler);
  const targets: TransactionTarget[] = [];
  for (const map of graph.mappings) targets.push(target(tree, map.from, hashBytes(graph.nodes.get(map.to)!.bytes)));
  targets.sort((a, b) => a.path.localeCompare(b.path));
  for (const file of brief.files) targets.push(target(tree, file, null));
  const files = compiler.snapshots();
  for (const t of targets) {
    const file = tree.read(t.path)!;
    if (!equal(fileStamp(file), t.before)) return conflict(t.path, 'Changed during planning');
    files.set(t.path, file);
  }
  // All local source/config/type inputs and every deletion/write target
  // are bound to this reviewed plan. Layout and unrelated dirty files are not.
  const record = snapshotSchema.parse({
    version: 1,
    worktreeId: worktreeId(tree),
    canvasPath: canvas.path,
    canvasId: canvas.id,
    memberId: member.id,
    baseId: base.id,
    descriptor: member.variant,
    semanticRevision: canvas.semanticRevision,
    sourceRevision: member.sourceRevision,
    graphDigest: graph.digest,
    maps: graph.mappings,
    inputs: sorted([...files].map(([path, file]) => ({ path, stamp: fileStamp(file) }))),
    targets,
    directories: brief.directories,
  });
  return { record, source, member, files };
}
function verifyInputs(tree: Worktree, record: SnapshotRecord) {
  for (const target of record.targets) verifiedTarget(tree, target);
  for (const input of record.inputs) {
    const file = tree.read(input.path, true);
    if (!file || !equal(fileStamp(file), input.stamp))
      return conflict(input.path, 'Reviewed source/type input changed');
  }
  for (const target of record.directories) {
    const dir = tree.directory(target.path, true);
    if (!dir) return conflict(target.path, 'Reviewed private directory disappeared');
    try {
      if (!equal(directoryStamp(dir), target.stamp))
        return conflict(target.path, 'Reviewed private directory permissions changed');
      dir.assertWritable();
    } finally {
      dir.close();
    }
  }
}
async function currentRegistered(record: SnapshotRecord, agent: Agent, prior?: RuntimeReceipt) {
  const canvas = publicCanvasSchema.parse(await agent({ op: 'canvas-show', id: record.canvasId }));
  const member = canvas.members.find((m) => m.id === record.memberId);
  if (
    canvas.status !== 'live' ||
    !canvas.sessionId ||
    canvas.semanticRevision !== record.semanticRevision ||
    !member ||
    member.status !== 'static-only' ||
    member.sourceRevision !== record.sourceRevision ||
    member.graphDigest !== record.graphDigest ||
    (prior &&
      (prior.identity.sessionId !== canvas.sessionId ||
        prior.identity.graphId !== member.graphId ||
        prior.identity.graphRevision !== member.graphRevision ||
        prior.identity.sourceRevision !== member.sourceRevision))
  )
    throw new CanvasInputError(
      'StaleReceipt',
      record.descriptor,
      'Registered declared winner does not match this reviewed graph/source revision',
      true,
    );
  return { canvas, member };
}
async function winnerReceipt(at: Snapshot, agent: Agent) {
  const { canvas, member } = await currentRegistered(at.record, agent);
  const result = memberCheckSchema.parse(await agent({ op: 'canvas-check', id: canvas.id, memberId: member.id }));
  if (result.runtime !== 'pass' || result.memberId !== member.id)
    throw new CanvasInputError(
      'WinnerUnavailable',
      at.record.descriptor,
      result.runtime === 'pass' ? 'Unrelated receipt' : result.diagnostics.join('; '),
      result.runtime !== 'fail',
    );
  const receipt = await verifiedReceiptIdentity(result.receipt);
  if (
    !receipt ||
    receipt.identity.canvasId !== canvas.id ||
    receipt.assignment.variant !== member.variant ||
    canonicalJson(receipt.assignment.story) !== canonicalJson(member.story) ||
    receipt.assignment.playMode !== member.assignment.playMode ||
    !matchesAssignment({ ...receipt.assignment, story: member.assignment.story }, member.assignment)
  )
    throw new CanvasInputError(
      'StaleReceipt',
      at.record.descriptor,
      'Winner receipt does not prove declared inputs',
      true,
    );
  await currentRegistered(at.record, agent, receipt);
  return receipt;
}
function appliedInputs(receipt: RuntimeReceipt) {
  return {
    story: receipt.assignment.story,
    args: receipt.assignment.args,
    globals: receipt.assignment.globals,
    selection: receipt.assignment.selection,
    playMode: receipt.assignment.playMode,
    boot: receipt.boot,
  };
}
function planName(held: LockedWorktree, digest: string) {
  if (!digestSchema.safeParse(digest).success) return invalid(digest, 'Expected reviewed sha256 plan digest');
  return `${held.key}.plan-${digest.slice(7)}.json`;
}
function storePlan(held: LockedWorktree, plan: PromotionPlan) {
  const digest = hashData(plan),
    name = planName(held, digest);
  if (!held.state.read(name, true)) {
    const temp = held.state.prepare(name, Buffer.from(`${canonicalJson(plan)}\n`), undefined, 0o600);
    try {
      held.state.rename(temp, name);
      held.state.flush();
    } finally {
      held.state.remove(temp);
    }
  }
  // Bounded owner-private review cache; no Git/worktree state.
  const pending = held.state
    .entries()
    .filter((e) => e.isFile() && e.name.startsWith(`${held.key}.plan-`) && e.name !== name)
    .sort((a, b) => fs.statSync(held.state.child(b.name)).mtimeMs - fs.statSync(held.state.child(a.name)).mtimeMs);
  for (const old of pending.slice(15)) held.state.remove(old.name);
  held.state.flush();
  return digest;
}
function readPlan(held: LockedWorktree, digest: string) {
  const file = held.state.read(planName(held, digest), true);
  if (!file) return invalid(digest, 'Reviewed plan is unavailable; create a fresh plan');
  const plan = planSchema.parse(JSON.parse(sourceText(file.bytes, 'promotion plan')));
  if (hashData(plan) !== digest) return invalid(digest, 'Reviewed plan digest mismatch');
  return plan;
}
export async function planPromotion(tree: Worktree, selector: string, qualifier: string | undefined, agent: Agent) {
  const lock = new WorktreeMutationLock(tree);
  const at = await lock.withLock(() => {
    const selected = select(tree, selector, qualifier);
    return snapshot(tree, selected.canvas, selected.member);
  });
  const winner = await winnerReceipt(at, agent);
  const candidate = await verifyCandidate(at.source, winner.boot);
  if (!equal(appliedInputs(winner), appliedInputs(candidate.receipt)))
    throw new InputPromotionRequired(
      {
        winner: appliedInputs(winner),
        candidate: appliedInputs(candidate.receipt),
        repair: 'Add explicit source replacement(s) for the chosen input defaults; replan.',
      },
      at.record.descriptor,
    );
  const plan = planSchema.parse({
    snapshot: at.record,
    winner,
    candidate: candidate.receipt,
    candidateContentDigest: candidate.contentDigest,
  });
  const digest = await lock.withLock(async (held) => {
    verifyInputs(tree, at.record);
    const canvas = resolveCanvas(tree, at.record.canvasPath);
    const member = canvas.members.find((m) => m.id === at.record.memberId);
    if (!member || !equal(snapshot(tree, canvas, member).record, at.record))
      return conflict(at.record.descriptor, 'Plan inputs or deletion set changed during preflight');
    await currentRegistered(at.record, agent, winner);
    return storePlan(held, plan);
  });
  return { status: 'planned' as const, planDigest: digest, ...plan };
}
export async function applyPromotion(
  tree: Worktree,
  selector: string,
  qualifier: string | undefined,
  digest: string,
  agent: Agent,
  hooks: TransactionHooks = {},
) {
  const lock = new WorktreeMutationLock(tree);
  const plan = await lock.withLock(async (held) => {
    const reviewed = readPlan(held, digest),
      record = reviewed.snapshot;
    if (record.worktreeId !== worktreeId(tree)) return invalid(selector, 'Plan belongs to another worktree');
    const canonicalSelector =
      selector.includes('/') || selector.endsWith('.variant.tsx')
        ? path.resolve(tree.cwd, selector) === path.join(tree.root, record.descriptor)
          ? record.descriptor
          : tree.explicit(selector, '.variant.tsx')
        : undefined;
    if (
      selector !== record.memberId &&
      selector !== path.basename(record.descriptor, '.variant.tsx') &&
      canonicalSelector !== record.descriptor
    )
      return invalid(selector, 'Reviewed plan selected a different Variant');
    if (qualifier && qualifier !== record.canvasId && tree.explicit(qualifier, '.canvas.ts') !== record.canvasPath)
      return invalid(selector, 'Reviewed plan selected a different Canvas');
    // This check happens AFTER the global flock is acquired. Two plans
    // made at identical old originals cannot both perform a single write.
    verifyInputs(tree, record);
    const canvas = resolveCanvas(tree, record.canvasPath);
    const member = canvas.members.find((m) => m.id === record.memberId);
    if (!member) return conflict(record.descriptor, 'Reviewed Variant no longer exists');
    const at = snapshot(tree, canvas, member);
    if (!equal(at.record, record))
      return conflict(record.descriptor, 'Exact reviewed maps, inputs or deletion set changed');
    if (
      !(await verifiedReceiptIdentity(reviewed.winner)) ||
      !(await verifiedReceiptIdentity(reviewed.candidate)) ||
      reviewed.candidate.assignment.variant !== null ||
      !equal(appliedInputs(reviewed.winner), appliedInputs(reviewed.candidate)) ||
      candidateFiles(at.source, reviewed.winner.boot).digest !== reviewed.candidateContentDigest
    )
      return invalid(record.descriptor, 'Reviewed candidate/runtime receipt no longer verifies');
    await currentRegistered(record, agent, reviewed.winner);
    const changes: TransactionChange[] = record.targets.map((target) => {
      const map = record.maps.find((m) => m.from === target.path);
      return { ...target, original: verifiedTarget(tree, target), bytes: map ? at.files.get(map.to)!.bytes : null };
    });
    await lock.publication(() => {
      // No awaited operation between the final exact-input revalidation
      // and the durable journal/mutation admission.
      verifyInputs(tree, record);
      commitPromotion(tree, held.state, held.key, changes, record.directories, hooks);
    });
    held.state.remove(planName(held, digest));
    held.state.flush();
    return reviewed;
  });
  // Publish/verify the real promoted base only after the durable
  // transaction has completed and the publication gate has opened.
  let refresh: { runtime: 'pass' | 'fail' | 'unavailable' | 'not_run'; [key: string]: unknown } = {
    runtime: 'unavailable',
  };
  // A new index may still be building. No image/old assignment is accepted
  // as proof of the promoted base, and this is not part of the write lock.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const current = memberCheckSchema.parse(
        await agent({ op: 'canvas-check', id: plan.snapshot.canvasId, memberId: plan.snapshot.baseId }),
      );
      if (current.runtime === 'pass') {
        const receipt = await verifiedReceiptIdentity(current.receipt);
        if (
          receipt &&
          current.memberId === plan.snapshot.baseId &&
          receipt.assignment.variant === null &&
          equal(appliedInputs(receipt), appliedInputs(plan.candidate))
        ) {
          refresh = current;
          break;
        }
        refresh = {
          runtime: 'unavailable',
          diagnostics: ['Post-promotion receipt did not match unoverridden candidate inputs'],
        };
      } else refresh = current;
    } catch (error) {
      refresh = { runtime: 'unavailable', diagnostics: [String(error)] };
    }
    if (refresh.runtime === 'fail') break;
    if (attempt < 2) await Bun.sleep(100 * (attempt + 1));
  }
  return {
    status: 'applied' as const,
    planDigest: digest,
    changed: plan.snapshot.targets.filter((t) => t.after !== null).map((t) => ({ path: t.path, sha256: t.after })),
    deleted: plan.snapshot.targets.filter((t) => t.after === null).map((t) => t.path),
    refresh,
  };
}
export async function promoteCanvas(
  selector: string,
  flags: Map<string, string | true>,
  io: { cwd: string; out: (text: string) => void },
  agent: Agent,
) {
  let tree: Worktree | undefined;
  try {
    const apply = flags.has('apply'),
      digest = flags.get('plan-digest'),
      qualifier = flags.get('canvas');
    if (
      (apply && (typeof digest !== 'string' || flags.get('apply') !== true)) ||
      (!apply && digest !== undefined) ||
      qualifier === true
    )
      return invalid(selector, 'Use promote <variant> [--canvas <canvas>] [--apply --plan-digest sha256:...]');
    tree = Worktree.select(io.cwd);
    const result = apply
      ? await applyPromotion(
          tree,
          selector,
          typeof qualifier === 'string' ? qualifier : undefined,
          digest as string,
          agent,
        )
      : await planPromotion(tree, selector, typeof qualifier === 'string' ? qualifier : undefined, agent);
    io.out(JSON.stringify(result, null, 2));
    // The transaction result is explicit even if the subsequent read-only
    // refresh cannot be verified; never silently claim a runtime pass.
    return result.status === 'applied' && result.refresh.runtime !== 'pass' ? 1 : 0;
  } catch (error) {
    io.out(
      JSON.stringify(
        {
          kind: 'promotion',
          status: 'rejected',
          error: layoutError(error),
          ...(error instanceof InputPromotionRequired
            ? {
                intended: error.intended,
                repair:
                  'Provide explicit source mappings materializing these values; rerun promote to obtain a new plan.',
              }
            : {}),
        },
        null,
        2,
      ),
    );
    return error instanceof CanvasInputError && !error.operational ? 2 : 1;
  } finally {
    tree?.close();
  }
}
