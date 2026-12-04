import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest, runCli } from '../cli/main';
import { createFetchHandler, EventHub } from '../service/http';
import { ReviewRegistry } from '../service/reviews';
import { SnapshotService } from '../service/snapshots';
import { startAgentSocket } from '../service/socket';
import { FeedbackStore } from '../service/store';
import { BRIDGE_PROTOCOL } from '../shared/protocol';
import type { ServerEvent } from '../shared/types';
import { BOARD_KEY, context, fakeStorybook, REVIEW, REVIEW_FILE, SB, tmpdir, writeReview } from './fixtures';

const ORIGIN = 'https://storybook-review.columbus.stormbird.xyz';
const CSRF = 'test-token-1234567890';

async function setup() {
  const dir = tmpdir('sbr-svc-');
  const hostDir = path.join(dir, 'host');
  fs.mkdirSync(path.join(hostDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(hostDir, 'index.html'), '<html><head><meta name="sbr-csrf" content=""></head></html>');
  const store = new FeedbackStore(path.join(dir, 'f.sqlite'));
  const events = new EventHub();
  const seen: ServerEvent[] = [];
  events.subscribe((e) => seen.push(e));
  const sb = fakeStorybook();
  const registry = new ReviewRegistry(store, (e) => events.emit(e), sb.fetcher);
  const file = writeReview(dir);
  await registry.register(file, 'agent:1000');
  const fetch = createFetchHandler({ registry, store, hostDir, hostOrigin: ORIGIN, csrfToken: CSRF, events });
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

const comment = {
  review: REVIEW,
  storyId: 'drafts-prompt-composer--a-unified',
  buildId: 'b1-aaaa',
  body: 'Composer clipped above the keyboard',
  context: context(),
  target: {
    selector: '#composer',
    component: 'Composer',
    text: 'Ask…',
    rect: { top: 1, left: 2, width: 3, height: 4 },
  },
};

describe('review registry', () => {
  test('registers a file and resolves boards from the Storybook', async () => {
    const { registry } = await setup();
    const d = registry.detail(REVIEW)!;
    expect(d.state).toBe('ok');
    expect(d.storybook).toBe(SB);
    expect(d.buildId).toBe('b1-aaaa');
    expect(d.bridge).toBe(true);
    expect(d.boards.map((b) => b.key)).toEqual([BOARD_KEY, 'src/stories/App/CowboyLiveApp.stories.tsx']);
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

  test('unregister hides the review but keeps its feedback', async () => {
    const { registry, store } = await setup();
    store.addComment({ ...comment, review: REVIEW, boardKey: BOARD_KEY, author: 'reviewer' });
    expect(registry.unregister(REVIEW)).toBe(true);
    expect(registry.list()).toHaveLength(0);
    expect(store.feedback(REVIEW).comments).toHaveLength(1);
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
      store: ctx.store,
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
    const noOrigin = new Request(`${ORIGIN}/api/comments`, {
      method: 'POST',
      body: '{}',
      headers: { 'Sec-Fetch-Site': 'same-origin', 'X-SBR-CSRF': CSRF },
    });
    expect((await fetch(noOrigin)).status).toBe(403);
    const ok = await fetch(apiReq('/api/reviews'));
    expect(((await ok.json()) as { reviews: Array<{ id: string }> }).reviews.map((r) => r.id)).toEqual([REVIEW]);
  });

  test('creates comments, resolves the board server-side, and cannot resolve them', async () => {
    const { fetch, store } = await setup();
    const res = await fetch(apiReq('/api/comments', { method: 'POST', body: JSON.stringify(comment) }));
    expect(res.status).toBe(201);
    const { comment: c } = (await res.json()) as { comment: { id: string; boardKey: string; review: string } };
    expect(c.boardKey).toBe(BOARD_KEY);
    expect(c.review).toBe(REVIEW);
    expect((await fetch(apiReq(`/api/comments/${c.id}/resolve`, { method: 'POST', body: '{}' }))).status).toBe(403);
    expect(store.getComment(c.id)?.status).toBe('open');
    const unknown = { ...comment, review: 'nope', context: { ...context(), review: 'nope' } };
    expect((await fetch(apiReq('/api/comments', { method: 'POST', body: JSON.stringify(unknown) }))).status).toBe(404);
  });

  test('a draft saved after the file disappeared keeps its board', async () => {
    const { fetch, file, registry } = await setup();
    fs.rmSync(file);
    await registry.pollFiles();
    const res = await fetch(apiReq('/api/comments', { method: 'POST', body: JSON.stringify(comment) }));
    expect(res.status).toBe(201);
  });

  test('verdicts, hiding, and feedback markdown', async () => {
    const { fetch } = await setup();
    await fetch(apiReq('/api/comments', { method: 'POST', body: JSON.stringify(comment) }));
    const v = await fetch(
      apiReq('/api/verdicts', {
        method: 'PUT',
        body: JSON.stringify({ review: REVIEW, storyId: comment.storyId, value: 'up' }),
      }),
    );
    expect(v.status).toBe(200);
    const md = await (await fetch(apiReq(`/api/feedback.md?review=${REVIEW}`))).text();
    expect(md).toContain('## Drafts/Prompt Composer');
    expect(md).toContain('### A · Unified 👍');
    expect(md).toContain('iphone18Pro portrait · browser');
    expect(
      (await fetch(apiReq(`/api/reviews/${REVIEW}/hidden`, { method: 'PUT', body: '{"hidden":true}' }))).status,
    ).toBe(200);
    expect(((await (await fetch(apiReq('/api/reviews'))).json()) as { reviews: unknown[] }).reviews).toHaveLength(0);
  });
});

const servers: Array<{ close(): void }> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  delete process.env.STORYBOOK_REVIEW_SOCKET;
});

async function socketSetup(allowedUids?: number[]) {
  const ctx = await setup();
  const sockPath = path.join(ctx.dir, 'agent.sock');
  const server = startAgentSocket(sockPath, {
    registry: ctx.registry,
    store: ctx.store,
    hostOrigin: ORIGIN,
    emit: (e) => ctx.events.emit(e),
    allowedUids,
  });
  servers.push(server);
  await new Promise((r) => setTimeout(r, 50));
  return { ...ctx, sockPath };
}

describe('agent socket and CLI', () => {
  test('actor comes from SO_PEERCRED; resolve keeps the comment intact', async () => {
    const { store, sockPath } = await socketSetup();
    const c = store.addComment({
      ...comment,
      review: REVIEW,
      boardKey: BOARD_KEY,
      body: 'original body',
      author: 'reviewer',
    });
    const info = (await agentRequest(sockPath, { op: 'info' })) as { actor: string };
    expect(info.actor).toBe(`agent:${process.getuid!()}`);
    const res = (await agentRequest(sockPath, {
      op: 'resolve',
      comment: c.id,
      note: 'Fixed in B',
      actor: 'reviewer',
    })) as {
      statusActor: string;
      body: string;
    };
    expect(res.statusActor).toBe(`agent:${process.getuid!()}`);
    expect(res.body).toBe('original body');
  });

  test('rejects peers outside the uid allowlist', async () => {
    const { sockPath } = await socketSetup([process.getuid!() + 4242]);
    await expect(agentRequest(sockPath, { op: 'info' })).rejects.toThrow(/forbidden/);
  });

  test('CLI: check, register, list, show, open (navigates), feedback, unregister', async () => {
    const { dir, sockPath, seen, file } = await socketSetup();
    process.env.STORYBOOK_REVIEW_SOCKET = sockPath;
    const out: string[] = [];
    const io = { out: (s: string) => out.push(s), cwd: dir };

    const bad = writeReview(dir, '{ "id": "x" }', 'bad.jsonc');
    expect(await runCli(['check', bad, '--offline'], io)).toBe(2);
    expect(out.join('\n')).toContain('title: is required');
    out.length = 0;
    expect(await runCli(['check', file, '--offline'], io)).toBe(0);
    expect(out[0]).toContain(`ok: ${file}`);

    out.length = 0;
    expect(await runCli(['register', 'storybook-review.jsonc'], io)).toBe(0);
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
    expect(lines[1]).toStartWith('storybook-review://open?review=');
    expect(seen.some((e) => e.type === 'navigate' && e.target.device === 'iphone18Pro')).toBe(true);

    out.length = 0;
    await runCli(['feedback', REVIEW], io);
    expect(out[0]).toBe('No feedback yet.');

    await expect(runCli(['open', REVIEW, '--board', 'Nope'], io)).rejects.toThrow(/not in review/);
    out.length = 0;
    await runCli(['unregister', REVIEW], io);
    expect(out[0]).toContain('feedback is kept');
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
