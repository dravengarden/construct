// Delivered X1 contract (Columbus req-f5c8r2). Only the owner-side client
// has mutating operations. The service constructs the independent reader.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import {
  httpsOriginSchema,
  type RouteClaim,
  type RouteReceipt,
  type RouteRetire,
  routeClaimSchema,
  routeReceiptSchema,
  routeRetireSchema,
} from '../packages/construct-core/src/registry-contract';
import { hashData } from '../shared/canvasPaths';
import {
  type ConditionalRouteClient,
  incarnationPattern,
  ROUTE_TTL_MS,
  type RouteReader,
  routeOperationId,
  sameRoute,
} from './canvas-routes';

const EXIT_STATUS = {
  invalid_argument: 2,
  route_reserved: 2,
  route_conflict: 3,
  route_not_owned: 3,
  route_retired: 3,
  route_claimed: 3,
  route_absent: 4,
  registry_full: 1,
  io_error: 1,
} as const;
type HawkCode = keyof typeof EXIT_STATUS;
export class HawkRouteError extends Error {
  constructor(readonly code: HawkCode | 'transport' | 'invalid_response') {
    // Never include subprocess output, a foreign receipt or other registry
    // fields in diagnostics returned to the Host or CLI.
    super(`X1 route: ${code}`);
    this.name = 'HawkRouteError';
  }
}

export type HawkRouteOptions = { binary: string; config: string };
function checkedOptions(options: HawkRouteOptions): HawkRouteOptions {
  if (![options.binary, options.config].every((p) => path.isAbsolute(p) && p.length <= 4096 && !p.includes('\0')))
    throw new HawkRouteError('invalid_argument');
  return { ...options };
}

// This is a deployment opt-in, not an approval mechanism. The planner may
// configure it only after G-route. Neither an installed binary nor a config
// path alone enables dev. There is deliberately no default registry path.
export function configuredHawkRouteOptions(env: NodeJS.ProcessEnv): HawkRouteOptions | undefined {
  if (env.CONSTRUCT_G_ROUTE !== '1') return;
  return checkedOptions({
    binary: env.CONSTRUCT_HAWK_ROUTE_BIN ?? '/run/current-system/sw/bin/hawk',
    config: env.CONSTRUCT_HAWK_ROUTE_CONFIG ?? '',
  });
}

const hostPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.columbus\.stormbird\.xyz$/;
const receiptPattern = /^rr_[A-Z2-7]{26}$/;
function hostFor(origin: string) {
  if (!httpsOriginSchema.safeParse(origin).success) throw new HawkRouteError('invalid_argument');
  const host = new URL(origin).hostname;
  if (!hostPattern.test(host)) throw new HawkRouteError('invalid_argument');
  return host;
}
function ownerFor(uid: number) {
  return `construct:${uid}`;
}
export function hawkDevOrigin(uid: number, incarnation: string) {
  return `https://construct-dev-${hashData([uid, incarnation]).slice(7, 39)}.columbus.stormbird.xyz`;
}

const effectiveSchema = z.strictObject({
  serving: z.boolean(),
  reason: z.enum(['ok', 'expired', 'site_authoritative', 'absent']),
});
const errorSchema = z.strictObject({
  error: z.enum(Object.keys(EXIT_STATUS) as [HawkCode, ...HawkCode[]]),
  message: z.string(),
  owner: z.string().optional(),
  incarnation: z.string().optional(),
  port: z.number().int().positive().max(65535).optional(),
  effective: effectiveSchema.optional(),
});
const timeSchema = z.iso.datetime({ offset: true }).refine((value) => Number.isFinite(Date.parse(value)));
const recordFields = {
  host: z.string().regex(hostPattern),
  port: z.number().int().positive().max(65535),
  createdAt: timeSchema,
  owner: z.string().optional(),
  incarnation: z.string().regex(incarnationPattern).max(128).optional(),
  uid: z.number().int().nonnegative().optional(),
  receipt: z.string().regex(receiptPattern).optional(),
  expiresAt: timeSchema.optional(),
};
const recordSchema = z.strictObject(recordFields);
const viewSchema = z.strictObject({ ...recordFields, effective: effectiveSchema });
const releaseSchema = z.strictObject({ outcome: z.enum(['released', 'expired', 'displaced']) });
type RecordData = z.infer<typeof recordSchema>;

// Strictly decode an X1 claim; a legacy port route is not a claim.
function decodeReceipt(record: RecordData, origin: string): RouteReceipt | undefined {
  if (record.host !== hostFor(origin)) throw new HawkRouteError('invalid_response');
  if (record.incarnation === undefined && record.uid === undefined && record.receipt === undefined) return;
  if (
    record.uid === undefined ||
    !record.incarnation ||
    !record.receipt ||
    !record.owner ||
    !record.expiresAt ||
    Date.parse(record.expiresAt) <= Date.parse(record.createdAt)
  )
    throw new HawkRouteError('invalid_response');
  if (record.owner !== ownerFor(record.uid) || Date.parse(record.expiresAt) <= Date.now()) return;
  return {
    origin,
    endpoint: { host: '127.0.0.1', port: record.port },
    ownerUid: record.uid,
    incarnation: record.incarnation,
    operationId: routeOperationId(record.incarnation),
    routeId: record.receipt,
  };
}

