import { describe, expect, test } from 'bun:test';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { resolveCanvas } from '../../cli/canvas/static';
import { agentRequest, runCli } from '../../cli/main';
import { canonicalJson } from '../../packages/construct-core/src/identity';
import { canonicalLayout, INDEX_BYTES } from '../../packages/construct-core/src/layout-contract';
import {
  type DevIndex,
  type DevLease,
  leaseSchema,
  type RouteClaim,
  type RouteReceipt,
  type RouteRetire,
} from '../../packages/construct-core/src/registry-contract';
import { boundedDevFetch, type DevReadEndpoint } from '../../service/canvas-index';
import { CanvasRegistry } from '../../service/canvas-registry';
import {
  ConditionalRouteFake,
  newRouteIncarnation,
  ROUTE_RETIRE_MS,
  ROUTE_TTL_MS,
  routeOperationId,
} from '../../service/canvas-routes';
import { HawkRouteError } from '../../service/hawk-routes';
import { createFetchHandler, EventHub } from '../../service/http';
import { ReviewRegistry } from '../../service/reviews';
import { startAgentSocket } from '../../service/socket';
import { ReviewStore } from '../../service/store';
import { canvasNavigateSchema, canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes } from '../../shared/canvasPaths';
import type { ServerEvent } from '../../shared/types';
import { canvasPath, design, makeWorktree, sidecar } from './worktree-fixture';

const uid = process.getuid!();
const host = 'https://construct.columbus.stormbird.xyz';
const claim = (label: string, origin = 'https://dev-a.example.test', port = 41111): RouteClaim => {
  const incarnation = `${newRouteIncarnation()}-${label}`;
  return {
    ownerUid: uid,
    incarnation,
    origin,
    endpoint: { host: '127.0.0.1', port },
    operationId: routeOperationId(incarnation),
  };
};
const retire = (r: RouteReceipt): RouteRetire => ({
  origin: r.origin,
  ownerUid: r.ownerUid,
  incarnation: r.incarnation,
  routeId: r.routeId,
});
const leaseReq = (value: DevLease) => ({
  sessionId: value.sessionId,
  incarnation: value.incarnation,
  lease: value.lease,
});
type FakeDev = {
  receipt: RouteReceipt;
  tree: ReturnType<typeof makeWorktree>;
  revision: number;
  transform?: (index: DevIndex) => unknown;
  identity?: unknown;
  unavailable?: boolean;
};
async function registeredFixture() {
  const tree = makeWorktree();
  const route = new ConditionalRouteFake();
  const devs = new Map<string, FakeDev>();
  let time = 0,
    fetches = 0;
  const events = new EventHub(),
    seen: ServerEvent[] = [];
  events.subscribe((e) => seen.push(e));
  const fetcher = async (origin: string, endpoint: DevReadEndpoint) => {
    fetches++;
    const dev = devs.get(origin);
    if (!dev || dev.unavailable) throw new Error('offline test dev');
    if (endpoint === '/__construct/v2/identity')
      return (
        dev.identity ?? {
          protocol: 2,
          ownerUid: uid,
          incarnation: dev.receipt.incarnation,
          endpoint: dev.receipt.endpoint,
        }
      );
    const index = {
      incarnation: dev.receipt.incarnation,
      indexRevision: dev.revision,
      canvases: [resolveCanvas(dev.tree.tree, canvasPath, dev.receipt.incarnation)],
    };
    return dev.transform ? dev.transform(index) : index;
  };
  const file = path.join(tree.scratch, 'canvas.sqlite');
  const options = { routes: route, fetcher, now: () => time, emit: (e: ServerEvent) => events.emit(e) };
  let registry = new CanvasRegistry(file, options);
  const add = async (c: RouteClaim, f = tree) => {
    route.authorize(c);
    const receipt = await route.create(c);
    const dev = { receipt, tree: f, revision: 1 };
    devs.set(c.origin, dev);
    return dev as FakeDev;
  };
  const dev = await add(claim('one'));
  const register = (d = dev) => ({
    op: 'dev-register',
    worktree: d.tree.root,
    incarnation: d.receipt.incarnation,
    route: d.receipt,
  });
  const lease = async (d = dev) => leaseSchema.parse(await registry.request(uid, register(d)));
  return {
    tree,
    route,
    dev,
    add,
    register,
    lease,
    events,
    seen,
    advance(ms: number) {
      time += ms;
    },
    get fetches() {
      return fetches;
    },
    get registry() {
      return registry;
    },
    async restart() {
      await registry.close();
      registry = new CanvasRegistry(file, options);
    },
    async dispose() {
      await registry.close();
      tree.dispose();
    },
  };
}

