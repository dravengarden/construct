// Owner-process only. The service owns neither the Vite/Avalonia process nor
// this writer; route, socket and test adapter dependencies are explicit.
import fs from 'node:fs';
import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isAvaloniaBootValid } from '../../packages/construct-core/src/avalonia';
import { decodeFrameUrl } from '../../packages/construct-core/src/frame-request';
import { decodeLayoutMutation, INDEX_BYTES, MUTATION_BYTES } from '../../packages/construct-core/src/layout-contract';
import {
  type CommitGrant,
  type DevLease,
  httpsOriginSchema,
  isAvaloniaCanvasSource,
  isAvaloniaMember,
  leaseSchema,
  localTestOriginSchema,
  type RouteClaim,
  type RouteReceipt,
} from '../../packages/construct-core/src/registry-contract';
import type { DevViteOptions, startDevVite } from '../../packages/scripts/dev-vite';
import {
  type ConditionalRouteClient,
  newRouteIncarnation,
  routeOperationId,
  routeRetire,
  sameRoute,
} from '../../service/canvas-routes';
import { HawkRouteError } from '../../service/hawk-routes';
import { monotonicMs, verifyLayoutCapability } from '../../shared/canvasCapabilities';
import { CanvasInputError, hashData, isAvaloniaCanvasPath, isWebCanvasPath } from '../../shared/canvasPaths';
import { AvaloniaDevManager } from './avalonia';
import {
  type ControlDescriptor,
  clearControl,
  controlSocketPath,
  layoutError,
  publishControl,
  startOwnerControl,
} from './control';
import { DevIndexStore } from './dev-index';
import { formatDirectory } from './format-root';
import { LayoutWriter, type LayoutWriterHooks, type LeaseWindow } from './layout';
import { WorktreeMutationLock } from './lock';
import { projectRoot } from './project-root';
import { rendererDigest } from './renderer-digest';
import { graphScope } from './scoped-graph';
import { Worktree } from './worktree';

