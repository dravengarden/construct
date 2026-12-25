import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { submitControl } from '../../cli/canvas/control';
import { rendererDigest } from '../../cli/canvas/renderer-digest';
import { frameUrl } from '../../packages/construct-core/src/frame-request';
import { canonicalLayout } from '../../packages/construct-core/src/layout-contract';
import type { PublicCanvas, RouteClaim } from '../../packages/construct-core/src/registry-contract';
import { frameGeometry } from '../../packages/device-catalogue/src/index';
import { startDevVite } from '../../packages/scripts/dev-vite';
import { newRouteIncarnation, routeOperationId } from '../../service/canvas-routes';
import { monotonicMs } from '../../shared/canvasCapabilities';
import { hashBytes } from '../../shared/canvasPaths';
import { devHarness, hostOrigin, realCanvas, realSidecar, uid, untilFile, untilValue } from './dev-harness';

const empty = canonicalLayout({ version: 1, positions: [] });

test('owner Vite accepts its exact forwarded route host from the first request', async () => {
  const cacheDir = fs.mkdtempSync(path.join(tmpdir(), 'construct-vite-host-'));
  const formatRoot = path.resolve(import.meta.dir, '../../packages');
  const origin = 'https://construct-dev-exact.columbus.stormbird.xyz';
  let vite: Awaited<ReturnType<typeof startDevVite>> | undefined;
  try {
    vite = await startDevVite({
      root: path.join(formatRoot, 'conformance'),
      formatRoot,
      cacheDir,
      hostOrigin,
      origin: () => origin,
      identity: () => ({ protocol: 2 }),
      index: () => ({}),
      frame: async () => undefined,
      layout: async () => new Response(null, { status: 403 }),
      graph: () => undefined,
      packages: () => [],
      changed: () => undefined,
    });
    expect(vite.origin).toBe(origin);
    const url = `http://127.0.0.1:${vite.endpoint.port}/__construct/v2/identity`;
    const exact = await fetch(url, { headers: { host: new URL(origin).hostname } });
    expect(exact.status).toBe(200);
    expect(await exact.json()).toEqual({ protocol: 2 });
    const other = await fetch(url, { headers: { host: 'different.columbus.stormbird.xyz' } });
    expect(other.status).toBe(403);
    await other.body?.cancel();
  } finally {
    await vite?.close();
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

function edit(canvas: PublicCanvas, x = 10) {
  return {
    type: 'edit',
    canvasId: canvas.id,
    semanticRevision: canvas.semanticRevision,
    layoutRevision: canvas.layout.revision,
    edits: [{ type: 'set-position', key: ['section', 'States'], x, y: 20 }],
  };
}
async function requestLayout(origin: string, cap: string, mutation: unknown, host = hostOrigin) {
  return fetch(`${origin}/__construct/v2/layout`, {
    method: 'POST',
    headers: { origin: host, 'content-type': 'application/json', authorization: `Bearer ${cap}` },
    body: JSON.stringify(mutation),
  });
}
async function cli(root: string, args: string[], stdin: unknown) {
  const child = Bun.spawn([process.execPath, path.resolve(import.meta.dir, '../../cli/main.ts'), ...args], {
    cwd: root,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  child.stdin.write(JSON.stringify(stdin));
  child.stdin.end();
  const [out, err, exit] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exit !== 0) throw new Error(`CLI ${exit}: ${out} ${err}`);
  return JSON.parse(out);
}
describe('T3a owner-run Vite and direct single writer', () => {
  test('real CLI dev process, verified fixed endpoints, exact Host layout capability and owner CLI repair', async () => {
    const f = await devHarness();
    try {
      const tree = f.tree(),
        worker = f.dev(tree, 'first');
      const ready = await worker.ready();
      expect(ready.endpoint.host).toBe('127.0.0.1');
      expect(ready.writeFence).toBe(1);
      const summary = f.registry.list()[0]!,
        canvas = f.registry.detail(summary.id)!;
      expect(canvas.writeReady).toBe(true);
      expect(canvas.status).toBe('live');
      expect(await (await fetch(`${ready.origin}/__construct/v2/identity`)).json()).toMatchObject({
        protocol: 2,
        incarnation: ready.incarnation,
        endpoint: ready.endpoint,
      });
      const index = await (await fetch(`${ready.origin}/__construct/v2/index`)).json();
      expect(index).toMatchObject({ incarnation: ready.incarnation, canvases: [{ id: canvas.id }] });
      const member = canvas.members[0]!;
      const boot = {
        device: member.device,
        orientation: 'portrait' as const,
        shell: 'browser' as const,
        viewport: frameGeometry(member.device, 'portrait', 'browser').viewport,
        locale: 'en-GB',
        timeZone: 'UTC',
        theme: 'light' as const,
        mode: 'canvas' as const,
        epoch: 1700000000000,
        animations: [],
      };
      const url = await frameUrl(
        ready.origin,
        {
          sessionId: ready.sessionId,
          canvasId: canvas.id,
          memberId: member.id,
          sourceRevision: member.sourceRevision,
          graphId: member.graphId,
          graphRevision: member.graphRevision,
        },
        boot,
        member.assignment,
      );
      const top = await fetch(url, { headers: { 'sec-fetch-dest': 'document' } });
      expect(top.status).toBe(403);
      const frame = await fetch(url, { headers: { 'sec-fetch-dest': 'iframe' } });
      expect(frame.status).toBe(200);
      expect(frame.headers.get('content-security-policy')).toContain(`frame-ancestors ${hostOrigin}`);
      const html = await frame.text();
      const script = /<script type="module" src="([^"]+)"/.exec(html)?.[1];
      expect(script).toBeDefined();
      const module = await fetch(new URL(script!, ready.origin));
      const code = await module.text();
      if (!module.ok) throw new Error(code.slice(0, 2000));
      expect(code).toContain('startDevFrame');
      expect(code).toContain('task.stories');
      const stale = new URL(url);
      stale.searchParams.set('sourceRevision', hashBytes('stale'));
      expect((await fetch(stale)).status).toBe(409);
      const cap = await f.capability(canvas.id);
      expect(cap.expiresInMs).toBeLessThanOrEqual(5000);
      const mutation = edit(canvas);
      expect((await requestLayout(ready.origin, cap.capability, mutation, 'https://other.example.test')).status).toBe(
        403,
      );
      expect((await requestLayout(ready.origin, 'wrong', mutation)).status).toBe(409);
      const res = await requestLayout(ready.origin, cap.capability, mutation);
      if (!res.ok) throw new Error(`Layout ${res.status}: ${await res.text()}`);
      const state = (await res.json()) as { revision: string };
      expect(state.revision).toBe(hashBytes(fs.readFileSync(path.join(tree.root, realSidecar))));
      expect((await requestLayout(ready.origin, cap.capability, mutation)).status).toBe(409);
      await f.registry.poll();
      const current = f.registry.detail(canvas.id)!;
      const viaCli = await cli(tree.root, ['layout', realCanvas, '--edit', '--json'], edit(current, 11));
      expect(viaCli.revision).toBe(hashBytes(fs.readFileSync(path.join(tree.root, realSidecar))));
      fs.writeFileSync(path.join(tree.root, realSidecar), 'invalid raw');
      await f.registry.poll();
      const invalid = f.registry.detail(canvas.id)!;
      expect(invalid.layout.state).toBe('invalid');
      const repair = {
        semanticRevision: invalid.semanticRevision,
        rawLayoutSha256: hashBytes('invalid raw'),
        document: { version: 1, positions: [] },
      };
      await expect(cli(tree.root, ['layout', realCanvas, '--repair', '--json'], repair)).rejects.toThrow('CLI 2');
      await expect(
        cli(tree.root, ['layout', realCanvas, '--repair', '--confirm', '--json'], {
          ...repair,
          rawLayoutSha256: hashBytes('wrong'),
        }),
      ).rejects.toThrow('CLI 1');
      await expect(
        cli(tree.root, ['layout', realCanvas, '--repair', '--confirm', '--json'], {
          ...repair,
          document: { version: 1, positions: [{ key: ['section', 'States'], x: 1000001, y: 0 }] },
        }),
      ).rejects.toThrow('CLI 2');
      expect(fs.readFileSync(path.join(tree.root, realSidecar), 'utf8')).toBe('invalid raw');
      const repaired = await cli(tree.root, ['layout', realCanvas, '--repair', '--confirm', '--json'], repair);
      expect(repaired.revision).toBe(hashBytes(empty));
      expect(fs.readFileSync(path.join(tree.root, realSidecar), 'utf8')).toBe(empty);
      // Capability expiry is measured on the shared kernel monotonic
      // clock, not extended by the dev's ordinary lease renewal.
      await Bun.sleep(cap.expiresInMs + 50);
      await f.registry.poll();
      const expired = await requestLayout(ready.origin, cap.capability, edit(f.registry.detail(canvas.id)!, 77));
      expect(expired.status).toBe(409);
      expect(await expired.text()).toContain('StaleCapability');
      expect(fs.readFileSync(path.join(tree.root, realSidecar), 'utf8')).toBe(empty);
      expect(await worker.stop()).toBe(0);
      expect(f.registry.detail(canvas.id)?.status).toBe('offline');
      expect(await f.route.read(ready.origin)).toBeUndefined();
      await expect(submitControl(worker.descriptor(ready), edit(invalid))).rejects.toThrow();
    } finally {
      await f.dispose();
    }
  }, 45000);
});

// Local addresses (kernel hex form) of every TCP socket a process listens on.
function listenAddresses(pid: number) {
  const held = new Set<string>();
  for (const fd of fs.readdirSync(`/proc/${pid}/fd`))
    try {
      const inode = fs.readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/)?.[1];
      if (inode) held.add(inode);
    } catch {}
  return ['tcp', 'tcp6'].flatMap((table) =>
    fs
      .readFileSync(`/proc/${pid}/net/${table}`, 'utf8')
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(/\s+/))
      .filter((fields) => fields[3] === '0A' && held.has(fields[9] ?? ''))
      .map((fields) => fields[1]!.split(':')[0]!),
  );
}
describe('T3a conditional route lifecycle and cross-incarnation handoff', () => {
  test('owner heartbeat renews the same route and survives one timeout; renewal refusal reports, retires the lease and releases its receipt', async () => {
    const f = await devHarness();
    try {
      const renew = f.route.renew.bind(f.route);
      let renewals = 0;
      let refuse = false;
      let timeouts = 0;
      f.route.renew = async (receipt) => {
        renewals++;
        if (timeouts > 0) {
          timeouts--;
          throw new Error('Injected route timeout');
        }
        if (refuse) throw new Error('Injected route renewal refusal');
        return renew(receipt);
      };
      const worker = f.dev(f.tree(), 'heartbeat');
      const ready = await worker.ready();
      const receipt = (await f.route.read(ready.origin))!;
      const initial = renewals;
      await untilValue(() => (renewals > initial ? true : undefined), 10_000);
      expect(await f.route.read(ready.origin)).toEqual(receipt);
      expect(f.registry.list().find((c) => c.sessionId === ready.sessionId)?.writeReady).toBe(true);
      const attempts = renewals;
      timeouts = 1;
      await untilValue(() => (renewals > attempts + 1 ? true : undefined), 15_000);
      expect(timeouts).toBe(0);
      expect(worker.child.exitCode).toBeNull();
      expect(f.registry.list().find((c) => c.sessionId === ready.sessionId)?.writeReady).toBe(true);
      const renewed = renewals;
      refuse = true;
      await untilValue(() => (worker.child.exitCode === null ? undefined : worker.child.exitCode), 15_000);
      expect(renewals).toBeGreaterThan(renewed);
      expect(worker.child.exitCode).toBe(1);
      expect(await worker.stderr).toContain('Dev lease lost');
      expect(await f.route.read(ready.origin)).toBeUndefined();
      const saved = f.registry.list().find((c) => c.path === realCanvas);
      expect(saved).toMatchObject({ status: 'offline', sessionId: null, writeReady: false });
    } finally {
      await f.dispose();
    }
  }, 45_000);
  test('conditional refusal leaves no registration; two worktrees independent, retired cleanup cannot delete a replacement receipt', async () => {
    const denied = await devHarness();
    try {
      denied.refuse();
      const worker = denied.dev(denied.tree(), 'refused');
      expect(await worker.child.exited).not.toBe(0);
      expect(denied.registry.list()).toEqual([]);
    } finally {
      await denied.dispose();
    }
    const f = await devHarness();
    try {
      const a = f.dev(f.tree('a'), 'one'),
        b = f.dev(f.tree('b'), 'two');
      const first = await a.ready(),
        second = await b.ready();
      expect(first.origin).not.toBe(second.origin);
      for (const worker of [a, b]) {
        const pid = Number(fs.readFileSync(path.join(worker.signals, 'pid'), 'utf8'));
        const addresses = listenAddresses(pid);
        expect(addresses.length).toBeGreaterThan(0);
        expect(addresses.filter((address) => address !== '0100007F')).toEqual([]);
      }
      expect(f.registry.list()).toHaveLength(2);
      expect(new Set(f.registry.list().map((c) => c.id)).size).toBe(2);
      const old = (await f.route.read(first.origin))!;
      f.route.retire(uid, old.incarnation);
      await f.registry.poll();
      expect(f.registry.list().find((c) => c.sessionId === first.sessionId)).toBeUndefined();
      expect(
        await f.route.remove({ origin: old.origin, routeId: old.routeId, ownerUid: uid, incarnation: old.incarnation }),
      ).toBe(true);
      const incarnation = newRouteIncarnation();
      const replacement: RouteClaim = {
        origin: old.origin,
        ownerUid: uid,
        incarnation,
        endpoint: second.endpoint,
        operationId: routeOperationId(incarnation),
      };
      f.route.authorize(replacement);
      const receipt = await f.route.create(replacement);
      expect(await a.stop()).toBe(0);
      expect(await f.route.read(first.origin)).toEqual(receipt);
      expect(f.registry.list().find((c) => c.sessionId === second.sessionId)?.writeReady).toBe(true);
      expect(await b.stop()).toBe(0);
    } finally {
      await f.dispose();
    }
  }, 45000);
  test('retirement wins before admission: old prepared request, HTTP capability and CLI endpoint cannot survive successor fence', async () => {
    const f = await devHarness();
    let pending: Promise<Response> | undefined;
    try {
      const tree = f.tree();
      fs.writeFileSync(path.join(tree.root, realSidecar), empty);
      const old = f.dev(tree, 'old'),
        ready = await old.ready();
      const canvas = f.registry.detail(f.registry.list()[0]!.id)!;
      const cap = await f.capability(canvas.id);
      fs.writeFileSync(path.join(old.signals, 'pause'), 'yes');
      pending = requestLayout(ready.origin, cap.capability, edit(canvas));
      await untilFile(path.join(old.signals, 'prepared'));
      await f.retire(old.lease());
      const successor = f.dev(tree, 'successor');
      const waiting = await untilValue(() => {
        const c = f.registry.detail(canvas.id);
        return c?.sessionId && c.sessionId !== ready.sessionId && !c.writeReady ? c : undefined;
      });
      expect(waiting.writeReady).toBe(false);
      expect(fs.existsSync(path.join(successor.signals, 'ready'))).toBe(false);
      expect(fs.readFileSync(path.join(tree.root, realSidecar), 'utf8')).toBe(empty);
      fs.writeFileSync(path.join(old.signals, 'release'), 'yes');
      expect((await pending).status).toBe(409);
      const next = await successor.ready();
      expect(next.writeFence).toBe(ready.writeFence + 1);
      expect(fs.readFileSync(path.join(tree.root, realSidecar), 'utf8')).toBe(empty);
      const current = f.registry.detail(canvas.id)!;
      // Exact old capability cannot authenticate on either incarnation.
      const oldHttp = await requestLayout(ready.origin, cap.capability, edit(current, 30)).catch(() => undefined);
      expect(oldHttp?.ok ?? false).toBe(false);
      expect((await requestLayout(next.origin, cap.capability, edit(current, 30))).status).toBe(409);
      await expect(submitControl(old.descriptor(ready), edit(current, 30))).rejects.toThrow();
      const nextCap = await f.capability(canvas.id);
      expect((await requestLayout(next.origin, nextCap.capability, edit(current, 31))).status).toBe(200);
      const persisted = fs.readFileSync(path.join(tree.root, realSidecar), 'utf8');
      expect(persisted).toBe(
        canonicalLayout({ version: 1, positions: [{ key: ['section', 'States'], x: 31, y: 20 }] }),
      );
      await old.stop();
      expect(await f.route.read(next.origin)).toBeDefined();
      expect(f.registry.detail(canvas.id)?.writeReady).toBe(true);
      console.log(
        `T3a pre-admission retirement: fence ${ready.writeFence}->${next.writeFence}; persisted ${hashBytes(persisted)}`,
      );
    } finally {
      // Unblock a deliberately paused writer even if an assertion failed.
      const release = path.join(f.scratch, 'old', 'release');
      if (fs.existsSync(path.dirname(release))) fs.writeFileSync(release, 'yes');
      await pending?.catch(() => undefined);
      await f.dispose();
    }
  }, 45000);
  test('grant delivered too late for final admission rejects with original bytes', async () => {
    const f = await devHarness();
    try {
      const tree = f.tree();
      fs.writeFileSync(path.join(tree.root, realSidecar), empty);
      const worker = f.dev(tree, 'late'),
        ready = await worker.ready();
      const canvas = f.registry.detail(f.registry.list()[0]!.id)!;
      const cap = await f.capability(canvas.id);
      fs.writeFileSync(path.join(worker.signals, 'delay-grant'), 'yes');
      const response = await requestLayout(ready.origin, cap.capability, edit(canvas));
      expect(response.status).toBe(409);
      expect(await response.text()).toContain('ExpiredGrant');
      expect(fs.readFileSync(path.join(tree.root, realSidecar), 'utf8')).toBe(empty);
      expect(fs.existsSync(path.join(worker.signals, 'actual-rename'))).toBe(false);
    } finally {
      await f.dispose();
    }
  }, 30000);
  for (const rollback of [false, true])
    test(`admitted before expiry, delayed actual syscall ${rollback ? 'rolls back' : 'commits'} before successor write-ready`, async () => {
      const f = await devHarness();
      let pending: Promise<Response> | undefined;
      try {
        const tree = f.tree();
        fs.writeFileSync(path.join(tree.root, realSidecar), empty);
        const old = f.dev(tree, 'delayed', 3500, rollback),
          ready = await old.ready();
        const canvas = f.registry.detail(f.registry.list()[0]!.id)!;
        const cap = await f.capability(canvas.id);
        pending = requestLayout(ready.origin, cap.capability, edit(canvas, 42));
        await untilFile(path.join(old.signals, 'grant-clock'));
        const grantAt = Number(fs.readFileSync(path.join(old.signals, 'grant-clock'), 'utf8'));
        const grant = JSON.parse(fs.readFileSync(path.join(old.signals, 'grant-private'), 'utf8')) as {
          validForMs: number;
        };
        await Bun.sleep(100);
        await f.retire(old.lease());
        const successor = f.dev(tree, 'successor');
        await untilValue(() => {
          const c = f.registry.detail(canvas.id);
          return c?.sessionId && c.sessionId !== ready.sessionId && !c.writeReady ? c : undefined;
        });
        await Bun.sleep(Math.max(0, grantAt + grant.validForMs + 100 - monotonicMs()));
        expect(fs.existsSync(path.join(successor.signals, 'ready'))).toBe(false);
        const response = await pending;
        expect(response.status).toBe(rollback ? 409 : 200);
        const next = await successor.ready();
        expect(next.writeFence).toBe(2);
        const actual = Number(fs.readFileSync(path.join(old.signals, 'actual-rename'), 'utf8'));
        expect(actual - grantAt).toBeGreaterThan(grant.validForMs);
        const trace = fs.readFileSync(old.trace, 'utf8');
        const lines = trace.split('\n');
        const entry = lines.find((line) => line.includes('renameat(') && line.includes('overview.canvas.layout.json'));
        expect(entry).toBeDefined();
        const pid = entry!.trim().split(/\s+/)[0]!;
        const delayed = lines.find(
          (line) => line.startsWith(`${pid} `) && line.includes('renameat') && line.includes('DELAYED'),
        );
        expect(delayed).toBeDefined();
        console.log(`T3a kernel receipt: ${entry} | ${delayed}`);
        const expected = rollback
          ? empty
          : canonicalLayout({ version: 1, positions: [{ key: ['section', 'States'], x: 42, y: 20 }] });
        const persisted = fs.readFileSync(path.join(tree.root, realSidecar), 'utf8');
        expect(persisted).toBe(expected);
        expect(f.registry.detail(canvas.id)?.layout.revision).toBe(hashBytes(expected));
        console.log(
          `T3a admitted delayed ${rollback ? 'rollback' : 'commit'}: grant=${grant.validForMs}ms rename=${(actual - grantAt).toFixed(3)}ms fence=${next.writeFence} bytes=${hashBytes(expected)}`,
        );
      } finally {
        await pending?.catch(() => undefined);
        await f.dispose();
      }
    }, 45000);
});

