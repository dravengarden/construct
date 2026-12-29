import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest, DEFAULT_SOCKET, parseArgs, parseServeOptions, runCli } from '../cli/main';
import { createFetchHandler, EventHub } from '../service/http';
import { contentKey, ReviewRegistry } from '../service/reviews';
import { prioritize, type SnapshotJob, SnapshotService } from '../service/snapshots';
import { startAgentSocket } from '../service/socket';
import { ReviewStore } from '../service/store';
import { BRIDGE_PROTOCOL } from '../shared/protocol';
import type { ServerEvent } from '../shared/types';
import { BOARD_KEY, fakeStorybook, REVIEW, REVIEW_FILE, SB, tmpdir, writeReview } from './fixtures';

const ORIGIN = 'https://construct.columbus.stormbird.xyz';
const LEGACY_ORIGINS = [
  'https://storybook-canvas.columbus.stormbird.xyz',
  'https://storybook-review.columbus.stormbird.xyz',
];
const CSRF = 'test-token-1234567890';

async function setup() {
  const dir = tmpdir('sbr-svc-');
  const hostDir = path.join(dir, 'host');
  fs.mkdirSync(path.join(hostDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(hostDir, 'index.html'), '<html><head><meta name="sbr-csrf" content=""></head></html>');
  const store = new ReviewStore(path.join(dir, 'f.sqlite'));
  const events = new EventHub();
  const seen: ServerEvent[] = [];
  events.subscribe((e) => seen.push(e));
  const sb = fakeStorybook();
  const registry = new ReviewRegistry(store, (e) => events.emit(e), sb.fetcher);
  const file = writeReview(dir);
  await registry.register(file, 'agent:1000');
  const fetch = createFetchHandler({ registry, hostDir, hostOrigin: ORIGIN, csrfToken: CSRF, events });
  return { dir, store, events, seen, sb, registry, file, fetch };
}

function apiReq(p: string, init: RequestInit = {}, hdr: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${p}`, {
    ...init,
    headers: {
      Origin: ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
      'X-SBR-CSRF': CSRF,
      'Content-Type': 'application/json',
      ...hdr,
    },
  });
}

describe('review registry', () => {
  test('registers a file and resolves boards from the Storybook', async () => {
    const { registry } = await setup();
    const d = registry.detail(REVIEW)!;
    expect(d.state).toBe('ok');
    expect(d.storybook).toBe(SB);
    expect(d.buildId).toBe('b1-aaaa');
    expect(d.bridge).toBe(true);
    expect(d.boards.map((b) => b.key)).toEqual([BOARD_KEY, 'src/stories/App/MatrixLiveApp.stories.tsx']);
    expect(d.devices[0]?.id).toBe('iphone18Pro');
  });

  test('refuses invalid files at registration with repairable errors', async () => {
    const { registry, dir } = await setup();
    const bad = writeReview(dir, '{ "id": "x", "titel": "y", "storybook": "https://a.example" }', 'bad.jsonc');
    await expect(registry.register(bad, 'agent:1000')).rejects.toMatchObject({ code: 'invalid' });
    await expect(registry.register(path.join(dir, 'nope.jsonc'), 'agent:1000')).rejects.toMatchObject({
      code: 'not_found',
    });
    await expect(registry.register('relative.jsonc', 'agent:1000')).rejects.toMatchObject({ code: 'invalid' });
  });

  test('rejects a second file claiming a registered id', async () => {
    const { registry, dir } = await setup();
    fs.mkdirSync(path.join(dir, 'other'));
    const dup = writeReview(path.join(dir, 'other'));
    await expect(registry.register(dup, 'agent:1000')).rejects.toMatchObject({ code: 'conflict' });
  });

  test('a deleted file becomes `missing`, keeps the last good version, and recovers', async () => {
    const { registry, file, seen } = await setup();
    fs.rmSync(file);
    await registry.pollFiles();
    const d = registry.detail(REVIEW)!;
    expect(d.state).toBe('missing');
    expect(d.message).toContain('no longer exists');
    expect(d.missingSince).not.toBeNull();
    expect(d.boards).toHaveLength(2);
    expect(seen.some((e) => e.type === 'review-changed')).toBe(true);
    fs.writeFileSync(file, REVIEW_FILE);
    await registry.pollFiles();
    expect(registry.detail(REVIEW)!.state).toBe('ok');
    expect(registry.detail(REVIEW)!.missingSince).toBeNull();
  });

  test('an edit with errors becomes `invalid` but keeps rendering the last good boards', async () => {
    const { registry, file } = await setup();
    fs.writeFileSync(file, REVIEW_FILE.replace('drafts-prompt-composer--b-split', 'drafts-prompt-composer--b-splt'));
    await registry.pollFiles();
    const d = registry.detail(REVIEW)!;
    expect(d.state).toBe('invalid');
    expect(d.errors[0]).toMatchObject({
      path: 'boards[0].variants[1].story',
      hint: 'did you mean "drafts-prompt-composer--b-split"?',
    });
    expect(d.boards[0]?.stories).toHaveLength(2);
    fs.writeFileSync(file, REVIEW_FILE.replace(`"id": "${REVIEW}"`, '"id": "renamed"'));
    await registry.pollFiles();
    expect(registry.detail(REVIEW)!.errors[0]?.path).toBe('id');
  });

  test('an unreachable Storybook is reported; a new build reloads', async () => {
    const { registry, sb, seen } = await setup();
    sb.state.up = false;
    await registry.pollStorybooks();
    expect(registry.detail(REVIEW)!.state).toBe('unreachable');
    expect(registry.detail(REVIEW)!.message).toContain('republish');
    sb.state.up = true;
    sb.state.buildId = 'b2-bbbb';
    seen.length = 0;
    await registry.pollStorybooks();
    expect(registry.detail(REVIEW)!.state).toBe('ok');
    expect(registry.detail(REVIEW)!.buildId).toBe('b2-bbbb');
    expect(seen.some((e) => e.type === 'review-changed')).toBe(true);
  });

  test('pollStorybooks detects /index.json changes even when buildId stays constant', async () => {
    const dir = tmpdir('sbr-idx-');
    const store = new ReviewStore(path.join(dir, 'f.sqlite'));
    const events = new EventHub();
    const seen: ServerEvent[] = [];
    events.subscribe((e) => seen.push(e));
    const sb = fakeStorybook();
    let variantTitle = 'A · Unified';
    const fetcher = async (origin: string, pathname: string) => {
      const res = await sb.fetcher(origin, pathname);
      if (pathname === '/index.json' && res && typeof res === 'object') {
        const clone = structuredClone(res) as { entries: Record<string, { name: string }> };
        clone.entries['drafts-prompt-composer--a-unified']!.name = variantTitle;
        return clone;
      }
      return res;
    };
    const registry = new ReviewRegistry(store, (e) => events.emit(e), fetcher);
    const file = writeReview(dir);
    await registry.register(file, 'agent:1000');
    seen.length = 0;

    // No change -> no event.
    await registry.pollStorybooks();
    expect(seen).toHaveLength(0);

    // Story name updates in /index.json without changing /sbr-build.json buildId.
    variantTitle = 'A · Unified (v2)';
    await registry.pollStorybooks();
    expect(seen.some((e) => e.type === 'review-changed')).toBe(true);
    expect(registry.detail(REVIEW)!.boards[0]?.stories[0]?.name).toBe('A · Unified (v2)');
  });

  test('a site is read from its manifest alone, with the devices of its canvases', async () => {
    const dir = tmpdir('sbr-site-');
    const asked: string[] = [];
    let buildId = 'a'.repeat(64);
    const story = (name: string, devices: string[]) => ({
      ...{
        id: `shell--${name}`,
        title: 'Shell',
        name,
        file: 'src/shell.stories.tsx',
        exported: name,
        tags: [],
        devices,
      },
    });
    const registry = new ReviewRegistry(
      new ReviewStore(path.join(dir, 'f.sqlite')),
      () => undefined,
      async (_, pathname) => {
        asked.push(pathname);
        return { version: 1, buildId, stories: [story('one', ['iphone18Pro']), story('two', [])] };
      },
    );
    const text = `{ "id": "${REVIEW}", "title": "Shell", "site": "https://shell.example" }`;
    const detail = await registry.register(writeReview(dir, text), 'agent:1000');
    expect(detail).toMatchObject({ state: 'ok', site: true, bridge: false, buildId, captureKey: buildId });
    expect(detail.boards).toMatchObject([
      { key: 'src/shell.stories.tsx', stories: [{ id: 'shell--one', devices: ['iphone18Pro'] }, { id: 'shell--two' }] },
    ]);
    expect(asked).toEqual(['/construct.json']);
    buildId = 'b'.repeat(64);
    await registry.pollStorybooks();
    expect(registry.detail(REVIEW)!.captureKey).toBe(buildId);
  });

  test('unregister hides the review', async () => {
    const { registry } = await setup();
    expect(registry.unregister(REVIEW)).toBe(true);
    expect(registry.list()).toHaveLength(0);
  });
});

describe('canvas snapshots', () => {
  test('served same-origin only, with names confined to the snapshot store', async () => {
    const ctx = await setup();
    const snapshots = new SnapshotService(path.join(ctx.dir, 'snapshots'), null, () => undefined);
    const file = snapshots.file(REVIEW, 'b1-aaaa', 'drafts-prompt-composer--a-unified@iphone18Pro.png')!;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'png');
    const fetch = createFetchHandler({
      registry: ctx.registry,
      snapshots,
      hostDir: null,
      hostOrigin: ORIGIN,
      csrfToken: CSRF,
      events: ctx.events,
    });
    const url = `${ORIGIN}/api/snapshots/${REVIEW}/b1-aaaa/drafts-prompt-composer--a-unified%40iphone18Pro.png`;
    const ok = await fetch(new Request(url, { headers: { 'Sec-Fetch-Site': 'same-origin' } }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/png');
    expect((await fetch(new Request(url, { headers: { 'Sec-Fetch-Site': 'cross-site' } }))).status).toBe(403);
    expect(snapshots.file(REVIEW, 'b1-aaaa', '../../etc/passwd.png')).toBeNull();
    expect(snapshots.file('../x', 'b1-aaaa', 'a.png')).toBeNull();
    const missing = await fetch(
      new Request(`${ORIGIN}/api/snapshots/${REVIEW}/b1-aaaa/nope.png`, {
        headers: { 'Sec-Fetch-Site': 'same-origin' },
      }),
    );
    expect(missing.status).toBe(404);
  });
});

describe('snapshots of a plain Storybook', () => {
  const page = (hash: string) => `<script type="module" src="./assets/iframe-${hash}.js"></script>`;

  test('content key follows the preview document and index, and is absent for a dev server', () => {
    const key = contentKey(page('Du-bybOc'), { v: 5 });
    expect(key).toMatch(/^c-[0-9a-f]{32}$/);
    expect(contentKey(page('Du-bybOc'), { v: 5 })).toBe(key);
    expect(contentKey(page('C8KKd4SC'), { v: 5 })).not.toBe(key);
    expect(contentKey(page('Du-bybOc'), { v: 6 })).not.toBe(key);
    expect(contentKey('<script src="/@vite/client"></script>', { v: 5 })).toBeNull();
    expect(contentKey(null, { v: 5 })).toBeNull();
  });

  test('captures by content, reports what is ready, and says when nothing will capture', async () => {
    const dir = tmpdir('sbr-plain-');
    const sb = fakeStorybook();
    sb.state.bridge = false;
    let hash = 'Du-bybOc';
    const registry = new ReviewRegistry(
      new ReviewStore(path.join(dir, 'f.sqlite')),
      () => undefined,
      sb.fetcher,
      async () => page(hash),
    );
    await registry.register(writeReview(dir), 'agent:1000');
    const detail = registry.detail(REVIEW)!;
    expect(detail.buildId).toBeNull();
    const snapshots = new SnapshotService(path.join(dir, 'snapshots'), null, () => undefined);
    const before = snapshots.request(detail, 'dark', []);
    expect(before.captureKey).toBe(detail.captureKey);
    expect(before.ready).toEqual([]);
    // The fallback device table applies, so phones are captured too.
    expect(before.failed.some((n) => n.includes('@desktop-1512@dark'))).toBe(true);
    expect(before.failed.some((n) => n.includes('@iphone18Pro@dark'))).toBe(true);
    expect(before.failed.some((n) => n.includes('@light'))).toBe(false);

    const name = before.failed[0]!;
    const file = snapshots.file(REVIEW, detail.captureKey!, name)!;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'png');
    expect(snapshots.request(detail, 'dark', []).ready).toEqual([]);
    fs.writeFileSync(file.replace(/\.png$/, '.s.webp'), 'webp');

    const api = createFetchHandler({
      registry,
      snapshots,
      hostDir: null,
      hostOrigin: ORIGIN,
      csrfToken: CSRF,
      events: new EventHub(),
    });
    const post = (body: unknown) =>
      api(apiReq(`/api/reviews/${REVIEW}/snapshots`, { method: 'POST', body: JSON.stringify(body) }));
    const ok = await post({ scheme: 'dark', visible: [name] });
    expect(((await ok.json()) as { ready: string[] }).ready).toEqual([name]);
    expect((await post({ scheme: 'sepia', visible: [] })).status).toBe(400);
    expect((await post({ scheme: 'dark', visible: Array(257).fill('x') })).status).toBe(400);
    const small = await api(
      new Request(
        `${ORIGIN}/api/snapshots/${REVIEW}/${detail.captureKey}/${encodeURIComponent(name.replace('.png', '.s.webp'))}`,
        { headers: { 'Sec-Fetch-Site': 'same-origin' } },
      ),
    );
    expect(small.headers.get('content-type')).toBe('image/webp');

    hash = 'C8KKd4SC';
    await registry.pollStorybooks();
    expect(registry.detail(REVIEW)!.captureKey).not.toBe(detail.captureKey);
  });

  test('visible frames are captured first, then the scheme on screen', () => {
    const job = (review: string, name: string, scheme: 'light' | 'dark') => ({ review, name, scheme }) as SnapshotJob;
    const queue = [
      job('other', 'x', 'dark'),
      job('r', 'a-dark', 'dark'),
      job('r', 'a-light', 'light'),
      job('r', 'b-light', 'light'),
      job('r', 'c-light', 'light'),
    ];
    expect(prioritize(queue, 'r', 'light', ['c-light', 'b-light']).map((j) => j.name)).toEqual([
      'c-light',
      'b-light',
      'a-light',
      'a-dark',
      'x',
    ]);
  });
});

describe('HTTPS API', () => {
  test('serves the Host with the CSRF token and a strict CSP', async () => {
    const { fetch } = await setup();
    const res = await fetch(new Request(`${ORIGIN}/?review=${REVIEW}`));
    expect(await res.text()).toContain(`content="${CSRF}"`);
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });

  test('refuses cross-origin, cross-site, and token-less requests', async () => {
    const { fetch } = await setup();
    expect((await fetch(apiReq('/api/reviews', {}, { Origin: 'https://evil.example' }))).status).toBe(403);
    expect((await fetch(apiReq('/api/reviews', {}, { 'Sec-Fetch-Site': 'cross-site' }))).status).toBe(403);
    expect((await fetch(apiReq('/api/reviews', {}, { 'X-SBR-CSRF': 'nope' }))).status).toBe(403);
    const noOrigin = new Request(`${ORIGIN}/api/reviews/${REVIEW}/hidden`, {
      method: 'PUT',
      body: '{"hidden":true}',
      headers: { 'Sec-Fetch-Site': 'same-origin', 'X-SBR-CSRF': CSRF },
    });
    expect((await fetch(noOrigin)).status).toBe(403);
    const ok = await fetch(apiReq('/api/reviews'));
    expect(((await ok.json()) as { reviews: Array<{ id: string }> }).reviews.map((r) => r.id)).toEqual([REVIEW]);
  });

  test('hiding; verdict and comment endpoints are gone', async () => {
    const { fetch } = await setup();
    for (const [m, p] of [
      ['PUT', '/api/verdicts'],
      ['POST', '/api/comments'],
      ['GET', `/api/feedback?review=${REVIEW}`],
      ['GET', `/api/feedback.md?review=${REVIEW}`],
    ] as const) {
      const init = m === 'GET' ? {} : { method: m, body: '{}' };
      expect((await fetch(apiReq(p, init))).status).toBe(404);
    }
    expect(
      (await fetch(apiReq(`/api/reviews/${REVIEW}/hidden`, { method: 'PUT', body: '{"hidden":true}' }))).status,
    ).toBe(200);
    expect(((await (await fetch(apiReq('/api/reviews'))).json()) as { reviews: unknown[] }).reviews).toHaveLength(0);
  });
});

const servers: Array<{ close(): void }> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  delete process.env.CONSTRUCT_SOCKET;
  delete process.env.STORYBOOK_CANVAS_SOCKET;
});

async function socketSetup(allowedUids?: number[]) {
  const ctx = await setup();
  const sockPath = path.join(ctx.dir, 'agent.sock');
  const server = startAgentSocket(sockPath, {
    registry: ctx.registry,
    hostOrigin: ORIGIN,
    emit: (e) => ctx.events.emit(e),
    allowedUids,
  });
  servers.push(server);
  await new Promise((r) => setTimeout(r, 50));
  return { ...ctx, sockPath };
}

describe('agent socket and CLI', () => {
  test('actor comes from SO_PEERCRED; comment ops are gone', async () => {
    const { sockPath } = await socketSetup();
    const info = (await agentRequest(sockPath, { op: 'info' })) as { actor: string };
    expect(info.actor).toBe(`agent:${process.getuid!()}`);
    await expect(agentRequest(sockPath, { op: 'feedback', id: REVIEW })).rejects.toThrow(/unknown op/);
    await expect(agentRequest(sockPath, { op: 'resolve', comment: 'c_x', note: 'n' })).rejects.toThrow(/unknown op/);
  });

  test('rejects peers outside the uid allowlist', async () => {
    const { sockPath } = await socketSetup([process.getuid!() + 4242]);
    await expect(agentRequest(sockPath, { op: 'info' })).rejects.toThrow(/forbidden/);
  });

  test('CONSTRUCT_SOCKET takes precedence and STORYBOOK_CANVAS_SOCKET remains a fallback', async () => {
    const { dir, sockPath } = await socketSetup();
    expect(DEFAULT_SOCKET).toBe('/run/construct/agent.sock');
    const out: string[] = [];
    const io = { out: (line: string) => out.push(line), cwd: dir };

    process.env.CONSTRUCT_SOCKET = sockPath;
    process.env.STORYBOOK_CANVAS_SOCKET = path.join(dir, 'unused.sock');
    expect(await runCli(['list', '--json'], io)).toBe(0);
    expect(JSON.parse(out[0]!)[0]).toMatchObject({ id: REVIEW, state: 'ok' });

    delete process.env.CONSTRUCT_SOCKET;
    process.env.STORYBOOK_CANVAS_SOCKET = sockPath;
    out.length = 0;
    expect(await runCli(['list', '--json'], io)).toBe(0);
    expect(JSON.parse(out[0]!)[0]).toMatchObject({ id: REVIEW, state: 'ok' });

    // Empty overrides follow the same fallback rule.
    process.env.CONSTRUCT_SOCKET = '';
    expect(await runCli(['list', '--json'], io)).toBe(0);
  });

  test('existing review filenames, legacy cowboy-* publications, and schema references still register', async () => {
    const { dir, sockPath, registry } = await socketSetup();
    process.env.CONSTRUCT_SOCKET = sockPath;
    const text = REVIEW_FILE.replace(`"id": "${REVIEW}"`, '"id": "cowboy-legacy-review"')
      .replace(SB, 'https://storybook-cowboy-12-ab12cd34ef.columbus.stormbird.xyz')
      .replace('{', '{ "$schema": "/run/current-system/sw/share/storybook-canvas/review.schema.json",');
    const file = writeReview(dir, text, 'storybook-canvas.jsonc');
    expect(await runCli(['register', file, '--json'], { out: () => undefined, cwd: dir })).toBe(0);
    expect(registry.detail('cowboy-legacy-review')).toMatchObject({
      path: file,
      state: 'ok',
      storybook: 'https://storybook-cowboy-12-ab12cd34ef.columbus.stormbird.xyz',
    });
  });

  test('CLI: check, register, list, show, open (navigates), unregister', async () => {
    const { dir, sockPath, seen, file } = await socketSetup();
    process.env.CONSTRUCT_SOCKET = sockPath;
    const out: string[] = [];
    const io = { out: (s: string) => out.push(s), cwd: dir };

    const bad = writeReview(dir, '{ "id": "x" }', 'bad.jsonc');
    expect(await runCli(['check', bad, '--offline'], io)).toBe(2);
    expect(out.join('\n')).toContain('title: is required');
    out.length = 0;
    expect(await runCli(['check', file, '--offline'], io)).toBe(0);
    expect(out[0]).toContain(`ok: ${file}`);

    out.length = 0;
    expect(await runCli(['register', 'construct.jsonc'], io)).toBe(0);
    expect(out[0]).toContain(`registered ${REVIEW} (ok)`);

    out.length = 0;
    await runCli(['list', '--json'], io);
    expect((JSON.parse(out[0]!) as Array<{ id: string; state: string }>)[0]).toMatchObject({ id: REVIEW, state: 'ok' });

    out.length = 0;
    await runCli(['open', REVIEW, '--board', 'Drafts/Prompt Composer', '--device', 'iphone18Pro'], io);
    const lines = out[0]!.split('\n');
    const opened = new URL(lines[0]!);
    expect(opened.origin).toBe(ORIGIN);
    expect(Object.fromEntries(opened.searchParams)).toEqual({
      review: REVIEW,
      board: BOARD_KEY,
      device: 'iphone18Pro',
    });
    expect(lines[1]).toBe(`construct://open${opened.search}`);
    expect(seen.some((e) => e.type === 'navigate' && e.target.device === 'iphone18Pro')).toBe(true);

    await expect(runCli(['open', REVIEW, '--board', 'Nope'], io)).rejects.toThrow(/not in review/);
    out.length = 0;
    await runCli(['unregister', REVIEW], io);
    expect(out[0]).toBe(`unregistered ${REVIEW}`);
    await expect(runCli(['show', REVIEW], io)).rejects.toThrow(/not registered/);
  });
});

