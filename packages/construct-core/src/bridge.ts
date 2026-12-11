import { Cause, Context } from 'effect';
import { BridgeError, type FailureReport } from './wire';

export * from './wire';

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