describe('T2 conditional X1 target adapter', () => {
  test('current authority, absent-host conditional create, exact retry/read-back and compare-delete', async () => {
    const fake = new ConditionalRouteFake();
    const a = claim('a'),
      b = claim('b', a.origin, 41112);
    await expect(fake.create(a)).rejects.toThrow('authority');
    fake.authorize(a);
    const first = await fake.create(a);
    expect(await fake.create(a)).toEqual(first);
    expect(await fake.read(a.origin)).toEqual(first);
    fake.authorize(b);
    await expect(fake.create(b)).rejects.toThrow('conflict');
    expect(await fake.remove({ ...retire(first), routeId: 'wrong' })).toBe(false);
    fake.retire(uid, a.incarnation);
    expect(await fake.read(a.origin)).toBeUndefined();
    await expect(fake.create(a)).rejects.toThrow('authority');
    expect(await fake.remove(retire(first))).toBe(true);
    const second = await fake.create(b);
    expect(second.routeId).not.toBe(first.routeId);
    expect(await fake.remove(retire(first))).toBe(true); // prior receipt, not a hostname delete
    expect(await fake.remove({ ...retire(first), routeId: 'another' })).toBe(false);
    expect(await fake.read(a.origin)).toEqual(second);
    expect(() => fake.authorize(a)).toThrow('Retired');
  });
  test('route TTL is not extended by create retries; exact renew, expiry and retirement match X1', async () => {
    let now = Date.now();
    const fake = new ConditionalRouteFake(false, () => now);
    const a = claim('expiry');
    now = Date.now();
    fake.authorize(a);
    const first = await fake.create(a);
    now += ROUTE_TTL_MS - 1;
    expect(await fake.create(a)).toEqual(first);
    now++;
    expect(await fake.read(a.origin)).toBeUndefined();
    await expect(fake.create(a)).rejects.toThrow('authority');
    await expect(fake.renew(first)).rejects.toThrow('authority');
    expect(await fake.remove(retire(first))).toBe(true);
    const incarnation = `${now}-successor`;
    const b = { ...a, incarnation, operationId: routeOperationId(incarnation) };
    fake.authorize(b);
    const second = await fake.create(b);
    now += ROUTE_TTL_MS - 1;
    expect(await fake.renew(second)).toEqual(second);
    now++;
    expect(await fake.read(b.origin)).toEqual(second);
    await expect(fake.renew(first)).rejects.toThrow('authority');
    expect(await fake.remove(retire(first))).toBe(true);
    expect(await fake.read(b.origin)).toEqual(second);
    expect(await fake.remove(retire(second))).toBe(true);
    expect(() => fake.authorize(b)).toThrow('Retired');
    now += ROUTE_RETIRE_MS + 1;
    expect(await fake.remove(retire(second))).toBe(false);
    expect(() => fake.authorize(a)).toThrow('Retired incarnation age');
  });
  test('fixed bounded transport only; refuses redirect/oversize without reading another endpoint', async () => {
    let extra = 0;
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const p = new URL(req.url).pathname;
        if (p === '/__construct/v2/identity') return Response.redirect(new URL('/extra', req.url));
        if (p === '/__construct/v2/index') return new Response('x'.repeat(INDEX_BYTES + 1));
        extra++;
        return Response.json({ unexpected: true });
      },
    });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      await expect(boundedDevFetch(origin, '/__construct/v2/identity')).rejects.toThrow();
      expect(extra).toBe(0);
      await expect(boundedDevFetch(origin, '/__construct/v2/index')).rejects.toThrow('5 MiB');
    } finally {
      server.stop(true);
    }
  });
});

