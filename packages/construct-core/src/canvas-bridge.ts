// P2 extends the closed v2 data contract without changing the v1 wire or
// the P1 base decoder. A capability is only advertised by a working endpoint.
import { z } from 'zod';
import { KEYBOARD_LAYOUTS } from '../../device-catalogue/src/index';
import { canvasAssignmentSchema } from './assignment';
import {
  assignmentIdentity,
  bootEnvironmentSchema,
  canonicalJson,
  digestSchema,
  effectiveAssignmentSchema,
} from './identity';
import { frameIdentitySchema } from './registry-contract';
import {
  appliedSchema,
  boundedJson,
  failureSchema,
  initSchema,
  type Json,
  requestSchema,
  wireCommand,
  wireEnvelope,
  wireGeneration,
  wireKey,
  wireName,
  wireReply,
  wireText,
} from './wire';

export const features = ['mountFrame', 'runtimeControls', 'keyboard', 'scrollSync'] as const;
export type CanvasFeature = (typeof features)[number];
const featureSchema = z
  .array(z.enum(features))
  .max(features.length)
  .refine((v) => new Set(v).size === v.length, 'Duplicate feature');
export const scalarSchema = z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()]);
export type Scalar = z.infer<typeof scalarSchema>;
const label = z.string().min(1).max(256);
const targetBase = { key: wireName, label, group: z.string().max(128).optional() };
const options = z
  .array(scalarSchema)
  .min(1)
  .max(64)
  .refine((v) => new Set(v.map((x) => JSON.stringify(x))).size === v.length, 'Duplicate option');
const range = {
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().finite().positive().optional(),
};
export const settingSchema = z.union([
  z.strictObject({ ...targetBase, type: z.literal('select'), options }),
  z.strictObject({ ...targetBase, type: z.literal('boolean') }),
  z
    .strictObject({ ...targetBase, type: z.literal('number'), ...range })
    .refine((v) => v.min === undefined || v.max === undefined || v.min <= v.max, 'Invalid range'),
  z.strictObject({ ...targetBase, type: z.literal('text') }),
]);
export const actionSchema = z.strictObject({ ...targetBase, enabled: z.boolean().optional() });
export type SettingTarget = z.infer<typeof settingSchema>;
export type ActionTarget = z.infer<typeof actionSchema>;
export function acceptsSetting(target: SettingTarget, value: unknown): value is Scalar {
  if (!scalarSchema.safeParse(value).success) return false;
  switch (target.type) {
    case 'boolean':
      return typeof value === 'boolean';
    case 'text':
      return typeof value === 'string';
    case 'select':
      return target.options.some((x) => Object.is(x, value) || x === value);
    case 'number': {
      if (
        typeof value !== 'number' ||
        (target.min !== undefined && value < target.min) ||
        (target.max !== undefined && value > target.max)
      )
        return false;
      if (target.step === undefined) return true;
      const n = (value - (target.min ?? 0)) / target.step;
      return Math.abs(n - Math.round(n)) < 1e-8;
    }
  }
}
export const runtimeControlsSchema = z
  .strictObject({
    settings: z.array(settingSchema).max(64),
    actions: z.array(actionSchema).max(64),
    appliedSettings: z.record(wireName, scalarSchema),
  })
  .superRefine((v, ctx) => {
    if (
      new Set(v.settings.map((s) => s.key)).size !== v.settings.length ||
      new Set(v.actions.map((a) => a.key)).size !== v.actions.length
    )
      ctx.addIssue({ code: 'custom', message: 'Duplicate runtime control key' });
    if (
      Object.keys(v.appliedSettings).length !== v.settings.length ||
      v.settings.some((s) => !Object.hasOwn(v.appliedSettings, s.key) || !acceptsSetting(s, v.appliedSettings[s.key]))
    )
      ctx.addIssue({ code: 'custom', message: 'Invalid applied setting values' });
  });
