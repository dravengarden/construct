/**
 * Agent surface: a Unix socket. One JSON request per connection,
 * newline-terminated. Authorization and the actor both come from the
 * kernel-attested SO_PEERCRED uid (allowlist; `agent:<uid>`), never from the
 * request or file-group membership (which already-running agent processes
 * would not see until they restart). Only this surface can resolve comments.
 */
import fs from 'node:fs';
import net from 'node:net';
import { isReviewId } from '../shared/feedback';
import { LIMITS } from '../shared/limits';
import type { ServerEvent } from '../shared/types';
import { hostUrl, type NavigateTarget, type Shell } from '../shared/types';
import { type PeerCred, peerCred } from './peercred';
import { RegistryError, type ReviewRegistry } from './reviews';
import { type FeedbackStore, StoreError } from './store';

export interface SocketDeps {
  registry: ReviewRegistry;
  store: FeedbackStore;
  hostOrigin: string;
  emit: (e: ServerEvent) => void;
  /** Switch open Hosts to a view (defaults to emitting a navigate event). */
  navigate?: (target: NavigateTarget) => void;
  /** Peer uids allowed to use the socket. Empty means only the service's own uid. */
  allowedUids?: number[];
  /** Injected in tests. */
  credOf?: (s: net.Socket) => PeerCred | null;
}

type Reply =
  | { ok: true; result: unknown }
  | { ok: false; error: { code: string; message: string; errors?: unknown[] } };

function fail(code: string, message: string, errors?: unknown[]): Reply {
  return { ok: false, error: errors?.length ? { code, message, errors } : { code, message } };
}

const SHELLS = new Set(['browser', 'pwa', 'native']);

export async function handleAgentRequest(deps: SocketDeps, actor: string, req: unknown): Promise<Reply> {
  if (typeof req !== 'object' || req === null) return fail('invalid', 'request must be an object');
  const r = req as Record<string, unknown>;
  const { registry, store } = deps;
  const needReview = (): string | Reply => {
    if (!isReviewId(r.id)) return fail('invalid', 'review id required');
    if (!registry.isKnown(r.id)) return fail('not_found', `review "${r.id}" is not registered`);
    return r.id;
  };
  switch (r.op) {
    case 'info':
      return { ok: true, result: { hostOrigin: deps.hostOrigin, actor } };
    case 'list':
      return { ok: true, result: registry.list(r.all === true) };
    case 'show': {
      const id = needReview();
      if (typeof id !== 'string') return id;
      const d = registry.detail(id);
      return d ? { ok: true, result: d } : fail('not_found', `review "${id}" is not registered`);
    }
    case 'register': {
      if (typeof r.path !== 'string' || r.path.length > 4096) return fail('invalid', 'absolute path required');
      try {
        return { ok: true, result: await registry.register(r.path, actor) };
      } catch (e) {
        if (e instanceof RegistryError) return fail(e.code, e.message, e.errors);
        throw e;
      }
    }
    case 'unregister': {
      if (!isReviewId(r.id)) return fail('invalid', 'review id required');
      return registry.unregister(r.id)
        ? { ok: true, result: { id: r.id } }
        : fail('not_found', `review "${r.id}" is not registered`);
    }
    case 'open': {
      const id = needReview();
      if (typeof id !== 'string') return id;
      const d = registry.detail(id);
      if (!d) return fail('not_found', `review "${id}" is not registered`);
      const target: NavigateTarget = { review: id };
      if (typeof r.board === 'string') {
        const b = d.boards.find((x) => x.key === r.board || x.importPath === r.board || x.title === r.board);
        if (!b)
          return fail(
            'not_found',
            `board "${r.board}" is not in review "${id}"`,
            d.boards.map((x) => x.title),
          );
        target.board = b.key;
        if (typeof r.story === 'string') {
          if (!b.stories.some((s) => s.id === r.story)) {
            return fail(
              'not_found',
              `story "${r.story}" is not a variant of ${b.title}`,
              b.stories.map((s) => s.id),
            );
          }
          target.story = r.story;
        }
      }
      if (typeof r.device === 'string' && /^[A-Za-z0-9:._-]{1,64}$/.test(r.device)) target.device = r.device;
      if (r.orientation === 'landscape') target.o = 'l';
      if (typeof r.shell === 'string' && SHELLS.has(r.shell)) target.shell = r.shell as Shell;
      const url = hostUrl(deps.hostOrigin, target);
      // Switch any open Host to this view; harmless when none is open.
      if (r.navigate !== false) {
        if (deps.navigate) deps.navigate(target);
        else deps.emit({ type: 'navigate', target, seq: 0, at: Date.now() });
      }
      return {
        ok: true,
        result: { url, deepLink: `storybook-review://open${new URL(url).search}`, state: d.state, bridge: d.bridge },
      };
    }
    case 'feedback': {
      const id = needReview();
      if (typeof id !== 'string') return id;
      const view = store.feedback(id, {
        boardKey: typeof r.board === 'string' ? r.board : undefined,
        includeResolved: r.all === true,
      });
      return { ok: true, result: { view, boards: registry.detail(id)?.boards ?? [] } };
    }
    case 'resolve': {
      if (typeof r.comment !== 'string' || !/^c_[A-Za-z0-9_-]{1,32}$/.test(r.comment))
        return fail('invalid', 'comment id required');
      if (typeof r.note !== 'string' || !r.note.trim()) return fail('invalid', 'a resolution note is required');
      try {
        const c = store.setStatus(r.comment, 'resolved', r.note.trim(), actor);
        deps.emit({ type: 'feedback-changed', review: c.review });
        return { ok: true, result: c };
      } catch (e) {
        if (e instanceof StoreError) return fail(e.code, e.message);
        throw e;
      }
    }
    default:
      return fail('invalid', `unknown op ${String(r.op)}`);
  }
}

export function startAgentSocket(socketPath: string, deps: SocketDeps): net.Server {
  try {
    fs.unlinkSync(socketPath);
  } catch {
    /* absent */
  }
  const server = net.createServer((sock) => {
    const cred = (deps.credOf ?? peerCred)(sock);
    let buf = '';
    let done = false;
    const reply = (r: Reply) => {
      if (done) return;
      done = true;
      sock.end(`${JSON.stringify(r)}\n`);
    };
    if (!cred) {
      reply(fail('peercred', 'peer credentials unavailable'));
      return;
    }
    const allowed = deps.allowedUids?.length ? deps.allowedUids : [process.getuid?.() ?? -1];
    if (!allowed.includes(cred.uid)) {
      reply(fail('forbidden', `uid ${cred.uid} is not an allowed agent`));
      return;
    }
    const actor = `agent:${cred.uid}`;
    sock.setTimeout(30_000, () => sock.destroy());
    sock.on('data', (chunk) => {
      if (done) return;
      buf += chunk.toString('utf8');
      if (buf.length > LIMITS.requestBodyBytes) {
        reply(fail('too_large', 'request exceeds 64 KiB'));
        return;
      }
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(buf.slice(0, nl));
      } catch {
        reply(fail('bad_json', 'invalid JSON'));
        return;
      }
      handleAgentRequest(deps, actor, parsed).then(reply, (e) => {
        console.error('agent request failed', e);
        reply(fail('internal', 'internal error'));
      });
    });
    sock.on('error', () => undefined);
  });
  server.maxConnections = LIMITS.maxConnections;
  server.listen(socketPath, () => {
    try {
      fs.chmodSync(socketPath, 0o666);
    } catch {
      /* best effort */
    }
  });
  return server;
}
