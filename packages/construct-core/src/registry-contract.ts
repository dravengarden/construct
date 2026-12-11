// Shared closed boundary. The service consumes only validated text/metadata;
// route ownership and filesystem authorization are separate consumer checks.
import { z } from 'zod';
import { type DeviceId, isDeviceId } from '../../device-catalogue/src/index';
import { barSchema } from './bar';
import { canonicalJson, digestSchema, relativePathSchema, storyReferenceSchema } from './identity';
import {
  diagnosticSchema,
  FILE_BYTES,
  INDEX_BYTES,
  layoutReadSchema,
  layoutRevisionSchema,
  layoutSchema,
  MAX_CANVASES,
  MAX_ENTRIES,
  MAX_VARIANTS,
  MUTATION_BYTES,
  memberKeySchema,
  utf8Bytes,
} from './layout-contract';
import { assignmentSchema, wireGeneration, wireKey } from './wire';

function exactOrigin(s: string, local: boolean) {
  try {
    const u = new URL(s);
    if (u.origin !== s) return false;
    if (local) return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === '[::1]') && !!u.port;
    return u.protocol === 'https:' && !u.port;
  } catch {
    return false;
  }
}
export const httpsOriginSchema = z
  .string()
  .max(256)
  .refine((s) => exactOrigin(s, false));
export const localTestOriginSchema = z
  .string()
  .max(256)
  .refine((s) => exactOrigin(s, true));
export const loopbackEndpointSchema = z.strictObject({
  host: z.enum(['127.0.0.1', '::1']),
  port: z.number().int().min(1).max(65535),
});
const routeFields = {
  ownerUid: z.number().int().nonnegative(),
  incarnation: wireKey,
  endpoint: loopbackEndpointSchema,
  operationId: wireKey,
};
export const routeClaimSchema = z.strictObject({ ...routeFields, origin: httpsOriginSchema });
export const routeReceiptSchema = routeClaimSchema.extend({ routeId: wireKey });
export const localRouteClaimSchema = routeClaimSchema.extend({ origin: localTestOriginSchema });
export const localRouteReceiptSchema = localRouteClaimSchema.extend({ routeId: wireKey });
export type RouteClaim = z.infer<typeof routeClaimSchema>;
export type RouteReceipt = z.infer<typeof routeReceiptSchema>;
export const routeRetireSchema = z.strictObject({
  origin: z.union([httpsOriginSchema, localTestOriginSchema]),
  routeId: wireKey,
  incarnation: wireKey,
  ownerUid: routeFields.ownerUid,
});
export type RouteRetire = z.infer<typeof routeRetireSchema>;
export const devIdentitySchema = z.strictObject({
  protocol: z.literal(2),
  ownerUid: routeFields.ownerUid,
  incarnation: wireKey,
  endpoint: loopbackEndpointSchema,
});
export type DevIdentity = z.infer<typeof devIdentitySchema>;
const worktree = z
  .string()
  .min(1)
  .max(4096)
  .refine((s) => s.startsWith('/') && !s.includes('\0'));
const register = z.strictObject({
  op: z.literal('dev-register'),
  worktree,
  incarnation: wireKey,
  route: routeReceiptSchema,
});
const current = { sessionId: wireKey, incarnation: wireKey, lease: wireKey };
export const renewSchema = z.strictObject({
  ...current,
  op: z.literal('dev-renew'),
  installedFence: wireGeneration.optional(),
});
export const unregisterSchema = z.strictObject({ ...current, op: z.literal('dev-unregister') });
export const authorizeLayoutSchema = z.strictObject({
  ...current,
  op: z.literal('dev-authorize-layout-commit'),
  writeFence: wireGeneration,
  canvasId: wireKey,
  semanticRevision: digestSchema,
  layoutRevision: layoutRevisionSchema,
  mutationId: wireKey,
});
export const devRequestSchema = z.union([register, renewSchema, unregisterSchema, authorizeLayoutSchema]);
export const localDevRequestSchema = z.union([
  register.extend({ route: localRouteReceiptSchema }),
  renewSchema,
  unregisterSchema,
  authorizeLayoutSchema,
]);
export type DevRequest = z.infer<typeof devRequestSchema>;
export function decodeDevRequest(value: unknown, localTest = false): DevRequest | undefined {
  try {
    if (utf8Bytes(canonicalJson(value)) > MUTATION_BYTES) return;
    const decoded = (localTest ? localDevRequestSchema : devRequestSchema).safeParse(value);
    return decoded.success ? decoded.data : undefined;
  } catch {
    return;
  }
}
export const leaseSchema = z.strictObject({
  sessionId: wireKey,
  incarnation: wireKey,
  lease: wireKey,
  writeFence: wireGeneration,
  writeReady: z.boolean(),
  validForMs: z.number().int().nonnegative().max(20000),
});
export type DevLease = z.infer<typeof leaseSchema>;
export const commitGrantSchema = z.strictObject({
  sessionId: wireKey,
  incarnation: wireKey,
  writeFence: wireGeneration,
  canvasId: wireKey,
  semanticRevision: digestSchema,
  layoutRevision: layoutRevisionSchema,
  mutationId: wireKey,
  grantId: wireKey,
  validForMs: z.number().int().positive().max(20000),
});
export type CommitGrant = z.infer<typeof commitGrantSchema>;

