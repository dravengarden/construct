import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseServeOptions, runCli } from '../../cli/main';
import type { RouteClaim, RouteReceipt } from '../../packages/construct-core/src/registry-contract';
import {
  newRouteIncarnation,
  ROUTE_RETIRE_MS,
  ROUTE_TTL_MS,
  routeOperationId,
  routeRetire,
} from '../../service/canvas-routes';
import {
  configuredHawkRouteOptions,
  HAWK_ROUTE_OUTPUT_BYTES,
  HAWK_ROUTE_TIMEOUT_MS,
  HawkRouteClient,
  type HawkRouteOptions,
  HawkRouteReader,
  hawkDevOrigin,
} from '../../service/hawk-routes';

const uid = process.getuid!();
function claim(
  incarnation = newRouteIncarnation(),
  origin = hawkDevOrigin(uid, incarnation),
  port = 41111,
): RouteClaim {
  return {
    incarnation,
    origin,
    ownerUid: uid,
    endpoint: { host: '127.0.0.1', port },
    operationId: routeOperationId(incarnation),
  };
}

// Never copy the installed full config. Copy only zone fields from the
// delivered TestRouteClaimCLIContract. No live stateDir, router or DNS.
function isolated() {
  const tmp = process.env.TMPDIR;
  if (!tmp || !path.isAbsolute(tmp)) throw new Error('Isolated X1 tests require an absolute TMPDIR');
  const root = fs.mkdtempSync(path.join(tmp, 'hawk-x1-'));
  const stateDir = path.join(root, 'registry');
  const config = path.join(root, 'isolated config.json');
  fs.mkdirSync(stateDir, { mode: 0o700 });
  fs.writeFileSync(config, JSON.stringify({ baseDomain: 'stormbird.xyz', zones: ['columbus'], stateDir }), {
    mode: 0o600,
  });
  return { root, config, stateDir, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function stub() {
  const fixture = isolated();
  const binary = path.join(fixture.root, 'hawk-stub');
  const response = path.join(fixture.root, 'response.json');
  const argv = path.join(fixture.root, 'argv.json');
  fs.writeFileSync(
    binary,
    `#!${process.execPath}
import { readFileSync, writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(argv)}, JSON.stringify(process.argv.slice(2)));
const spec = JSON.parse(readFileSync(${JSON.stringify(response)}, 'utf8'));
if (spec.delay) await Bun.sleep(spec.delay);
if (spec.overflow) process[spec.overflow].write('x'.repeat(${HAWK_ROUTE_OUTPUT_BYTES + 1}));
else process.stdout.write(spec.raw ?? JSON.stringify(spec.value));
if (spec.stderr) process.stderr.write(spec.stderr);
process.exitCode = spec.exit ?? 0;
`,
    { mode: 0o700 },
  );
  return {
    ...fixture,
    options: { binary, config: fixture.config },
    set(spec: unknown) {
      fs.writeFileSync(response, JSON.stringify(spec));
    },
    args: () => JSON.parse(fs.readFileSync(argv, 'utf8')),
  };
}

function record(c: RouteClaim, routeId = `rr_${'A'.repeat(26)}`) {
  const now = Date.now();
  return {
    host: new URL(c.origin).hostname,
    port: c.endpoint.port,
    owner: `construct:${c.ownerUid}`,
    uid: c.ownerUid,
    incarnation: c.incarnation,
    receipt: routeId,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ROUTE_TTL_MS).toISOString(),
  };
}
const serving = { serving: true, reason: 'ok' };

test('production remains disabled without explicit G-route configuration (no child invocation)', async () => {
  const f = stub();
  try {
    const env = { CONSTRUCT_HAWK_ROUTE_CONFIG: f.config, CONSTRUCT_HAWK_ROUTE_BIN: f.options.binary };
    expect(configuredHawkRouteOptions(env)).toBeUndefined();
    expect(parseServeOptions(new Map(), env).canvasRoutes).toBeUndefined();
    expect(() => configuredHawkRouteOptions({ CONSTRUCT_G_ROUTE: '1' })).toThrow('invalid_argument');
    expect(() =>
      configuredHawkRouteOptions({ CONSTRUCT_G_ROUTE: '1', CONSTRUCT_HAWK_ROUTE_CONFIG: 'relative.json' }),
    ).toThrow('invalid_argument');
    const old = process.env.CONSTRUCT_G_ROUTE;
    try {
      delete process.env.CONSTRUCT_G_ROUTE;
      await expect(runCli(['dev'], { cwd: f.root, out: () => undefined })).rejects.toThrow('GRoutePending');
    } finally {
      if (old !== undefined) process.env.CONSTRUCT_G_ROUTE = old;
    }
    // Even configured service construction is read-only and lazy. Never
    // start it or run a production-configured dev in this test.
    const opts = parseServeOptions(new Map(), { ...env, CONSTRUCT_G_ROUTE: '1' });
    expect(opts.canvasRoutes).toBeInstanceOf(HawkRouteReader);
    expect(opts.canvasRoutes).not.toBeInstanceOf(HawkRouteClient);
    expect(fs.existsSync(path.join(f.root, 'argv.json'))).toBe(false);
    expect(fs.readdirSync(f.stateDir)).toEqual([]);
  } finally {
    f.close();
  }
});

test('closed argv/JSON contract maps X1 claims and serving read-back without trusting caller fields', async () => {
  const f = stub();
  try {
    const client = new HawkRouteClient(f.options);
    const reader = new HawkRouteReader(f.options);
    const c = claim();
    const raw = record(c);
    const r = { ...c, routeId: raw.receipt };
    const prefix = ['route', '--config', f.config, '--json'];
    const authority = ['--owner', raw.owner, '--incarnation', c.incarnation];
    f.set({ value: raw });
    expect(await client.create(c)).toEqual(r);
    expect(f.args()).toEqual([...prefix, 'claim', raw.host, String(raw.port), ...authority, '--ttl', '30000ms']);
    expect(await client.renew(r)).toEqual(r);
    expect(f.args()).toEqual([...prefix, 'renew', raw.host, ...authority, '--receipt', r.routeId, '--ttl', '30000ms']);
    f.set({ value: { ...raw, effective: serving } });
    expect(await reader.read(c.origin)).toEqual(r);
    expect(f.args()).toEqual([...prefix, 'show', raw.host]);
    // The service reader is not restricted to its own process UID.
    f.set({ value: { ...raw, owner: `construct:${uid + 1}`, uid: uid + 1, effective: serving } });
    expect(await reader.read(c.origin)).toEqual({ ...r, ownerUid: uid + 1 });
    for (const value of [
      { ...raw, owner: 'other', effective: serving },
      { host: raw.host, port: raw.port, createdAt: raw.createdAt, effective: serving },
      { ...raw, effective: { serving: false, reason: 'site_authoritative' } },
      { ...raw, effective: { serving: false, reason: 'expired' } },
      {
        ...raw,
        expiresAt: new Date(Date.now() - 1).toISOString(),
        createdAt: '2020-01-01T00:00:00Z',
        effective: serving,
      },
    ]) {
      f.set({ value });
      expect(await reader.read(c.origin)).toBeUndefined();
    }
    for (const value of [
      { ...raw, effective: { serving: true, reason: 'expired' } },
      { ...raw, effective: serving, host: 'other.columbus.stormbird.xyz' },
      { ...raw, effective: serving, receipt: 'invalid' },
      { ...raw, effective: serving, uid: undefined },
      { ...raw, effective: serving, unknown: true },
      raw,
    ]) {
      f.set({ value });
      await expect(reader.read(c.origin)).rejects.toMatchObject({ code: 'invalid_response' });
    }
    for (const value of [
      { ...raw, port: raw.port + 1 },
      { ...raw, incarnation: newRouteIncarnation() },
      { ...raw, uid: uid + 1, owner: `construct:${uid + 1}` },
    ]) {
      // A syntactically valid, mismatched claim output is not accepted.
      f.set({ value });
      await expect(client.create(c)).rejects.toMatchObject({ code: 'invalid_response' });
    }
    f.set({ value: { outcome: 'released' } });
    expect(await client.remove(routeRetire(r))).toBe(true);
    expect(f.args()).toEqual([...prefix, 'release', raw.host, ...authority, '--receipt', r.routeId]);
    await expect(client.create({ ...c, operationId: 'new-operation' })).rejects.toMatchObject({
      code: 'invalid_argument',
    });
    await expect(client.create({ ...c, ownerUid: uid + 1 })).rejects.toMatchObject({ code: 'route_not_owned' });
    await expect(client.create({ ...c, endpoint: { ...c.endpoint, host: '::1' } })).rejects.toMatchObject({
      code: 'invalid_argument',
    });
  } finally {
    f.close();
  }
});

test('stable error/status pairs are typed; malformed, unknown, oversized and timed-out output fails closed', async () => {
  const f = stub();
  try {
    const client = new HawkRouteClient(f.options);
    const c = claim();
    for (const [code, exit] of [
      ['invalid_argument', 2],
      ['route_reserved', 2],
      ['route_conflict', 3],
      ['route_not_owned', 3],
      ['route_retired', 3],
      ['route_claimed', 3],
      ['route_absent', 4],
      ['registry_full', 1],
      ['io_error', 1],
    ] as const) {
      f.set({ value: { error: code, message: 'private registry detail' }, exit });
      await expect(client.create(c)).rejects.toMatchObject({ code, message: `X1 route: ${code}` });
    }
    const r = { ...c, routeId: record(c).receipt };
    expect(await client.read(c.origin).catch(() => 'unavailable')).toBe('unavailable'); // io_error
    f.set({
      value: { error: 'route_absent', message: 'absent', effective: { serving: false, reason: 'absent' } },
      exit: 4,
    });
    expect(await client.read(c.origin)).toBeUndefined();
    expect(await client.remove(routeRetire(r))).toBe(false);
    f.set({ value: { error: 'route_not_owned', message: 'not owned' }, exit: 3 });
    expect(await client.remove(routeRetire(r))).toBe(false);
    for (const spec of [
      { raw: '{' },
      { raw: '{}\n{}' },
      { value: { error: 'future_code', message: 'unknown' }, exit: 1 },
      { value: { error: 'route_absent', message: 'wrong exit' }, exit: 3 },
      { value: { error: 'route_absent', message: 'missing but serving', effective: serving }, exit: 4 },
      { value: { error: 'route_conflict', message: 'unexpected receipt', receipt: r.routeId }, exit: 3 },
      { value: { ...record(c), effective: serving }, stderr: 'unexpected stderr' },
    ]) {
      f.set(spec);
      await expect(client.read(c.origin)).rejects.toMatchObject({ code: 'invalid_response' });
    }
    for (const overflow of ['stdout', 'stderr']) {
      f.set({ overflow });
      await expect(client.read(c.origin)).rejects.toMatchObject({ code: 'transport' });
    }
    f.set({ delay: 60_000, value: record(c) });
    const started = performance.now();
    await expect(client.read(c.origin)).rejects.toMatchObject({ code: 'transport' });
    expect(performance.now() - started).toBeLessThan(HAWK_ROUTE_TIMEOUT_MS + 2000);
    const absent = new HawkRouteReader({ ...f.options, binary: path.join(f.root, 'missing-hawk') });
    await expect(absent.read(c.origin)).rejects.toMatchObject({ code: 'transport' });
  } finally {
    f.close();
  }
}, 15_000);

// App/Host/dev integration continues to use the fake. This additional
// test exercises only the installed CLI and a disposable private registry.
const installed = Bun.which('hawk');
const integrationName = 'installed X1 binary: isolated claim/retry/renew/release/successor/expiry and independent show';
test.skipIf(!installed)(
  installed ? integrationName : `${integrationName} (SKIP: hawk binary unavailable)`,
  async () => {
    const f = isolated();
    const options: HawkRouteOptions = { binary: installed!, config: f.config };
    // Raw calls are used only to inspect expiry and issue a short-lived
    // isolated claim. Every call includes this freshly generated config.
    function raw(...args: string[]) {
      const result = spawnSync(options.binary, ['route', '--config', f.config, '--json', ...args], {
        cwd: f.root,
        env: {},
        encoding: 'utf8',
        timeout: HAWK_ROUTE_TIMEOUT_MS,
        killSignal: 'SIGKILL',
        maxBuffer: HAWK_ROUTE_OUTPUT_BYTES,
      });
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stderr).toBe('');
      return JSON.parse(result.stdout);
    }
    try {
      const client = new HawkRouteClient(options),
        reader = new HawkRouteReader(options);
      const a = claim();
      const host = new URL(a.origin).hostname;
      expect(await reader.read(a.origin)).toBeUndefined();
      const first = await client.create(a);
      const initial = raw('show', host);
      expect(initial).toMatchObject({
        host,
        port: a.endpoint.port,
        uid,
        owner: `construct:${uid}`,
        incarnation: a.incarnation,
        receipt: first.routeId,
        effective: serving,
      });
      expect(Date.parse(initial.expiresAt) - Date.parse(initial.createdAt)).toBe(ROUTE_TTL_MS);
      expect(await client.create(a)).toEqual(first);
      expect(raw('show', host)).toEqual(initial); // retry must not extend TTL
      expect(await reader.read(a.origin)).toEqual(first);
      const b = claim(newRouteIncarnation(), a.origin, a.endpoint.port + 1);
      await expect(client.create(b)).rejects.toMatchObject({ code: 'route_conflict' });
      await expect(client.create({ ...a, endpoint: b.endpoint })).rejects.toMatchObject({ code: 'route_conflict' });
      const wrong = { ...first, routeId: `rr_${'A'.repeat(26)}` };
      await expect(client.renew(wrong)).rejects.toMatchObject({ code: 'route_not_owned' });
      expect(await client.remove(routeRetire(wrong))).toBe(false);
      await Bun.sleep(20);
      expect(await client.renew(first)).toEqual(first);
      const renewed = raw('show', host);
      expect(renewed.createdAt).toBe(initial.createdAt);
      expect(Date.parse(renewed.expiresAt)).toBeGreaterThan(Date.parse(initial.expiresAt));
      expect(await reader.read(a.origin)).toEqual(first);
      expect(await client.remove(routeRetire(first))).toBe(true);
      expect(await reader.read(a.origin)).toBeUndefined();
      expect(await client.remove(routeRetire(first))).toBe(true);
      await expect(client.create(a)).rejects.toMatchObject({ code: 'route_retired' });
      const successor = await client.create(b);
      expect(successor.routeId).not.toBe(first.routeId);
      expect(await client.remove(routeRetire(first))).toBe(true);
      expect(await client.remove(routeRetire(wrong))).toBe(false);
      await expect(client.renew(first)).rejects.toMatchObject({ code: 'route_retired' });
      expect(await reader.read(b.origin)).toEqual(successor);
      expect(await client.remove(routeRetire(successor))).toBe(true);
      expect(await client.remove(routeRetire(successor))).toBe(true);
      expect(await reader.read(b.origin)).toBeUndefined();

      for (const [start, code] of [
        [Date.now() + 60_000, 'invalid_argument'],
        [Date.now() - ROUTE_RETIRE_MS - 60_000, 'route_retired'],
      ] as const)
        await expect(client.create(claim(`${start}-window-test`))).rejects.toMatchObject({ code });

      const expiring = claim();
      const result = raw(
        'claim',
        new URL(expiring.origin).hostname,
        String(expiring.endpoint.port),
        '--owner',
        `construct:${uid}`,
        '--incarnation',
        expiring.incarnation,
        '--ttl',
        '100ms',
      );
      const expired: RouteReceipt = { ...expiring, routeId: result.receipt };
      await Bun.sleep(150);
      expect(await reader.read(expiring.origin)).toBeUndefined();
      await expect(client.renew(expired)).rejects.toMatchObject({ code: 'route_retired' });
      await expect(client.create(expiring)).rejects.toMatchObject({ code: 'route_retired' });
      expect(await client.remove(routeRetire(expired))).toBe(true);
      expect(await client.remove(routeRetire(expired))).toBe(true);
      expect(raw('list')).toEqual([]);
      console.log('X1 installed binary conformance: isolated config/stateDir only; all claims retired.');
    } finally {
      f.close();
    }
  },
  20_000,
);
