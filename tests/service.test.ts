import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest, DEFAULT_SOCKET, parseServeOptions, runCli } from '../cli/main';
import { createFetchHandler, EventHub } from '../service/http';
import { ReviewRegistry } from '../service/reviews';
import { prioritize, type SnapshotJob, SnapshotService } from '../service/snapshots';
import { startAgentSocket } from '../service/socket';
import { ReviewStore } from '../service/store';
import type { ServerEvent } from '../shared/types';
import { BOARD_KEY, fakeSite, REVIEW, REVIEW_FILE, SITE, STORIES, tmpdir, writeReview } from './fixtures';

const ORIGIN = 'https://construct.columbus.stormbird.xyz';
const CSRF = 'test-token-1234567890';

async function setup() {
  const dir = tmpdir('construct-svc-');
  const hostDir = path.join(dir, 'host');
  fs.mkdirSync(path.join(hostDir, 'assets'), { recursive: true });
  fs.writeFileSync(
    path.join(hostDir, 'index.html'),
    '<html><head><meta name="construct-csrf" content=""></head></html>',
  );
  const store = new ReviewStore(path.join(dir, 'f.sqlite'));
  const events = new EventHub();
  const seen: ServerEvent[] = [];
  events.subscribe((e) => seen.push(e));
  const site = fakeSite();
  const registry = new ReviewRegistry(store, (e) => events.emit(e), site.fetcher);
  const file = writeReview(dir);
  await registry.register(file, 'agent:1000');
  const fetch = createFetchHandler({ registry, hostDir, hostOrigin: ORIGIN, csrfToken: CSRF, events });
  return { dir, store, events, seen, site, registry, file, fetch };
}

function apiReq(p: string, init: RequestInit = {}, hdr: Record<string, string> = {}) {
  return new Request(`${ORIGIN}${p}`, {
    ...init,
    headers: {
      Origin: ORIGIN,
      'Sec-Fetch-Site': 'same-origin',
      'X-Construct-CSRF': CSRF,
      'Content-Type': 'application/json',
      ...hdr,
    },
  });
}

describe('review registry', () => {
  test('registers a file and resolves boards from the site', async () => {
    const { registry } = await setup();
    const d = registry.detail(REVIEW)!;
    expect(d.state).toBe('ok');
    expect(d.site).toBe(SITE);
    expect(d.buildId).toBe('a'.repeat(64));
    expect(d.boards.map((b) => b.key)).toEqual([BOARD_KEY, 'src/stories/App/MatrixLiveApp.stories.tsx']);
  });

  test('refuses invalid files at registration with repairable errors', async () => {
    const { registry, dir } = await setup();
    const bad = writeReview(dir, '{ "id": "x", "titel": "y", "site": "https://a.example" }', 'bad.jsonc');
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

  test('an unreachable site is reported; a new build reloads', async () => {
    const { registry, site, seen } = await setup();
    site.state.up = false;
    await registry.pollSites();
    expect(registry.detail(REVIEW)!.state).toBe('unreachable');
    expect(registry.detail(REVIEW)!.message).toContain('republish');
    site.state.up = true;
    site.state.buildId = 'b'.repeat(64);
    seen.length = 0;
    await registry.pollSites();
    expect(registry.detail(REVIEW)!.state).toBe('ok');
    expect(registry.detail(REVIEW)!.buildId).toBe('b'.repeat(64));
    expect(seen.some((e) => e.type === 'review-changed')).toBe(true);
  });

  test('one request reads a site, with the devices of its Canvas documents', async () => {
    const { registry, site, seen } = await setup();
    expect(site.state.asked).toEqual(['/construct.json']);
    seen.length = 0;
    await registry.pollSites();
    expect(seen).toHaveLength(0);
    site.state.stories = STORIES.map((s, i) => (i ? s : { ...s, devices: ['ipadPro13'] }));
    site.state.buildId = 'b'.repeat(64);
    await registry.pollSites();
    expect(registry.detail(REVIEW)!.boards[0]!.stories.map((s) => s.devices)).toEqual([['ipadPro13'], undefined]);
  });

  test('a version that was resolved without a site is not shown', async () => {
    const { registry, store, file } = await setup();
    store.saveLastGood(REVIEW, JSON.stringify({ config: { id: REVIEW, storybook: SITE }, boards: [{}], build: {} }));
    fs.rmSync(file);
    await registry.pollFiles();
    expect(registry.detail(REVIEW)).toMatchObject({ state: 'missing', site: null, buildId: null, boards: [] });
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

describe('snapshots of a review', () => {
  test('captures by build, reports what is ready, and says when nothing will capture', async () => {
    const dir = tmpdir('construct-plain-');
    const site = fakeSite();
    const registry = new ReviewRegistry(new ReviewStore(path.join(dir, 'f.sqlite')), () => undefined, site.fetcher);
    await registry.register(writeReview(dir), 'agent:1000');
    const detail = registry.detail(REVIEW)!;
    const snapshots = new SnapshotService(path.join(dir, 'snapshots'), null, () => undefined);
    const before = snapshots.request(detail, 'dark', []);
    expect(before.buildId).toBe(detail.buildId);
    expect(before.ready).toEqual([]);
    expect(before.failed.some((n) => n.includes('@desktop-1512@dark'))).toBe(true);
    expect(before.failed.some((n) => n.includes('@iphone18Pro@dark'))).toBe(true);
    expect(before.failed.some((n) => n.includes('@light'))).toBe(false);

    const name = before.failed[0]!;
    const file = snapshots.file(REVIEW, detail.buildId!, name)!;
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
        `${ORIGIN}/api/snapshots/${REVIEW}/${detail.buildId}/${encodeURIComponent(name.replace('.png', '.s.webp'))}`,
        { headers: { 'Sec-Fetch-Site': 'same-origin' } },
      ),
    );
    expect(small.headers.get('content-type')).toBe('image/webp');

    site.state.buildId = 'b'.repeat(64);
    await registry.pollSites();
    expect(registry.detail(REVIEW)!.buildId).not.toBe(detail.buildId);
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
    expect((await fetch(apiReq('/api/reviews', {}, { 'X-Construct-CSRF': 'nope' }))).status).toBe(403);
    const noOrigin = new Request(`${ORIGIN}/api/reviews/${REVIEW}/hidden`, {
      method: 'PUT',
      body: '{"hidden":true}',
      headers: { 'Sec-Fetch-Site': 'same-origin', 'X-Construct-CSRF': CSRF },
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

test('serve defaults use the Construct origin, runtime and state directories', () => {
  expect(DEFAULT_SOCKET).toBe('/run/construct/agent.sock');
  expect(parseServeOptions(new Map(), {})).toMatchObject({
    hostOrigin: ORIGIN,
    stateDir: '/var/lib/construct',
    runtimeDir: '/run/construct',
    port: 47621,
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
    expect(
      (await handler(apiReq('/api/telemetry', { method: 'POST', body }, { 'X-Construct-CSRF': 'nope' }))).status,
    ).toBe(403);
    const ok = await handler(apiReq('/api/telemetry', { method: 'POST', body }));
    expect(await ok.json()).toEqual({ accepted: 1, rejected: 0 });
    telemetry.flush();
    expect(summarize(telemetry.dir, 0).errors.map((e) => e.event)).toContain('host.window_error');
    void fetch;
  });
});
