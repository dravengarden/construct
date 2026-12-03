/**
 * Reviewer HTTPS surface (behind Caddy + hawk-routes, overlay-only). Serves
 * the Host and the read/write API. Every `/api/*` request must carry the
 * exact Host `Origin`, `Sec-Fetch-Site: same-origin`, and the CSRF token
 * embedded in the Host HTML. HTTPS cannot resolve comments.
 */
import { timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { feedbackMarkdown, isPublicationLabel, validateNewComment, validateVerdict } from '../shared/feedback';
import { LIMITS } from '../shared/limits';
import type { ServerEvent } from '../shared/types';
import type { PublicationIndex } from './publications';
import { type FeedbackStore, StoreError } from './store';

export interface AppDeps {
  index: PublicationIndex;
  store: FeedbackStore;
  hostDir: string | null;
  hostOrigin: string;
  csrfToken: string;
  events: EventHub;
}

export class EventHub {
  private clients = new Set<(e: ServerEvent) => void>();

  get size(): number {
    return this.clients.size;
  }

  subscribe(fn: (e: ServerEvent) => void): () => void {
    this.clients.add(fn);
    return () => this.clients.delete(fn);
  }

  emit(e: ServerEvent): void {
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

function hostCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    'frame-src https://*.columbus.stormbird.xyz',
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

async function readJsonBody(req: Request): Promise<unknown | Response> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > LIMITS.requestBodyBytes) return err(413, 'too_large', 'request body exceeds 64 KiB');
  const buf = await req.arrayBuffer();
  if (buf.byteLength > LIMITS.requestBodyBytes) return err(413, 'too_large', 'request body exceeds 64 KiB');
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
  const { index, store, events } = deps;
  const openCount = (p: string, w: string) => store.openCount(p, w);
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

  const resolveIds = (label: string, storyId: string, boardKeyHint?: string) => {
    if (index.summaries().some((x) => x.label === label)) return index.resolveStory(label, storyId);
    // Expired publication (e.g. a draft saved after expiry): fall back to the
    // last-seen worktree and the captured board key, scoped to its project.
    const seen = store.lookupPublication(label);
    if (seen && boardKeyHint?.startsWith(`${seen.project}:`)) {
      return { project: seen.project, worktreeKey: seen.worktreeKey, boardKey: boardKeyHint };
    }
    return null;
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

  const api = async (req: Request, url: URL): Promise<Response> => {
    const denied = checkApiRequest(req, deps.hostOrigin, deps.csrfToken);
    if (denied) return denied;
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/events') return sse();
    if (req.method === 'GET' && p === '/api/publications') return json({ publications: index.list(openCount) });
    const pubMatch = /^\/api\/publications\/([a-z0-9-]{1,80})$/.exec(p);
    if (req.method === 'GET' && pubMatch) {
      const detail = index.get(pubMatch[1]!, openCount);
      return detail ? json({ publication: detail }) : err(404, 'not_found', 'publication not found');
    }
    if (req.method === 'GET' && (p === '/api/feedback' || p === '/api/feedback.md')) {
      const label = url.searchParams.get('pub');
      if (!isPublicationLabel(label)) return err(400, 'invalid', 'pub is required');
      const detail = index.get(label, openCount);
      const owner = detail ?? store.lookupPublication(label);
      if (!owner) return err(404, 'not_found', 'publication not found');
      const board = url.searchParams.get('board') ?? undefined;
      const view = store.feedback(owner.project, owner.worktreeKey, {
        boardKey: board,
        includeResolved: url.searchParams.get('all') === '1',
      });
      if (p === '/api/feedback.md') {
        const questions: Record<string, string> = {};
        for (const [k, v] of url.searchParams) if (k.startsWith('q.')) questions[k.slice(2)] = v.slice(0, 4096);
        return new Response(feedbackMarkdown(view, detail?.boards ?? [], { questions, boardKey: board }), {
          headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return json({ feedback: view });
    }
    if (req.method === 'POST' && p === '/api/comments') {
      const body = await readJsonBody(req);
      if (body instanceof Response) return body;
      const v = validateNewComment(body);
      if (typeof v === 'string') return err(400, 'invalid', v);
      const ids = resolveIds(v.publication, v.storyId, v.context.boardKey);
      if (!ids) return err(404, 'not_found', 'story not found in publication');
      try {
        const comment = store.addComment({
          ...ids,
          storyId: v.storyId,
          buildId: v.buildId,
          body: v.body,
          context: v.context,
          target: v.target,
          author: 'reviewer',
        });
        events.emit({ type: 'feedback-changed', project: ids.project, worktreeKey: ids.worktreeKey });
        return json({ comment }, 201);
      } catch (e) {
        if (e instanceof StoreError) return err(e.code === 'limit' ? 413 : 400, e.code, e.message);
        throw e;
      }
    }
    if (req.method === 'PUT' && p === '/api/verdicts') {
      const body = await readJsonBody(req);
      if (body instanceof Response) return body;
      const v = validateVerdict(body);
      if (typeof v === 'string') return err(400, 'invalid', v);
      const ids = index.resolveStory(v.publication, v.storyId);
      if (!ids) return err(404, 'not_found', 'story not found in publication');
      store.setVerdict({ ...ids, storyId: v.storyId, value: v.value, actor: 'reviewer' });
      events.emit({ type: 'feedback-changed', project: ids.project, worktreeKey: ids.worktreeKey });
      return json({ ok: true });
    }
    if (/^\/api\/comments\/[^/]+\/(resolve|status)$/.test(p)) {
      return err(403, 'agent_only', 'comments are resolved only through the agent socket');
    }
    return err(404, 'not_found', 'unknown endpoint');
  };

  return async (req: Request): Promise<Response> => {
    if (inFlight >= LIMITS.maxConnections) return err(503, 'busy', 'too many concurrent requests');
    inFlight++;
    try {
      const url = new URL(req.url);
      if (url.pathname === '/healthz') return new Response('ok\n');
      if (url.pathname.startsWith('/api/')) return await api(req, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
      return serveHost(url.pathname);
    } catch (e) {
      console.error('request failed', e);
      return err(500, 'internal', 'internal error');
    } finally {
      inFlight--;
    }
  };
}