// execFile never goes through a shell. Always pass a trusted absolute
// executable and explicit config, use no adopter cwd or environment, and
// bound both pipes and wall time. A bad exit/output never yields authority.
export const HAWK_ROUTE_TIMEOUT_MS = 2_000;
export const HAWK_ROUTE_OUTPUT_BYTES = 64 * 1024;
type Action = 'claim' | 'renew' | 'release' | 'show';
function invoke(options: HawkRouteOptions, action: Action, args: string[]): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      options.binary,
      ['route', '--config', options.config, '--json', action, ...args],
      {
        cwd: '/',
        env: {},
        encoding: 'buffer',
        shell: false,
        timeout: HAWK_ROUTE_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: HAWK_ROUTE_OUTPUT_BYTES,
      },
      (error, stdout, stderr) => {
        if (
          (error && (typeof error.code !== 'number' || error.killed || error.signal)) ||
          stdout.length > HAWK_ROUTE_OUTPUT_BYTES ||
          stderr.length > HAWK_ROUTE_OUTPUT_BYTES
        ) {
          reject(new HawkRouteError('transport'));
          return;
        }
        try {
          if (stderr.length) throw new HawkRouteError('invalid_response');
          const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(stdout));
          if (!error) {
            resolve(value);
            return;
          }
          const parsed = errorSchema.safeParse(value);
          if (!parsed.success || EXIT_STATUS[parsed.data.error] !== error.code)
            throw new HawkRouteError('invalid_response');
          if (parsed.data.effective?.serving) throw new HawkRouteError('invalid_response');
          throw new HawkRouteError(parsed.data.error);
        } catch (error) {
          reject(error instanceof HawkRouteError ? error : new HawkRouteError('invalid_response'));
        }
      },
    );
  });
}

export class HawkRouteReader implements RouteReader {
  private readonly options: HawkRouteOptions;
  constructor(options: HawkRouteOptions) {
    this.options = checkedOptions(options);
  }
  protected invoke(action: Action, args: string[]) {
    return invoke(this.options, action, args);
  }
  async read(origin: string) {
    const host = hostFor(origin);
    try {
      const value = viewSchema.safeParse(await this.invoke('show', [host]));
      if (
        !value.success ||
        value.data.host !== host ||
        value.data.effective.serving !== (value.data.effective.reason === 'ok')
      )
        throw new HawkRouteError('invalid_response');
      if (!value.data.effective.serving) return;
      return decodeReceipt(value.data, origin);
    } catch (error) {
      if (error instanceof HawkRouteError && error.code === 'route_absent') return;
      throw error;
    }
  }
}

function checkOwner(uid: number) {
  if (process.platform !== 'linux' || process.getuid?.() !== uid || process.geteuid?.() !== uid)
    throw new HawkRouteError('route_not_owned');
}
function checkClaim(claim: RouteClaim) {
  checkOwner(claim.ownerUid);
  if (
    claim.endpoint.host !== '127.0.0.1' ||
    !incarnationPattern.test(claim.incarnation) ||
    claim.operationId !== routeOperationId(claim.incarnation)
  )
    throw new HawkRouteError('invalid_argument');
}
function tupleArgs(retire: RouteRetire) {
  checkOwner(retire.ownerUid);
  if (!incarnationPattern.test(retire.incarnation) || !receiptPattern.test(retire.routeId))
    throw new HawkRouteError('invalid_argument');
  return [
    hostFor(retire.origin),
    '--owner',
    ownerFor(retire.ownerUid),
    '--incarnation',
    retire.incarnation,
    '--receipt',
    retire.routeId,
  ];
}
const TTL_ARGS = ['--ttl', `${ROUTE_TTL_MS}ms`];

export class HawkRouteClient extends HawkRouteReader implements ConditionalRouteClient {
  async create(input: RouteClaim) {
    const parsed = routeClaimSchema.safeParse(input);
    if (!parsed.success) throw new HawkRouteError('invalid_argument');
    const claim = parsed.data;
    checkClaim(claim);
    const value = recordSchema.safeParse(
      await this.invoke('claim', [
        hostFor(claim.origin),
        String(claim.endpoint.port),
        '--owner',
        ownerFor(claim.ownerUid),
        '--incarnation',
        claim.incarnation,
        ...TTL_ARGS,
      ]),
    );
    const receipt = value.success ? decodeReceipt(value.data, claim.origin) : undefined;
    if (!receipt || !sameRoute(receipt, { ...claim, routeId: receipt.routeId }))
      throw new HawkRouteError('invalid_response');
    return receipt;
  }
  async renew(input: RouteReceipt) {
    const parsed = routeReceiptSchema.safeParse(input);
    if (!parsed.success) throw new HawkRouteError('invalid_argument');
    checkClaim(parsed.data);
    const value = recordSchema.safeParse(await this.invoke('renew', [...tupleArgs(parsed.data), ...TTL_ARGS]));
    const receipt = value.success ? decodeReceipt(value.data, parsed.data.origin) : undefined;
    if (!receipt || !sameRoute(receipt, parsed.data)) throw new HawkRouteError('invalid_response');
    return receipt;
  }
  async remove(input: RouteRetire) {
    const parsed = routeRetireSchema.safeParse(input);
    if (!parsed.success) throw new HawkRouteError('invalid_argument');
    try {
      const result = releaseSchema.safeParse(await this.invoke('release', tupleArgs(parsed.data)));
      if (!result.success) throw new HawkRouteError('invalid_response');
      return true; // Includes the retained outcome of expiry/displacement.
    } catch (error) {
      if (error instanceof HawkRouteError && (error.code === 'route_not_owned' || error.code === 'route_absent'))
        return false;
      throw error;
    }
  }
}
