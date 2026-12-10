import { Cause, Context } from 'effect';
import { z } from 'zod';

export const BRIDGE_PROTOCOL = 2 as const;
export const MAX_MESSAGE_BYTES = 64 * 1024;
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonRecord = Record<string, Json>;
const key = z.string().regex(/^[A-Za-z0-9_.:/-]{1,128}$/);
const name = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const text = z.string().max(4096);
const generation = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const json: z.ZodType<Json> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number().finite(),
    text,
    z.array(json).max(1024),
    z.record(z.string().max(128), json),
  ]),
);
const jsonRecord = z.record(z.string().max(128), json);
const selection = z.strictObject({
  slot: name,
  fixture: name,
  variant: z.strictObject({ kind: z.enum(['latency', 'failure']), name }).optional(),
});
export const assignmentSchema = z.strictObject({
  story: key,
  args: jsonRecord.optional(),
  globals: jsonRecord.optional(),
  fixture: name.optional(),
  selection: z.array(selection).max(64).optional(),
  playMode: z.enum(['auto', 'controlled']),
});
export type MountAssignment = z.infer<typeof assignmentSchema>;
const envelope = { protocol: z.literal(BRIDGE_PROTOCOL), documentId: key };
const command = { ...envelope, requestId: key, generation };
export const initSchema = z.strictObject({
  ...envelope,
  type: z.literal('construct-init'),
  assignment: assignmentSchema,
});
export type BridgeInit = z.infer<typeof initSchema>;
export const requestSchema = z.union([
  z.strictObject({ ...command, type: z.literal('updateArgs'), args: jsonRecord }),
  z.strictObject({ ...command, type: z.literal('setFixture'), slot: name, name }),
  z.strictObject({ ...command, type: z.literal('setLatency'), slot: name, name: name.nullable() }),
  z.strictObject({ ...command, type: z.literal('injectFailure'), slot: name, name: name.nullable() }),
  z.strictObject({ ...command, type: z.enum(['runScript', 'stepScript', 'resetScript', 'awaitIdle', 'freeze']) }),
  z.strictObject({ ...command, type: z.literal('dispose'), scope: z.literal('frame') }),
  z.strictObject({ ...envelope, requestId: key, type: z.literal('dispose'), scope: z.literal('document') }),
]);
export type BridgeRequest = z.infer<typeof requestSchema>;
const failureReason = z.strictObject({
  kind: z.enum(['Fail', 'Die', 'Interrupt']),
  tag: text.optional(),
  message: text.optional(),
  service: text.optional(),
});
export const failureSchema = z.strictObject({
  tag: text,
  message: text,
  service: text.optional(),
  busy: z.array(text).max(128).optional(),
  cause: z.array(failureReason).max(32).optional(),
});
export type FailureReport = z.infer<typeof failureSchema>;
const clock = z.strictObject({
  date: z.number().finite(),
  performance: z.number().finite(),
  steps: z.number().int().nonnegative(),
});
const descriptor = z.strictObject({
  slot: name,
  choices: z.array(z.strictObject({ name, latency: z.array(name).max(64), failures: z.array(name).max(64) })).max(64),
});
export const appliedSchema = z.strictObject({
  story: key,
  args: jsonRecord,
  globals: jsonRecord,
  selection: z.array(selection).max(64),
  fixtures: z.array(descriptor).max(64),
  script: z
    .strictObject({
      cursor: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      busy: z.boolean(),
      error: text.optional(),
    })
    .nullable(),
  clock,
});
export type AppliedState = z.infer<typeof appliedSchema>;
const reply = { ...envelope, requestId: key };
export const eventSchema = z.union([
  z.strictObject({ ...envelope, type: z.literal('hello') }),
  z.strictObject({ ...envelope, generation, type: z.literal('mounting') }),
  z.strictObject({ ...envelope, generation, type: z.literal('ready'), state: appliedSchema }),
  z.strictObject({ ...envelope, generation, type: z.literal('render-error'), error: failureSchema }),
  z.strictObject({
    ...reply,
    generation,
    type: z.literal('applied'),
    appliedGeneration: generation,
    state: appliedSchema,
  }),
  z.strictObject({ ...reply, generation, type: z.literal('remount-required'), assignment: assignmentSchema }),
  z.strictObject({ ...reply, generation, type: z.literal('disposed'), scope: z.literal('frame') }),
  z.strictObject({ ...reply, type: z.literal('disposed'), scope: z.literal('document') }),
  z.strictObject({ ...reply, generation: generation.optional(), type: z.literal('error'), error: failureSchema }),
]);
export type BridgeEvent = z.infer<typeof eventSchema>;

