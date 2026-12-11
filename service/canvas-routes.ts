// X1 target interface. Construct receives independently verified route
// receipts; the service never creates/deletes routes. No hostname-only
// fallback to the current external API.
import { canonicalJson } from '../packages/construct-core/src/identity';
import {
  localRouteClaimSchema,
  type RouteClaim,
  type RouteReceipt,
  type RouteRetire,
  routeClaimSchema,
  routeRetireSchema,
} from '../packages/construct-core/src/registry-contract';

export interface RouteReader {
  read(origin: string): Promise<RouteReceipt | undefined>;
}
export interface ConditionalRouteClient extends RouteReader {
  create(claim: RouteClaim): Promise<RouteReceipt>;
  remove(retire: RouteRetire): Promise<boolean>;
}
export const pendingX1: RouteReader = {
  async read() {
    return undefined;
  },
};
export function sameRoute(a: RouteReceipt | undefined, b: RouteReceipt) {
  return a !== undefined && canonicalJson(a) === canonicalJson(b);
}
function binding(claim: RouteClaim) {
  return canonicalJson([claim.ownerUid, claim.incarnation, claim.origin, claim.endpoint]);
}
function ownerInc(claim: { ownerUid: number; incarnation: string }) {
  return canonicalJson([claim.ownerUid, claim.incarnation]);
}

// Explicitly injected local integration double. Not selected by production
// configuration and not an authorization or route activation tool.
export class ConditionalRouteFake implements ConditionalRouteClient {
  private readonly authority = new Map<string, string>();
  private readonly retired = new Set<string>();
  private readonly routes = new Map<string, RouteReceipt>();
  private readonly deletions = new Map<string, boolean>();
  constructor(readonly localTest = false) {}
  authorize(claim: RouteClaim) {
    const checked = (this.localTest ? localRouteClaimSchema : routeClaimSchema).parse(claim);
    const key = ownerInc(checked);
    if (this.retired.has(key)) throw new Error('Retired route authority');
    const prior = this.authority.get(key);
    if (prior && prior !== binding(checked)) throw new Error('Conflicting route authority');
    this.authority.set(key, binding(checked));
  }
  retire(ownerUid: number, incarnation: string) {
    const key = ownerInc({ ownerUid, incarnation });
    this.authority.delete(key);
    this.retired.add(key);
  }
  async create(claim: RouteClaim) {
    const checked = (this.localTest ? localRouteClaimSchema : routeClaimSchema).parse(claim);
    if (this.authority.get(ownerInc(checked)) !== binding(checked))
      throw new Error('No current incarnation route authority');
    const prior = this.routes.get(checked.origin);
    if (prior) {
      const { routeId, ...previous } = prior;
      if (canonicalJson(previous) === canonicalJson(checked)) return structuredClone({ ...previous, routeId });
      throw new Error('Conditional create conflict');
    }
    const receipt = { ...checked, routeId: crypto.randomUUID() };
    this.routes.set(checked.origin, receipt);
    return structuredClone(receipt);
  }
  async remove(input: RouteRetire) {
    const retire = routeRetireSchema.parse(input);
    const key = canonicalJson(retire);
    const previous = this.deletions.get(key);
    if (previous !== undefined) return previous;
    const prior = this.routes.get(retire.origin);
    const matches =
      !!prior &&
      prior.ownerUid === retire.ownerUid &&
      prior.incarnation === retire.incarnation &&
      prior.routeId === retire.routeId;
    if (matches) this.routes.delete(retire.origin);
    this.deletions.set(key, matches);
    return matches;
  }
  async read(origin: string) {
    const receipt = this.routes.get(origin);
    return receipt && this.authority.get(ownerInc(receipt)) === binding(receipt) ? structuredClone(receipt) : undefined;
  }
}