describe('T2 registry, attested lease and durable fences', () => {
  test('verified route/owner/id, idempotent registration and renewal, serialized one-use commit grants', async () => {
    const f = await registeredFixture();
    try {
      const unknown = { ...f.register(), route: { ...f.dev.receipt, routeId: 'unverified' } };
      await expect(f.registry.request(uid, unknown)).rejects.toMatchObject({ code: 'route' });
      expect(f.fetches).toBe(0);
      await expect(f.registry.request(uid + 1, f.register())).rejects.toMatchObject({ code: 'forbidden' });
      f.dev.identity = { protocol: 2, ownerUid: uid, incarnation: 'wrong', endpoint: f.dev.receipt.endpoint };
      await expect(f.lease()).rejects.toMatchObject({ code: 'route' });
      f.dev.identity = undefined;
      const first = await f.lease();
      expect(first).toMatchObject({ writeFence: 1, writeReady: false });
      expect(await f.lease()).toEqual(first);
      const next = await f.add(claim('two', 'https://dev-b.example.test', 41112));
      await expect(f.lease(next)).rejects.toMatchObject({ code: 'conflict' });
      const c = f.registry.list()[0]!;
      expect(c.status).toBe('live');
      const detail = f.registry.detail(c.id)!;
      expect(detail.members[0]?.bar).toBe(false);
      expect(JSON.stringify(detail)).not.toContain('definePreview');
      const req = {
        op: 'dev-authorize-layout-commit',
        ...leaseReq(first),
        writeFence: 1,
        canvasId: c.id,
        semanticRevision: detail.semanticRevision,
        layoutRevision: detail.layout.revision,
        mutationId: 'first',
      };
      await expect(f.registry.request(uid, req)).rejects.toMatchObject({ code: 'stale' });
      await expect(
        f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first), installedFence: 2 }),
      ).rejects.toMatchObject({ code: 'stale' });
      await expect(f.registry.request(uid + 1, { op: 'dev-renew', ...leaseReq(first) })).rejects.toMatchObject({
        code: 'stale',
      });
      const ready = leaseSchema.parse(
        await f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first), installedFence: 1 }),
      );
      expect(ready.writeReady).toBe(true);
      f.advance(1000);
      expect((await f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first) })) as DevLease).toMatchObject({
        lease: first.lease,
        writeFence: 1,
        validForMs: 20000,
      });
      const grant = await f.registry.request(uid, req);
      expect(grant).toMatchObject({ sessionId: first.sessionId, writeFence: 1, mutationId: 'first' });
      await expect(f.registry.request(uid, req)).rejects.toMatchObject({ code: 'stale' });
      await expect(
        f.registry.request(uid, { ...req, mutationId: 'other', layoutRevision: hashBytes('stale') }),
      ).rejects.toMatchObject({ code: 'conflict' });
      await expect(f.registry.request(uid, { ...req, lease: 'wrong' })).rejects.toMatchObject({ code: 'stale' });
      // Retirement and grant issuance share one serialized registry ordering.
      const calls = await Promise.allSettled([
        f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(first) }),
        f.registry.request(uid, { ...req, mutationId: 'after-retirement' }),
      ]);
      expect(calls[0]?.status).toBe('fulfilled');
      expect(calls[1]?.status).toBe('rejected');
      expect(f.registry.detail(c.id)?.status).toBe('offline');
      const successor = await f.lease(next);
      expect(successor.writeFence).toBe(2);
      expect(successor.writeReady).toBe(false);
      await expect(f.registry.request(uid, { ...req, mutationId: 'old' })).rejects.toMatchObject({ code: 'stale' });
    } finally {
      await f.dispose();
    }
  });
  test('graph revision regression and same-index graph disagreement cannot become current', async () => {
    const f = await registeredFixture();
    try {
      await f.lease();
      const id = f.registry.list()[0]!.id;
      f.dev.transform = (index) => ({
        ...index,
        canvases: index.canvases.map((c) => ({ ...c, members: c.members.map((m) => ({ ...m, graphRevision: 2 })) })),
      });
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.members[0]?.graphRevision).toBe(2);
      f.dev.transform = undefined;
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('invalid');
      expect(f.registry.detail(id)?.members[0]?.graphRevision).toBe(2);
      f.dev.transform = (index) => ({
        ...index,
        canvases: index.canvases.map((c) => ({
          ...c,
          members: c.members.map((m, i) => ({ ...m, graphRevision: i === 0 ? 3 : 4 })),
        })),
      });
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('invalid');
    } finally {
      await f.dispose();
    }
  });
  test('unverifiable route read retires the session without another probe or a resurrected lease', async () => {
    const f = await registeredFixture();
    try {
      const first = await f.lease();
      await f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first), installedFence: first.writeFence });
      const id = f.registry.list()[0]!.id;
      expect(f.registry.detail(id)?.writeReady).toBe(true);
      const fetches = f.fetches;
      const read = f.route.read.bind(f.route);
      f.route.read = async () => {
        throw new HawkRouteError('invalid_response');
      };
      await expect(f.registry.layoutCapability(id)).rejects.toMatchObject({ code: 'route' });
      expect(f.fetches).toBe(fetches);
      expect(f.registry.detail(id)).toMatchObject({
        status: 'offline',
        sessionId: null,
        origin: null,
        writeReady: false,
      });
      f.route.read = read;
      await expect(f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first) })).rejects.toMatchObject({
        code: 'stale',
      });
      await expect(f.lease()).rejects.toMatchObject({ code: 'stale' });
      expect(f.fetches).toBe(fetches);
    } finally {
      await f.dispose();
    }
  });
  test('expiry, restart and active origin collisions keep last-good read-only until fresh verified incarnation', async () => {
    const f = await registeredFixture(),
      other = makeWorktree();
    try {
      const first = await f.lease();
      const id = f.registry.list()[0]!.id;
      const otherDev = await f.add(claim('other', 'https://other.example.test', 41113), other);
      await f.lease(otherDev);
      expect(f.registry.list().map((c) => c.title)).toEqual(['Same title', 'Same title']);
      expect(new Set(f.registry.list().map((c) => c.id)).size).toBe(2);
      await expect(f.registry.request(uid, { ...f.register(), worktree: other.root })).rejects.toMatchObject({
        code: 'conflict',
      });
      f.advance(20001);
      expect(f.registry.detail(id)).toMatchObject({ status: 'offline', origin: null, writeReady: false });
      await expect(f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first) })).rejects.toMatchObject({
        code: 'stale',
      });
      await expect(f.lease()).rejects.toMatchObject({ code: 'stale' });
      const secondDev = await f.add(claim('second', 'https://dev-b.example.test', 41114));
      const second = await f.lease(secondDev);
      expect(second.writeFence).toBe(2);
      await f.restart();
      expect(f.registry.detail(id)).toMatchObject({ status: 'offline', origin: null, writeReady: false });
      expect(f.registry.detail(id)?.members).toHaveLength(3);
      await expect(f.registry.request(uid, { op: 'dev-renew', ...leaseReq(second) })).rejects.toMatchObject({
        code: 'stale',
      });
      await expect(f.lease(secondDev)).rejects.toMatchObject({ code: 'stale' });
      const thirdDev = await f.add(claim('third', 'https://dev-c.example.test', 41115));
      const third = await f.lease(thirdDev);
      expect(third.writeFence).toBe(3);
      expect(third.writeReady).toBe(false);
      f.route.retire(uid, third.incarnation);
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('offline');
      await expect(f.registry.request(uid, { op: 'dev-renew', ...leaseReq(third) })).rejects.toMatchObject({
        code: 'stale',
      });
    } finally {
      await f.dispose();
      other.dispose();
    }
  });
  test('AST/source revision validation and last-good local status, layout-only identity and missing/unreachable recovery', async () => {
    const f = await registeredFixture();
    try {
      const variant = 'ui/drafts/brief/a.variant.tsx';
      const valid = `import {defineVariant} from '@construct/core/variant';import {Base} from '../../screen.stories';export default defineVariant(Base,{fixture:'huge'});`;
      f.tree.put(variant, valid);
      await f.lease();
      const id = f.registry.list()[0]!.id;
      const original = f.registry.detail(id)!;
      const identities = original.members.map((m) => [m.id, m.sourceRevision, m.graphId, m.graphRevision]);
      f.tree.put(sidecar, canonicalLayout({ version: 1, positions: [{ key: ['section', 'Main'], x: 8, y: 9 }] }));
      f.dev.revision++;
      await f.registry.poll();
      const moved = f.registry.detail(id)!;
      expect(moved.members.map((m) => [m.id, m.sourceRevision, m.graphId, m.graphRevision])).toEqual(identities);
      expect(moved.semanticRevision).toBe(original.semanticRevision);
      expect(moved.layout.revision).not.toBe(original.layout.revision);
      f.tree.put(sidecar, 'invalid');
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.layout.state).toBe('invalid');
      expect(f.registry.detail(id)?.lastGoodLayout).toEqual(moved.lastGoodLayout);
      f.tree.put(variant, 'export default somethingDynamic();');
      f.dev.revision++;
      await f.registry.poll();
      const broken = f.registry.detail(id)!;
      expect(broken.status).toBe('live');
      expect(broken.members.at(-1)?.status).toBe('invalid');
      expect(broken.members.at(-1)?.sourceRevision).toBe(original.members.at(-1)?.sourceRevision);
      f.tree.put(variant, valid);
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.members.at(-1)?.status).toBe('static-only');
      // Corrupt supplied metadata must never replace the verifier's last good.
      for (const transform of [
        (index: DevIndex) => ({ ...index, incarnation: 'other' }),
        (index: DevIndex) => ({
          ...index,
          canvases: [{ ...index.canvases[0]!, semanticRevision: hashBytes('wrong') }],
        }),
        (index: DevIndex) => ({
          ...index,
          canvases: [{ ...index.canvases[0]!, source: { ...index.canvases[0]!.source!, text: 'changed' } }],
        }),
        (index: DevIndex) => ({
          ...index,
          canvases: [
            {
              ...index.canvases[0]!,
              members: index.canvases[0]!.members.map((m) => ({ ...m, sourceRevision: hashBytes('wrong') })),
            },
          ],
        }),
        (_index: DevIndex) => ({ oversize: 'x'.repeat(INDEX_BYTES + 1) }),
      ]) {
        f.dev.transform = transform;
        f.dev.revision++;
        await f.registry.poll();
        expect(f.registry.detail(id)?.status).toBe('invalid');
        expect(f.registry.detail(id)?.members).toHaveLength(original.members.length);
      }
      f.dev.transform = undefined;
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('live');
      // Changed payload under same index revision is rejected; fresh revision recovers.
      f.tree.put(canvasPath, design(['Second', 'First']));
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('invalid');
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.members[0]?.id).toBe(original.members[1]?.id);
      f.dev.unavailable = true;
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('unreachable');
      f.dev.unavailable = false;
      f.dev.transform = (index) => ({ ...index, canvases: [] });
      f.dev.revision++;
      await f.registry.poll();
      expect(f.registry.detail(id)?.status).toBe('missing');
      expect(f.registry.detail(id)?.members).toHaveLength(original.members.length);
      expect(f.seen.some((e) => e.type === 'canvas-changed')).toBe(true);
      expect(fs.readFileSync(path.join(f.tree.root, sidecar), 'utf8')).toBe('invalid');
    } finally {
      await f.dispose();
    }
  });
});

