import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { resolveCanvas } from '../../cli/canvas/static';
import { agentRequest, runCli } from '../../cli/main';
import { admissionFor, bootFor } from '../../packages/construct-core/src/admission';
import { assignmentIdentity, canonicalJson } from '../../packages/construct-core/src/identity';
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
import { CanvasRenders, renderKey } from '../../service/canvas-renders';
import {
  ConditionalRouteFake,
  newRouteIncarnation,
  ROUTE_RETIRE_MS,
  ROUTE_TTL_MS,
  routeOperationId,
} from '../../service/canvas-routes';
import { CanvasVerifier } from '../../service/canvas-verifier';
import { HawkRouteError } from '../../service/hawk-routes';
import { createFetchHandler, EventHub } from '../../service/http';
import { formats, validateImage } from '../../service/render-images';
import { ReviewRegistry } from '../../service/reviews';
import { startAgentSocket } from '../../service/socket';
import { ReviewStore } from '../../service/store';
import { canvasNavigateSchema, canvasUrl } from '../../shared/canvasNavigation';
import { hashBytes, hashData } from '../../shared/canvasPaths';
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
      const read = f.route.read.bind(f.route);
      // One missed lookup deadline is asked again; it does not end the lease.
      let timeouts = 1;
      f.route.read = async (origin) => {
        if (timeouts-- > 0) throw new HawkRouteError('transport');
        return read(origin);
      };
      await f.registry.layoutCapability(id);
      expect(f.registry.detail(id)).toMatchObject({ status: 'live', writeReady: true });
      const fetches = f.fetches;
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
      const good = { 'sec-fetch-site': 'same-origin', 'x-construct-csrf': 'token', origin: host };
      expect(
        (
          await fetch(
            new Request(`${host}/api/canvases`, { headers: { ...good, origin: 'https://other.example.test' } }),
          )
        ).status,
      ).toBe(403);
      expect(
        (await fetch(new Request(`${host}/api/canvases`, { headers: { ...good, 'x-construct-csrf': 'wrong' } })))
          .status,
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

describe('owner-confirmed Canvas removal', () => {
  test('strict CLI and kernel peer, offline CAS, duplicate titles, HTTP absence and idempotent retries', async () => {
    const f = await registeredFixture();
    const store = new ReviewStore(path.join(f.tree.scratch, 'legacy.sqlite'));
    store.upsertReview('review', '/legacy/review.jsonc', 'test');
    const legacy = new ReviewRegistry(store, () => undefined);
    const cache = new CanvasRenders(
      path.join(f.tree.scratch, 'previews.sqlite'),
      f.registry,
      new CanvasVerifier(f.registry, host, null, null),
      () => {},
    );
    const socketPath = path.join(f.tree.scratch, 'agent.sock');
    const sock = startAgentSocket(socketPath, {
      registry: legacy,
      canvases: f.registry,
      canvasRenders: cache,
      hostOrigin: host,
      emit: (e) => f.events.emit(e),
      allowedUids: [uid],
    });
    const old = process.env.CONSTRUCT_SOCKET;
    const cli = async (...args: string[]) => {
      const output: string[] = [];
      const exit = await runCli(['canvas', 'remove', ...args, '--json'], {
        cwd: f.tree.root,
        out: (line) => output.push(line),
      });
      return { exit, data: JSON.parse(output[0]!) };
    };
    try {
      if (!sock.listening) await once(sock, 'listening');
      process.env.CONSTRUCT_SOCKET = socketPath;
      const second = 'ui/review.canvas.ts';
      f.tree.put(second, design());
      f.tree.put(sidecar, '{"version":1,"positions":[]}');
      f.tree.put('telemetry/events', 'intact');
      const files = () =>
        [canvasPath, second, sidecar, 'ui/screen.stories.tsx', 'telemetry/events'].map((file) =>
          fs.readFileSync(path.join(f.tree.root, file), 'utf8'),
        );
      const before = files();
      f.dev.transform = (index) => ({
        ...index,
        canvases: [...index.canvases, resolveCanvas(f.tree.tree, second, index.incarnation)],
      });
      const lease = await f.lease();
      const [first, sibling] = f.registry.list();
      expect(first!.title).toEqual(sibling!.title);
      const { id } = first!;
      const preview = { op: 'canvas-remove', id, dryRun: true };
      const digest = hashBytes('not current');
      for (const args of [
        [canvasPath, '--dry-run'],
        ['*', '--dry-run'],
        [first!.title, '--dry-run'],
        [id.slice(0, -1), '--dry-run'],
        [id],
        [id, '--revision', digest],
        [id, '--confirm'],
        [id, '--confirm', '--revision', 'bad'],
        [id, '--dry-run', '--confirm'],
        [id, '--dry-run', '--json'],
        [id, '--dry-run', '--dry-run'],
        [id, '--dry-run', '--force'],
        [id, sibling!.id, '--dry-run'],
        [id, '--confirm', '--revision', digest, '--revision', digest],
      ]) {
        expect(await cli(...args)).toMatchObject({ exit: 2, data: { error: { code: 'invalid' } } });
      }
      for (const invalid of [
        { ...preview, id: 'review' },
        { ...preview, uid },
        { ...preview, confirm: true, revision: digest },
        { op: 'canvas-remove', id, revision: digest },
      ]) {
        await expect(agentRequest(socketPath, invalid)).rejects.toThrow('invalid');
      }
      const live = await cli(id, '--dry-run');
      expect(live.data).toMatchObject({ ...first, eligible: false, blocker: 'live', writeReady: false });
      const apply = (revision: string) => cli(id, '--confirm', '--revision', revision);
      expect(await apply(live.data.revision)).toMatchObject({ exit: 1, data: { error: { code: 'live' } } });
      f.dev.unavailable = true;
      await f.registry.poll();
      expect((await cli(id, '--dry-run')).data).toMatchObject({ blocker: 'live', sessionId: null });
      await f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(lease) });
      const db = f.registry.db;
      const changes = () => db.query('SELECT total_changes()').get();
      const n = changes();
      const plan = await cli(id, '--dry-run');
      const revision = hashData([f.registry.detail(id), lease.writeFence]);
      expect(plan).toMatchObject({ exit: 0, data: { id, eligible: true, revision, blocker: null, status: 'offline' } });
      expect(changes()).toEqual(n);
      expect(await apply(digest)).toMatchObject({ exit: 1, data: { error: { code: 'stale' } } });
      db.prepare('UPDATE canvas_worktrees SET owner_uid=?').run(uid + 1);
      for (const result of [await cli(id, '--dry-run'), await apply(revision)])
        expect(result).toMatchObject({ exit: 1, data: { error: { code: 'forbidden' } } });
      db.prepare('UPDATE canvas_worktrees SET owner_uid=?').run(uid);
      db.exec("CREATE TRIGGER unavailable BEFORE DELETE ON canvas_records BEGIN SELECT RAISE(ABORT,'db error'); END");
      expect(await apply(revision)).toMatchObject({ exit: 1, data: { error: { code: 'unavailable' } } });
      db.exec('DROP TRIGGER unavailable');
      const retained = () => [
        db.query('SELECT * FROM canvas_worktrees').all(),
        db.query('SELECT * FROM canvas_incarnations').all(),
        store.reviewRows(),
      ];
      const history = retained();
      const route = await f.route.read(f.dev.receipt.origin);
      await agentRequest(socketPath, { op: 'canvas-open', id, navigate: true });
      const results = await Promise.all([apply(revision), apply(revision)]);
      expect(results.map((r) => r.data.outcome).sort()).toEqual(['absent', 'removed']);
      expect(results.every((r) => r.exit === 0)).toBe(true);
      expect(f.events.recentNavigate()).toBeNull();
      expect(f.seen.filter((e) => e.type === 'canvas-removed')).toEqual([{ type: 'canvas-removed', id }]);
      expect(await cli(id, '--dry-run')).toMatchObject({ exit: 1, data: { error: { code: 'not_found' } } });
      expect(await apply(revision)).toEqual({ exit: 0, data: { id, outcome: 'absent' } });
      for (const req of [
        { op: 'canvas-show', id },
        { op: 'canvas-open', id, navigate: true },
      ])
        await expect(agentRequest(socketPath, req)).rejects.toThrow('not_found');
      expect(await agentRequest(socketPath, { op: 'canvas-list' })).toMatchObject([{ id: sibling!.id }]);
      expect(await agentRequest(socketPath, { op: 'canvas-show', id: sibling!.id })).toMatchObject({ id: sibling!.id });
      const http = createFetchHandler({
        registry: legacy,
        canvases: f.registry,
        hostOrigin: host,
        csrfToken: 'token',
        hostDir: null,
        events: f.events,
      });
      const response = await http(
        new Request(`${host}/api/canvases/${encodeURIComponent(id)}`, {
          headers: { origin: host, 'sec-fetch-site': 'same-origin', 'x-construct-csrf': 'token' },
        }),
      );
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ error: { code: 'not_found' } });
      expect(files()).toEqual(before);
      expect(retained()).toEqual(history);
      expect(legacy.isKnown('review')).toBe(true);
      expect(await f.route.read(f.dev.receipt.origin)).toEqual(route);
    } finally {
      if (old === undefined) delete process.env.CONSTRUCT_SOCKET;
      else process.env.CONSTRUCT_SOCKET = old;
      await new Promise<void>((resolve) => sock.close(() => resolve()));
      await cache.close();
      store.close();
      await f.dispose();
    }
  });
  test('serializes renewal and registration, refuses degraded and expired non-offline rows without expiring them, fences identical successors', async () => {
    const f = await registeredFixture();
    const cache = {
      purge() {
        throw new Error('unexpected purge');
      },
    };
    try {
      const first = await f.lease();
      const id = f.registry.list()[0]!.id;
      const plan = () => f.registry.remove(uid, { op: 'canvas-remove', id, dryRun: true }, cache);
      const apply = (revision: string) =>
        f.registry.remove(uid, { op: 'canvas-remove', id, confirm: true, revision }, cache);
      const retire = (lease: DevLease) => f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(lease) });
      const initial = await plan();
      if (!('revision' in initial)) throw new Error('missing plan');
      const renew = f.registry.request(uid, { op: 'dev-renew', ...leaseReq(first) });
      await expect(apply(initial.revision)).rejects.toMatchObject({ code: 'live' });
      await renew;
      f.advance(21000);
      const events = f.seen.length;
      expect(await plan()).toMatchObject({ eligible: false, blocker: 'not_offline' });
      await expect(apply(initial.revision)).rejects.toMatchObject({ code: 'not_offline' });
      expect(f.seen.length).toBe(events);
      const persisted = f.registry.detail(id)!;
      const revision = hashData([persisted, first.writeFence]);
      expect(await plan()).toMatchObject({ revision, eligible: true });
      const db = f.registry.db;
      db.prepare("UPDATE canvas_records SET json=json_set(json,'$.title','changed') WHERE id=?").run(id);
      await expect(apply(revision)).rejects.toMatchObject({ code: 'stale' });
      db.prepare("UPDATE canvas_records SET json='bad' WHERE id=?").run(id);
      await expect(plan()).rejects.toMatchObject({ code: 'unavailable' });
      db.prepare('UPDATE canvas_records SET json=? WHERE id=?').run(JSON.stringify(persisted), id);
      const next = await f.add(claim('second', 'https://next.example.test', 41112));
      const registration = f.lease(next);
      await expect(apply(revision)).rejects.toMatchObject({ code: 'live' });
      const second = await registration;
      await retire(second);
      // Graph ids normally include the incarnation. Replay even those bytes to isolate the fence check.
      expect(f.registry.detail(id)?.indexRevision).toBe(persisted.indexRevision);
      db.prepare('UPDATE canvas_records SET json=? WHERE id=?').run(JSON.stringify(persisted), id);
      expect(f.registry.detail(id)).toEqual(persisted);
      await expect(apply(revision)).rejects.toMatchObject({ code: 'stale' });
      expect(await plan()).toMatchObject({ revision: hashData([persisted, second.writeFence]) });
    } finally {
      await f.dispose();
    }
  });

  test('purge failure keeps the record, interrupted second commit is retryable after restart and cascades only target mappings', async () => {
    const f = await registeredFixture();
    const file = path.join(f.tree.scratch, 'previews.sqlite');
    const open = () => new CanvasRenders(file, f.registry, new CanvasVerifier(f.registry, host, null, null), () => {});
    let cache = open();
    const db = new Database(file);
    try {
      // synchronous is connection-local. Check the actual purge writer, not the fixture connection.
      const writer: Database = Reflect.get(Reflect.get(cache, 'store'), 'db');
      expect(writer.query('PRAGMA synchronous').get()).toEqual({ synchronous: 2 }); // FULL
      const lease = await f.lease();
      await f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(lease) });
      const id = f.registry.list()[0]!.id;
      const request = {
        op: 'canvas-remove',
        id,
        confirm: true,
        revision: hashData([f.registry.detail(id), lease.writeFence]),
      } as const;
      const apply = () => f.registry.remove(uid, request, cache);
      for (const key of ['target', 'sibling']) {
        const target = key === 'target' ? id : 'other';
        db.prepare('INSERT INTO renders(key,canvas_id) VALUES(?,?)').run(key, target);
        db.prepare('INSERT INTO render_requests(requested_key,canvas_id) VALUES(?,?)').run(key, target);
      }
      db.exec("CREATE TRIGGER abort_purge BEFORE DELETE ON renders BEGIN SELECT RAISE(ABORT,'purge failed'); END");
      await expect(apply()).rejects.toThrow('purge failed');
      expect(f.registry.detail(id)).toBeDefined();
      expect(db.query('SELECT requested_key FROM render_requests').all()).toHaveLength(2);
      db.exec('DROP TRIGGER abort_purge');
      f.registry.db.exec(
        "CREATE TRIGGER interrupt BEFORE DELETE ON canvas_records BEGIN SELECT RAISE(ABORT,'interrupted'); END",
      );
      await expect(apply()).rejects.toThrow('interrupted');
      expect(f.seen.filter((e) => e.type === 'canvas-removed')).toHaveLength(0);
      expect(db.query('SELECT key FROM renders').all()).toEqual([{ key: 'sibling' }]);
      expect(db.query('SELECT requested_key FROM render_requests').all()).toEqual([{ requested_key: 'sibling' }]);
      await cache.close();
      await f.restart();
      cache = open();
      f.registry.db.exec('DROP TRIGGER interrupt');
      expect(f.registry.detail(id)).toBeDefined();
      expect(await apply()).toEqual({ id, outcome: 'removed' });
      await cache.close();
      await f.restart();
      cache = open();
      expect(await apply()).toEqual({ id, outcome: 'absent' });
      expect(f.registry.list()).toHaveLength(0);
    } finally {
      db.close();
      await cache.close();
      await f.dispose();
    }
  });

  test('pending captures and joined reads cannot publish after removal or re-registration', async () => {
    const f = await registeredFixture();
    const verifier = new CanvasVerifier(f.registry, host, null, null);
    const file = path.join(f.tree.scratch, 'previews.sqlite');
    const cache = new CanvasRenders(file, f.registry, verifier, () => {});
    const started = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    try {
      const first = await f.lease();
      const id = f.registry.list()[0]!.id;
      const member = f.registry.detail(id)!.members[0]!;
      const request = {
        memberId: member.id,
        priority: 'visible' as const,
        graphDigest: member.graphDigest,
        sourceRevision: member.sourceRevision,
        graphId: member.graphId,
        graphRevision: member.graphRevision,
        assignment: member.assignment,
        boot: bootFor(member),
      };
      const admission = await admissionFor(f.registry.detail(id)!, member);
      const { assignment, boot, digest } = await assignmentIdentity(
        { story: member.story, variant: member.variant, args: {}, globals: {}, selection: [], playMode: 'auto' },
        request.boot,
      );
      const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      let primed = false;
      verifier.execute = async () => {
        if (primed) {
          started.resolve();
          await release.promise;
        }
        primed = true;
        return {
          check: {
            memberId: member.id,
            static: 'pass',
            runtime: 'pass',
            receipt: {
              assignment,
              boot,
              digest,
              identity: admission.identity,
              documentId: 'doc',
              generation: 1,
              completed: 'document-disposed',
            },
          },
          output: { images: [validateImage(Buffer.from(pixel, 'base64'), formats[0], 1, 1)], message: '' },
        };
      };
      const firstRequest = { ...request, assignment: { ...request.assignment, globals: {} } };
      expect(cache.batch(id, [firstRequest])![0]).toMatchObject({ status: 'pending' });
      await Bun.sleep(20);
      expect(cache.batch(id, [firstRequest])![0]).toMatchObject({ status: 'current' });
      const delayed = { ...request, assignment: { ...request.assignment, globals: { delay: true } } };
      const pending = cache.batch(id, [delayed]);
      expect(cache.batch(id, [delayed])).toEqual(pending);
      await started.promise;
      await f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(first) });
      const apply = {
        op: 'canvas-remove',
        id,
        confirm: true,
        revision: hashData([f.registry.detail(id), first.writeFence]),
      } as const;
      const offline = { ...request, sessionId: null };
      expect(cache.batch(id, [offline])![0]!.status).toBe('stale');
      expect(await f.registry.remove(uid, apply, cache)).toEqual({ id, outcome: 'removed' });
      expect(cache.batch(id, [request])).toBeUndefined();
      const next = await f.add(claim('again', 'https://next.example.test', 41112));
      await f.lease(next);
      await expect(f.registry.remove(uid, apply, cache)).rejects.toMatchObject({ code: 'live' });
      release.resolve();
      await Bun.sleep(20);
      const db = new Database(file);
      try {
        expect(db.query('SELECT * FROM renders').all()).toHaveLength(0);
      } finally {
        db.close();
      }
    } finally {
      release.resolve();
      await cache.close();
      await f.dispose();
    }
  });
});

