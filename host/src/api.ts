import { z } from 'zod';
import { type RenderRequest, renderResultSchema } from '../../packages/construct-core/src/preview-contract';
import {
  httpsOriginSchema,
  localTestOriginSchema,
  publicCanvasSchema,
} from '../../packages/construct-core/src/registry-contract';
import { wireGeneration, wireKey } from '../../packages/construct-core/src/wire';
import { canvasIdSchema, canvasSummarySchema } from '../../shared/canvasNavigation';
import type { ReviewDetail, ReviewSummary, ServerEvent, SnapshotState } from '../../shared/types';
import { record } from './telemetry';

function csrf(): string {
  return document.querySelector('meta[name="sbr-csrf"]')?.getAttribute('content') ?? '';
}

/** Closed route label (review ids collapse). */
const routeOf = (path: string) =>
  path
    .split('?')[0]!
    .replace(/^\/api\/reviews\/[^/]+/, '/api/reviews/:id')
    .replace(/^\/api\/canvases\/[^/]+/, '/api/canvases/:id')
    .replace(/^\/api\/bars\/.+/, '/api/bars/*');

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-SBR-CSRF': csrf(), ...(init.headers ?? {}) },
    });
  } catch (e) {
    if (init.signal?.aborted) throw e;
    record('warning', 'host.api_unreachable', { route: routeOf(path) }, e instanceof Error ? e.message : String(e));
    throw e;
  }
  if (!res.ok) {
    record(res.status >= 500 ? 'error' : 'warning', 'host.api_error', { route: routeOf(path), status: res.status });
    let code: string | undefined;
    let msg = `${res.status}`;
    try {
      const j = (await res.json()) as { error?: { code?: string; message?: string } };
      code = j.error?.code;
      msg = j.error?.message ?? msg;
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, code, msg);
  }
  const type = res.headers.get('content-type') ?? '';
  return (type.includes('json') ? await res.json() : await res.text()) as T;
}

export const api = {
  canvases: () =>
    call<{ canvases: unknown }>('/api/canvases').then((r) => z.array(canvasSummarySchema).parse(r.canvases)),
  canvas: (id: string, admit = false) =>
    call<{ canvas: unknown }>(`/api/canvases/${encodeURIComponent(id)}${admit ? '?admit=1' : ''}`).then((r) =>
      publicCanvasSchema.parse(r.canvas),
    ),
  layoutCapability: (id: string, signal?: AbortSignal) =>
    call<unknown>(`/api/canvases/${encodeURIComponent(id)}/layout-capability`, { method: 'POST', signal }).then(
      (result) =>
        z
          .strictObject({
            canvasId: canvasIdSchema,
            sessionId: wireKey,
            writeFence: wireGeneration,
            origin: z.union([httpsOriginSchema, localTestOriginSchema]),
            capability: z.string().max(4096),
            expiresInMs: z.number().int().positive().max(5000),
          })
          .parse(result),
    ),
  renders: (id: string, request: RenderRequest[], signal: AbortSignal) =>
    call<unknown>(`/api/canvases/${encodeURIComponent(id)}/renders`, {
      method: 'POST',
      body: JSON.stringify(request),
      signal,
    }).then((result) => renderResultSchema.array().parse(result)),
  bar: (review: string, build: string, story: string, signal: AbortSignal) =>
    call<{ state: string; bar?: unknown }>(`/api/bars/${[review, build, story].map(encodeURIComponent).join('/')}`, {
      signal,
    }),
  reviews: (all = false) =>
    call<{ reviews: ReviewSummary[] }>(`/api/reviews${all ? '?all=1' : ''}`).then((r) => r.reviews),
  review: (id: string) =>
    call<{ review: ReviewDetail }>(`/api/reviews/${encodeURIComponent(id)}`).then((r) => r.review),
  snapshots: (id: string, scheme: 'light' | 'dark', visible: string[]) =>
    call<SnapshotState>(`/api/reviews/${encodeURIComponent(id)}/snapshots`, {
      method: 'POST',
      body: JSON.stringify({ scheme, visible }),
    }),
  setHidden: (id: string, hidden: boolean) =>
    call<{ ok: true }>(`/api/reviews/${encodeURIComponent(id)}/hidden`, {
      method: 'PUT',
      body: JSON.stringify({ hidden }),
    }),
};

/**
 * Server events. EventSource cannot send custom headers, so the stream is
 * read with fetch (same Origin/CSRF gate as every API call) and reconnects.
 */
let unloading = false;
if (typeof window !== 'undefined')
  window.addEventListener('pagehide', () => {
    unloading = true;
  });

export function subscribeEvents(onEvent: (e: ServerEvent) => void, onConnect?: () => void): () => void {
  let stopped = false;
  let ctrl: AbortController | null = null;
  let shortStreams = 0;
  const loop = async () => {
    while (!stopped) {
      let failed = false;
      const opened = Date.now();
      ctrl = new AbortController();
      try {
        const res = await fetch('/api/events', {
          headers: { 'X-SBR-CSRF': csrf() },
          signal: ctrl.signal,
          credentials: 'same-origin',
        });
        if (!res.ok || !res.body) throw new Error(String(res.status));
        // Events may have been missed while disconnected: let the caller resync.
        onConnect?.();
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx = buf.indexOf('\n\n');
          while (idx >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            const data = block
              .split('\n')
              .filter((l) => l.startsWith('data: '))
              .map((l) => l.slice(6))
              .join('\n');
            if (data) {
              try {
                onEvent(JSON.parse(data) as ServerEvent);
              } catch {
                /* ignore */
              }
            }
            idx = buf.indexOf('\n\n');
          }
        }
      } catch (e) {
        failed = true;
        // Navigating away aborts the stream too; that is not a reconnect worth reporting.
        // Mobile browsers drop connections of backgrounded pages; reconnecting
        // after that is expected, not a network problem worth a warning.
        const backgrounded = document.visibilityState === 'hidden' || Date.now() - lastHidden < 30_000;
        if (!stopped && !unloading && !backgrounded && !(e instanceof DOMException && e.name === 'AbortError'))
          record('warning', 'host.sse_reconnect', {}, e instanceof Error ? e.message : String(e));
      }
      // A cleanly ended long-lived stream reconnects at once; failures back
      // off. A stream that ends right away (e.g. a proxy closing it after the
      // first event) backs off too, or reconnect + resync would storm.
      const short = Date.now() - opened < 2000;
      shortStreams = short ? shortStreams + 1 : 0;
      if (short && !failed && shortStreams === 3) record('warning', 'host.sse_short', { streak: shortStreams });
      const wait = failed ? 3000 : short ? Math.min(30_000, 500 * 2 ** Math.min(shortStreams, 6)) : 0;
      if (!stopped && wait) await new Promise((r) => setTimeout(r, wait));
    }
  };
  void loop();
  return () => {
    stopped = true;
    ctrl?.abort();
  };
}

/** Last time the page was hidden (backgrounded PWA / tab switch). */
let lastHidden = 0;
if (typeof document !== 'undefined') {
  // Any visibility change (hide or resume) starts the grace period.
  document.addEventListener('visibilitychange', () => {
    lastHidden = Date.now();
  });
}
