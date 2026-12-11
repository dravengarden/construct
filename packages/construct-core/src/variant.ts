import { z } from 'zod';
import type { StoryRef } from './canvas';
import { canonicalJson } from './identity';
import { boundedJson, type Json, slotSelectionSchema, wireName, wireRecord } from './wire';

const modulePath = z
  .string()
  .min(1)
  .max(1024)
  .refine((s) => !s.includes('\0'));
export const moduleOverrideSchema = z.strictObject({ from: modulePath, to: modulePath });
export const variantOptionsSchema = z
  .strictObject({
    args: wireRecord.optional(),
    fixture: wireName.optional(),
    selection: z.array(slotSelectionSchema).max(64).optional(),
    modules: z.array(moduleOverrideSchema).max(128).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.fixture !== undefined && v.selection !== undefined)
      ctx.addIssue({ code: 'custom', message: 'Choose fixture or selection, not both' });
    if (!Object.keys(v.args ?? {}).length && !v.fixture && !v.selection?.length && !v.modules?.length)
      ctx.addIssue({ code: 'custom', message: 'Variant must declare a nonempty change' });
    for (const key of ['from', 'to'] as const) {
      const values = (v.modules ?? []).map((m) => m[key]);
      if (new Set(values).size !== values.length) ctx.addIssue({ code: 'custom', message: `Duplicate module ${key}` });
    }
    const slots = (v.selection ?? []).map((s) => s.slot);
    if (new Set(slots).size !== slots.length) ctx.addIssue({ code: 'custom', message: 'Duplicate Fixture slot' });
  });
export type VariantOptionsData = z.infer<typeof variantOptionsSchema>;
type VariantStory = StoryRef & { readonly _tag: 'Story'; readonly composed: { readonly args: object } };
type JsonArg<A> = A extends Json
  ? A
  : A extends readonly (infer T)[]
    ? readonly JsonArg<T>[]
    : A extends object
      ? { [K in keyof A]: JsonArg<A[K]> }
      : never;
type StoryArgs<S extends VariantStory> = S['composed']['args'];
type Options<S extends VariantStory> = {
  readonly args?: { readonly [K in keyof StoryArgs<S>]?: JsonArg<StoryArgs<S>[K]> };
  readonly modules?: readonly z.infer<typeof moduleOverrideSchema>[];
} & (
  | { readonly fixture?: string; readonly selection?: never }
  | { readonly fixture?: never; readonly selection: readonly z.infer<typeof slotSelectionSchema>[] }
);

// The actual CSF factory supplies the contextual arg type. The descriptor
// carries only literal input metadata; it is never a second Story factory.
export function defineVariant<S extends VariantStory>(story: S, options: Options<NoInfer<S>>) {
  if (!boundedJson(options)) throw new Error('Variant options must be bounded JSON');
  const parsed = variantOptionsSchema.parse(options);
  if (canonicalJson(options) !== canonicalJson(parsed)) throw new Error('Expected closed JSON Variant options');
  return { kind: 'variant' as const, story, options: parsed };
}