test('render state survives content-equivalent sessions, fences changed content and purges immutable bytes', async () => {
  const f = await registeredFixture();
  const file = path.join(f.tree.scratch, 'renders.sqlite');
  const old = new Database(file, { create: true });
  old.exec('CREATE TABLE previews(key TEXT); CREATE TABLE requests(key TEXT)');
  const legacy = new ReviewStore(':memory:');
  const verifier = new CanvasVerifier(f.registry, host, null, null);
  const renders = new CanvasRenders(file, f.registry, verifier, (e) => f.events.emit(e));
  try {
    expect(old.query("SELECT name FROM sqlite_master WHERE name IN ('previews','requests')").all()).toEqual([]);
    old.close();
    const rendererDigest = hashBytes('renderer');
    const start = async (dev: FakeDev) =>
      leaseSchema.parse(await f.registry.request(uid, { ...f.register(dev), rendererDigest }));
    const first = await start(f.dev);
    const id = f.registry.list()[0]!.id;
    const canvas = f.registry.detail(id)!;
    expect(canvas.rendererDigest).toBe(rendererDigest);
    const m = canvas.members[0]!;
    const r = {
      memberId: m.id,
      sourceRevision: m.sourceRevision,
      graphDigest: m.graphDigest,
      assignment: m.assignment,
      boot: bootFor(m),
      priority: 'visible' as const,
    };
    const fallback = { ...canvas, rendererDigest: undefined };
    expect(renderKey(fallback, r, 'env')).not.toBe(renderKey({ ...fallback, sessionId: 'another' }, r, 'env'));
    const admission = await admissionFor(canvas, m);
    const identity = await assignmentIdentity(
      { story: m.story, variant: m.variant, args: {}, globals: {}, selection: [], playMode: 'auto' },
      r.boot,
    );
    const png = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex');
    const pixel = validateImage(png, formats[0], 1, 1);
    let captures = 0;
    verifier.execute = async () => {
      captures++;
      return {
        check: {
          memberId: m.id,
          static: 'pass',
          runtime: 'pass',
          receipt: {
            ...identity,
            identity: admission.identity,
            documentId: 'doc',
            generation: 1,
            completed: 'document-disposed',
          },
        },
        output: { images: [pixel], message: '' },
      };
    };
    const handler = createFetchHandler({
      hostOrigin: host,
      hostDir: null,
      csrfToken: 'secret',
      registry: new ReviewRegistry(legacy, () => {}),
      canvasRenders: renders,
      events: f.events,
    });
    const headers = { 'sec-fetch-site': 'same-origin', origin: host, 'x-construct-csrf': 'secret' };
    const batch = (body: unknown) =>
      handler(
        new Request(`${host}/api/canvases/${id}/renders`, { method: 'POST', headers, body: JSON.stringify(body) }),
      );
    expect((await batch(['x'.repeat(5 * 1024 * 1024)])).status).toBe(413);
    expect((await batch(Array(513).fill(r))).status).toBe(400);
    expect((await batch([{ ...r, extra: true }])).status).toBe(400);
    const states = (await (await batch(Array(512).fill(r))).json()) as { status: string; key: string }[];
    expect(states).toHaveLength(512);
    expect(states.every((s) => s.status === 'pending')).toBe(true);
    const key = states[0]!.key;
    await Bun.sleep(150);
    expect(f.seen).toContainEqual({ type: 'canvas-renders', id, keys: [key] });
    expect(captures).toBe(1);
    const image = (dest = 'image') =>
      handler(
        new Request(`${host}/api/canvas-renders/${pixel.info.sha256}`, {
          headers: { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': dest },
        }),
      );
    expect((await image('script')).status).toBe(403);
    const res = await image();
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(png);
    await f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(first) });
    expect(renders.batch(id, [r])![0]).toMatchObject({ status: 'stale', imageKey: key });
    const next = await start(await f.add(claim('next', 'https://next.example.test', 41112)));
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(renders.batch(id, [r])![0]).toMatchObject({ status: 'current', imageKey: key, key });
    expect(renders.batch(id, [{ ...r, graphDigest: hashBytes('changed') }])![0]).toMatchObject({
      status: 'superseded',
      tiers: [],
    });
    expect(captures).toBe(1);
    const pressure = renders.batch(
      id,
      Array.from({ length: 12 }, (_, i) => ({ ...r, assignment: { ...r.assignment, args: { i } } })),
    )!;
    expect(pressure.every((s) => s.status === 'pending' && s.imageKey === key && s.key !== key)).toBe(true);
    await f.registry.request(uid, { op: 'dev-unregister', ...leaseReq(next) });
    await f.registry.remove(
      uid,
      { op: 'canvas-remove', id, confirm: true, revision: hashData([f.registry.detail(id), next.writeFence]) },
      renders,
    );
    expect((await image()).status).toBe(404);
    const db = new Database(file);
    try {
      for (const table of ['renders', 'render_images', 'render_requests'])
        expect(db.query(`SELECT * FROM ${table}`).all()).toHaveLength(0);
    } finally {
      db.close();
    }
  } finally {
    await renders.close();
    legacy.close();
    await f.dispose();
  }
}, 15000);

