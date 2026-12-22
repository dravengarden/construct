import { z } from 'zod';
import { canvasAssignmentSchema } from './assignment';
import { runtimeReceiptSchema } from './canvas-bridge';
import { bootEnvironmentSchema, frameTargetReferenceSchema, relativePathSchema } from './identity';
import { previewImageSchema } from './preview-contract';
import { frameIdentitySchema, httpsOriginSchema, localTestOriginSchema } from './registry-contract';
import { wireKey, wireText } from './wire';

export const verificationJobSchema = z.strictObject({
  jobId: wireKey,
  documentId: wireKey,
  url: z.string().max(16384),
  origin: z.union([httpsOriginSchema, localTestOriginSchema]),
  identity: frameIdentitySchema,
  assignment: canvasAssignmentSchema,
  boot: bootEnvironmentSchema,
  story: frameTargetReferenceSchema,
  variant: relativePathSchema.nullable(),
  renderer: z.literal('avalonia-wasm').optional(),
  overviewMode: z.literal('thumbnail').optional(),
  deadlineMs: z.number().int().min(500).max(30000),
  mode: z.enum(['check', 'preview']),
});
export type VerificationJob = z.infer<typeof verificationJobSchema>;
export const verificationResultSchema = z.union([
  z.strictObject({ jobId: wireKey, status: z.literal('pass'), receipt: runtimeReceiptSchema }),
  z.strictObject({
    jobId: wireKey,
    status: z.enum(['fail', 'unavailable']),
    error: z.strictObject({ tag: wireText, message: wireText }),
  }),
]);
export type VerificationResult = z.infer<typeof verificationResultSchema>;
export const previewVerificationResultSchema = z.union([
  z.strictObject({
    jobId: wireKey,
    status: z.literal('pass'),
    receipt: runtimeReceiptSchema,
    image: previewImageSchema,
  }),
  z.strictObject({
    jobId: wireKey,
    status: z.enum(['fail', 'unavailable']),
    error: z.strictObject({ tag: wireText, message: wireText }),
  }),
]);