describe('protocol copy', () => {
  test('matches the addon protocol byte-for-byte when the Columbus addon is available', () => {
    // Set SBR_ADDON_PROTOCOL to the addon's src/review/protocol.ts to pin the copy.
    const found = process.env.SBR_ADDON_PROTOCOL;
    expect(BRIDGE_PROTOCOL).toBe(1);
    if (!found) return;
    const ours = fs.readFileSync(path.join(import.meta.dir, '../shared/protocol.ts'), 'utf8');
    expect(fs.readFileSync(found, 'utf8')).toBe(ours);
  });
});

describe('rename', () => {
  test('serve defaults use the Construct origin, runtime and state directories', () => {
    expect(parseServeOptions(new Map(), {})).toMatchObject({
      hostOrigin: ORIGIN,
      stateDir: '/var/lib/construct',
      runtimeDir: '/run/construct',
      legacyOrigins: LEGACY_ORIGINS,
      port: 47621,
    });
    const { flags } = parseArgs(['--legacy-origins=']);
    expect(parseServeOptions(flags, {})).toMatchObject({ legacyOrigins: [] });
    // A custom Host equal to a former origin must not redirect to itself.
    expect(parseServeOptions(new Map(), { SBR_HOST_ORIGIN: LEGACY_ORIGINS[0] })).toMatchObject({
      hostOrigin: LEGACY_ORIGINS[0],
      legacyOrigins: [LEGACY_ORIGINS[1]],
    });
  });

  test('legacy origins redirect to the Host origin', async () => {
    const { registry, events, dir } = await setup();
    const { hostOrigin, legacyOrigins } = parseServeOptions(new Map(), {});
    const fetch = createFetchHandler({
      registry,
      hostDir: path.join(dir, 'host'),
      hostOrigin,
      legacyOrigins,
      csrfToken: CSRF,
      events,
    });
    const route = '/review/path?review=x&mode=page';
    for (const old of LEGACY_ORIGINS) {
      const res = await fetch(new Request(`${old}${route}`));
      expect(res.status).toBe(308);
      expect(res.headers.get('location')).toBe(`${ORIGIN}${route}`);
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    expect((await fetch(new Request(`${ORIGIN}/?review=x&mode=page`))).status).toBe(200);
    expect((await fetch(new Request(`${ORIGIN}/healthz`))).status).toBe(200);
  });
});

describe('telemetry intake', () => {
  test('accepts same-origin browser batches behind the CSRF gate', async () => {
    const { fetch, dir } = await setup();
    const { Telemetry, summarize } = await import('../service/telemetry');
    const telemetry = new Telemetry(path.join(dir, 'tel'), { velaBin: null });
    const { createFetchHandler: make, EventHub: Hub } = await import('../service/http');
    const handler = make({
      ...(await setup()),
      hostDir: null,
      hostOrigin: ORIGIN,
      csrfToken: CSRF,
      events: new Hub(),
      telemetry,
    });
    const body = JSON.stringify({
      events: [{ t: Date.now(), level: 'error', event: 'host.window_error', msg: 'boom' }],
    });
    expect((await handler(apiReq('/api/telemetry', { method: 'POST', body }, { 'X-SBR-CSRF': 'nope' }))).status).toBe(
      403,
    );
    const ok = await handler(apiReq('/api/telemetry', { method: 'POST', body }));
    expect(await ok.json()).toEqual({ accepted: 1, rejected: 0 });
    telemetry.flush();
    expect(summarize(telemetry.dir, 0).errors.map((e) => e.event)).toContain('host.window_error');
    void fetch;
  });
});
