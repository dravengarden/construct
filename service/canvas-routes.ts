// X1 interface. Construct receives independently verified route receipts;
// the service never creates/renews/deletes claims.
import { canonicalJson } from '../packages/construct-core/src/identity';
import {
  localRouteClaimSchema,
  localRouteReceiptSchema,
  type RouteClaim,
  type RouteReceipt,
  type RouteRetire,
  routeClaimSchema,
  routeReceiptSchema,
  routeRetireSchema,
} from '../packages/construct-core/src/registry-contract';

export interface RouteReader {
  read(origin: string): Promise<RouteReceipt | undefined>;
}
export interface ConditionalRouteClient extends RouteReader {
  create(claim: RouteClaim): Promise<RouteReceipt>;
  renew(receipt: RouteReceipt): Promise<RouteReceipt>;
  remove(retire: RouteRetire): Promise<boolean>;
}
export const disabledRoutes: RouteReader = {
  async read() {
    return undefined;
  },
};
export function sameRoute(a: RouteReceipt | undefined, b: RouteReceipt) {
  return a !== undefined && canonicalJson(a) === canonicalJson(b);
}

// A route has one create identity per incarnation. The external receipt
// binds its port; renewal changes only expiry. The short route TTL is
// independent of the service's 20s monotonic lease and 5s heartbeat.
export const ROUTE_TTL_MS = 30_000;
export const ROUTE_RETIRE_MS = 7 * 24 * 60 * 60 * 1000;
export const incarnationPattern = /^([0-9]+)-[A-Za-z0-9._:-]{8,96}$/;
export function newRouteIncarnation() {
  return `${Date.now()}-${crypto.randomUUID()}`;
}
export function routeOperationId(incarnation: string) {
  return incarnation;
}
export function routeRetire(receipt: RouteReceipt): RouteRetire {
  const { origin, ownerUid, incarnation, routeId } = receipt;
  return { origin, ownerUid, incarnation, routeId };
}
function binding(claim: RouteClaim) {
  return canonicalJson([claim.ownerUid, claim.incarnation, claim.origin, claim.endpoint, claim.operationId]);
}
function ownerInc(claim: { ownerUid: number; incarnation: string }) {
  return canonicalJson([claim.ownerUid, claim.incarnation]);
}

// Explicitly injected local integration double. Not selected by production
// configuration and not an authorization or route activation tool.
export class ConditionalRouteFake implements ConditionalRouteClient {
  private readonly authority = new Map<string, string>();
  private readonly retired = new Map<string, number>();
  private readonly routes = new Map<string, { receipt: RouteReceipt; expiresAt: number }>();
  private readonly deletions = new Map<string, number>();
  constructor(
    readonly localTest = false,
    private readonly now = Date.now,
  ) {}
  private fresh(claim: RouteClaim) {
    const start = Number(incarnationPattern.exec(claim.incarnation)?.[1]);
    if (!Number.isSafeInteger(start) || start > this.now()) throw new Error('Invalid or future incarnation');
    if (start < this.now() - ROUTE_RETIRE_MS) throw new Error('Retired incarnation age');
    if (claim.operationId !== routeOperationId(claim.incarnation)) throw new Error('Conflicting create identity');
  }
  private retireClaim(receipt: RouteReceipt, at: number) {
    this.routes.delete(receipt.origin);
    this.authority.delete(ownerInc(receipt));
    this.retired.set(ownerInc(receipt), at + ROUTE_RETIRE_MS);
    this.deletions.set(canonicalJson(routeRetire(receipt)), at + ROUTE_RETIRE_MS);
  }
  private prune() {
    const now = this.now();
    for (const { receipt, expiresAt } of this.routes.values())
      if (expiresAt <= now) this.retireClaim(receipt, expiresAt);
    for (const ledger of [this.retired, this.deletions])
      for (const [key, until] of ledger) if (now > until) ledger.delete(key);
  }
  authorize(claim: RouteClaim) {
    const checked = (this.localTest ? localRouteClaimSchema : routeClaimSchema).parse(claim);
    this.prune();
    this.fresh(checked);
    const key = ownerInc(checked);
    if (this.retired.has(key)) throw new Error('Retired route authority');
    const prior = this.authority.get(key);
    if (prior && prior !== binding(checked)) throw new Error('Conflicting route authority');
    this.authority.set(key, binding(checked));
  }
  retire(ownerUid: number, incarnation: string) {
    this.prune();
    const key = ownerInc({ ownerUid, incarnation });
    this.authority.delete(key);
    this.retired.set(key, this.now() + ROUTE_RETIRE_MS);
    // Test-only authority revocation models displacement in X1.
    for (const { receipt } of this.routes.values())
      if (ownerInc(receipt) === key) this.retireClaim(receipt, this.now());
  }
  async create(claim: RouteClaim) {
    const checked = (this.localTest ? localRouteClaimSchema : routeClaimSchema).parse(claim);
    this.prune();
    this.fresh(checked);
    if (this.authority.get(ownerInc(checked)) !== binding(checked))
      throw new Error('No current incarnation route authority');
    const prior = this.routes.get(checked.origin)?.receipt;
    if (prior) {
      const { routeId, ...previous } = prior;
      if (canonicalJson(previous) === canonicalJson(checked)) return structuredClone({ ...previous, routeId });
      throw new Error('Conditional create conflict');
    }
    const receipt = { ...checked, routeId: crypto.randomUUID() };
    this.routes.set(checked.origin, { receipt, expiresAt: this.now() + ROUTE_TTL_MS });
    return structuredClone(receipt);
  }
  async renew(input: RouteReceipt) {
    const receipt = (this.localTest ? localRouteReceiptSchema : routeReceiptSchema).parse(input);
    this.prune();
    this.fresh(receipt);
    const prior = this.routes.get(receipt.origin);
    if (!prior || !sameRoute(prior.receipt, receipt) || this.authority.get(ownerInc(receipt)) !== binding(receipt))
      throw new Error('No current incarnation route authority');
    prior.expiresAt = this.now() + ROUTE_TTL_MS;
    return structuredClone(prior.receipt);
  }
  async remove(input: RouteRetire) {
    const retire = routeRetireSchema.parse(input);
    this.prune();
    const key = canonicalJson(retire);
    if (this.deletions.has(key)) return true;
    const prior = this.routes.get(retire.origin)?.receipt;
    if (!prior || canonicalJson(routeRetire(prior)) !== key) return false;
    this.retireClaim(prior, this.now());
    return true;
  }
  async read(origin: string) {
    this.prune();
    const receipt = this.routes.get(origin)?.receipt;
    return receipt && this.authority.get(ownerInc(receipt)) === binding(receipt) ? structuredClone(receipt) : undefined;
  }
}
