import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest } from '../../cli/main';
import {
  devIdentitySchema,
  type PublicCanvas,
  publicCanvasSchema,
} from '../../packages/construct-core/src/registry-contract';
import { canvasId, hashBytes } from '../../shared/canvasPaths';

export const HOST = 'https://construct.columbus.stormbird.xyz';
export const SOCKET = '/run/construct/agent.sock';
export const WORKLOAD = 'packages/conformance/example/measurement/queue.canvas.ts';
export const FAULT = 'packages/conformance/example/measurement/fault.canvas.ts';
const config = '/etc/hawk-routes/config.json';
const binary = '/run/current-system/sw/bin/hawk';
const uid = process.getuid!();

function hawk(action: 'show' | 'renew' | 'release', args: string[]) {
  const reply = spawnSync(binary, ['route', '--config', config, '--json', action, ...args], {
    encoding: 'utf8',
    timeout: 2000,
    killSignal: 'SIGKILL',
    maxBuffer: 65536,
    env: {},
  });
  if (reply.error || reply.signal || reply.status === null) throw new Error(`Hawk ${action} transport failed`);
  return { exit: reply.status, value: JSON.parse(reply.stdout) as Record<string, unknown> };
}

interface Ready {
  status: 'ready';
  origin: string;
  sessionId: string;
  incarnation: string;
  endpoint: { host: '127.0.0.1'; port: number };
  writeFence: number;
}
interface Route {
  host: string;
  owner: string;
  incarnation: string;
  receipt: string;
  port: number;
  expiresAt: string;
  createdAt: string;
  uid: number;
  effective: { serving: boolean; reason: string };
}
type Rejected = ReturnType<typeof hawk>;