test('settled index prerenders once, remembers member errors, and allows explicit retry', async () => {
  const f = await registeredFixture();
  const verifier = new CanvasVerifier(f.registry, host, null, null);
  const renders = new CanvasRenders(':memory:', f.registry, verifier, (e) => f.events.emit(e));
  try {
    await f.lease();
    const id = f.registry.list()[0]!.id;
    const m = f.registry.detail(id)!.members[0]!;
    const r = {
      memberId: m.id,
      graphDigest: m.graphDigest,
      sourceRevision: m.sourceRevision,
      assignment: m.assignment,
      boot: bootFor(m, { theme: 'light' }),
      priority: 'visible' as const,
    };
    let calls = 0;
    verifier.execute = async (_, __, memberId) => {
      if (memberId === m.id) calls++;
      return { check: { memberId, static: 'pass', runtime: 'fail', diagnostics: ['Render failed'] } };
    };
    renders.changed(id);
    renders.changed(id);
    expect(calls).toBe(0);
    await Bun.sleep(1100);
    expect(calls).toBe(1);
    expect(renders.batch(id, [r])![0]?.status).toBe('unavailable');
    expect(renders.batch(id, [r], true)![0]?.status).toBe('unavailable');
    expect(renders.batch(id, [r], false, true)![0]?.status).toBe('pending');
    await Bun.sleep(5);
    expect(calls).toBe(2);
  } finally {
    await renders.close();
    await f.dispose();
  }
});