// Reject cycles, non-finite numbers, excessive nesting/size and non-JSON
// values before any recursive schema traversal. No executable payloads.
export function boundedJson(value: unknown): value is Json {
  const seen = new Set<object>();
  let nodes = 0;
  const visit = (v: unknown, depth: number): boolean => {
    if (++nodes > 8192 || depth > 16) return false;
    if (v === null || typeof v === 'boolean') return true;
    if (typeof v === 'string') return v.length <= 4096;
    if (typeof v === 'number') return Number.isFinite(v);
    if (typeof v !== 'object' || seen.has(v)) return false;
    seen.add(v);
    try {
      if (Array.isArray(v)) return v.length <= 1024 && v.every((x) => visit(x, depth + 1));
      const proto = Object.getPrototypeOf(v);
      // A plain object can come from another document realm via the local
      // adapter API. Reject class instances, but not its Object.prototype.
      if (proto !== null && Object.getPrototypeOf(proto) !== null) return false;
      const entries = Object.entries(v);
      return entries.length <= 128 && entries.every(([k, x]) => k.length <= 128 && visit(x, depth + 1));
    } finally {
      seen.delete(v);
    }
  };
  return visit(value, 0) && new TextEncoder().encode(JSON.stringify(value)).length <= MAX_MESSAGE_BYTES;
}
export function decodeInit(value: unknown): BridgeInit | undefined {
  if (!boundedJson(value)) return;
  const result = initSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
export function decodeRequest(value: unknown): BridgeRequest | undefined {
  if (!boundedJson(value)) return;
  const result = requestSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
export function decodeEvent(value: unknown): BridgeEvent | undefined {
  if (!boundedJson(value)) return;
  const result = eventSchema.safeParse(value);
  return result.success ? result.data : undefined;
}
export function record(value: unknown): JsonRecord {
  if (!boundedJson(value) || value === null || typeof value !== 'object' || Array.isArray(value))
    throw new BridgeError('InvalidInput', 'Expected bounded JSON object');
  return value;
}
export class BridgeError extends Error {
  constructor(
    readonly tag: string,
    message: string,
  ) {
    super(message);
  }
}
export class RenderCause extends Error {
  constructor(readonly cause: Cause.Cause<unknown>) {
    super('Effect render failure');
  }
}
function summary(error: unknown): Omit<FailureReport, 'cause'> {
  if (Context.isServiceNotFoundError(error))
    return { tag: 'MissingService', message: `Missing service: ${error.key}`, service: error.key.slice(0, 256) };
  if (error instanceof BridgeError) return { tag: error.tag.slice(0, 128), message: error.message.slice(0, 1024) };
  const tag = typeof error === 'object' && error !== null ? Reflect.get(error, '_tag') : undefined;
  const service = typeof error === 'object' && error !== null ? Reflect.get(error, 'service') : undefined;
  const busy = typeof error === 'object' && error !== null ? Reflect.get(error, 'busy') : undefined;
  return {
    tag: typeof tag === 'string' ? tag.slice(0, 128) : 'RenderError',
    message: (error instanceof Error ? error.message : typeof error === 'string' ? error : 'Effect failure').slice(
      0,
      1024,
    ),
    ...(typeof service === 'string' ? { service: service.slice(0, 256) } : {}),
    ...(Array.isArray(busy)
      ? {
          busy: busy
            .filter((x): x is string => typeof x === 'string')
            .slice(0, 32)
            .map((x) => x.slice(0, 256)),
        }
      : {}),
  };
}
export function describeFailure(error: unknown): FailureReport {
  const cause = error instanceof RenderCause ? error.cause : Cause.isCause(error) ? error : undefined;
  if (!cause) return summary(error);
  const reasons = cause.reasons
    .slice(0, 16)
    .map((reason) => {
      if (Cause.isFailReason(reason)) return { kind: 'Fail' as const, ...summary(reason.error) };
      if (Cause.isDieReason(reason)) return { kind: 'Die' as const, ...summary(reason.defect) };
      return { kind: 'Interrupt' as const };
    })
    .map(({ kind, ...rest }) => {
      // The protocol carries structured reason metadata, not arbitrary errors.
      const { tag, message, service } = rest as { tag?: string; message?: string; service?: string };
      return { kind, ...(tag ? { tag } : {}), ...(message ? { message } : {}), ...(service ? { service } : {}) };
    });
  const first = reasons.find((r) => r.tag === 'MissingService') ?? reasons.find((r) => r.tag);
  return {
    tag: first?.tag ?? 'Interrupted',
    message: first?.message ?? 'Evaluation interrupted',
    ...(first?.service ? { service: first.service } : {}),
    cause: reasons,
  };
}
