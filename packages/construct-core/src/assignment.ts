// P2 requested group overlays are distinct from the authored/P1 complete
// selection. They are hashed in the requested admission, then resolved
// against actual loader slots before any resource acquisition.
import { z } from 'zod';
import { assignmentSchema, slotSelectionSchema } from './wire';

export const canvasAssignmentSchema = assignmentSchema.extend({
  selectionOverrides: z
    .array(slotSelectionSchema)
    .min(1)
    .max(64)
    .refine((value) => new Set(value.map((item) => item.slot)).size === value.length, 'Duplicate group override slot')
    .optional(),
});
export type CanvasMountAssignment = z.infer<typeof canvasAssignmentSchema>;
