import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest, runCli } from '../cli/main';
import { createFetchHandler, EventHub } from '../service/http';
import { PublicationIndex } from '../service/publications';
import { startAgentSocket } from '../service/socket';
import { FeedbackStore } from '../service/store';
import { BRIDGE_PROTOCOL } from '../shared/protocol';
import { context, LABEL, tmpdir, WT, writeRoutes } from './fixtures';

const ORIGIN = 'https://sb-review.columbus.stormbird.xyz';
const CSRF = 'test-token-1234567890';

function setup() {
  const dir = tmpdir('sbr-svc-');
  const routes = path.join(dir, 'routes');
  writeRoutes(routes);
  const hostDir = path.join(dir, 'host');
  fs.mkdirSync(path.join(hostDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(hostDir, 'index.html'), '<html><head><meta name="sbr-csrf" content=""></head></html>');
  const index = new PublicationIndex(routes);
  index.refresh();
  const store = new FeedbackStore(path.join(dir, 'f.sqlite'));
  store.touchPublications(index.summaries());
  const events = new EventHub();
  const fetch = createFetchHandler({ index, store, hostDir, hostOrigin: ORIGIN, csrfToken: CSRF, events });
  return { dir, index, store, events, fetch, routes };
}

function apiReq(
  p: string,
  init: RequestInit & { headers?: Record<string, string> } = {},
  hdr: Record<string, string> = {},
) {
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
  publication: LABEL,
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

describe('HTTPS API', () => {
  test('serves the Host with the CSRF token and a strict CSP', async () => {
    const { fetch } = setup();
    const res = await fetch(new Request(`${ORIGIN}/?pub=${LABEL}`));
    expect(await res.text()).toContain(`content="${CSRF}"`);
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    const trav = await fetch(new Request(`${ORIGIN}/../../etc/passwd`));
    expect(await trav.text()).toContain('sbr-csrf');
  });

  test('refuses cross-origin, cross-site, and token-less requests', async () => {
    const { fetch } = setup();
    expect((await fetch(apiReq('/api/publications', {}, { Origin: 'https://evil.example' }))).status).toBe(403);
    expect((await fetch(apiReq('/api/publications', {}, { 'Sec-Fetch-Site': 'cross-site' }))).status).toBe(403);
    expect((await fetch(apiReq('/api/publications', {}, { 'X-SBR-CSRF': 'nope' }))).status).toBe(403);
    const noOrigin = new Request(`${ORIGIN}/api/comments`, {
      method: 'POST',
      body: '{}',
      headers: { 'Sec-Fetch-Site': 'same-origin', 'X-SBR-CSRF': CSRF },
    });
    expect((await fetch(noOrigin)).status).toBe(403);
    const getNoOrigin = new Request(`${ORIGIN}/api/publications`, {
      headers: { 'Sec-Fetch-Site': 'same-origin', 'X-SBR-CSRF': CSRF },
    });
    expect((await fetch(getNoOrigin)).status).toBe(200);
    const ok = await fetch(apiReq('/api/publications'));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { publications: Array<{ label: string }> };
    expect(body.publications.map((p) => p.label)).toEqual([LABEL]);
  });

  test('creates comments with server-resolved ids and cannot resolve them', async () => {
    const { fetch, store, events } = setup();
    const seen: string[] = [];
    events.subscribe((e) => seen.push(e.type));
    const res = await fetch(apiReq('/api/comments', { method: 'POST', body: JSON.stringify(comment) }));
    expect(res.status).toBe(201);
    const { comment: c } = (await res.json()) as {
      comment: { id: string; boardKey: string; worktreeKey: string; author: string };
    };
    expect(c.boardKey).toBe('cowboy:src/stories/Drafts/PromptComposer.stories.tsx');
    expect(c.worktreeKey).toBe(WT);
    expect(c.author).toBe('reviewer');
    expect(seen).toEqual(['feedback-changed']);
    const resolve = await fetch(apiReq(`/api/comments/${c.id}/resolve`, { method: 'POST', body: '{}' }));
    expect(resolve.status).toBe(403);
    expect(store.getComment(c.id)?.status).toBe('open');
    // Paths are never accepted from clients: unknown stories are rejected.
    const bad = await fetch(
      apiReq('/api/comments', {
        method: 'POST',
        body: JSON.stringify({ ...comment, storyId: '../../x', context: { ...context('../../x') } }),
      }),
    );
    expect(bad.status).toBe(400);
    const unknown = await fetch(
      apiReq('/api/comments', {
        method: 'POST',
        body: JSON.stringify({ ...comment, storyId: 'nope--x', context: { ...context('nope--x') } }),
      }),
    );
    expect(unknown.status).toBe(404);
    const big = await fetch(
      apiReq('/api/comments', { method: 'POST', body: JSON.stringify({ ...comment, body: 'x'.repeat(70 * 1024) }) }),
    );
    expect(big.status).toBe(413);
  });

  test('verdicts and feedback markdown', async () => {
    const { fetch } = setup();
    await fetch(apiReq('/api/comments', { method: 'POST', body: JSON.stringify(comment) }));
    const v = await fetch(
      apiReq('/api/verdicts', {
        method: 'PUT',
        body: JSON.stringify({ publication: LABEL, storyId: comment.storyId, value: 'up' }),
      }),
    );
    expect(v.status).toBe(200);
    const md = await (
      await fetch(
        apiReq(
          `/api/feedback.md?pub=${LABEL}&q.${encodeURIComponent(context().boardKey)}=${encodeURIComponent('How should tabs relate?')}`,
        ),
      )
    ).text();
    expect(md).toContain('## Drafts/Prompt Composer');
    expect(md).toContain('> How should tabs relate?');
    expect(md).toContain('### A · Unified 👍');
    expect(md).toContain('Composer clipped above the keyboard');
    expect(md).toContain('iphone18Pro portrait · browser');
  });
});

const servers: Array<{ close(): void }> = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

describe('agent socket', () => {
  test('records agent:<uid> from SO_PEERCRED and keeps the comment intact', async () => {
    const { store, index, dir, events } = setup();
    const c = store.addComment({
      project: 'cowboy',
      worktreeKey: WT,
      boardKey: context().boardKey,
      storyId: comment.storyId,
      buildId: 'b1-aaaa',
      body: 'original body',
      context: context(),
      target: null,
      author: 'reviewer',
    });
    const sockPath = path.join(dir, 'agent.sock');
    const server = startAgentSocket(sockPath, { index, store, hostOrigin: ORIGIN, emit: (e) => events.emit(e) });
    servers.push(server);
    await new Promise((r) => setTimeout(r, 50));
    expect((fs.statSync(sockPath).mode & 0o777).toString(8)).toBe('666');
    const info = (await agentRequest(sockPath, { op: 'info' })) as { actor: string };
    expect(info.actor).toBe(`agent:${process.getuid!()}`);
    // A client-supplied actor is ignored.
    const res = (await agentRequest(sockPath, { op: 'resolve', id: c.id, note: 'Fixed in B', actor: 'reviewer' })) as {
      statusActor: string;
      body: string;
    };
    expect(res.statusActor).toBe(`agent:${process.getuid!()}`);
    expect(res.body).toBe('original body');
    await expect(agentRequest(sockPath, { op: 'resolve', id: c.id, note: ' ' })).rejects.toThrow(/note/);

    process.env.STORYBOOK_REVIEW_SOCKET = sockPath;
    const out: string[] = [];
    await runCli(['feedback', '--pub', LABEL, '--all', '--json'], { out: (s) => out.push(s), cwd: dir });
    const view = JSON.parse(out[0]!) as { comments: Array<{ id: string; status: string }> };
    expect(view.comments).toEqual([expect.objectContaining({ id: c.id, status: 'resolved' })]);
    out.length = 0;
    await runCli(['open', '--pub', LABEL, '--board', 'src/stories/Drafts/PromptComposer.stories.tsx'], {
      out: (s) => out.push(s),
      cwd: dir,
    });
    expect(out[0]).toBe(
      `${ORIGIN}/?pub=${LABEL}&board=cowboy%3Asrc%2Fstories%2FDrafts%2FPromptComposer.stories.tsx&story=drafts-prompt-composer--a-unified`,
    );
    expect(out[1]).toStartWith('storybook-review://open?pub=');
    out.length = 0;
    await expect(runCli(['open'], { out: (s) => out.push(s), cwd: dir })).rejects.toThrow(/storybook-preview publish/);
    delete process.env.STORYBOOK_REVIEW_SOCKET;
  });
});

describe('agent socket authorization', () => {
  test('rejects peers outside the uid allowlist', async () => {
    const { store, index, dir, events } = setup();
    const sockPath = path.join(dir, 'deny.sock');
    const server = startAgentSocket(sockPath, {
      index,
      store,
      hostOrigin: ORIGIN,
      emit: (e) => events.emit(e),
      allowedUids: [process.getuid!() + 4242],
    });
    servers.push(server);
    await new Promise((r) => setTimeout(r, 50));
    await expect(agentRequest(sockPath, { op: 'info' })).rejects.toThrow(/forbidden/);
  });
});

describe('protocol copy', () => {
  test('matches the addon protocol byte-for-byte when the Columbus addon is available', () => {
    const candidates = [
      process.env.SBR_ADDON_PROTOCOL,
      '/home/draven/columbus/projects/storybook-addon-apple-device/src/review/protocol.ts',
    ].filter((p): p is string => Boolean(p));
    const found = candidates.find((p) => fs.existsSync(p));
    expect(BRIDGE_PROTOCOL).toBe(1);
    if (!found) return;
    const ours = fs.readFileSync(path.join(import.meta.dir, '../shared/protocol.ts'), 'utf8');
    expect(fs.readFileSync(found, 'utf8')).toBe(ours);
  });
});
