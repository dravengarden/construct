// Internal Host thumbnail request/response, never a capture URL or
// arbitrary renderer command. Source identity is required on every request.
import { z } from 'zod';
import { canvasAssignmentSchema } from './assignment';
import { runtimeReceiptSchema } from './canvas-bridge';
import { bootEnvironmentSchema, digestSchema } from './identity';
import { wireGeneration, wireKey, wireText } from './wire';

export const PREVIEW_POLICY_VERSION = 1;
export const PREVIEW_BYTES = 512 * 1024;
export const previewImageSchema = z.strictObject({
  mime: z.literal('image/png'),
  base64: z
    .string()
    .min(16)
    .max(Math.ceil(PREVIEW_BYTES / 3) * 4)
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