function evidence(name: string, value: unknown) {
  fs.writeFileSync(name, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}
function observation(route: Route) {
  const { receipt, ...rest } = route;
  return { ...rest, receiptSha256: hashBytes(receipt), observedAt: new Date().toISOString() };
}
function show(dev: Ready) {
  const host = new URL(dev.origin).hostname;
  assert(/^construct-dev-[a-f0-9]{32}\.columbus\.stormbird\.xyz$/.test(host));
  const result = hawk('show', [host]);
  assert.equal(result.exit, 0);
  const route = result.value as unknown as Route;
  assert.equal(route.host, host);
  assert.equal(route.owner, `construct:${uid}`);
  assert.equal(route.uid, uid);
  assert.equal(route.port, dev.endpoint.port);
  assert.equal(route.incarnation, dev.incarnation);
  assert.match(route.receipt, /^rr_[A-Z2-7]{26}$/);
  assert.deepEqual(route.effective, { serving: true, reason: 'ok' });
  const ttl = Date.parse(route.expiresAt) - Date.now();
  assert(ttl > 0 && ttl <= 8 * 3600_000, 'Route must have a live bounded TTL');
  return route;
}
function tuple(route: Route, receipt = route.receipt) {
  return [route.host, '--owner', route.owner, '--incarnation', route.incarnation, '--receipt', receipt];
}
function rejected(reply: Rejected, exit: number, reason: string) {
  assert.equal(reply.exit, exit);
  assert.equal(reply.value.error, reason);
}

export async function canvas(relative: string): Promise<PublicCanvas> {
  const id = canvasId({ root: process.cwd(), ownerUid: uid }, relative);
  return publicCanvasSchema.parse(await agentRequest(SOCKET, { op: 'canvas-show', id }));
}

// Construct has separate locked legacy and format workspaces. The owner
// Vite optimizer also looks in the repository's root dependency directory.
// Supply existing pinned modules at that lookup location during this run.
export function exposeFormatDependencies() {
  const created = new Map<string, string>();
  function cleanup() {
    for (const [link, target] of created)
      if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && fs.readlinkSync(link) === target)
        fs.unlinkSync(link);
  }
  try {
    for (const name of ['effect', '@effect', '@sinonjs', '@storybook', 'storybook']) {
      const link = path.join('node_modules', name);
      const target = `../packages/node_modules/${name}`;
      const locked = fs.realpathSync(path.resolve(path.dirname(link), target));
      if (fs.lstatSync(link, { throwIfNoEntry: false })) {
        assert.equal(fs.realpathSync(link), locked, `Installed ${name} differs from the locked format workspace`);
      } else {
        fs.symlinkSync(target, link);
        created.set(link, target);
      }
    }
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
}

export async function startOwner(dir: string, staleReceipt?: string) {
  assert.equal(process.env.CONSTRUCT_G_ROUTE, '1', 'Pass the approved G-route opt-in explicitly');
  assert.equal(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim(), process.cwd());
  const out = path.join(dir, 'owner.jsonl');
  const stdout = fs.openSync(out, 'wx', 0o600);
  const stderr = fs.openSync(path.join(dir, 'owner.stderr'), 'wx', 0o600);
  let child: ReturnType<typeof Bun.spawn>;
  try {
    child = Bun.spawn([process.execPath, 'cli/main.ts', 'dev', '--json'], {
      stdout,
      stderr,
      env: {
        ...process.env,
        CONSTRUCT_G_ROUTE: '1',
        CONSTRUCT_HAWK_ROUTE_CONFIG: config,
        CONSTRUCT_HAWK_ROUTE_BIN: binary,
        CONSTRUCT_SOCKET: SOCKET,
      },
    });
  } finally {
    fs.closeSync(stdout);
    fs.closeSync(stderr);
  }
  let dev: Ready | undefined;
  let route: Route | undefined;
  let stopped: Promise<void> | undefined;
  function stop() {
    stopped ??= (async () => {
      if (child.exitCode === null) child.kill('SIGTERM');
      const watchdog = setTimeout(() => {
        if (child.exitCode === null) child.kill('SIGKILL');
      }, 45_000);
      const exit = await child.exited.finally(() => clearTimeout(watchdog));
      if (route) {
        const current = hawk('show', [route.host]);
        if (current.exit === 0) {
          const surviving = current.value as unknown as Route;
          // Conditional recovery applies only to this run's exact receipt.
          if (surviving.receipt === route.receipt && surviving.incarnation === route.incarnation)
            evidence(path.join(dir, 'cleanup-recovery.json'), hawk('release', tuple(route)));
        }
        const absent = hawk('show', [route.host]);
        evidence(path.join(dir, 'released.json'), absent);
        rejected(absent, 4, 'route_absent');
        const retry = hawk('release', tuple(route));
        evidence(path.join(dir, 'release-retry.json'), retry);
        assert.equal(retry.exit, 0);
        assert.equal(retry.value.outcome, 'released');
        const retired = hawk('renew', [...tuple(route), '--ttl', '30s']);
        evidence(path.join(dir, 'retired.json'), retired);
        rejected(retired, 3, 'route_retired');
      }
      if (dev) {
        const offline = await canvas(WORKLOAD);
        evidence(path.join(dir, 'offline.json'), {
          id: offline.id,
          status: offline.status,
          writeReady: offline.writeReady,
          origin: offline.origin,
          sessionId: offline.sessionId,
        });
        assert.equal(offline.status, 'offline');
        assert.equal(offline.writeReady, false);
        assert.equal(offline.origin, null);
      }
      assert.equal(exit, 0, 'Owner dev exited with an error');
    })();
    return stopped;
  }

  try {
    const deadline = performance.now() + 45_000;
    while (!dev && performance.now() < deadline) {
      const line = fs
        .readFileSync(out, 'utf8')
        .split('\n')
        .find((l) => l.startsWith('{"status":"ready",'));
      if (line) dev = JSON.parse(line) as Ready;
      else if (child.exitCode !== null)
        throw new Error(`Owner dev startup failed (exit ${child.exitCode}); see ${out}`);
      else await Bun.sleep(100);
    }
    assert(dev, 'Owner dev startup deadline hit');
    const active = dev;
    route = show(active);
    const claim = route;
    evidence(path.join(dir, 'claim-readback.json'), observation(claim));
    const response = await fetch(`${active.origin}/__construct/v2/identity`, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    const identity = devIdentitySchema.parse(await response.json());
    assert.deepEqual(identity, {
      protocol: 2,
      ownerUid: uid,
      incarnation: active.incarnation,
      endpoint: active.endpoint,
    });
    evidence(path.join(dir, 'https-identity.json'), { status: response.status, origin: active.origin, identity });
    const workload = await canvas(WORKLOAD);
    const fault = await canvas(FAULT);
    for (const record of [workload, fault]) {
      assert.equal(record.origin, active.origin);
      assert.equal(record.sessionId, active.sessionId);
      assert.equal(record.status, 'live');
      assert.equal(record.writeReady, true);
      const unavailable = record.members.filter((member) => member.status !== 'static-only');
      assert(
        !unavailable.length,
        JSON.stringify(unavailable.map(({ title, diagnostics }) => ({ title, diagnostics }))),
      );
    }
    if (staleReceipt) {
      assert.notEqual(staleReceipt, claim.receipt);
      const stale = hawk('release', tuple(claim, staleReceipt));
      evidence(path.join(dir, 'stale-receipt-refusal.json'), {
        ...stale,
        currentIncarnation: claim.incarnation,
        attemptedReceiptSha256: hashBytes(staleReceipt),
      });
      rejected(stale, 3, 'route_not_owned');
      assert.equal(show(active).receipt, claim.receipt);
    }
    return {
      active,
      workload,
      fault,
      receipt: claim.receipt,
      async renewal() {
        for (let attempt = 0; attempt < 8; attempt++) {
          const renewed = show(active);
          assert.equal(renewed.receipt, claim.receipt);
          assert.equal(renewed.createdAt, claim.createdAt);
          if (Date.parse(renewed.expiresAt) > Date.parse(claim.expiresAt)) {
            evidence(path.join(dir, 'renewal-readback.json'), observation(renewed));
            return;
          }
          await Bun.sleep(1000);
        }
        throw new Error('Owner heartbeat did not renew the verified claim');
      },
      stop,
    };
  } catch (error) {
    await stop().catch((cleanupError) => {
      evidence(path.join(dir, 'owner-cleanup-error.json'), { error: String(cleanupError) });
    });
    throw error;
  }
}

export type Owner = Awaited<ReturnType<typeof startOwner>>;