describe('T2 real agent socket and fixed Host lookup', () => {
  test('kernel peer uid gates registration; source-aware CLI and HTTP never expose source or route credentials', async () => {
    const f = await registeredFixture();
    const store = new ReviewStore(path.join(f.tree.scratch, 'legacy.sqlite'));
    const legacy = new ReviewRegistry(store, () => undefined);
    const sockPath = path.join(f.tree.scratch, 'agent.sock');
    const deniedPath = path.join(f.tree.scratch, 'denied.sock');
    const deps = {
      registry: legacy,
      canvases: f.registry,
      hostOrigin: host,
      emit: (e: ServerEvent) => f.events.emit(e),
      navigateCanvas: (t: Parameters<EventHub['navigateCanvas']>[0]) => f.events.navigateCanvas(t),
    };
    const sock = startAgentSocket(sockPath, { ...deps, allowedUids: [uid] });
    const denied = startAgentSocket(deniedPath, { ...deps, allowedUids: [uid + 1] });
    const old = process.env.CONSTRUCT_SOCKET;
    try {
      await Promise.all([
        sock.listening ? Promise.resolve() : once(sock, 'listening'),
        denied.listening ? Promise.resolve() : once(denied, 'listening'),
      ]);
      await expect(agentRequest(deniedPath, f.register())).rejects.toThrow('forbidden');
      await expect(agentRequest(sockPath, { ...f.register(), ownerUid: uid + 1 })).rejects.toThrow('invalid');
      const lease = leaseSchema.parse(await agentRequest(sockPath, f.register()));
      expect(lease.writeFence).toBe(1);
      process.env.CONSTRUCT_SOCKET = sockPath;
      const output: string[] = [];
      const io = { cwd: f.tree.root, out: (line: string) => output.push(line) };
      expect(await runCli(['list', '--canvas', '--json'], io)).toBe(0);
      const list = JSON.parse(output.pop()!);
      expect(list).toHaveLength(1);
      expect(await runCli(['show', '--canvas', canvasPath, '--json'], io)).toBe(0);
      const detail = JSON.parse(output.pop()!);
      expect(detail.id).toBe(list[0].id);
      expect(JSON.stringify(detail)).not.toContain('definePreview');
      expect(JSON.stringify(detail)).not.toContain(lease.lease);
      expect(
        await runCli(
          [
            'open',
            '--canvas',
            canvasPath,
            '--frame',
            detail.members[0].id,
            '--device',
            'iphone18Pro',
            '--landscape',
            '--json',
          ],
          io,
        ),
      ).toBe(0);
      const opened = JSON.parse(output.pop()!);
      const url = new URL(opened.url);
      expect(url.origin).toBe(host);
      expect(url.searchParams.get('canvas')).toBe(detail.id);
      expect(url.searchParams.get('frame')).toBe(detail.members[0].id);
      expect(url.searchParams.get('o')).toBe('l');
      expect(opened.deepLink).toBe(`construct://open${url.search}`);
      expect(f.events.recentNavigate()).toMatchObject({ type: 'canvas-navigate', target: { canvas: detail.id } });
      expect(() => canvasUrl(host, { canvas: '/some/file' })).toThrow();
      expect(canvasNavigateSchema.safeParse({ canvas: detail.id, origin: 'https://other.example.test' }).success).toBe(
        false,
      );
      const fetch = createFetchHandler({
        registry: legacy,
        canvases: f.registry,
        hostDir: null,
        hostOrigin: host,
        csrfToken: 'token',
        events: f.events,
      });
      const good = { 'sec-fetch-site': 'same-origin', 'x-sbr-csrf': 'token', origin: host };
      expect(
        (
          await fetch(
            new Request(`${host}/api/canvases`, { headers: { ...good, origin: 'https://other.example.test' } }),
          )
        ).status,
      ).toBe(403);
      expect(
        (await fetch(new Request(`${host}/api/canvases`, { headers: { ...good, 'x-sbr-csrf': 'wrong' } }))).status,
      ).toBe(403);
      const res = await fetch(new Request(`${host}/api/canvases/${encodeURIComponent(detail.id)}`, { headers: good }));
      expect(res.status).toBe(200);
      expect(canonicalJson(await res.json())).not.toContain('definePreview');
    } finally {
      if (old === undefined) delete process.env.CONSTRUCT_SOCKET;
      else process.env.CONSTRUCT_SOCKET = old;
      await Promise.all([
        new Promise<void>((r) => sock.close(() => r())),
        new Promise<void>((r) => denied.close(() => r())),
      ]);
      store.close();
      await f.dispose();
    }
  }, 15000);
});
