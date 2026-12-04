/** `storybook-canvas serve`: wire the projection, store, HTTPS surface, SSE, and agent socket. */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from '../shared/limits';
import { createFetchHandler, EventHub } from './http';
import { ReviewRegistry } from './reviews';
import { SnapshotService } from './snapshots';
import { startAgentSocket } from './socket';
import { ReviewStore } from './store';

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
  /** Former Host origins; requests for them are redirected to hostOrigin. */
  legacyOrigins?: string[];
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
  return createHmac('sha256', secret).update('storybook-canvas csrf v1').digest('base64url');
}

/** Before the rename the registry lived in `feedback.sqlite` (it once held comments). */
function migrateLegacyDb(stateDir: string, dbFile: string): void {
  const legacy = path.join(stateDir, 'feedback.sqlite');
  if (fs.existsSync(dbFile) || !fs.existsSync(legacy)) return;
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(legacy + suffix)) fs.renameSync(legacy + suffix, dbFile + suffix);
  }
}

export function serve(opts: ServeOptions): { stop(): void } {
  fs.mkdirSync(opts.stateDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(opts.runtimeDir, { recursive: true });
  const dbFile = path.join(opts.stateDir, 'registry.sqlite');
  migrateLegacyDb(opts.stateDir, dbFile);
  const store = new ReviewStore(dbFile);
  const events = new EventHub();
  const snapshots = new SnapshotService(path.join(opts.stateDir, 'snapshots'), opts.cdpUrl, (e) => events.emit(e));
  // The callback only runs after construction, so it may refer to `registry`.
  const registry: ReviewRegistry = new ReviewRegistry(store, (e) => {
    events.emit(e);
    // A review that (re)resolved may have a new build: learn the devices its
    // stories declare, then capture its canvas.
    if (e.type === 'review-changed') for (const id of e.ids) prepare(id);
  });
  const declaring = new Set<string>();
  // Declared devices are cached per build on disk, so a restart does not
  // re-read them and shift every open canvas once they arrive.
  const declaredDir = path.join(opts.stateDir, 'declared');
  fs.mkdirSync(declaredDir, { recursive: true });
  const declaredFile = (key: string) =>
    path.join(declaredDir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);
  const loadDeclared = (key: string): Record<string, string[]> | null => {
    try {
      return JSON.parse(fs.readFileSync(declaredFile(key), 'utf8')) as Record<string, string[]>;
    } catch {
      return null;
    }
  };
  const prepare = (id: string) => {
    const d = registry.detail(id);
    if (!d) return;
    const { storybook, buildId } = d;
    if (!storybook || d.state !== 'ok' || !snapshots.enabled || registry.hasDeclared(storybook, buildId)) {
      snapshots.enqueue(d);
      return;
    }
    const key = `${storybook}|${buildId}`;
    const cached = loadDeclared(key);
    if (cached) {
      registry.setDeclared(storybook, buildId, cached);
      const fresh = registry.detail(id);
      if (fresh) snapshots.enqueue(fresh);
      return;
    }
    // A new build: show the Storybook's last known declarations meanwhile, so
    // the canvas only moves if they actually changed.
    const previous = loadDeclared(storybook);
    if (previous) registry.setDeclared(storybook, buildId, previous);
    if (declaring.has(key)) return;
    declaring.add(key);
    snapshots
      .declaredDevices(storybook)
      .catch((err) => {
        console.error('declared devices failed', storybook, err instanceof Error ? err.message : err);
        return {};
      })
      .then((devices) => {
        declaring.delete(key);
        try {
          fs.writeFileSync(declaredFile(key), JSON.stringify(devices));
          fs.writeFileSync(declaredFile(storybook), JSON.stringify(devices));
        } catch (err) {
          console.error('declared devices cache write failed', err);
        }
        if (registry.setDeclared(storybook, buildId, devices)) events.emit({ type: 'review-changed', ids: [id] });
        const fresh = registry.detail(id);
        if (fresh) snapshots.enqueue(fresh);
      });
  };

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
  void pollFiles();
  const poll = setInterval(() => void pollFiles(), LIMITS.filePollMs);
  const sbPoll = setInterval(() => void pollStorybooks(), LIMITS.storybookPollMs);

  const csrfToken = csrfTokenFor(opts.stateDir);
  const server = Bun.serve({
    hostname: opts.listen,
    port: opts.port,
    maxRequestBodySize: LIMITS.requestBodyBytes,
    idleTimeout: 0,
    fetch: createFetchHandler({
      registry,
      snapshots,
      hostDir: opts.hostDir,
      hostOrigin: opts.hostOrigin,
      legacyOrigins: opts.legacyOrigins ?? [],
      csrfToken,
      events,
    }),
  });
  const sockPath = path.join(opts.runtimeDir, 'agent.sock');
  const sock = startAgentSocket(sockPath, {
    registry,
    hostOrigin: opts.hostOrigin,
    emit: (e) => events.emit(e),
    navigate: (t) => events.navigate(t),
    allowedUids: opts.agentUids,
  });
  console.log(`storybook-canvas serving ${opts.hostOrigin} on ${opts.listen}:${server.port}; agent socket ${sockPath}`);

  return {
    stop() {
      clearInterval(poll);
      clearInterval(sbPoll);
      server.stop(true);
      sock.close();
      store.close();
    },
  };
}
