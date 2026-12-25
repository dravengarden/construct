// Internal Host thumbnail request/response, never a capture URL or
// arbitrary renderer command. Source identity is required on every request.
import { z } from 'zod';
import { canvasAssignmentSchema } from './assignment';
import { bootEnvironmentSchema, digestSchema } from './identity';
import { wireKey, wireText } from './wire';
export const renderRequestSchema = z.strictObject({
  memberId: wireKey,
  sourceRevision: digestSchema,
  assignment: canvasAssignmentSchema,
  boot: bootEnvironmentSchema,
  graphDigest: digestSchema,
  priority: z.enum(['visible', 'other']),
});
export const renderBatchSchema = z.array(renderRequestSchema).min(1).max(512);
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export const renderTierSchema = z.strictObject({
  tier: z.enum(['s', 'm', 'l']),
  sha256: digestSchema,
  width: z.number().int().positive().max(4096),
  height: z.number().int().positive().max(4096),
});
export type RenderTier = z.infer<typeof renderTierSchema>;
export const renderResultSchema = z.strictObject({
  memberId: wireKey,
  status: z.enum(['current', 'stale', 'pending', 'unavailable', 'superseded']),
  key: digestSchema,
  imageKey: digestSchema.optional(),
  tiers: z.array(renderTierSchema).max(3),
  message: wireText.optional(),
});
export type RenderResult = z.infer<typeof renderResultSchema>;
