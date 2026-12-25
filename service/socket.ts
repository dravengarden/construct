/**
 * Agent surface: a Unix socket. One JSON request per connection,
 * newline-terminated. Authorization and the actor both come from the
 * kernel-attested SO_PEERCRED uid (allowlist; `agent:<uid>`), never from the
 * request or file-group membership (which already-running agent processes
 * would not see until they restart).
 */
import fs from 'node:fs';
import net from 'node:net';
import {
  type CanvasNavigateTarget,
  canvasCheckRequestSchema,
  canvasLookupSchema,
  canvasRemoveSchema,
  canvasUrl,
} from '../shared/canvasNavigation';
import { CanvasInputError } from '../shared/canvasPaths';
import { LIMITS } from '../shared/limits';
import { isReviewId, readReviewConfig } from '../shared/reviewConfig';
import { fetchStorybookJson } from '../shared/storybookFetch';
import type { ServerEvent } from '../shared/types';
import { hostUrl, type NavigateTarget, type Shell } from '../shared/types';
import type { CanvasPreviewCache } from './canvas-previews';
import { type CanvasRegistry, CanvasRegistryError } from './canvas-registry';
import type { CanvasVerifier } from './canvas-verifier';
import { type PeerCred, peerCred } from './peercred';
import { RegistryError, type ReviewRegistry } from './reviews';
import { summarize } from './telemetry';

export interface SocketDeps {
  registry: ReviewRegistry;
  canvases?: CanvasRegistry;
  canvasPreviews?: Pick<CanvasPreviewCache, 'purge'>;
  canvasVerifier?: CanvasVerifier;
  navigateCanvas?: (target: CanvasNavigateTarget) => void;
  hostOrigin: string;
  emit: (e: ServerEvent) => void;
  /** Switch open Hosts to a view (defaults to emitting a navigate event). */
  navigate?: (target: NavigateTarget) => void;
  /** Peer uids allowed to use the socket. Empty means only the service's own uid. */
  allowedUids?: number[];
  /** Injected in tests. */
  credOf?: (s: net.Socket) => PeerCred | null;
  /** Telemetry stream directory for the `telemetry` summary op. */
  telemetryDir?: string;
  /** `vela` binary used to read sealed VLC1 segments during summaries. */
  velaBin?: string | null;
}

type Reply =
  | { ok: true; result: unknown }
  | { ok: false; error: { code: string; message: string; errors?: unknown[] } };

function fail(code: string, message: string, errors?: unknown[]): Reply {
  return { ok: false, error: errors?.length ? { code, message, errors } : { code, message } };
}

const SHELLS = new Set(['browser', 'pwa', 'native']);

