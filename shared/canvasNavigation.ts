import { z } from 'zod';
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
