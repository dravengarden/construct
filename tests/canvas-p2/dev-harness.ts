import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ControlDescriptor } from '../../cli/canvas/control';
import { WorktreeMutationLock } from '../../cli/canvas/lock';
import { Worktree } from '../../cli/canvas/worktree';
import { agentRequest } from '../../cli/main';
import type {
  DevLease,
  RouteClaim,
  RouteReceipt,
  RouteRetire,
} from '../../packages/construct-core/src/registry-contract';
import { CanvasRegistry } from '../../service/canvas-registry';
import { CanvasRenders } from '../../service/canvas-renders';
import { ConditionalRouteFake } from '../../service/canvas-routes';
import { CanvasVerifier, type JobRunner } from '../../service/canvas-verifier';
import { createFetchHandler, EventHub } from '../../service/http';
import { ReviewRegistry } from '../../service/reviews';
import { startAgentSocket } from '../../service/socket';
import { ReviewStore } from '../../service/store';
import { installOwn } from './worktree-fixture';

export const formatRoot = path.resolve(import.meta.dir, '../../packages');
export const realCanvas = 'example/overview.canvas.ts';
export const realSidecar = 'example/overview.canvas.layout.json';
export const hostOrigin = 'https://construct.columbus.stormbird.xyz';
export const uid = process.getuid!();
type DevReady = {
  origin: string;
  incarnation: string;
  sessionId: string;
  writeFence: number;
  endpoint: { host: string; port: number };
  controlSocket: string;
};
export async function untilFile(file: string, timeout = 15000) {
  const deadline = performance.now() + timeout;
  while (!fs.existsSync(file)) {
    if (performance.now() > deadline) throw new Error(`Timed out: ${path.basename(file)}`);
    await Bun.sleep(15);
  }
}
export async function untilValue<T>(fn: () => T | undefined, timeout = 15000): Promise<T> {
  const deadline = performance.now() + timeout;
  for (;;) {
    const v = fn();
    if (v !== undefined) return v;
    if (performance.now() > deadline) throw new Error('Timed out waiting for registry');
    await Bun.sleep(20);
  }
}
// Compile/typecheck in a distinct CLI process, as in the product. A
// synchronous native compiler must not block the service's lease clock.
export async function ownerCli(cwd: string, socket: string, args: string[]) {
  const child = Bun.spawn([process.execPath, path.resolve(import.meta.dir, '../../cli/main.ts'), ...args], {
    cwd,
    env: { ...process.env, CONSTRUCT_SOCKET: socket },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exit, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exit, stdout, stderr };
}
// `project` places the adopter's files below the Git root, as in web/.
export function realTree(parent: string, name: string, project = '') {
  const root = path.join(parent, name);
  const files = path.join(root, project);
  const conformance = path.join(formatRoot, 'conformance');
  const liveMeasurement = path.join(conformance, 'example/measurement');
  const avaloniaDir = path.join(conformance, 'avalonia');
  const avaloniaHeadlessDir = path.join(conformance, 'avalonia-headless-check');
  fs.cpSync(conformance, files, {
    recursive: true,
    // These tests own their Canvas registrations and expected source count.
    filter: (source) => source !== liveMeasurement && source !== avaloniaDir && source !== avaloniaHeadlessDir,
  });
  installOwn(files, '@fontsource/roboto');
  fs.writeFileSync(
    path.join(files, 'package.json'),
    JSON.stringify({ name: 'construct-local-fixture', private: true, type: 'module' }),
  );
  fs.writeFileSync(
    path.join(files, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { jsx: 'react-jsx', moduleResolution: 'Bundler', target: 'ES2022' },
      exclude: ['**/drafts/**', 'node_modules', 'dist'],
    }),
  );
  execFileSync('git', ['init', '-q', root], { stdio: 'ignore' });
  const tree = Worktree.select(root),
    lock = new WorktreeMutationLock(tree);
  tree.close();
  return {
    root,
    lock,
    cleanLock() {
      // Test-only isolated worktree key, after every owner process has exited.
      for (const suffix of ['.dev.json', '.fence.json', '.lock', '.index.lock'])
        fs.rmSync(path.join(lock.root, `${lock.key}${suffix}`), { force: true });
      if (fs.existsSync(lock.root))
        for (const n of fs.readdirSync(lock.root))
          if (
            (n.startsWith(`${lock.key.slice(0, 24)}-`) && n.endsWith('.sock')) ||
            n.startsWith(`${lock.key}.plan-`) ||
            n.startsWith(`${lock.key}.promotion`)
          )
            fs.rmSync(path.join(lock.root, n), { force: true, recursive: true });
    },
  };
}
export async function devHarness(options?: {
  browserHost?: boolean;
  runner?: JobRunner;
  cdpUrl?: string;
  prerender?: boolean;
  testFetch?: (request: Request) => Response | undefined | Promise<Response | undefined>;
}) {
  const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-p2-dev-'));
  const route = new ConditionalRouteFake(true);
  let refuse = false;
  const routeServer = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      try {
        const value = await req.json();
        const which = new URL(req.url).pathname;
        let result: unknown;
        if (which === '/create') {
          if (refuse) throw new Error('Injected conditional route refusal');
          route.authorize(value as RouteClaim);
          result = await route.create(value as RouteClaim);
        } else if (which === '/renew') result = await route.renew(value as RouteReceipt);
        else if (which === '/read') result = (await route.read(value as string)) ?? null;
        else if (which === '/remove') result = await route.remove(value as RouteRetire);
        else throw new Error('Unknown fake route op');
        return Response.json({ ok: true, result });
      } catch (error) {
        return Response.json({ ok: false, error: String(error) }, { status: 409 });
      }
    },
  });
  let hostFetch: ReturnType<typeof createFetchHandler>;
  const hostServer = options?.browserHost
    ? Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        idleTimeout: 0,
        async fetch(req) {
          return (await options.testFetch?.(req)) ?? hostFetch(req);
        },
      })
    : undefined;
  const effectiveHostOrigin = hostServer ? `http://127.0.0.1:${hostServer.port}` : hostOrigin;
  const hostDir = hostServer ? path.resolve(import.meta.dir, '../../host/dist') : null;
  const events = new EventHub();
  const registry = new CanvasRegistry(path.join(scratch, 'canvas.sqlite'), {
    routes: route,
    localTest: true,
    emit: (e) => {
      events.emit(e);
      if (options?.prerender && e.type === 'canvas-changed') for (const id of e.ids) renders.changed(id);
    },
  });
  const verifier = new CanvasVerifier(registry, effectiveHostOrigin, hostDir, options?.runner ?? null, options?.cdpUrl);
  const renders = new CanvasRenders(path.join(scratch, 'previews.sqlite'), registry, verifier, (e) => events.emit(e));
  const legacyStore = new ReviewStore(path.join(scratch, 'legacy.sqlite')),
    legacy = new ReviewRegistry(legacyStore, () => undefined);
  const sockPath = path.join(scratch, 'agent.sock');
  const socket = startAgentSocket(sockPath, {
    registry: legacy,
    canvases: registry,
    hostOrigin: effectiveHostOrigin,
    canvasVerifier: verifier,
    canvasRenders: renders,
    emit: (e) => events.emit(e),
    allowedUids: [uid],
  });
  if (!socket.listening) await once(socket, 'listening');
  hostFetch = createFetchHandler({
    registry: legacy,
    canvases: registry,
    hostDir,
    canvasJobs: verifier.jobs,
    canvasRenders: renders,
    events,
    hostOrigin: effectiveHostOrigin,
    csrfToken: 'test-csrf',
  });
  const trees: ReturnType<typeof realTree>[] = [];
  const processes: ReturnType<typeof spawnDev>[] = [];
  function spawnDev(tree: ReturnType<typeof realTree>, name: string, delayMs = 0, rollback = false) {
    const signals = path.join(scratch, name);
    fs.mkdirSync(signals);
    if (rollback) fs.writeFileSync(path.join(signals, 'rollback'), 'yes');
    const args = [
      process.execPath,
      path.join(import.meta.dir, 'dev-worker.ts'),
      tree.root,
      sockPath,
      `http://127.0.0.1:${routeServer.port}`,
      effectiveHostOrigin,
      signals,
      formatRoot,
    ];
    const trace = path.join(signals, 'trace');
    const cmd = delayMs
      ? [
          'strace',
          '-f',
          '-tt',
          '-T',
          '-e',
          'trace=renameat',
          '-e',
          `inject=renameat:delay_enter=${delayMs}ms:when=1`,
          '-o',
          trace,
          ...args,
        ]
      : args;
    const child = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe' });
    const stderr = new Response(child.stderr).text(),
      stdout = new Response(child.stdout).text();
    const ready = async (): Promise<DevReady> => {
      const result = await Promise.race([
        untilFile(path.join(signals, 'ready'), 60000).then(
          () => JSON.parse(fs.readFileSync(path.join(signals, 'ready'), 'utf8')) as DevReady,
        ),
        child.exited.then(async (exit) => {
          throw new Error(`Dev exited ${exit}: ${await stderr}\n${await stdout}`);
        }),
      ]);
      return result;
    };
    const lease = () => JSON.parse(fs.readFileSync(path.join(signals, 'lease-private'), 'utf8')) as DevLease;
    return {
      child,
      signals,
      trace,
      stderr,
      stdout,
      ready,
      lease,
      descriptor(info: DevReady): ControlDescriptor {
        return {
          sessionId: info.sessionId,
          incarnation: info.incarnation,
          writeFence: info.writeFence,
          socketPath: info.controlSocket,
        };
      },
      async stop() {
        if (child.exitCode === null) {
          try {
            const pid = Number(fs.readFileSync(path.join(signals, 'pid'), 'utf8'));
            process.kill(pid, 'SIGTERM');
          } catch {
            child.kill();
          }
          const completed = await Promise.race([child.exited.then(() => true), Bun.sleep(10000).then(() => false)]);
          if (!completed) {
            try {
              process.kill(Number(fs.readFileSync(path.join(signals, 'pid'), 'utf8')), 'SIGKILL');
            } catch {}
            child.kill();
            await child.exited;
          }
        }
        return child.exited;
      },
    };
  }
  return {
    scratch,
    registry,
    route,
    events,
    sockPath,
    hostFetch,
    hostOrigin: effectiveHostOrigin,
    verifier,
    renders,
    tree(name = 'repo', project = '') {
      const t = realTree(scratch, name, project);
      trees.push(t);
      return t;
    },
    dev(tree: ReturnType<typeof realTree>, name: string, delayMs = 0, rollback = false) {
      const p = spawnDev(tree, name, delayMs, rollback);
      processes.push(p);
      return p;
    },
    refuse() {
      refuse = true;
    },
    async retire(lease: DevLease) {
      return agentRequest(sockPath, {
        op: 'dev-unregister',
        sessionId: lease.sessionId,
        incarnation: lease.incarnation,
        lease: lease.lease,
      });
    },
    async capability(id: string) {
      const res = await hostFetch(
        new Request(`${effectiveHostOrigin}/api/canvases/${encodeURIComponent(id)}/layout-capability`, {
          method: 'POST',
          headers: { origin: effectiveHostOrigin, 'sec-fetch-site': 'same-origin', 'x-construct-csrf': 'test-csrf' },
        }),
      );
      if (!res.ok) throw new Error(`Capability failed: ${res.status} ${await res.text()}`);
      return (await res.json()) as { origin: string; capability: string; expiresInMs: number };
    },
    async dispose() {
      for (const p of processes) await p.stop();
      await new Promise<void>((resolve) => socket.close(() => resolve()));
      await renders.close();
      await registry.close();
      legacyStore.close();
      routeServer.stop(true);
      hostServer?.stop(true);
      for (const t of trees) t.cleanLock();
      fs.rmSync(scratch, { recursive: true, force: true });
    },
  };
}
