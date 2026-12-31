/** `construct serve`: wire the projection, store, HTTPS surface, SSE, and agent socket. */
import { createHmac, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { LIMITS } from '../shared/limits';
import type { DevFetcher } from './canvas-index';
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
  return createHmac('sha256', secret).update('construct csrf v1').digest('base64url');
}

export function serve(opts: ServeOptions): { stop(): void } {
  fs.mkdirSync(opts.stateDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(opts.runtimeDir, { recursive: true });
  const dbFile = path.join(opts.stateDir, 'registry.sqlite');
  const store = new ReviewStore(dbFile);
  const events = new EventHub();
  // Errors and performance for later AI analysis (Vela LogFs, local only).
  const telemetry = new Telemetry(path.join(opts.stateDir, 'telemetry'), { velaBin: opts.velaBin ?? null });
  telemetry.start();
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
  renders = new CanvasRenders(
    path.join(opts.stateDir, 'canvas-previews.sqlite'),
    canvases,
    canvasVerifier,
    (e) => events.emit(e),
    telemetry,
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
    if (e.type === 'review-changed')
      for (const id of e.ids) {
        noteState(id);
        const detail = registry.detail(id);
        if (detail) snapshots.enqueue(detail);
      }
  });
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
  let sitesBusy = false;
  const pollSites = async () => {
    if (sitesBusy) return;
    sitesBusy = true;
    try {
      await registry.pollSites();
    } finally {
      sitesBusy = false;
    }
  };
  void pollFiles();
  const poll = setInterval(() => void pollFiles(), LIMITS.filePollMs);
  const sitePoll = setInterval(() => void pollSites(), LIMITS.sitePollMs);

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
      canvasRenders: renders,
      snapshots,
      hostDir: opts.hostDir,
      hostOrigin: opts.hostOrigin,
      telemetry,
      csrfToken,
      events,
    }),
  });
  const sockPath = path.join(opts.runtimeDir, 'agent.sock');
  const sock = startAgentSocket(sockPath, {
    registry,
    canvases,
    canvasRenders: renders,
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
      snapshots.close();
      clearInterval(poll);
      clearInterval(sitePoll);
      clearInterval(canvasPoll);
      void renders.close().finally(() => canvases.close());
      server.stop(true);
      sock.close();
      store.close();
    },
  };
}
