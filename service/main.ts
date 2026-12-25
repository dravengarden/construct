/** `construct serve`: wire the projection, store, HTTPS surface, SSE, and agent socket. */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from '../shared/limits';
import { BarJobs } from './bars';
import type { DevFetcher } from './canvas-index';
import { CanvasPreviewCache } from './canvas-previews';
import { CanvasRegistry } from './canvas-registry';
import { CanvasRenders } from './canvas-renders';
import type { RouteReader } from './canvas-routes';
import { CanvasVerifier, type JobRunner } from './canvas-verifier';
import { createFetchHandler, EventHub, RENDER_BODY_BYTES } from './http';
import { ReviewRegistry } from './reviews';
import { SnapshotService } from './snapshots';
import { startAgentSocket } from './socket';
import { ReviewStore } from './store';
import { Telemetry } from './telemetry';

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
  /** `vela` binary that compresses and retains the telemetry stream; null prunes raw files. */
  velaBin?: string | null;
  /** Independent route reader; production remains disabled until G-route. */
  canvasRoutes?: RouteReader;
  canvasFetcher?: DevFetcher;
  canvasLocalTest?: boolean;
  canvasRunner?: JobRunner;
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
  // Keep the original derivation label so migrated secrets yield the same token.
  return createHmac('sha256', secret).update('storybook-canvas csrf v1').digest('base64url');
}

/** Before the Storybook Review rename the registry lived in `feedback.sqlite` (it once held comments). */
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
  let renders: CanvasRenders;
  const canvases = new CanvasRegistry(path.join(opts.stateDir, 'canvases.sqlite'), {
    routes: opts.canvasRoutes,
    fetcher: opts.canvasFetcher,
    localTest: opts.canvasLocalTest,
    emit: (e) => {
      events.emit(e);
      if (e.type === 'canvas-changed') for (const id of e.ids) renders.changed(id);
    },
  });
  const canvasVerifier = new CanvasVerifier(
    canvases,
    opts.hostOrigin,
    opts.hostDir,
    opts.canvasRunner ?? null,
    opts.cdpUrl,
  );
  const canvasPreviews = new CanvasPreviewCache(
    path.join(opts.stateDir, 'canvas-previews.sqlite'),
    canvases,
    canvasVerifier,
  );
  renders = new CanvasRenders(path.join(opts.stateDir, 'canvas-previews.sqlite'), canvases, canvasVerifier, (e) =>
    events.emit(e),
  );
  let canvasBusy = false;
  const canvasPoll = setInterval(async () => {
    if (canvasBusy) return;
    canvasBusy = true;
    try {
      await canvases.poll();
    } catch (error) {
      console.error('Canvas registry poll failed', error);
    } finally {
      canvasBusy = false;
    }
  }, 2000);
  // Errors and performance for later AI analysis (Vela LogFs, local only).
  const telemetry = new Telemetry(path.join(opts.stateDir, 'telemetry'), { velaBin: opts.velaBin ?? null });
  telemetry.start();
  const crash = (event: string) => (e: unknown) =>
    telemetry.record({
      level: 'error',
      source: 'server',
      event,
      msg: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
      attrs: { stack: e instanceof Error ? (e.stack ?? '').slice(0, 2000) : '' },
    });
  process.on('uncaughtException', crash('server.uncaught_exception'));
  process.on('unhandledRejection', crash('server.unhandled_rejection'));
  telemetry.record({ level: 'info', source: 'server', event: 'server.start', attrs: { cdp: Boolean(opts.cdpUrl) } });
  const snapshots = new SnapshotService(
    path.join(opts.stateDir, 'snapshots'),
    opts.cdpUrl,
    (e) => events.emit(e),
    telemetry,
  );
  // The callback only runs after construction, so it may refer to `registry`.
  const registry: ReviewRegistry = new ReviewRegistry(store, (e) => {
    events.emit(e);
    // A review that (re)resolved may have a new build: learn the devices its
    // stories declare, then capture its canvas.
    if (e.type === 'review-changed')
      for (const id of e.ids) {
        noteState(id);
        prepare(id);
        const detail = registry.detail(id);
        if (detail?.state === 'ok' && detail.storybook && detail.buildId)
          void bars.check(detail.storybook, detail.buildId);
      }
  });
  const bars = new BarJobs(path.join(opts.stateDir, 'bars'), opts.cdpUrl, (origin, build) => {
    const ids = registry
      .list(true)
      .filter((r) => r.storybook === origin && r.buildId === build)
      .map((r) => r.id);
    if (ids.length) events.emit({ type: 'review_updated', ids });
  });
  registry.bars = bars;
  const prepareBars = () => {
    for (const r of registry.list(true))
      if (r.state === 'ok' && r.storybook && r.buildId) void bars.check(r.storybook, r.buildId);
  };
  const barPoll = setInterval(prepareBars, 5000);
  const declaring = new Set<string>();
  // Review state transitions (invalid/missing/unreachable) are warnings worth analysing.
  const lastState = new Map<string, string>();
  const noteState = (id: string) => {
    const d = registry.detail(id);
    if (!d || lastState.get(id) === d.state) return;
    lastState.set(id, d.state);
    if (d.state !== 'ok' && d.state !== 'loading')
      telemetry.record({
        level: 'warning',
        source: 'server',
        event: 'server.review_state',
        msg: (d.message ?? d.state).slice(0, 300),
        attrs: { review: id, state: d.state, errors: d.errors.length },
      });
  };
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
    const t0 = performance.now();
    snapshots
      .declaredDevices(storybook)
      .then((devices) => {
        telemetry.record({
          level: 'info',
          source: 'server',
          event: 'perf.declared_devices',
          attrs: { duration_ms: Math.round(performance.now() - t0), stories: Object.keys(devices).length },
        });
        return devices;
      })
      .catch((err) => {
        console.error('declared devices failed', storybook, err instanceof Error ? err.message : err);
        telemetry.record({
          level: 'error',
          source: 'server',
          event: 'server.declared_devices_failed',
          msg: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300),
          attrs: { review: id },
        });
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
    maxRequestBodySize: RENDER_BODY_BYTES,
    idleTimeout: 0,
    fetch: createFetchHandler({
      registry,
      canvases,
      canvasJobs: canvasVerifier.jobs,
      canvasPreviews,
      canvasRenders: renders,
      snapshots,
      hostDir: opts.hostDir,
      hostOrigin: opts.hostOrigin,
      legacyOrigins: opts.legacyOrigins ?? [],
      telemetry,
      csrfToken,
      events,
    }),
  });
  const sockPath = path.join(opts.runtimeDir, 'agent.sock');
  const sock = startAgentSocket(sockPath, {
    registry,
    canvases,
    canvasPreviews: {
      purge(id) {
        renders.purge(id);
        canvasPreviews.purge(id);
      },
    },
    canvasVerifier,
    navigateCanvas: (target) => events.navigateCanvas(target),
    hostOrigin: opts.hostOrigin,
    emit: (e) => events.emit(e),
    navigate: (t) => events.navigate(t),
    allowedUids: opts.agentUids,
    telemetryDir: telemetry.dir,
    velaBin: opts.velaBin ?? null,
  });
  console.log(`construct serving ${opts.hostOrigin} on ${opts.listen}:${server.port}; agent socket ${sockPath}`);

  return {
    stop() {
      telemetry.stop();
      clearInterval(barPoll);
      clearInterval(poll);
      clearInterval(sbPoll);
      clearInterval(canvasPoll);
      void Promise.all([renders.close(), canvasPreviews.close()]).finally(() => canvases.close());
      server.stop(true);
      sock.close();
      store.close();
    },
  };
}
