// Internal Host thumbnail request/response, never a capture URL or
// arbitrary renderer command. Source identity is required on every request.
import { z } from 'zod';
import { canvasAssignmentSchema } from './assignment';
import { AVALONIA_PREVIEW_BYTES, AVALONIA_PREVIEW_POLICY_VERSION } from './avalonia';
import { runtimeReceiptSchema } from './canvas-bridge';
import { bootEnvironmentSchema, digestSchema } from './identity';
import { wireGeneration, wireKey, wireText } from './wire';

export const PREVIEW_POLICY_VERSION = 1;
export const THUMBNAIL_OVERVIEW_POLICY_VERSION = AVALONIA_PREVIEW_POLICY_VERSION;
export const PREVIEW_BYTES = 512 * 1024;
export const THUMBNAIL_OVERVIEW_PREVIEW_BYTES = AVALONIA_PREVIEW_BYTES;

export function previewPolicyVersion(overviewMode?: 'live' | 'thumbnail') {
  return overviewMode === 'thumbnail' ? THUMBNAIL_OVERVIEW_POLICY_VERSION : PREVIEW_POLICY_VERSION;
}
export function previewMaxBytes(overviewMode?: 'live' | 'thumbnail') {
  return overviewMode === 'thumbnail' ? THUMBNAIL_OVERVIEW_PREVIEW_BYTES : PREVIEW_BYTES;
}

export const previewImageSchema = z.strictObject({
  mime: z.literal('image/png'),
  base64: z
    .string()
    .min(16)
    .max(Math.ceil(THUMBNAIL_OVERVIEW_PREVIEW_BYTES / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
export type PreviewImage = z.infer<typeof previewImageSchema>;
export const previewRequestSchema = z.strictObject({
  memberId: wireKey,
  sessionId: wireKey.nullable(),
  sourceRevision: digestSchema,
  graphId: wireKey,
  graphRevision: wireGeneration,
  assignment: canvasAssignmentSchema,
  boot: bootEnvironmentSchema,
});
export type PreviewRequest = z.infer<typeof previewRequestSchema>;
export const previewResultSchema = z.union([
  z.strictObject({
    status: z.enum(['current', 'stale']),
    key: digestSchema,
    image: previewImageSchema,
    receipt: runtimeReceiptSchema,
    message: wireText.optional(),
  }),
  z.strictObject({ status: z.literal('unavailable'), message: wireText }),
]);
export type PreviewResult = z.infer<typeof previewResultSchema>;
