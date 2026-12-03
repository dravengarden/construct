/** `storybook-review serve`: wire the projection, store, HTTPS surface, SSE, and agent socket. */
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from '../shared/limits';
import { createFetchHandler, EventHub } from './http';
import { PublicationIndex } from './publications';
import { startAgentSocket } from './socket';
import { FeedbackStore } from './store';

export interface ServeOptions {
  port: number;
  listen: string;
  hostOrigin: string;
  stateDir: string;
  runtimeDir: string;
  routesDir: string;
  hostDir: string | null;
  /** Agent socket peer uid allowlist (SO_PEERCRED). */
  agentUids: number[];
}

/** Stable CSRF token derived from a persisted secret (survives restarts). */
export function csrfTokenFor(stateDir: string): string {
  const file = path.join(stateDir, 'secret');
  let secret: Buffer;
  try {
    secret = fs.readFileSync(file);
    if (secret.length < 32) throw new Error('short secret');
  } catch {
    secret = randomBytes(32);
    fs.writeFileSync(file, secret, { mode: 0o600 });
  }
  return createHmac('sha256', secret).update('storybook-review csrf v1').digest('base64url');
}

export function serve(opts: ServeOptions): { stop(): void } {
  fs.mkdirSync(opts.stateDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(opts.runtimeDir, { recursive: true });
  const store = new FeedbackStore(path.join(opts.stateDir, 'feedback.sqlite'));
  const index = new PublicationIndex(opts.routesDir);
  const events = new EventHub();

  const refresh = () => {
    try {
      const changed = index.refresh();
      store.touchPublications(index.summaries());
      if (changed.length) events.emit({ type: 'publication-changed', labels: changed });
    } catch (e) {
      console.error('publication refresh failed', e);
    }
  };
  const retention = () => {
    try {
      const r = store.applyRetention(index.summaries());
      if (r.comments || r.verdicts)
        console.log(`retention: removed ${r.comments} resolved comments, ${r.verdicts} verdicts`);
    } catch (e) {
      console.error('retention failed', e);
    }
  };
  refresh();
  retention();
  const poll = setInterval(refresh, LIMITS.pollIntervalMs);
  const retain = setInterval(retention, 6 * 3600_000);

  const csrfToken = csrfTokenFor(opts.stateDir);
  const server = Bun.serve({
    hostname: opts.listen,
    port: opts.port,
    maxRequestBodySize: LIMITS.requestBodyBytes,
    idleTimeout: 0,
    fetch: createFetchHandler({ index, store, hostDir: opts.hostDir, hostOrigin: opts.hostOrigin, csrfToken, events }),
  });
  const sockPath = path.join(opts.runtimeDir, 'agent.sock');
  const sock = startAgentSocket(sockPath, {
    index,
    store,
    hostOrigin: opts.hostOrigin,
    emit: (e) => events.emit(e),
    allowedUids: opts.agentUids,
  });
  console.log(`storybook-review serving ${opts.hostOrigin} on ${opts.listen}:${server.port}; agent socket ${sockPath}`);

  return {
    stop() {
      clearInterval(poll);
      clearInterval(retain);
      server.stop(true);
      sock.close();
      store.close();
    },
  };
}