export type RuntimeControls = z.infer<typeof runtimeControlsSchema>;
export const argTargetSchema = z
  .strictObject({
    name: label,
    control: z.enum(['select', 'radio', 'boolean', 'number', 'range', 'text', 'color', 'object']).nullable(),
    options: options.optional(),
    ...range,
    description: wireText.optional(),
  })
  .refine(
    (v) =>
      (v.min === undefined || v.max === undefined || v.min <= v.max) &&
      (v.options === undefined || v.control === 'select' || v.control === 'radio') &&
      ((v.min === undefined && v.max === undefined && v.step === undefined) ||
        v.control === 'number' ||
        v.control === 'range'),
    'Invalid arg control descriptor',
  );
const argTargetsSchema = z.record(wireName, argTargetSchema).refine((v) => Object.keys(v).length <= 128);
export type ArgTarget = z.infer<typeof argTargetSchema>;
export function acceptsArg(target: ArgTarget, value: unknown): value is Json {
  if (!boundedJson(value)) return false;
  const base = { key: 'arg', label: target.name };
  switch (target.control) {
    case 'select':
    case 'radio':
      return !!target.options && acceptsSetting({ ...base, type: 'select', options: target.options }, value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
    case 'range':
      return acceptsSetting({ ...base, type: 'number', min: target.min, max: target.max, step: target.step }, value);
    case 'text':
    case 'color':
      return typeof value === 'string' && value.length <= 4096;
    case 'object':
      return value === null || typeof value === 'object';
    default:
      return false;
  }
}
const keyboardLayout = z.enum(KEYBOARD_LAYOUTS);
const px = z.number().finite().nonnegative();
const viewport = z.strictObject({ width: z.number().finite().positive(), height: z.number().finite().positive() });
export const keyboardStateSchema = z
  .strictObject({
    layout: keyboardLayout,
    height: px,
    overlap: px,
    viewport,
  })
  .refine(
    (v) =>
      v.overlap <= v.viewport.height &&
      (v.layout !== 'none' || v.height === 0) &&
      (v.layout !== 'ipad-floating' || (v.height === 0 && v.overlap === 0)),
  );
const focus = z.strictObject({ editable: z.boolean() });
const fraction = z.number().finite().min(0).max(1);
export const scrollPositionSchema = z.strictObject({ surface: wireName, x: fraction, y: fraction });
export const canvasAppliedSchema = appliedSchema
  .extend({
    argTargets: argTargetsSchema,
    runtime: runtimeControlsSchema,
    focus,
    keyboard: keyboardStateSchema,
    scroll: scrollPositionSchema.optional(),
  })
  .superRefine((value, ctx) => {
    for (const [key, target] of Object.entries(value.argTargets)) {
      if (target.control !== null && (!Object.hasOwn(value.args, key) || !acceptsArg(target, value.args[key])))
        ctx.addIssue({ code: 'custom', message: 'Incompatible applied arg control', path: ['argTargets', key] });
    }
  });
export type CanvasApplied = z.infer<typeof canvasAppliedSchema>;
export const canvasRequestSchema = z.union([
  requestSchema,
  z.strictObject({ ...wireCommand, type: z.literal('mountFrame'), assignment: canvasAssignmentSchema }),
  z.strictObject({ ...wireCommand, type: z.literal('setSetting'), key: wireName, value: scalarSchema }),
  z.strictObject({ ...wireCommand, type: z.literal('invokeAction'), action: wireName }),
  z.strictObject({
    ...wireCommand,
    type: z.literal('setKeyboard'),
    layout: keyboardLayout,
    heightOverride: px.max(1000000).nullable(),
  }),
  z.strictObject({ ...wireCommand, type: z.literal('setScroll'), ...scrollPositionSchema.shape }),
]);
export type CanvasRequest = z.infer<typeof canvasRequestSchema>;
const report = { ...wireEnvelope, generation: wireGeneration, seq: wireGeneration };
export const canvasEventSchema = z.union([
  z.strictObject({ ...wireEnvelope, type: z.literal('hello'), identity: frameIdentitySchema, features: featureSchema }),
  z.strictObject({ ...wireEnvelope, generation: wireGeneration, type: z.literal('mounting') }),
  z.strictObject({ ...wireEnvelope, generation: wireGeneration, type: z.literal('ready'), state: canvasAppliedSchema }),
  z.strictObject({
    ...wireEnvelope,
    generation: wireGeneration,
    type: z.literal('render-error'),
    error: failureSchema,
  }),
  z.strictObject({
    ...wireReply,
    generation: wireGeneration,
    type: z.literal('applied'),
    appliedGeneration: wireGeneration,
    state: canvasAppliedSchema,
  }),
  z.strictObject({
    ...wireReply,
    generation: wireGeneration,
    type: z.literal('remount-required'),
    assignment: canvasAssignmentSchema,
  }),
  z.strictObject({ ...wireReply, generation: wireGeneration, type: z.literal('disposed'), scope: z.literal('frame') }),
  z.strictObject({ ...wireReply, type: z.literal('disposed'), scope: z.literal('document') }),
  z.strictObject({
    ...wireReply,
    generation: wireGeneration.optional(),
    type: z.literal('error'),
    error: failureSchema,
  }),
  z.strictObject({ ...report, type: z.literal('runtimeState'), state: canvasAppliedSchema }),
  z.strictObject({ ...report, type: z.literal('focus'), editable: z.boolean() }),
  z.strictObject({ ...report, type: z.literal('outsidePress') }),
  z.strictObject({ ...report, type: z.literal('scroll'), ...scrollPositionSchema.shape, cause: z.literal('user') }),
  z.strictObject({
    ...report,
    type: z.literal('scroll'),
    ...scrollPositionSchema.shape,
    cause: z.literal('applied'),
    requestId: wireKey,
  }),
]);
export type CanvasEvent = z.infer<typeof canvasEventSchema>;
function decode<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  try {
    if (!boundedJson(value)) return;
    const raw = canonicalJson(value);
    const result = schema.safeParse(value);
    return result.success && canonicalJson(result.data) === raw ? result.data : undefined;
  } catch {
    return;
  }
}
export const decodeCanvasInit = (value: unknown) =>
  decode(initSchema.extend({ assignment: canvasAssignmentSchema }), value);