export async function handleAgentRequest(deps: SocketDeps, actor: string, req: unknown): Promise<Reply> {
  if (typeof req !== 'object' || req === null) return fail('invalid', 'request must be an object');
  const r = req as Record<string, unknown>;
  const { registry } = deps;
  const needReview = (): string | Reply => {
    if (!isReviewId(r.id)) return fail('invalid', 'review id required');
    if (!registry.isKnown(r.id)) return fail('not_found', `review "${r.id}" is not registered`);
    return r.id;
  };
  if (
    typeof r.op === 'string' &&
    ['dev-register', 'dev-renew', 'dev-unregister', 'dev-authorize-layout-commit'].includes(r.op)
  ) {
    if (!deps.canvases) return fail('unavailable', 'Canvas registry unavailable');
    const uid = /^agent:(\d+)$/.exec(actor);
    if (!uid) return fail('forbidden', 'Attested owner uid required');
    try {
      return { ok: true, result: await deps.canvases.request(Number(uid[1]), req) };
    } catch (error) {
      if (error instanceof CanvasRegistryError) return fail(error.code, error.message);
      if (error instanceof CanvasInputError) return fail('invalid', error.message);
      return fail('unavailable', 'Verified dev index/route unavailable');
    }
  }
  if (r.op === 'canvas-remove') {
    const parsed = canvasRemoveSchema.safeParse(req);
    if (!parsed.success) return fail('invalid', 'Invalid Canvas removal request');
    const uid = /^agent:(\d+)$/.exec(actor);
    if (!uid) return fail('forbidden', 'Attested owner required');
    if (!deps.canvases || !deps.canvasPreviews) return fail('unavailable', 'Canvas storage unavailable');
    try {
      return { ok: true, result: await deps.canvases.remove(Number(uid[1]), parsed.data, deps.canvasPreviews) };
    } catch (error) {
      if (error instanceof CanvasRegistryError) return fail(error.code, error.message);
      return fail('unavailable', 'Canvas removal storage failure');
    }
  }
  if (r.op === 'canvas-check') {
    const parsed = canvasCheckRequestSchema.safeParse(req);
    if (!parsed.success) return fail('invalid', 'Invalid registered Canvas/member check');
    if (!deps.canvasVerifier) return fail('unavailable', 'Headless Canvas verifier unavailable');
    return { ok: true, result: await deps.canvasVerifier.verify(parsed.data.id, parsed.data.memberId) };
  }
  if (typeof r.op === 'string' && ['canvas-list', 'canvas-show', 'canvas-open'].includes(r.op)) {
    const parsed = canvasLookupSchema.safeParse(req);
    if (!parsed.success) return fail('invalid', 'Invalid Canvas lookup');
    if (!deps.canvases) return fail('unavailable', 'Canvas registry unavailable');
    const lookup = parsed.data;
    if (lookup.op === 'canvas-list') return { ok: true, result: deps.canvases.list() };
    const canvas = deps.canvases.detail(lookup.id);
    if (!canvas) return fail('not_found', 'Canvas not registered');
    if (lookup.op === 'canvas-show') return { ok: true, result: canvas };
    if (lookup.frame && !canvas.members.some((m) => m.id === lookup.frame))
      return fail('not_found', 'Frame not in Canvas');
    const target: CanvasNavigateTarget = {
      canvas: canvas.id,
      ...(lookup.frame ? { frame: lookup.frame } : {}),
      ...(lookup.device ? { device: lookup.device } : {}),
      ...(lookup.o ? { o: lookup.o } : {}),
      ...(lookup.shell ? { shell: lookup.shell } : {}),
    };
    const url = canvasUrl(deps.hostOrigin, target);
    if (lookup.navigate) {
      if (deps.navigateCanvas) deps.navigateCanvas(target);
      else deps.emit({ type: 'canvas-navigate', target, seq: 0, at: Date.now() });
    }
    return { ok: true, result: { url, deepLink: `construct://open${new URL(url).search}`, state: canvas.status } };
  }
  switch (r.op) {
    case 'bars': {
      const config = readReviewConfig(JSON.stringify({ id: 'bar-check', title: 'Bar check', storybook: r.storybook }));
      if (!('config' in config)) return fail('invalid', 'Storybook HTTPS origin required');
      if (!registry.bars) return { ok: true, result: { checked: false } };
      const origin = config.config.storybook;
      try {
        const manifest = (await fetchStorybookJson(origin, '/sbr-build.json')) as { buildId?: unknown } | null;
        const buildId = manifest?.buildId;
        if (typeof buildId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(buildId))
          return { ok: true, result: { checked: false } };
        const bars = await registry.bars.check(origin, buildId);
        return {
          ok: true,
          result: bars ? { checked: true, buildId, bars: bars.stories, truncated: bars.truncated } : { checked: false },
        };
      } catch {
        return { ok: true, result: { checked: false } };
      }
    }
    case 'info':
      return { ok: true, result: { hostOrigin: deps.hostOrigin, actor } };
    case 'list':
      return { ok: true, result: registry.list(r.all === true) };
    case 'show': {
      const id = needReview();
      if (typeof id !== 'string') return id;
      const d = registry.detail(id);
      return d ? { ok: true, result: d } : fail('not_found', `review "${id}" is not registered`);
    }
    case 'register': {
      if (typeof r.path !== 'string' || r.path.length > 4096) return fail('invalid', 'absolute path required');
      try {
        return { ok: true, result: await registry.register(r.path, actor) };
      } catch (e) {
        if (e instanceof RegistryError) return fail(e.code, e.message, e.errors);
        throw e;
      }
    }
    case 'unregister': {
      if (!isReviewId(r.id)) return fail('invalid', 'review id required');
      return registry.unregister(r.id)
        ? { ok: true, result: { id: r.id } }
        : fail('not_found', `review "${r.id}" is not registered`);
    }
    case 'open': {
      const id = needReview();
      if (typeof id !== 'string') return id;
      const d = registry.detail(id);
      if (!d) return fail('not_found', `review "${id}" is not registered`);
      const target: NavigateTarget = { review: id };
      if (typeof r.board === 'string') {
        const b = d.boards.find((x) => x.key === r.board || x.importPath === r.board || x.title === r.board);
        if (!b)
          return fail(
            'not_found',
            `board "${r.board}" is not in review "${id}"`,
            d.boards.map((x) => x.title),
          );
        target.board = b.key;
        if (typeof r.story === 'string') {
          if (!b.stories.some((s) => s.id === r.story)) {
            return fail(
              'not_found',
              `story "${r.story}" is not a variant of ${b.title}`,
              b.stories.map((s) => s.id),
            );
          }
          target.story = r.story;
        }
      }
      if (typeof r.device === 'string' && /^[A-Za-z0-9:._-]{1,64}$/.test(r.device)) target.device = r.device;
      if (r.orientation === 'landscape') target.o = 'l';
      if (typeof r.shell === 'string' && SHELLS.has(r.shell)) target.shell = r.shell as Shell;
      const url = hostUrl(deps.hostOrigin, target);
      // Switch any open Host to this view; harmless when none is open.
      if (r.navigate !== false) {
        if (deps.navigate) deps.navigate(target);
        else deps.emit({ type: 'navigate', target, seq: 0, at: Date.now() });
      }
      return {
        ok: true,
        result: { url, deepLink: `construct://open${new URL(url).search}`, state: d.state, bridge: d.bridge },
      };
    }
    case 'telemetry': {
      if (!deps.telemetryDir) return fail('unavailable', 'telemetry is not enabled');
      const hours = typeof r.hours === 'number' && r.hours > 0 && r.hours <= 24 * 90 ? r.hours : 24;
      return {
        ok: true,
        result: {
          dir: deps.telemetryDir,
          ...summarize(deps.telemetryDir, Date.now() - hours * 3600_000, Date.now(), deps.velaBin),
        },
      };
    }
    default:
      return fail('invalid', `unknown op ${String(r.op)}`);
  }
}