test('renderer digest covers renderer and server bytes and both lockfiles', () => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'renderer-digest-'));
  try {
    const project = path.join(root, 'project');
    const files = [
      'construct-core/src/a.ts',
      'construct-react/src/frame.tsx',
      'construct-runtime/src/a.ts',
      'device-catalogue/src/a.ts',
      'scripts/dev-vite.ts',
      'scripts/barrel-entry.ts',
      'bun.lock',
      'project/pnpm-lock.yaml',
    ];
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), 'a');
    }
    const nested = path.join(project, 'web');
    fs.mkdirSync(nested);
    const workspace = () => rendererDigest(root, nested, project);
    const before = workspace();
    fs.writeFileSync(path.join(project, 'pnpm-lock.yaml'), 'b');
    expect(workspace()).not.toBe(before);
    fs.writeFileSync(path.join(project, 'pnpm-lock.yaml'), 'a');
    fs.renameSync(path.join(project, 'pnpm-lock.yaml'), path.join(nested, 'pnpm-lock.yaml'));
    expect(workspace()).not.toBe(before);
    fs.renameSync(path.join(nested, 'pnpm-lock.yaml'), path.join(project, 'pnpm-lock.yaml'));
    const digest = () => rendererDigest(root, project);
    const first = digest();
    expect(first).toMatch(/^sha256:[a-f0-9]{64}$/);
    for (const file of files) {
      fs.writeFileSync(path.join(root, file), 'b');
      expect(digest()).not.toBe(first);
      fs.writeFileSync(path.join(root, file), 'a');
      expect(digest()).toBe(first);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
