/** `storybook-review serve`: wire the projection, store, HTTPS surface, SSE, and agent socket. */
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from '../shared/limits';
import { createFetchHandler, EventHub } from './http';
import { ReviewRegistry } from './reviews';
import { SnapshotService } from './snapshots';
import { startAgentSocket } from './socket';
import { FeedbackStore } from './store';

export interface ServeOptions {
  port: number;
  listen: string;
  hostOrigin: string;
  stateDir: string;
  runtimeDir: string;
  hostDir: string | null;
  /** Headless Chrome CDP endpoint for canvas snapshots; null disables them. */
  cdpUrl: string | null;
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
  const events = new EventHub();
  const snapshots = new SnapshotService(path.join(opts.stateDir, 'snapshots'), opts.cdpUrl, (e) => events.emit(e));
  // The callback only runs after construction, so it may refer to `registry`.
  const registry: ReviewRegistry = new ReviewRegistry(store, (e) => {
    events.emit(e);
    // A review that (re)resolved may have a new build: capture its canvas.
    if (e.type === 'review-changed') {
      for (const id of e.ids) {
        const d = registry.detail(id);
        if (d) snapshots.enqueue(d);
      }
    }
  });

  let filesBusy = false;
  const pollFiles = async () => {
    if (filesBusy) return;
    filesBusy = true;
    try {
      await registry.pollFiles();
    } finally {
      filesBusy = false;
    }
  };
  let sbBusy = false;
  const pollStorybooks = async () => {
    if (sbBusy) return;
    sbBusy = true;
    try {
      await registry.pollStorybooks();
    } finally {
      sbBusy = false;
    }
  };
  const retention = () => {
    try {
      const r = store.applyRetention();
      if (r.comments || r.verdicts)
        console.log(`retention: removed ${r.comments} resolved comments, ${r.verdicts} verdicts`);
    } catch (e) {
      console.error('retention failed', e);
    }
  };
  void pollFiles();
  retention();
  const poll = setInterval(() => void pollFiles(), LIMITS.filePollMs);
  const sbPoll = setInterval(() => void pollStorybooks(), LIMITS.storybookPollMs);
  const retain = setInterval(retention, 6 * 3600_000);

  const csrfToken = csrfTokenFor(opts.stateDir);
  const server = Bun.serve({
    hostname: opts.listen,
    port: opts.port,
    maxRequestBodySize: LIMITS.requestBodyBytes,
    idleTimeout: 0,
    fetch: createFetchHandler({
      registry,
      store,
      snapshots,
      hostDir: opts.hostDir,
      hostOrigin: opts.hostOrigin,
      csrfToken,
      events,
    }),
  });
  const sockPath = path.join(opts.runtimeDir, 'agent.sock');
  const sock = startAgentSocket(sockPath, {
    registry,
    store,
    hostOrigin: opts.hostOrigin,
    emit: (e) => events.emit(e),
    navigate: (t) => events.navigate(t),
    allowedUids: opts.agentUids,
  });
  console.log(`storybook-review serving ${opts.hostOrigin} on ${opts.listen}:${server.port}; agent socket ${sockPath}`);

  return {
    stop() {
      clearInterval(poll);
      clearInterval(sbPoll);
      clearInterval(retain);
      server.stop(true);
      sock.close();
      store.close();
    },
  };
}
