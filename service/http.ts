/**
 * Reviewer HTTPS surface (behind Caddy + hawk-routes, overlay-only). Serves
 * the Host and the read/write API. Every `/api/*` request must carry the
 * exact Host `Origin`, `Sec-Fetch-Site: same-origin`, and the CSRF token
 * embedded in the Host HTML.
 */
import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { renderBatchSchema } from '../packages/construct-core/src/preview-contract';
import { boundedJson } from '../packages/construct-core/src/wire';
import { type CanvasNavigateTarget, canvasDocumentPolicy, canvasIdSchema } from '../shared/canvasNavigation';
import { LIMITS } from '../shared/limits';
import type { ServerEvent } from '../shared/types';
import { storyBarResult } from './bars';
import { type CanvasRegistry, CanvasRegistryError } from './canvas-registry';
import type { CanvasRenders } from './canvas-renders';
import type { InternalCanvasJobs } from './canvas-verifier';
import type { ReviewRegistry } from './reviews';
import type { SnapshotService } from './snapshots';
import { acceptHostBatch, type Telemetry } from './telemetry';

export interface AppDeps {
  registry: ReviewRegistry;
  canvases?: CanvasRegistry;
  canvasJobs?: InternalCanvasJobs;
  canvasRenders?: CanvasRenders;
  snapshots?: SnapshotService;
  hostDir: string | null;
  hostOrigin: string;
  /** Former Host origins (e.g. before a rename); redirected to hostOrigin. */
  legacyOrigins?: string[];
  /** Local error/perf telemetry (Vela LogFs); absent in some tests. */
  telemetry?: Telemetry;
  csrfToken: string;
  events: EventHub;
}

export class EventHub {
  private clients = new Set<(e: ServerEvent) => void>();
  private navSeq = 0;
  private lastNav: Extract<ServerEvent, { type: 'navigate' | 'canvas-navigate' }> | null = null;

  /** Navigate open Hosts; the latest one is replayed to Hosts that connect within 30 s. */
  navigate(target: Extract<ServerEvent, { type: 'navigate' }>['target']): void {
    this.lastNav = { type: 'navigate', target, seq: ++this.navSeq, at: Date.now() };
    this.emit(this.lastNav);
  }

  navigateCanvas(target: CanvasNavigateTarget): void {
    this.lastNav = { type: 'canvas-navigate', target, seq: ++this.navSeq, at: Date.now() };
    this.emit(this.lastNav);
  }

  recentNavigate(now = Date.now()): ServerEvent | null {
    return this.lastNav && now - this.lastNav.at < 30_000 ? this.lastNav : null;
  }

  get size(): number {
    return this.clients.size;
  }

  subscribe(fn: (e: ServerEvent) => void): () => void {
    this.clients.add(fn);
    return () => this.clients.delete(fn);
  }

  emit(e: ServerEvent): void {
    if (e.type === 'canvas-removed' && this.lastNav?.type === 'canvas-navigate' && this.lastNav.target.canvas === e.id)
      this.lastNav = null;
    for (const c of this.clients) c(e);
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function hostCsp(canvasOrigin?: string | null): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    canvasOrigin ? `connect-src 'self' ${canvasOrigin}` : "connect-src 'self'",
    canvasOrigin === undefined
      ? 'frame-src https://*.columbus.stormbird.xyz'
      : canvasOrigin
        ? `frame-src ${canvasOrigin}`
        : "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function err(status: number, code: string, message: string): Response {
  return json({ error: { code, message } }, status);
}

export const RENDER_BODY_BYTES = 5 * 1024 * 1024;
async function readJsonBody(req: Request, limit: number = LIMITS.requestBodyBytes): Promise<unknown | Response> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > limit) return err(413, 'too_large', 'request body exceeds limit');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > limit) return err(413, 'too_large', 'request body exceeds limit');
  try {
    return JSON.parse(new TextDecoder().decode(buf)) as unknown;
  } catch {
    return err(400, 'bad_json', 'invalid JSON body');
  }
}

