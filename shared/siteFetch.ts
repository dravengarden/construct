/**
 * Bounded fetches from the origin of a site. Hosts under a routed zone (e.g.
 * `*.columbus.stormbird.xyz` on Hawk) are fetched through the local
 * hawk-routes router with the site Host header, so the service and the CLI do
 * not depend on overlay DNS/TLS from the host itself.
 */
import { LIMITS } from './limits';

export interface FetchRoute {
  /** e.g. `http://127.0.0.1:8690`; empty disables routing. */
  routerUrl: string;
  /** Host suffixes served by the router, e.g. `.columbus.stormbird.xyz`. */
  suffixes: string[];
}

export const DEFAULT_ROUTE: FetchRoute = {
  routerUrl: process.env.CONSTRUCT_ROUTER_URL ?? 'http://127.0.0.1:8690',
  suffixes: (process.env.CONSTRUCT_ROUTER_SUFFIXES ?? '.columbus.stormbird.xyz').split(',').filter(Boolean),
};

export class FetchError extends Error {}

export async function fetchSiteJson(
  origin: string,
  pathname: string,
  route: FetchRoute = DEFAULT_ROUTE,
  timeoutMs = 5000,
): Promise<unknown | null> {
  const u = new URL(pathname, origin);
  const routed = route.routerUrl && route.suffixes.some((s) => u.hostname.endsWith(s));
  const target = routed ? `${route.routerUrl}${u.pathname}${u.search}` : u.toString();
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (routed) headers.Host = u.host;
  let res: Response;
  try {
    res = await fetch(target, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch (e) {
    throw new FetchError(`${u.origin} did not answer (${e instanceof Error ? e.message : String(e)})`);
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new FetchError(`${u.toString()} returned HTTP ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? '0');
  if (len > LIMITS.manifestBytes) throw new FetchError(`${u.toString()} exceeds ${LIMITS.manifestBytes} bytes`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > LIMITS.manifestBytes)
    throw new FetchError(`${u.toString()} exceeds ${LIMITS.manifestBytes} bytes`);
  try {
    return JSON.parse(new TextDecoder().decode(buf));
  } catch {
    throw new FetchError(`${u.toString()} is not JSON (is this a site of construct-build?)`);
  }
}