export const decodeCanvasRequest = (value: unknown) => decode(canvasRequestSchema, value);
export const decodeCanvasEvent = (value: unknown) => decode(canvasEventSchema, value);

// A data receipt is never proof on its own: the verifier must construct
// it only from a matching document's ready/idle and awaited document ACK.
export const runtimeReceiptSchema = z.strictObject({
  identity: frameIdentitySchema,
  documentId: wireKey,
  generation: wireGeneration,
  assignment: effectiveAssignmentSchema,
  boot: bootEnvironmentSchema,
  digest: digestSchema,
  completed: z.literal('document-disposed'),
});
export type RuntimeReceipt = z.infer<typeof runtimeReceiptSchema>;
export async function verifiedReceiptIdentity(value: unknown): Promise<RuntimeReceipt | undefined> {
  try {
    const r = runtimeReceiptSchema.parse(value);
    const computed = await assignmentIdentity(r.assignment, r.boot);
    return computed.digest === r.digest && computed.bootId === r.identity.bootId ? r : undefined;
  } catch {
    return;
  }
}
export const memberCheckSchema = z.union([
  z.strictObject({
    memberId: wireKey,
    static: z.literal('pass'),
    runtime: z.literal('pass'),
    receipt: runtimeReceiptSchema,
  }),
  z.strictObject({
    memberId: wireKey,
    static: z.enum(['pass', 'fail']),
    runtime: z.enum(['not_run', 'unavailable', 'fail']),
    diagnostics: z.array(wireText).max(64),
  }),
]);
export type MemberCheck = z.infer<typeof memberCheckSchema>;