export function startAgentSocket(socketPath: string, deps: SocketDeps): net.Server {
  try {
    fs.unlinkSync(socketPath);
  } catch {
    /* absent */
  }
  const server = net.createServer((sock) => {
    const cred = (deps.credOf ?? peerCred)(sock);
    let buf = '';
    let done = false;
    const reply = (r: Reply) => {
      if (done) return;
      done = true;
      sock.end(`${JSON.stringify(r)}\n`);
    };
    if (!cred) {
      reply(fail('peercred', 'peer credentials unavailable'));
      return;
    }
    const allowed = deps.allowedUids?.length ? deps.allowedUids : [process.getuid?.() ?? -1];
    if (!allowed.includes(cred.uid)) {
      reply(fail('forbidden', `uid ${cred.uid} is not an allowed agent`));
      return;
    }
    const actor = `agent:${cred.uid}`;
    sock.setTimeout(30_000, () => sock.destroy());
    sock.on('data', (chunk) => {
      if (done) return;
      buf += chunk.toString('utf8');
      if (buf.length > LIMITS.requestBodyBytes) {
        reply(fail('too_large', 'request exceeds 64 KiB'));
        return;
      }
      const nl = buf.indexOf('\n');
      if (nl < 0) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(buf.slice(0, nl));
      } catch {
        reply(fail('bad_json', 'invalid JSON'));
        return;
      }
      if (typeof parsed === 'object' && parsed !== null && Reflect.get(parsed, 'op') === 'canvas-check')
        sock.setTimeout(45000);
      handleAgentRequest(deps, actor, parsed).then(reply, (e) => {
        console.error('agent request failed', e);
        reply(fail('internal', 'internal error'));
      });
    });
    sock.on('error', () => undefined);
  });
  server.maxConnections = LIMITS.maxConnections;
  server.listen(socketPath, () => {
    try {
      fs.chmodSync(socketPath, 0o666);
    } catch {
      /* best effort */
    }
  });
  return server;
}
