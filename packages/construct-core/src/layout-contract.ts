import { z } from 'zod';
import { canonicalJson, digestSchema, relativePathSchema, storyReferenceSchema } from './identity';
import { wireKey } from './wire';

export const FILE_BYTES = 1024 * 1024;
export const INDEX_BYTES = 5 * FILE_BYTES;
export const MUTATION_BYTES = 64 * 1024;
export const MAX_CANVASES = 128;
export const MAX_ENTRIES = 512;
export const MAX_VARIANTS = 128;
export const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;
export const variantGlobSchema = z.string().regex(/^\.\/drafts\/[A-Za-z0-9_-]+\/\*\.variant\.tsx$/);
const title = z.string().max(FILE_BYTES);
const variantPath = relativePathSchema.refine((p) => p.endsWith('.variant.tsx'));
export const memberKeySchema = z.union([
  z.tuple([z.literal('frame'), title, title]),
  z.tuple([
    z.literal('comparison'),
    title,
    storyReferenceSchema.shape.module,
    storyReferenceSchema.shape.exported,
    variantGlobSchema,
    z.union([z.literal('base'), variantPath]),
  ]),
]);
export const layoutKeySchema = z.union([z.tuple([z.literal('section'), title]), memberKeySchema]);
export type LayoutKey = z.infer<typeof layoutKeySchema>;
const coordinate = z.number().finite().min(-1000000).max(1000000);
export const positionSchema = z.strictObject({ key: layoutKeySchema, x: coordinate, y: coordinate });
export const layoutSchema = z
  .strictObject({
    version: z.literal(1),
    positions: z.array(positionSchema).max(4096),
  })
  .superRefine((layout, ctx) => {
    if (new Set(layout.positions.map((p) => canonicalJson(p.key))).size !== layout.positions.length)
      ctx.addIssue({ code: 'custom', message: 'Duplicate layout key' });
    if (utf8Bytes(`${JSON.stringify(layout, null, 2)}\n`) > FILE_BYTES)
      ctx.addIssue({ code: 'custom', message: 'Layout exceeds byte limit' });
  });
export type LayoutDocument = z.infer<typeof layoutSchema>;
export const layoutRevisionSchema = z.union([z.literal('missing'), digestSchema]);
export const diagnosticSchema = z.strictObject({
  path: relativePathSchema,
  message: z.string().max(4096),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
});
export const layoutReadSchema = z.union([
  z.strictObject({ state: z.literal('missing'), revision: z.literal('missing'), document: layoutSchema }),
  z.strictObject({ state: z.literal('valid'), revision: digestSchema, document: layoutSchema }),
  z.strictObject({
    state: z.literal('invalid'),
    revision: digestSchema,
    diagnostics: z.array(diagnosticSchema).max(64),
  }),
]);
export type LayoutRead = z.infer<typeof layoutReadSchema>;
const mutationBase = { canvasId: wireKey, semanticRevision: digestSchema };
export const layoutEditSchema = z.strictObject({
  type: z.literal('edit'),
  ...mutationBase,
  layoutRevision: layoutRevisionSchema,
  edits: z
    .array(
      z.union([
        positionSchema.extend({ type: z.literal('set-position') }),
        z.strictObject({ type: z.literal('remove-key'), key: layoutKeySchema }),
      ]),
    )
    .min(1)
    .max(4096),
});
export const layoutRepairSchema = z.strictObject({
  type: z.literal('repair'),
  ...mutationBase,
  rawLayoutSha256: digestSchema,
  confirmed: z.literal(true),
  document: layoutSchema,
});
export const layoutMutationSchema = z.union([layoutEditSchema, layoutRepairSchema]);
export type LayoutMutation = z.infer<typeof layoutMutationSchema>;
export function decodeLayoutMutation(value: unknown): LayoutMutation | undefined {
  try {
    if (utf8Bytes(canonicalJson(value)) > MUTATION_BYTES) return;
    const result = layoutMutationSchema.safeParse(value);
    if (!result.success) return;
    if (
      result.data.type === 'edit' &&
      new Set(result.data.edits.map((p) => canonicalJson(p.key))).size !== result.data.edits.length
    )
      return;
    return result.data;
  } catch {
    return;
  }
}
export function canonicalLayout(document: LayoutDocument): string {
  const normalized = layoutSchema.parse(document);
  const positions = [...normalized.positions].sort((a, b) => {
    const ka = canonicalJson(a.key),
      kb = canonicalJson(b.key);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return `${JSON.stringify({ version: 1, positions }, null, 2)}\n`;
}