/** Origin + fetch-metadata + CSRF gate for `/api/*`. */
export function checkApiRequest(req: Request, hostOrigin: string, csrfToken: string): Response | null {
  // Browsers omit Origin on same-origin GET/HEAD fetches; every other method must carry it.
  const origin = req.headers.get('origin');
  const safe = req.method === 'GET' || req.method === 'HEAD';
  if (origin !== hostOrigin && !(safe && origin === null)) return err(403, 'origin', 'cross-origin request refused');
  if (req.headers.get('sec-fetch-site') !== 'same-origin') return err(403, 'fetch_site', 'same-origin fetch required');
  const token = Buffer.from(req.headers.get('x-sbr-csrf') ?? '');
  const expected = Buffer.from(csrfToken);
  if (token.length !== expected.length || !timingSafeEqual(token, expected)) {
    return err(403, 'csrf', 'missing or invalid CSRF token');
  }
  return null;
}

export function createFetchHandler(deps: AppDeps): (req: Request) => Promise<Response> {
  const { registry, events } = deps;
  const legacyHosts = new Set((deps.legacyOrigins ?? []).map((o) => new URL(o).host));
  let intakeWindow = 0;
  let intakeCount = 0;
  let inFlight = 0;

  const serveHost = (pathname: string): Response => {
    if (!deps.hostDir) return new Response('Host assets not configured', { status: 404 });
    const root = path.resolve(deps.hostDir);
    const rel = path.posix.normalize(pathname).replace(/^\/+/, '');
    let file = path.resolve(root, rel || 'index.html');
    if (!file.startsWith(root + path.sep) && file !== root) return new Response('forbidden', { status: 403 });
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(root, 'index.html');
    const ext = path.extname(file);
    const headers: Record<string, string> = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': hostCsp(),
    };
    if (ext === '.html') {
      const html = fs
        .readFileSync(file, 'utf8')
        .replace('<meta name="sbr-csrf" content="">', `<meta name="sbr-csrf" content="${deps.csrfToken}">`);
      headers['Cache-Control'] = 'no-store';
      return new Response(html, { headers });
    }
    headers['Cache-Control'] = rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    return new Response(Bun.file(file), { headers });
  };
  const serveCanvas = async (url: URL): Promise<Response> => {
    if (!deps.hostDir || !deps.canvases || url.host !== new URL(deps.hostOrigin).host)
      return err(404, 'not_found', 'Canvas Host unavailable');
    const id = url.searchParams.get('canvas');
    if (url.searchParams.getAll('canvas').length !== 1 || !canvasIdSchema.safeParse(id).success)
      return err(400, 'invalid', 'Invalid Canvas id');
    // The registry expires leases on read. Serve the exact registered policy
    // immediately, then revalidate before the Host admits any live document.
    const canvas = deps.canvases.detail(id!);
    if (!canvas) return err(404, 'not_found', 'Canvas not registered');
    const policy = canvasDocumentPolicy(canvas, deps.hostOrigin);
    const template = fs.readFileSync(path.join(deps.hostDir, 'canvas.html'), 'utf8');
    const marker = '<script type="application/json" id="construct-canvas-policy"></script>';
    if (!template.includes(marker)) throw new Error('Canvas Host document template missing');
    const html = template
      .replace(
        marker,
        `<script type="application/json" id="construct-canvas-policy">${JSON.stringify(policy).replaceAll('<', '\\u003c')}</script>`,
      )
      .replace('<meta name="sbr-csrf" content="">', `<meta name="sbr-csrf" content="${deps.csrfToken}">`);
    return new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': hostCsp(policy.origin),
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      },
    });
  };

  const sse = (): Response => {
    if (events.size >= LIMITS.maxSseClients) return err(503, 'sse_limit', 'too many event streams');
    let unsubscribe: (() => void) | null = null;
    let ping: ReturnType<typeof setInterval> | null = null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const enc = new TextEncoder();
        const send = (e: ServerEvent) => {
          try {
            controller.enqueue(enc.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
          } catch {
            unsubscribe?.();
          }
        };
        controller.enqueue(enc.encode('retry: 3000\n\n'));
        unsubscribe = events.subscribe(send);
        const nav = events.recentNavigate();
        if (nav) send(nav);
        ping = setInterval(() => {
          try {
            controller.enqueue(enc.encode(': ping\n\n'));
          } catch {
            unsubscribe?.();
          }
        }, 25_000);
      },
      cancel() {
        unsubscribe?.();
        if (ping) clearInterval(ping);
      },
    });
    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      },
    });
  };

  const snapshot = (req: Request, pathname: string): Response => {
    // <img> loads carry no CSRF header; same-origin fetch metadata gates them.
    if (req.headers.get('sec-fetch-site') !== 'same-origin')
      return err(403, 'fetch_site', 'same-origin fetch required');
    const m = /^\/api\/snapshots\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(pathname);
    const file = m && deps.snapshots?.file(m[1]!, m[2]!, decodeURIComponent(m[3]!));
    if (!file || !fs.existsSync(file))
      return new Response('not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    return new Response(Bun.file(file), {
      headers: {
        'Content-Type': file.endsWith('.webp') ? 'image/webp' : 'image/png',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  };

  const api = async (req: Request, url: URL): Promise<Response> => {
    if (req.method === 'GET' && url.pathname.startsWith('/api/snapshots/')) return snapshot(req, url.pathname);
    if (req.method === 'GET' && url.pathname.startsWith('/api/canvas-renders/')) {
      const origin = req.headers.get('origin');
      if (
        (origin !== null && origin !== deps.hostOrigin) ||
        req.headers.get('sec-fetch-site') !== 'same-origin' ||
        !['image', 'empty'].includes(req.headers.get('sec-fetch-dest') ?? '')
      )
        return err(403, 'origin', 'Same-origin image required');
      const sha = /^\/api\/canvas-renders\/(?:sha256(?::|%3A))?([0-9a-f]{64})$/.exec(url.pathname)?.[1];
      const image = sha && deps.canvasRenders?.image(`sha256:${sha}`);
      if (!image) return err(404, 'not_found', 'Unknown render');
      return new Response(Buffer.from(image.data), {
        headers: {
          'content-type': image.mime,
          'cache-control': 'private, max-age=31536000, immutable',
          'x-content-type-options': 'nosniff',
        },
      });
    }
    const denied = checkApiRequest(req, deps.hostOrigin, deps.csrfToken);
    if (denied) return denied;
    const p = url.pathname;
    const snapshotMatch = /^\/api\/reviews\/([a-z0-9-]{1,63})\/snapshots$/.exec(p);
    if (req.method === 'POST' && snapshotMatch) {
      const detail = registry.detail(snapshotMatch[1]!);
      if (!detail || !deps.snapshots) return err(404, 'not_found', 'unknown review');
      const body = await readJsonBody(req);
      if (body instanceof Response) return body;
      const { scheme, visible } = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
      if (
        (scheme !== 'light' && scheme !== 'dark') ||
        !Array.isArray(visible) ||
        visible.length > 256 ||
        !visible.every((n): n is string => typeof n === 'string' && n.length <= 600)
      )
        return err(400, 'invalid', 'invalid snapshot request');
      return json(deps.snapshots.request(detail, scheme, visible));
    }
    const barMatch = /^\/api\/bars\/([a-z0-9-]{1,63})\/([a-z0-9-]{1,64})\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && barMatch) {
      const [, review, build, encoded] = barMatch;
      let story: string;
      try {
        story = decodeURIComponent(encoded!);
      } catch {
        return err(400, 'invalid', 'invalid story id');
      }
      const detail = registry.detail(review!);
      if (
        detail?.buildId !== build ||
        !detail?.storybook ||
        !detail.boards.some((board) => board.stories.some((s) => s.id === story))
      )
        return err(404, 'not_found', 'story build not found');
      const results = registry.bars?.read(detail.storybook, build!);
      if (!results) return err(404, 'not_found', 'bars not checked');
      return Response.json(storyBarResult(results, story), {
        headers: { 'Cache-Control': 'private, max-age=31536000, immutable' },
      });
    }
    if (req.method === 'GET' && p === '/api/events') return sse();
    if (req.method === 'POST' && p === '/api/telemetry') {
      // Browser reports: same CSRF gate as every API call, size-capped, rate-limited, validated.
      const now = Date.now();
      if (now - intakeWindow > 60_000) {
        intakeWindow = now;
        intakeCount = 0;
      }
      if (++intakeCount > 120) return err(429, 'rate', 'too many telemetry batches');
      const body = await readJsonBody(req);
      if (body instanceof Response) return body;
      const { events: accepted, rejected } = acceptHostBatch(body, now);
      for (const e of accepted) deps.telemetry?.record(e);
      if (rejected)
        deps.telemetry?.record({
          level: 'debug',
          source: 'server',
          event: 'server.telemetry_rejected',
          attrs: { count: rejected },
        });
      return json({ accepted: accepted.length, rejected });
    }
    if (req.method === 'GET' && p === '/api/canvases') {
      return deps.canvases
        ? json({ canvases: deps.canvases.list() })
        : err(404, 'not_found', 'Canvas registry unavailable');
    }
    const batch = /^\/api\/canvases\/([^/]+)\/renders$/.exec(p);
    if (req.method === 'POST' && batch) {
      let id: string;
      try {
        id = decodeURIComponent(batch[1]!);
      } catch {
        return err(400, 'invalid', 'Invalid Canvas id');
      }
      if (!canvasIdSchema.safeParse(id).success) return err(400, 'invalid', 'Invalid Canvas id');
      const body = await readJsonBody(req, RENDER_BODY_BYTES);
      if (body instanceof Response) return body;
      if (!Array.isArray(body) || body.length > 512 || !body.every(boundedJson))
        return err(400, 'invalid', 'Invalid render batch');
      const parsed = renderBatchSchema.safeParse(body);
      if (!parsed.success) return err(400, 'invalid', 'Invalid render requests');
      const results = deps.canvasRenders?.batch(id, parsed.data, false, url.searchParams.get('retry') === '1');
      return results ? json(results) : err(404, 'not_found', 'Unknown Canvas');
    }
    const capabilityMatch = /^\/api\/canvases\/([^/]+)\/layout-capability$/.exec(p);
    if (req.method === 'POST' && capabilityMatch) {
      let id: string;
      try {
        id = decodeURIComponent(capabilityMatch[1]!);
      } catch {
        return err(400, 'invalid', 'Invalid Canvas id');
      }
      if (!canvasIdSchema.safeParse(id).success) return err(400, 'invalid', 'Invalid Canvas id');
      if (!deps.canvases) return err(404, 'not_found', 'Canvas registry unavailable');
      try {
        return json(await deps.canvases.layoutCapability(id));
      } catch (error) {
        return error instanceof CanvasRegistryError
          ? err(409, error.code, error.message)
          : err(503, 'unavailable', 'Dev route unavailable');
      }
    }
    if (req.method === 'GET' && p.startsWith('/api/canvases/')) {
      let id: string;
      try {
        id = decodeURIComponent(p.slice('/api/canvases/'.length));
      } catch {
        return err(400, 'invalid', 'Invalid Canvas id');
      }
      if (!canvasIdSchema.safeParse(id).success) return err(400, 'invalid', 'Invalid Canvas id');
      if (url.searchParams.get('admit') === '1') await deps.canvases?.poll();
      const canvas = deps.canvases?.detail(id);
      return canvas ? json({ canvas }) : err(404, 'not_found', 'Canvas not registered');
    }
    if (req.method === 'GET' && p === '/api/reviews') {
      return json({ reviews: registry.list(url.searchParams.get('all') === '1') });
    }
    const reviewMatch = /^\/api\/reviews\/([a-z0-9-]{1,63})$/.exec(p);
    if (req.method === 'GET' && reviewMatch) {
      const detail = registry.detail(reviewMatch[1]!);
      return detail ? json({ review: detail }) : err(404, 'not_found', 'review not found');
    }
    const hideMatch = /^\/api\/reviews\/([a-z0-9-]{1,63})\/hidden$/.exec(p);
    if (req.method === 'PUT' && hideMatch) {
      const body = await readJsonBody(req);
      if (body instanceof Response) return body;
      const hidden = (body as { hidden?: unknown }).hidden;
      if (typeof hidden !== 'boolean') return err(400, 'invalid', 'hidden must be a boolean');
      return registry.setHidden(hideMatch[1]!, hidden) ? json({ ok: true }) : err(404, 'not_found', 'review not found');
    }
    return err(404, 'not_found', 'unknown endpoint');
  };

  /** Route label for telemetry: ids and file names collapse so the set stays closed. */
  const routeOf = (p: string): string =>
    p.startsWith('/api/snapshots/')
      ? '/api/snapshots/*'
      : p
          .replace(/^\/api\/bars\/[^/]+\/[^/]+\/[^/]+/, '/api/bars/*')
          .replace(/^\/api\/reviews\/[^/]+/, '/api/reviews/:id')
          .replace(/^\/api\/canvases\/[^/]+/, '/api/canvases/:id')
          .replace(/^\/assets\/.*/, '/assets/*');

  const handle = async (req: Request): Promise<Response> => {
    if (inFlight >= LIMITS.maxConnections) return err(503, 'busy', 'too many concurrent requests');
    inFlight++;
    try {
      const url = new URL(req.url);
      if (url.pathname === '/healthz') return new Response('ok\n');
      if (legacyHosts.has(url.host)) {
        // Old links keep working; API calls must use the current origin.
        return new Response(null, {
          status: 308,
          headers: { Location: `${deps.hostOrigin}${url.pathname}${url.search}`, 'Cache-Control': 'no-store' },
        });
      }
      if (url.pathname.startsWith('/__construct/internal/')) {
        if (req.method !== 'GET' || !deps.canvasJobs) return new Response('Not found', { status: 404 });
        return deps.canvasJobs.serve(url);
      }
      if (url.pathname === '/canvas-job.html' || url.pathname === '/canvas.html')
        return new Response('Not found', { status: 404 });
      if (url.pathname.startsWith('/api/')) return await api(req, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
      if (url.pathname === '/' && url.searchParams.has('canvas')) return await serveCanvas(url);
      return serveHost(url.pathname);
    } catch (e) {
      console.error('request failed', e);
      deps.telemetry?.record({
        level: 'error',
        source: 'server',
        event: 'server.request_failed',
        msg: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
        attrs: {
          route: routeOf(new URL(req.url).pathname),
          stack: e instanceof Error ? (e.stack ?? '').slice(0, 2000) : '',
        },
      });
      return err(500, 'internal', 'internal error');
    } finally {
      inFlight--;
    }
  };

  return async (req: Request): Promise<Response> => {
    const t0 = performance.now();
    const res = await handle(req);
    const ms = performance.now() - t0;
    const route = routeOf(new URL(req.url).pathname);
    // The SSE stream stays open; its duration is not a latency.
    if (deps.telemetry && route !== '/api/events' && route !== '/healthz' && route !== '/api/telemetry') {
      if (res.status >= 500)
        deps.telemetry.record({
          level: 'error',
          source: 'server',
          event: 'server.http_5xx',
          attrs: { route, status: res.status, method: req.method },
        });
      if (route.startsWith('/api/') && route !== '/api/snapshots/*')
        deps.telemetry.record({
          level: 'info',
          source: 'server',
          event: 'perf.http',
          attrs: { op: route, duration_ms: Math.round(ms), status: res.status },
        });
      else if (ms > 500)
        deps.telemetry.record({
          level: 'warning',
          source: 'server',
          event: 'server.http_slow',
          attrs: { route, duration_ms: Math.round(ms), status: res.status },
        });
    }
    return res;
  };
}