async function renderFixture() {
  const f = await registeredFixture();
  await f.lease();
  const id = f.registry.list()[0]!.id;
  const member = f.registry.detail(id)!.members[0]!;
  const request = {
    memberId: member.id,
    graphDigest: member.graphDigest,
    sourceRevision: member.sourceRevision,
    assignment: member.assignment,
    boot: bootFor(member),
    priority: 'visible' as const,
  };
  const verifier = new CanvasVerifier(f.registry, host, null, null);
  const renders = new CanvasRenders(':memory:', f.registry, verifier, (e) => f.events.emit(e));
  const pixel = validateImage(Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex'), formats[0], 1, 1);
  const admission = await admissionFor(f.registry.detail(id)!, member);
  verifier.execute = async (_slot, _id, memberId, boot) => ({
    check: {
      memberId,
      static: 'pass',
      runtime: 'pass',
      receipt: {
        ...(await assignmentIdentity(
          { story: member.story, variant: member.variant, args: {}, globals: {}, selection: [], playMode: 'auto' },
          boot ?? request.boot,
        )),
        identity: admission.identity,
        documentId: 'doc',
        generation: 1,
        completed: 'document-disposed',
      },
    },
    output: { images: [pixel], message: '' },
  });
  return {
    f,
    id,
    request,
    verifier,
    renders,
    async close() {
      await renders.close();
      await f.dispose();
    },
  };
}
test('3. a live edit immediately removes queued obsolete captures', async () => {
  const { f, id, request, verifier, renders, close } = await renderFixture();
  const gate = Promise.withResolvers<void>();
  try {
    for (let i = 0; i < 3; i++)
      verifier.queue.enqueue({ id, key: `check${i}`, priority: 1, cancel: () => {}, run: () => gate.promise });
    renders.batch(id, [request]);
    const detail = f.registry.detail(id)!;
    detail.members[0]!.graphDigest = hashBytes('edit');
    f.registry.detail = () => detail;
    renders.changed(id);
    expect(Reflect.get(verifier.queue, 'pending')).toHaveLength(0);
    expect(Reflect.get(renders, 'work').size).toBe(0);
  } finally {
    gate.resolve();
    await close();
  }
});
test('4. two Hosts can finish different themes of one member', async () => {
  const { id, request, renders, close } = await renderFixture();
  try {
    const both = [
      request,
      {
        ...request,
        boot: { ...request.boot, theme: request.boot.theme === 'light' ? ('dark' as const) : ('light' as const) },
      },
    ];
    expect(renders.batch(id, both)?.map((r) => r.status)).toEqual(['pending', 'pending']);
    await Bun.sleep(10);
    expect(renders.batch(id, both)?.map((r) => r.status)).toEqual(['current', 'current']);
  } finally {
    await close();
  }
});
test('7. a changed environment invalidates the keys already displayed by open Hosts', async () => {
  const { f, id, request, verifier, renders, close } = await renderFixture();
  try {
    const old = renders.batch(id, [request])![0]!;
    await Bun.sleep(150);
    expect(renders.batch(id, [request])![0]!.status).toBe('current');
    f.seen.length = 0;
    verifier.environment(hashBytes('new environment'));
    await Bun.sleep(150);
    expect(f.seen).toContainEqual({ type: 'canvas-renders', id, keys: [old.key] });
    expect(renders.batch(id, [request])![0]).toMatchObject({ status: 'pending', imageKey: old.key });
  } finally {
    await close();
  }
});
test('3. evicted prerenders are scheduled again after pressure subsides', async () => {
  const { id, request, verifier, renders, close } = await renderFixture();
  const gate = Promise.withResolvers<void>();
  try {
    const job = { id: 'fill', priority: 2, cancel: () => {}, run: () => gate.promise };
    for (let i = 0; i < 2050; i++) verifier.queue.enqueue({ ...job, key: String(i), priority: i < 3 ? 0 : 2 });
    renders.batch(id, [request], true);
    expect(Reflect.get(renders, 'work').size).toBe(1);
    expect(verifier.queue.enqueue({ ...job, key: 'check', priority: 1 })).toBe(true);
    expect(Reflect.get(renders, 'work').size).toBe(0);
    verifier.queue.cancel('fill');
    gate.resolve();
    await Bun.sleep(1150);
    expect(renders.batch(id, [request])![0]!.status).toBe('current');
  } finally {
    gate.resolve();
    await close();
  }
});
test('3. a displaced check retries when the visible queue drains', async () => {
  const { id, request, verifier, close } = await renderFixture();
  const gate = Promise.withResolvers<void>();
  try {
    const job = { id: 'fill', priority: 1, cancel: () => {}, run: () => gate.promise };
    for (let i = 0; i < 2049; i++) verifier.queue.enqueue({ ...job, key: String(i) });
    const check = verifier.verify(id, request.memberId);
    const cancelled = verifier.verify('lease-lost', request.memberId);
    expect(verifier.queue.enqueue({ ...job, key: 'visible', priority: 0 })).toBe(true);
    expect(verifier.queue.enqueue({ ...job, key: 'visible2', priority: 0 })).toBe(true);
    verifier.queue.cancel('lease-lost');
    expect((await cancelled).runtime).toBe('not_run');
    verifier.queue.cancel('fill');
    gate.resolve();
    expect((await check).runtime).toBe('pass');
  } finally {
    gate.resolve();
    await close();
  }
});
