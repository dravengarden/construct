// Data-only normalization shared by the service, renderer and Host.
import { z } from 'zod';
import { type DeviceId, frameGeometry, isDeviceId, ORIENTATIONS, SHELLS } from '../../device-catalogue/src/index';
import { EPOCH } from './render-constants';
import { type AppliedState, boundedJson, slotSelectionSchema, wireRecord } from './wire';

export const digestSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/);
export const relativePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine(
    (path) =>
      !path.includes('\0') &&
      !path.includes('\\') &&
      path.split('/').every((part) => part && part !== '.' && part !== '..'),
    'Expected canonical worktree-relative path',
  );
export const storyReferenceSchema = z.strictObject({
  module: relativePathSchema.refine((p) => /\.stories\.[cm]?[jt]sx?$/.test(p)),
  exported: z
    .string()
    .regex(/^[$_\p{ID_Start}](?:[$\p{ID_Continue}]|\u200C|\u200D)*$/u)
    .max(128),
});
export type StoryReference = z.infer<typeof storyReferenceSchema>;
export const avaloniaTargetReferenceSchema = z.strictObject({
  module: relativePathSchema.refine((p) => p.endsWith('.canvas.cs')),
  exported: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
});
export type AvaloniaTargetReference = z.infer<typeof avaloniaTargetReferenceSchema>;
export const frameTargetReferenceSchema = z.union([storyReferenceSchema, avaloniaTargetReferenceSchema]);
export type FrameTargetReference = z.infer<typeof frameTargetReferenceSchema>;
const selections = z
  .array(slotSelectionSchema)
  .max(64)
  .refine((s) => new Set(s.map((v) => v.slot)).size === s.length, 'Duplicate Fixture slot');
export const effectiveAssignmentSchema = z.strictObject({
  story: frameTargetReferenceSchema,
  variant: relativePathSchema.nullable(),
  args: wireRecord,
  globals: wireRecord,
  selection: selections,
  playMode: z.enum(['auto', 'controlled']),
});
export type EffectiveAssignment = z.infer<typeof effectiveAssignmentSchema>;
export const viewportSchema = z.strictObject({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  dpr: z.number().finite().positive(),
});
export const bootEnvironmentSchema = z.strictObject({
  device: z.custom<DeviceId>(isDeviceId),
  orientation: z.enum(ORIENTATIONS),
  shell: z.enum(SHELLS),
  viewport: viewportSchema,
  locale: z.string().min(1).max(128),
  timeZone: z.string().min(1).max(128),
  theme: z.enum(['light', 'dark']),
  mode: z.enum(['canvas', 'capture']),
  epoch: z.number().finite().min(-8640000000000000).max(8640000000000000).default(EPOCH),
  animations: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
    .max(64)
    .default([]),
});
export type BootEnvironment = z.infer<typeof bootEnvironmentSchema>;
export function normalizeBoot(value: unknown): BootEnvironment {
  canonicalJson(value);
  const v = bootEnvironmentSchema.parse(value);
  const locale = Intl.getCanonicalLocales(v.locale)[0];
  if (!locale || !Intl.DateTimeFormat.supportedLocalesOf([locale]).length) throw new Error('Unsupported locale');
  // Intl implementations can disagree on primary IANA alias names. Validate
  // on each endpoint but keep the requested name in the digest, except UTC.
  new Intl.DateTimeFormat(locale, { timeZone: v.timeZone });
  const timeZone = /^(?:UTC|GMT|Etc\/(?:UTC|GMT))$/i.test(v.timeZone) ? 'UTC' : v.timeZone;
  const expected = frameGeometry(v.device, v.orientation, v.shell, v.viewport.dpr).viewport;
  if (v.viewport.width !== expected.width || v.viewport.height !== expected.height)
    throw new Error('Boot viewport differs from catalogue geometry');
  return { ...v, locale, timeZone, animations: [...new Set(v.animations)].sort() };
}
export function normalizeAssignment(value: unknown): EffectiveAssignment {
  if (!boundedJson(value)) throw new Error('Assignment exceeds JSON bounds');
  const parsed = effectiveAssignmentSchema.parse(value);
  if (canonicalJson(value) !== canonicalJson(parsed)) throw new Error('Assignment is not closed JSON');
  return parsed;
}
export function appliedAssignment(
  story: FrameTargetReference,
  variant: string | null,
  playMode: EffectiveAssignment['playMode'],
  state: AppliedState,
) {
  return normalizeAssignment({
    story,
    variant,
    playMode,
    args: state.args,
    globals: state.globals,
    selection: state.selection,
  });
}

// No locale-sensitive sort, implicit omission of undefined, NaN coercion or
// Date/toJSON calls. Arrays retain their meaningful composition order.
export function canonicalJson(value: unknown): string {
  const stack = new Set<object>();
  function encode(v: unknown, depth: number): string {
    if (depth > 32) throw new Error('JSON depth exceeds limit');
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v)) return JSON.stringify(v);
    if (typeof v !== 'object' || !v || stack.has(v)) throw new Error('Expected finite acyclic JSON');
    stack.add(v);
    try {
      if (Array.isArray(v)) {
        if (Object.keys(v).length !== v.length || Object.getOwnPropertySymbols(v).length)
          throw new Error('Expected dense JSON array');
        for (let i = 0; i < v.length; i++) {
          const d = Object.getOwnPropertyDescriptor(v, String(i));
          if (!d?.enumerable || !('value' in d)) throw new Error('Expected dense JSON data array');
        }
        return `[${v.map((x) => encode(x, depth + 1)).join(',')}]`;
      }
      const proto = Object.getPrototypeOf(v);
      if (proto !== null && Object.getPrototypeOf(proto) !== null) throw new Error('Expected JSON object');
      const descriptors = Object.getOwnPropertyDescriptors(v);
      if (Object.getOwnPropertySymbols(v).length) throw new Error('Unexpected symbol');
      const keys = Object.keys(descriptors).sort();
      return `{${keys
        .map((key) => {
          const d = descriptors[key]!;
          if (!d.enumerable || !('value' in d)) throw new Error('Expected JSON data property');
          return `${JSON.stringify(key)}:${encode(d.value, depth + 1)}`;
        })
        .join(',')}}`;
    } finally {
      stack.delete(v);
    }
  }
  return encode(value, 0);
}
export async function sha256(bytes: string | Uint8Array): Promise<string> {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : new Uint8Array(bytes);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return `sha256:${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
export async function assignmentIdentity(assignment: unknown, boot: unknown) {
  const normalized = { assignment: normalizeAssignment(assignment), boot: normalizeBoot(boot) };
  return {
    ...normalized,
    digest: await sha256(canonicalJson(normalized)),
    bootId: await sha256(canonicalJson(normalized.boot)),
  };
}
