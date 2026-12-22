import { z } from 'zod';
import { digestSchema, relativePathSchema } from '../packages/construct-core/src/identity';
import {
  httpsOriginSchema,
  localTestOriginSchema,
  type PublicCanvas,
  webPublicCanvasSchema,
} from '../packages/construct-core/src/registry-contract';
import { wireGeneration, wireKey } from '../packages/construct-core/src/wire';
import { type DeviceId, isDeviceId, SHELLS } from '../packages/device-catalogue/src/index';

export const canvasIdSchema = z.string().regex(/^canvas:[a-f0-9]{64}$/);
export const frameIdSchema = z.string().regex(/^(frame|comparison):[a-f0-9]{64}$/);
export const canvasNavigateSchema = z.strictObject({
  canvas: canvasIdSchema,
  frame: frameIdSchema.optional(),
  device: z.custom<DeviceId>(isDeviceId).optional(),
  o: z.enum(['p', 'l']).optional(),
  shell: z.enum(SHELLS).optional(),
});
export type CanvasNavigateTarget = z.infer<typeof canvasNavigateSchema>;
export const canvasDocumentPolicySchema = z
  .strictObject({
    canvasId: canvasIdSchema,
    sessionId: wireKey.nullable(),
    origin: z.union([httpsOriginSchema, localTestOriginSchema]).nullable(),
  })
  .refine((v) => (v.origin === null) === (v.sessionId === null));
export type CanvasDocumentPolicy = z.infer<typeof canvasDocumentPolicySchema>;
export function canvasDocumentPolicy(canvas: PublicCanvas, hostOrigin: string): CanvasDocumentPolicy {
  const live = canvas.status === 'live' && canvas.origin && canvas.origin !== hostOrigin && canvas.sessionId;
  return canvasDocumentPolicySchema.parse({
    canvasId: canvas.id,
    origin: live ? canvas.origin : null,
    sessionId: live ? canvas.sessionId : null,
  });
}
export const canvasSummarySchema = webPublicCanvasSchema
  .pick({
    id: true,
    title: true,
    worktreeId: true,
    status: true,
    sessionId: true,
    indexRevision: true,
    writeReady: true,
  })
  .extend({
    id: canvasIdSchema,
    path: relativePathSchema.refine((p) => p.endsWith('.canvas.ts') || p.endsWith('.canvas.cs')),
    renderer: z.literal('avalonia-wasm').optional(),
    overviewMode: z.literal('thumbnail').optional(),
    indexRevision: wireGeneration,
    memberCount: z.number().int().nonnegative(),
  });
export type CanvasSummary = z.infer<typeof canvasSummarySchema>;
export const canvasRemoveSchema = z.union([
  z.strictObject({ op: z.literal('canvas-remove'), id: canvasIdSchema, dryRun: z.literal(true) }),
  z.strictObject({
    op: z.literal('canvas-remove'),
    id: canvasIdSchema,
    confirm: z.literal(true),
    revision: digestSchema,
  }),
]);
export type CanvasRemoveRequest = z.infer<typeof canvasRemoveSchema>;
const list = z.strictObject({ op: z.literal('canvas-list') });
const show = z.strictObject({ op: z.literal('canvas-show'), id: canvasIdSchema });
const open = canvasNavigateSchema
  .omit({ canvas: true })
  .extend({ op: z.literal('canvas-open'), id: canvasIdSchema, navigate: z.boolean() });
export const canvasLookupSchema = z.union([list, show, open]);
export type CanvasLookup = z.infer<typeof canvasLookupSchema>;
export function canvasUrl(origin: string, target: CanvasNavigateTarget) {
  const valid = canvasNavigateSchema.parse(target);
  const url = new URL('/', origin);
  for (const [key, value] of Object.entries(valid)) if (value !== undefined) url.searchParams.set(key, value);
  return url.toString();
}

export const canvasCheckRequestSchema = z.strictObject({
  op: z.literal('canvas-check'),
  id: canvasIdSchema,
  memberId: frameIdSchema,
});
