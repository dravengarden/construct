/**
 * Agent surface: a Unix socket. One JSON request per connection,
 * newline-terminated. Authorization and the actor both come from the
 * kernel-attested SO_PEERCRED uid (allowlist; `agent:<uid>`), never from the
 * request or file-group membership (which already-running agent processes
 * would not see until they restart). Only this surface can resolve comments.
 */
import fs from 'node:fs';
import net from 'node:net';
import { isPublicationLabel } from '../shared/feedback';
import { LIMITS } from '../shared/limits';
import type { ServerEvent } from '../shared/types';
import { type PeerCred, peerCred } from './peercred';
import type { PublicationIndex } from './publications';
import { type FeedbackStore, StoreError } from './store';

export interface SocketDeps {
  index: PublicationIndex;
  store: FeedbackStore;
  hostOrigin: string;
  emit: (e: ServerEvent) => void;
  /** Peer uids allowed to use the socket. Empty means only the service's own uid. */
  allowedUids?: number[];
  /** Injected in tests. */
  credOf?: (s: net.Socket) => PeerCred | null;
}

type Reply = { ok: true; result: unknown } | { ok: false; error: { code: string; message: string } };

function fail(code: string, message: string): Reply {
  return { ok: false, error: { code, message } };
}

export function handleAgentRequest(deps: SocketDeps, actor: string, req: unknown): Reply {
  if (typeof req !== 'object' || req === null) return fail('invalid', 'request must be an object');
  const r = req as Record<string, unknown>;
  const openCount = (p: string, w: string) => deps.store.openCount(p, w);
  switch (r.op) {
    case 'info':
      return { ok: true, result: { hostOrigin: deps.hostOrigin, actor } };
    case 'publications':
      return { ok: true, result: deps.index.list(openCount) };
    case 'publication': {
      if (!isPublicationLabel(r.label)) return fail('invalid', 'label required');
      const d = deps.index.get(r.label, openCount);
      return d ? { ok: true, result: d } : fail('not_found', `publication ${r.label} not found`);
    }
    case 'feedback': {
      let owner: { project: string; worktreeKey: string } | null = null;
      let boards: unknown[] = [];
      if (isPublicationLabel(r.label)) {
        const d = deps.index.get(r.label, openCount);
        owner = d ?? deps.store.lookupPublication(r.label);
        boards = d?.boards ?? [];
      } else if (typeof r.worktree === 'string' && r.worktree.length <= 4096) {
        const live = deps.index.summaries().find((s) => s.worktreeKey === r.worktree);
        if (live) {
          owner = { project: live.project, worktreeKey: live.worktreeKey };
          boards = deps.index.get(live.label, openCount)?.boards ?? [];
        } else {
          owner = deps.store.worktreesForPath(r.worktree)[0] ?? null;
        }
      } else {
        return fail('invalid', 'label or worktree required');
      }
      if (!owner) return fail('not_found', 'no feedback scope found');
      const view = deps.store.feedback(owner.project, owner.worktreeKey, {
        boardKey: typeof r.board === 'string' ? r.board : undefined,
        includeResolved: r.all === true,
      });
      return { ok: true, result: { view, boards } };
    }
    case 'resolve': {
      if (typeof r.id !== 'string' || !/^c_[A-Za-z0-9_-]{1,32}$/.test(r.id))
        return fail('invalid', 'comment id required');
      if (typeof r.note !== 'string' || !r.note.trim()) return fail('invalid', 'a resolution note is required');
      try {
        const c = deps.store.setStatus(r.id, 'resolved', r.note.trim(), actor);
        deps.emit({ type: 'feedback-changed', project: c.project, worktreeKey: c.worktreeKey });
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
    sock.setTimeout(10_000, () => sock.destroy());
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
      try {
        reply(handleAgentRequest(deps, actor, parsed));
      } catch (e) {
        console.error('agent request failed', e);
        reply(fail('internal', 'internal error'));
      }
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