export interface OwnerDevAdapters {
  routes: ConditionalRouteClient;
  origin(endpoint: RouteClaim['endpoint'], incarnation: string): string | Promise<string>;
  agent(request: unknown): Promise<unknown>;
  hostOrigin: string;
  formatRoot?: string;
  testStateRoot?: string;
  writerHooks?: LayoutWriterHooks;
  signal?: AbortSignal;
}
export interface OwnerDev {
  incarnation: string;
  endpoint: RouteClaim['endpoint'];
  origin: string;
  sessionId: string;
  writeFence: number;
  controlSocket: string;
  stop(): Promise<void>;
  done: Promise<void>;
}
function errorResponse(error: unknown, status = 409, headers: HeadersInit = {}) {
  return Response.json({ error: layoutError(error) }, { status, headers });
}
function currentFence(lease: DevLease) {
  return { sessionId: lease.sessionId, incarnation: lease.incarnation, writeFence: lease.writeFence };
}
function credential(lease: DevLease) {
  return { sessionId: lease.sessionId, incarnation: lease.incarnation, lease: lease.lease };
}
function writeJson(res: ServerResponse, value: unknown, status = 200, max = INDEX_BYTES) {
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > max) {
    res.statusCode = 413;
    res.end('Response exceeds bound');
    return;
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(data);
}
async function readBoundedBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MUTATION_BYTES) throw new Error('Layout request exceeds 64 KiB');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}
async function startPureAvaloniaServer(options: {
  hostOrigin: string;
  origin(endpoint: { host: '127.0.0.1'; port: number }): string | Promise<string>;
  identity(): unknown;
  index(): unknown | Promise<unknown>;
  layout(request: Request): Promise<Response>;
  avaloniaAsset(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void>;
  avaloniaFrameHtml(url: URL): Promise<string | undefined>;
}) {
  const listener = httpServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const pathname = url.pathname;
      if (pathname === '/__construct/v2/layout') {
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers))
          if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        const method = req.method ?? 'GET';
        let bytes: Buffer | undefined;
        if (method === 'POST') {
          if (Number(req.headers['content-length'] ?? 0) > MUTATION_BYTES) {
            writeJson(res, { error: { code: 'too_large' } }, 413);
            return;
          }
          try {
            bytes = await readBoundedBody(req);
          } catch {
            writeJson(res, { error: { code: 'too_large' } }, 413);
            return;
          }
        }
        const response = await options.layout(
          new Request(url, { method, headers, ...(bytes ? { body: new Uint8Array(bytes) } : {}) }),
        );
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
        return;
      }
      if (pathname === '/__construct/v2/identity' || pathname === '/__construct/v2/index') {
        if (req.method !== 'GET' || url.search) {
          writeJson(res, { error: { code: 'invalid' } }, 400);
          return;
        }
        writeJson(res, pathname.endsWith('/identity') ? options.identity() : await options.index());
        return;
      }
      if (pathname.startsWith('/__construct/v2/avalonia/')) {
        await options.avaloniaAsset(req, res, url);
        return;
      }
      if (pathname.startsWith('/__construct/v2/frame/')) {
        if (req.method !== 'GET' || (req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'iframe')) {
          writeJson(res, { error: { code: 'invalid_frame_destination' } }, 403);
          return;
        }
        const html = await options.avaloniaFrameHtml(url);
        if (html === undefined) {
          writeJson(res, { error: { code: 'stale_frame' } }, 409);
          return;
        }
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': `frame-ancestors ${options.hostOrigin}; base-uri 'none'; form-action 'none'`,
          'origin-agent-cluster': '?1',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
        });
        res.end(html);
        return;
      }
      writeJson(res, { error: { code: 'not_found' } }, 404);
    })().catch((error) => {
      if (!res.headersSent) writeJson(res, { error: { code: 'invalid', message: String(error).slice(0, 512) } }, 422);
      else res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      listener.off('error', reject);
      resolve();
    });
  });
  const address = listener.address() as AddressInfo | undefined;
  if (address?.address !== '127.0.0.1') {
    listener.close();
    throw new Error('Expected loopback Avalonia listener');
  }
  const endpoint = { host: '127.0.0.1' as const, port: address.port };
  const origin = await options.origin(endpoint);
  return {
    endpoint,
    origin,
    async close() {
      listener.closeAllConnections();
      if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
    },
  };
}
export async function startOwnerDev(cwd: string, adapters: OwnerDevAdapters): Promise<OwnerDev> {
  if (
    !httpsOriginSchema.safeParse(adapters.hostOrigin).success &&
    !localTestOriginSchema.safeParse(adapters.hostOrigin).success
  )
    throw new CanvasInputError('InvalidHost', '.', 'Expected exact configured Host origin');
  if (adapters.signal?.aborted)
    throw new CanvasInputError('Cancelled', '.', 'Dev startup cancelled before lock acquisition', true);
  const tree = Worktree.select(cwd);
  const incarnation = newRouteIncarnation();
  const lock = new WorktreeMutationLock(tree, adapters.testStateRoot);
  const cacheDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-dev-'));
  let avalonia: AvaloniaDevManager | undefined;
  let indexes!: DevIndexStore;
  let server: { endpoint: RouteClaim['endpoint']; origin: string; close(): Promise<void> } | undefined;
  let route: RouteReceipt | undefined;
  let lease: LeaseWindow | undefined;
  let descriptor: ControlDescriptor | undefined;
  let control: Awaited<ReturnType<typeof startOwnerControl>> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let immediateRenewTimer: ReturnType<typeof setTimeout> | undefined;
  let renewing = false,
    stopping = false,
    startupReady = false;
  let renewTail: Promise<unknown> = Promise.resolve();
  let shutdown: Promise<void> | undefined;
  const inFlight = new Set<Promise<unknown>>();
  let resolveDone!: () => void, rejectDone!: (error: unknown) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  // The startup path awaits shutdown itself; avoid an unobserved rejection
  // if startup fails before a caller can attach the done waiter.
  void done.catch(() => undefined);

  const onAbort = () => {
    // Only invoke one-shot stop() after startupReady so startup can roll back
    // any in-flight listener/route/lease acquisition without racing stop().
    if (startupReady) void stop().catch(() => undefined);
    else avalonia?.cancelInFlight();
  };
  adapters.signal?.addEventListener('abort', onAbort, { once: true });
  const checkNotAborted = (stage: string) => {
    if (stopping || adapters.signal?.aborted)
      throw new CanvasInputError('Cancelled', '.', `Dev startup cancelled during ${stage}`, true);
  };

  const active = () => (!stopping && lease && performance.now() < lease.expiresAt ? lease : undefined);
  const acceptLease = (value: unknown, started: number) => {
    const parsed = leaseSchema.parse(value);
    if (
      parsed.incarnation !== incarnation ||
      parsed.validForMs <= 0 ||
      (lease &&
        (parsed.sessionId !== lease.value.sessionId ||
          parsed.lease !== lease.value.lease ||
          parsed.writeFence !== lease.value.writeFence))
    )
      throw new CanvasInputError('StaleLease', tree.root, 'Registry returned different or expired lease', true);
    lease = { value: parsed, expiresAt: started + parsed.validForMs };
    return lease;
  };
  function renew(installedFence?: number) {
    const next = renewTail.then(async () => {
      const current = active();
      if (!current || !route) throw new Error('No current lease');
      // Extend the same X1 receipt before asking the registry to extend its
      // separate lease. A retired/expired claim must never be re-created.
      if (!sameRoute(await adapters.routes.renew(route), route))
        throw new CanvasInputError('Route', '.', 'Conditional route renewal mismatch', true);
      if (!active()) throw new Error('Lease expired or dev stopping during route renewal');
      const started = performance.now();
      const value = await adapters.agent({
        op: 'dev-renew',
        ...credential(current.value),
        ...(installedFence === undefined ? {} : { installedFence }),
      });
      if (stopping) throw new Error('Dev stopping');
      return acceptLease(value, started);
    });
    renewTail = next.catch(() => undefined);
    return next;
  }
  function triggerImmediateRenew() {
    if (stopping || !startupReady || !active() || immediateRenewTimer !== undefined) return;
    immediateRenewTimer = setTimeout(() => {
      immediateRenewTimer = undefined;
      if (stopping || !startupReady || !active()) return;
      void renew().catch(() => undefined);
    }, 25);
  }
  function startHeartbeat() {
    heartbeat = setInterval(() => {
      if (renewing || stopping) return;
      renewing = true;
      void renew()
        .catch((error) => {
          // A killed or timed-out route command proves nothing about the
          // claim. Try again while the lease is current; a real refusal or
          // an expired lease still retires this incarnation.
          if (startupReady && active() && error instanceof HawkRouteError && error.code === 'transport') {
            console.error('Route renewal did not answer; retrying within the current lease');
            return;
          }
          if (startupReady)
            return stop(
              new CanvasInputError(
                'LeaseLost',
                '.',
                `Dev lease lost, restart construct dev: ${error instanceof Error ? error.message : String(error)}`,
                true,
              ),
            );
          // Startup still owns its lock/route cleanup. Abort further
          // acquisition if a pending lease is retired during fence handoff.
          stopping = true;
        })
        .finally(() => {
          renewing = false;
        })
        .catch(() => undefined);
    }, 5000);
  }
  let writer!: LayoutWriter;
  async function refreshIndex() {
    const result = await lock.indexSnapshot(() => indexes.scan());
    if (result.acquired) return result.value;
    return indexes.snapshot();
  }
  function changed() {
    if (stopping || refreshTimer !== undefined) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      if (stopping) return;
      const prior = indexes.snapshot()?.indexRevision;
      void refreshIndex()
        .then((next) => {
          // Publish a changed index promptly through the existing attested lease.
          if (next && next.indexRevision !== prior) triggerImmediateRenew();
        })
        .catch(() => undefined);
    }, 50);
  }
  function notifyAvaloniaUpdate() {
    if (stopping) return;
    void refreshIndex()
      .then(() => triggerImmediateRenew())
      .catch(() => undefined);
  }
  async function write(mutation: unknown) {
    const accepted = decodeLayoutMutation(mutation);
    if (!accepted || !active()?.value.writeReady)
      throw new CanvasInputError('StaleLease', tree.root, 'No current registered writer or invalid mutation', true);
    const canvas = (await refreshIndex())?.canvases.find((c) => c.id === accepted.canvasId);
    if (canvas?.status !== 'static-only')
      throw new CanvasInputError('InvalidCanvas', tree.root, 'Canvas not currently indexed', true);
    const operation = writer.write(canvas.path, accepted);
    inFlight.add(operation);
    void operation.finally(() => inFlight.delete(operation)).catch(() => undefined);
    const persisted = await operation;
    notifyAvaloniaUpdate();
    return persisted;
  }
  const cors = { 'access-control-allow-origin': adapters.hostOrigin, vary: 'Origin', 'cache-control': 'no-store' };
  async function layout(request: Request) {
    if (request.headers.get('origin') !== adapters.hostOrigin)
      return errorResponse(new CanvasInputError('Origin', '.', 'Exact Host origin required'), 403);
    if (request.method === 'OPTIONS') {
      if (request.headers.get('access-control-request-method') !== 'POST')
        return new Response(null, { status: 403, headers: cors });
      return new Response(null, {
        status: 204,
        headers: {
          ...cors,
          'access-control-allow-methods': 'POST',
          'access-control-allow-headers': 'content-type, authorization',
        },
      });
    }
    if (
      request.method !== 'POST' ||
      !request.headers.get('content-type')?.startsWith('application/json') ||
      new URL(request.url).search
    )
      return errorResponse(new CanvasInputError('InvalidMutation', '.', 'Expected direct JSON POST'), 400, cors);
    try {
      const current = active();
      const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
      if (!current?.value.writeReady || !token)
        throw new CanvasInputError('StaleLease', '.', 'Current layout capability required', true);
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength > MUTATION_BYTES) throw new CanvasInputError('OverLimit', '.', 'Request exceeds 64 KiB');
      const mutation = decodeLayoutMutation(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
      if (!mutation) throw new CanvasInputError('InvalidMutation', '.', 'Invalid bounded layout mutation');
      if (
        !verifyLayoutCapability(
          current.value.lease,
          token,
          { ...currentFence(current.value), canvasId: mutation.canvasId },
          monotonicMs(),
        )
      )
        throw new CanvasInputError('StaleCapability', '.', 'Expired or mismatched layout capability', true);
      return Response.json(await write(mutation), { headers: cors });
    } catch (error) {
      return errorResponse(error, error instanceof CanvasInputError && !error.operational ? 400 : 409, cors);
    }
  }
  async function avaloniaFrameHtml(url: URL): Promise<string | undefined> {
    if (!avalonia) return;
    const current = active();
    if (!current || !route) return;
    try {
      if (!sameRoute(await adapters.routes.read(route.origin), route)) return;
    } catch {
      return;
    }
    const request = await decodeFrameUrl(url);
    if (!request || !active() || request.address.sessionId !== current.value.sessionId) return;
    if (!isAvaloniaBootValid(request.boot)) return;
    const snapshot = await lock.indexSnapshot(() => indexes.scan());
    if (!snapshot.acquired) return;
    const canvas = snapshot.value.canvases.find((c) => c.id === request.address.canvasId);
    if (!canvas || !isAvaloniaCanvasSource(canvas) || canvas.status !== 'static-only') return;
    const member = canvas.members.find((m) => m.id === request.address.memberId);
    if (
      !member ||
      !isAvaloniaMember(member) ||
      member.status !== 'static-only' ||
      member.graphId !== request.address.graphId ||
      member.graphRevision !== request.address.graphRevision ||
      member.sourceRevision !== request.address.sourceRevision
    )
      return;
    return avalonia.frameHtml(
      canvas,
      member,
      request.boot,
      request.identity,
      request.address.assignmentId,
      adapters.hostOrigin,
    );
  }
  async function frame(url: URL): ReturnType<DevViteOptions['frame']> {
    const current = active();
    if (!current || !route) return;
    try {
      if (!sameRoute(await adapters.routes.read(route.origin), route)) return;
    } catch {
      return;
    }
    const request = await decodeFrameUrl(url);
    if (!request || !active() || request.address.sessionId !== current.value.sessionId) return;
    const snapshot = await lock.indexSnapshot(() => indexes.scan());
    if (!snapshot.acquired) return;
    const canvas = snapshot.value.canvases.find((c) => c.id === request.address.canvasId);
    const member = canvas?.members.find((m) => m.id === request.address.memberId);
    if (
      canvas?.status !== 'static-only' ||
      member?.status !== 'static-only' ||
      member.graphId !== request.address.graphId ||
      member.graphRevision !== request.address.graphRevision ||
      member.sourceRevision !== request.address.sourceRevision
    )
      return;
    const scope = graphScope(member.graphId, member.graphRevision);
    const graph = indexes.graph(scope);
    if (!graph) return;
    const patterns = [...new Set(canvas.members.flatMap((m) => (m.key[0] === 'comparison' ? [m.key[4]] : [])))].sort();
    const directory = path.posix.dirname(canvas.path);
    const keys = [
      ...new Set(canvas.members.flatMap((m) => (m.variant ? [`./${path.posix.relative(directory, m.variant)}`] : []))),
    ].sort();
    if (isAvaloniaCanvasSource(canvas)) return;
    const flow = member.key[0] === 'frame' ? canvas.sections.find((s) => s.title === member.key[1])?.flow : undefined;
    const flowIndex = flow?.indexOf(member.title) ?? -1;
    const flowRole =
      flowIndex < 0 ? undefined : flowIndex === flow!.length - 1 ? ('terminal' as const) : ('nonterminal' as const);
    return {
      config: {
        boot: request.boot,
        ...(flowRole ? { flowRole } : {}),
        identity: request.identity,
        memberId: member.id,
        storyId: member.assignment.story,
        story: member.story,
        assignmentId: request.address.assignmentId,
        hostOrigin: adapters.hostOrigin,
      },
      previewPath: graph.previewPath,
      storyPath: graph.storyPath,
      scope,
      glob: { canvasPath: canvas.path, patterns, keys },
    };
  }
  function stop(lost?: Error) {
    if (shutdown) return shutdown;
    stopping = true;
    adapters.signal?.removeEventListener('abort', onAbort);
    if (heartbeat) clearInterval(heartbeat);
    if (refreshTimer !== undefined) clearTimeout(refreshTimer);
    if (immediateRenewTimer !== undefined) clearTimeout(immediateRenewTimer);
    const retiring = lease;
    lease = undefined;
    shutdown = (async () => {
      const errors: unknown[] = [];
      await renewTail;
      if (retiring)
        try {
          await adapters.agent({ op: 'dev-unregister', ...credential(retiring.value) });
        } catch {
          /* stale/offline registry cannot grant new writes */
        }
      await Promise.allSettled([...inFlight]);
      if (descriptor)
        try {
          await clearControl(lock, descriptor);
        } catch (error) {
          errors.push(error);
        }
      if (control)
        try {
          await control.close();
        } catch (error) {
          errors.push(error);
        }
      if (server)
        try {
          await server.close();
        } catch (error) {
          errors.push(error);
        }
      if (avalonia)
        try {
          await avalonia.close();
        } catch (error) {
          errors.push(error);
        }
      if (route)
        try {
          await adapters.routes.remove(routeRetire(route));
          if (sameRoute(await adapters.routes.read(route.origin), route))
            throw new Error('Conditional route retirement not verified');
        } catch (error) {
          errors.push(error);
        }
      fs.rmSync(cacheDir, { recursive: true, force: true });
      tree.close();
      if (errors.length) throw new AggregateError(lost ? [lost, ...errors] : errors, 'Dev cleanup incomplete');
      if (lost) throw lost;
    })();
    shutdown.then(resolveDone, rejectDone);
    return shutdown;
  }
  try {
    const discovered = tree.discover();
    const webPaths = discovered.filter(isWebCanvasPath);
    const projects = [...new Set(webPaths.map((p) => projectRoot(tree, p)))].sort();
    const digests = (projects.length ? projects : ['']).map((p) =>
      rendererDigest(formatDirectory(adapters.formatRoot), path.join(tree.root, p), tree.root),
    );
    const digest = digests.length === 1 ? digests[0] : hashData(digests);
    const avaloniaPaths = discovered.filter(isAvaloniaCanvasPath);
    if (avaloniaPaths.length > 0) {
      avalonia = new AvaloniaDevManager(
        tree,
        lock,
        incarnation,
        cacheDir,
        {
          onBuildPublished: notifyAvaloniaUpdate,
          onLayoutChanged: notifyAvaloniaUpdate,
        },
        adapters.signal,
      );
      await avalonia.initialBuild(avaloniaPaths);
      checkNotAborted('initial Avalonia build');
    }
    indexes = new DevIndexStore(tree, incarnation, avalonia);
    writer = new LayoutWriter(
      tree,
      lock,
      {
        current: active,
        async authorize(request) {
          if (!active()) return;
          try {
            return (await adapters.agent(request)) as CommitGrant;
          } catch {
            return;
          }
        },
      },
      adapters.writerHooks,
      avalonia,
    );
    // Initial static index is bounded before a listener or route is acquired.
    const initialIndex = await lock.indexSnapshot(() => indexes.scan(), true);
    if (!initialIndex.acquired) throw new Error('Complete initial publication unavailable');
    checkNotAborted('initial index scan');
    if (webPaths.length === 0 && avaloniaPaths.length > 0 && avalonia) {
      // Pure C# Avalonia worktree: skip starting Vite completely.
      server = await startPureAvaloniaServer({
        hostOrigin: adapters.hostOrigin,
        origin: (endpoint) => adapters.origin(endpoint, incarnation),
        identity: () => ({ protocol: 2, ownerUid: tree.ownerUid, incarnation, endpoint: server?.endpoint }),
        index: () => indexes.snapshot() ?? refreshIndex(),
        layout,
        avaloniaAsset: (req, res, url) => avalonia!.handleAsset(req, res, url),
        avaloniaFrameHtml,
      });
    } else {
      const formatRoot = formatDirectory(adapters.formatRoot);
      const module = (await import(pathToFileURL(path.join(formatRoot, 'scripts/dev-vite.ts')).href)) as {
        startDevVite: typeof startDevVite;
      };
      server = await module.startDevVite({
        root: tree.root,
        formatRoot,
        cacheDir,
        hostOrigin: adapters.hostOrigin,
        origin: (endpoint) => adapters.origin(endpoint, incarnation),
        identity: () => ({ protocol: 2, ownerUid: tree.ownerUid, incarnation, endpoint: server?.endpoint }),
        index: refreshIndex,
        frame,
        layout,
        graph: (scope) => indexes.graph(scope),
        packages: () => indexes.packages(),
        changed,
        ...(avalonia
          ? {
              avaloniaAsset: (req, res, url) => avalonia!.handleAsset(req, res, url),
              avaloniaFrameHtml,
            }
          : {}),
      });
    }
    checkNotAborted('listener startup');
    const endpoint = server.endpoint;
    const claim: RouteClaim = {
      ownerUid: tree.ownerUid,
      incarnation,
      endpoint,
      origin: server.origin,
      operationId: routeOperationId(incarnation),
    };
    route = await adapters.routes.create(claim);
    checkNotAborted('route creation');
    if (
      !sameRoute(await adapters.routes.read(route.origin), route) ||
      !sameRoute(route, { ...claim, routeId: route.routeId })
    )
      throw new CanvasInputError('Route', '.', 'Conditional route read-back mismatch', true);
    checkNotAborted('route read-back');
    const started = performance.now();
    const initial = acceptLease(
      await adapters.agent({ op: 'dev-register', rendererDigest: digest, worktree: tree.root, incarnation, route }),
      started,
    );
    checkNotAborted('dev registration');
    startHeartbeat();
    const fence = currentFence(initial.value);
    await lock.installFence(fence, async () => {
      try {
        const current = await renew();
        return current.value.writeFence === fence.writeFence;
      } catch {
        return false;
      }
    });
    checkNotAborted('fence installation');
    const ready = await renew(fence.writeFence);
    if (!ready.value.writeReady) throw new Error('Registry did not accept installed fence');
    checkNotAborted('write-ready confirmation');
    descriptor = { ...fence, socketPath: controlSocketPath(lock, incarnation) };
    control = await startOwnerControl(descriptor, tree.ownerUid, write);
    checkNotAborted('control socket startup');
    await publishControl(lock, descriptor);
    checkNotAborted('control publication');
    startupReady = true;
    return {
      incarnation,
      endpoint,
      origin: route.origin,
      sessionId: fence.sessionId,
      writeFence: fence.writeFence,
      controlSocket: descriptor.socketPath,
      stop: () => stop(),
      done,
    };
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
}