export const sourceTextSchema = z.strictObject({
  path: relativePathSchema,
  sha256: digestSchema,
  text: z
    .string()
    .max(FILE_BYTES)
    .refine((s) => utf8Bytes(s) <= FILE_BYTES),
});
export type SourceText = z.infer<typeof sourceTextSchema>;
export const indexIdentitySchema = z.strictObject({
  incarnation: wireKey,
  indexRevision: wireGeneration,
});
export const frameIdentitySchema = z.strictObject({
  sessionId: wireKey,
  canvasId: wireKey,
  sourceRevision: digestSchema,
  graphId: wireKey,
  graphRevision: wireGeneration,
  bootId: digestSchema,
});
export type FrameIdentity = z.infer<typeof frameIdentitySchema>;
export const memberStatusSchema = z.enum(['static-only', 'building', 'invalid', 'missing', 'failed']);
export const memberSchema = z.strictObject({
  id: wireKey,
  key: memberKeySchema,
  title: z.string().max(FILE_BYTES),
  story: storyReferenceSchema,
  preview: relativePathSchema,
  device: z.custom<DeviceId>(isDeviceId),
  theme: z.enum(['light', 'dark']).nullable(),
  variant: relativePathSchema.nullable(),
  assignment: assignmentSchema,
  sourceRevision: digestSchema,
  graphId: wireKey,
  graphRevision: wireGeneration,
  graphDigest: digestSchema,
  status: memberStatusSchema,
  bar: z.union([barSchema.refine((v) => utf8Bytes(JSON.stringify(v)) <= 16384), z.literal(false)]).optional(),
  diagnostics: z.array(diagnosticSchema).max(64),
});
export type IndexedMember = z.infer<typeof memberSchema>;
export const sectionIndexSchema = z.strictObject({
  id: wireKey,
  title: z.string().max(FILE_BYTES),
  flow: z.array(z.string().max(FILE_BYTES)).min(2).max(MAX_ENTRIES).optional(),
});
export const canvasSourceSchema = z.strictObject({
  id: wireKey,
  path: relativePathSchema.refine((p) => p.endsWith('.canvas.ts')),
  title: z.string().max(FILE_BYTES),
  source: sourceTextSchema.nullable(),
  semanticRevision: digestSchema,
  layout: layoutReadSchema,
  previews: z.array(sourceTextSchema).max(MAX_ENTRIES),
  stories: z.array(sourceTextSchema).max(MAX_ENTRIES),
  variants: z.array(sourceTextSchema).max(MAX_ENTRIES * MAX_VARIANTS),
  sections: z.array(sectionIndexSchema).max(MAX_ENTRIES),
  members: z.array(memberSchema).max(MAX_ENTRIES * (MAX_VARIANTS + 1)),
  status: z.enum(['static-only', 'invalid', 'missing']),
  diagnostics: z.array(diagnosticSchema).max(64),
});
export type CanvasSource = z.infer<typeof canvasSourceSchema>;
export const devIndexSchema = indexIdentitySchema
  .extend({
    canvases: z.array(canvasSourceSchema).max(MAX_CANVASES),
  })
  .superRefine((data, ctx) => {
    for (const field of ['id', 'path'] as const) {
      if (new Set(data.canvases.map((c) => c[field])).size !== data.canvases.length)
        ctx.addIssue({ code: 'custom', message: `Duplicate Canvas ${field}` });
    }
    for (const canvas of data.canvases) {
      const groups = new Map<string, number>();
      for (const member of canvas.members) {
        const group = canonicalJson(member.key[0] === 'frame' ? member.key : member.key.slice(0, -1));
        groups.set(
          group,
          (groups.get(group) ?? 0) + (member.key[0] === 'comparison' && member.key[5] !== 'base' ? 1 : 0),
        );
      }
      if (groups.size > MAX_ENTRIES || [...groups.values()].some((n) => n > MAX_VARIANTS))
        ctx.addIssue({ code: 'custom', message: 'Canvas entry/Variant limit exceeded' });
      const sectionTitles = new Set(canvas.sections.map((s) => s.title));
      if (
        sectionTitles.size !== canvas.sections.length ||
        new Set(canvas.sections.map((s) => s.id)).size !== canvas.sections.length
      )
        ctx.addIssue({ code: 'custom', message: 'Duplicate Section identity' });
      if (
        canvas.sections.some(
          (s) =>
            s.flow &&
            (new Set(s.flow).size !== s.flow.length ||
              s.flow.some(
                (f) => !canvas.members.some((m) => m.key[0] === 'frame' && m.key[1] === s.title && m.key[2] === f),
              )),
        )
      )
        ctx.addIssue({ code: 'custom', message: 'Invalid Flow membership' });
      if (canvas.members.some((m) => !sectionTitles.has(m.key[1])))
        ctx.addIssue({ code: 'custom', message: 'Unknown member Section' });
      if (
        new Set(canvas.members.map((m) => m.id)).size !== canvas.members.length ||
        new Set(canvas.members.map((m) => canonicalJson(m.key))).size !== canvas.members.length
      )
        ctx.addIssue({ code: 'custom', message: 'Duplicate member identity' });
    }
  });
export type DevIndex = z.infer<typeof devIndexSchema>;
export function decodeDevIndex(value: unknown): DevIndex | undefined {
  try {
    if (utf8Bytes(canonicalJson(value)) > INDEX_BYTES) return;
    const decoded = devIndexSchema.safeParse(value);
    return decoded.success ? decoded.data : undefined;
  } catch {
    return;
  }
}
// Closed projection exposed to the Host, never adopter source text.
export const publicCanvasSchema = canvasSourceSchema
  .omit({
    source: true,
    previews: true,
    stories: true,
    variants: true,
    status: true,
  })
  .extend({
    worktreeId: wireKey,
    sessionId: wireKey.nullable(),
    origin: z.union([httpsOriginSchema, localTestOriginSchema]).nullable(),
    indexRevision: wireGeneration,
    status: z.enum(['live', 'offline', 'invalid', 'missing', 'unreachable']),
    writeReady: z.boolean(),
    lastGoodLayout: layoutSchema.nullable(),
  });
export type PublicCanvas = z.infer<typeof publicCanvasSchema>;
