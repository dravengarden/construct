#!/usr/bin/env bun
/**
 * Construct acceptance (plan §14) against Hawk's anonymous Chrome
 * (CDP 127.0.0.1:9222) in a disposable browser context.
 *
 * `--loopback <http://127.0.0.1:PORT>` serves every *.columbus.stormbird.xyz
 * request from a candidate hawk-routes router through CDP Fetch interception,
 * so origins, framing headers, and the handshake are real without touching
 * live routing. Without it the live HTTPS routes are used.
 *
 * Usage:
 *   bun tools/acceptance.ts --storybook <https origin> --socket <agent.sock> [--loopback URL]
 *       [--republish "<command>"] [--draft-story <id>] [--live-story <id>] [--live-board <file>]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentRequest, parseArgs } from '../cli/main';
import { hasNativeShellFlag, resolveAcceptanceLiveTarget } from './compat';

const { flags } = parseArgs(process.argv.slice(2));
const opt = (k: string, d?: string) => {
  const v = flags.get(k);
  return typeof v === 'string' ? v : d;
};
const STORYBOOK = opt('storybook');
const SOCKET = opt('socket', '/run/construct/agent.sock')!;
const HOST_LOOPBACK = opt('host-loopback');
const LOOPBACK = opt('loopback') ?? HOST_LOOPBACK;
const CDP = opt('cdp', 'http://127.0.0.1:9222')!;
const HOST_ORIGIN = opt('host-origin', 'https://construct.columbus.stormbird.xyz')!;
const REPUBLISH = opt('republish');
const DRAFT_STORY = opt('draft-story', 'drafts-review-example--a-floating')!;
const { liveStory: LIVE_STORY, liveBoard: LIVE_BOARD } = resolveAcceptanceLiveTarget(flags);
if (!STORYBOOK) {
  console.error('--storybook <https origin> is required');
  process.exit(2);
}
const REVIEW = 'sbr-acceptance';
// The agent's side of the loop: write a review file and register it.
const reviewDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), 'sbr-acceptance-'));
const reviewFile = path.join(reviewDir, 'construct.jsonc');
const reviewText = `// acceptance review
{
  "id": "${REVIEW}",
  "title": "Acceptance",
  "storybook": "${STORYBOOK}",
  "boards": [
    { "title": "Drafts/Review Example", "question": "How should the composer sit above the keyboard?", "devices": ["desktop-1512", "iphone18Pro"] },
    { "file": "${LIVE_BOARD}" },
  ],
}
`;
fs.writeFileSync(reviewFile, reviewText);
const PUB = REVIEW;

// ---------------------------------------------------------------------------
// Minimal CDP client (flattened sessions)

type Msg = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { message: string };
  sessionId?: string;
};

class Cdp {
  private id = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private listeners: Array<(m: Msg) => void> = [];
  constructor(private ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as Msg;
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!;
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      } else for (const l of this.listeners) l(m);
    });
  }
  static async connect(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise((r, j) => {
      ws.addEventListener('open', r, { once: true });
      ws.addEventListener('error', j, { once: true });
    });
    return new Cdp(ws);
  }
  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(fn: (m: Msg) => void): void {
    this.listeners.push(fn);
  }
  close(): void {
    this.ws.close();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const results: Array<{ step: string; ok: boolean; detail: string }> = [];
function check(step: string, ok: boolean, detail = ''): void {
  results.push({ step, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${step}${detail ? `  — ${detail}` : ''}`);
}

async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, timeout = 20_000): Promise<T> {
  const end = Date.now() + timeout;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(150);
  }
  throw new Error(`timed out waiting for ${what}${last ? `: ${String(last)}` : ''}`);
}

// ---------------------------------------------------------------------------

const version = (await (await fetch(`${CDP}/json/version`)).json()) as { webSocketDebuggerUrl: string };
const cdp = await Cdp.connect(version.webSocketDebuggerUrl);
const { browserContextId } = await cdp.send<{ browserContextId: string }>('Target.createBrowserContext', {
  disposeOnDetach: true,
});
const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
  url: 'about:blank',
  browserContextId,
});
const { sessionId: S } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', { targetId, flatten: true });

const consoleLines: string[] = [];
const contexts = new Map<string, number>(); // frameId -> main-world context id

cdp.on((m) => {
  if (m.sessionId !== S) return;
  if (m.method === 'Runtime.executionContextCreated') {
    const c = m.params?.context as { id: number; auxData?: { frameId?: string; isDefault?: boolean } };
    if (c.auxData?.isDefault && c.auxData.frameId) contexts.set(c.auxData.frameId, c.id);
  } else if (m.method === 'Runtime.executionContextsCleared') {
    contexts.clear();
  } else if (m.method === 'Log.entryAdded') {
    const e = m.params?.entry as { text?: string };
    consoleLines.push(e.text ?? '');
  } else if (m.method === 'Runtime.consoleAPICalled') {
    const args = (m.params?.args as Array<{ value?: unknown; description?: string }>) ?? [];
    consoleLines.push(args.map((a) => String(a.value ?? a.description ?? '')).join(' '));
  } else if (m.method === 'Network.loadingFailed' && flags.has('frames')) {
    consoleLines.push(`loadingFailed ${JSON.stringify(m.params).slice(0, 300)}`);
  } else if (m.method === 'Fetch.requestPaused' && LOOPBACK) {
    void proxy(m.params as never);
  }
});

interface Paused {
  requestId: string;
  request: { url: string; method: string; headers: Record<string, string>; postData?: string };
  frameId?: string;
  resourceType?: string;
}

const origin = (u: string) => new URL(u).origin;
async function proxy(p: Paused): Promise<void> {
  const url = new URL(p.request.url);
  const headers = new Headers();
  for (const [k, v] of Object.entries(p.request.headers)) headers.set(k, v);
  headers.set('host', url.host);
  // Fetch metadata is added after interception; reconstruct it from the
  // requesting document so the service's gate sees what a browser sends.
  if (!headers.has('sec-fetch-site')) {
    const referer = headers.get('referer');
    const docOrigin = headers.get('origin') ?? (referer ? origin(referer) : null);
    headers.set('sec-fetch-site', !docOrigin || docOrigin === url.origin ? 'same-origin' : 'same-site');
  }
  const isSse = url.pathname === '/api/events';
  const ctrl = new AbortController();
  try {
    const upstream = HOST_LOOPBACK && url.origin !== HOST_ORIGIN ? url.origin : LOOPBACK;
    const res = await fetch(`${upstream}${url.pathname}${url.search}`, {
      method: p.request.method,
      headers,
      body: p.request.postData,
      redirect: 'manual',
      signal: ctrl.signal,
    });
    let body: Uint8Array;
    if (isSse && res.body) {
      // Long-poll the stream: deliver the first event block, then end.
      const reader = res.body.getReader();
      let buf = '';
      const dec = new TextDecoder();
      const deadline = Date.now() + 20_000;
      // One outstanding read at a time: a read that loses the race to the
      // timer is kept and awaited again, never dropped with its data.
      let pendingRead: ReturnType<typeof reader.read> | null = null;
      while (Date.now() < deadline && !/\ndata: /.test(`\n${buf}`)) {
        pendingRead ??= reader.read();
        const r = await Promise.race([pendingRead, sleep(1000).then(() => null)]);
        if (!r) continue;
        pendingRead = null;
        if (r.done) break;
        buf += dec.decode(r.value, { stream: true });
      }
      ctrl.abort();
      body = new TextEncoder().encode(buf);
    } else body = new Uint8Array(await res.arrayBuffer());
    const responseHeaders = [...res.headers.entries()]
      .filter(([k]) => !['content-length', 'transfer-encoding', 'content-encoding'].includes(k))
      .map(([name, value]) => ({ name, value }));
    await cdp.send(
      'Fetch.fulfillRequest',
      { requestId: p.requestId, responseCode: res.status, responseHeaders, body: Buffer.from(body).toString('base64') },
      S,
    );
  } catch (e) {
    await cdp.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'Failed' }, S).catch(() => undefined);
    // Requests of frames that unmounted mid-flight are expected to fail.
    if (!isSse && flags.has('debug') && !/Invalid InterceptionId/.test(String(e)))
      console.error('proxy failed', url.toString(), e);
  }
}

await cdp.send('Page.enable', {}, S);
await cdp.send('Runtime.enable', {}, S);
await cdp.send('Log.enable', {}, S);
if (flags.has('frames')) await cdp.send('Network.enable', {}, S);
// `--host-loopback` serves only the Host origin from a candidate service and
// relays every other route to the live one, so a new Host build can be checked
// against live Storybook previews. Everything is fulfilled through
// interception so Local Network Access sees one address space.
if (LOOPBACK)
  await cdp.send(
    'Fetch.enable',
    {
      patterns: [{ urlPattern: 'https://*.columbus.stormbird.xyz/*', requestStage: 'Request' }],
    },
    S,
  );
await cdp.send(
  'Emulation.setDeviceMetricsOverride',
  { width: 1900, height: 1300, deviceScaleFactor: 1, mobile: false },
  S,
);
await cdp
  .send('Browser.grantPermissions', {
    permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    origin: HOST_ORIGIN,
    browserContextId,
  })
  .catch(() => undefined);

async function evalIn<T>(expr: string, frameId?: string): Promise<T> {
  const params: Record<string, unknown> = { expression: expr, returnByValue: true, awaitPromise: true };
  if (frameId) {
    const ctx = contexts.get(frameId);
    if (!ctx) throw new Error(`no context for frame ${frameId}`);
    params.contextId = ctx;
  }
  const r = await cdp.send<{
    result: { value: T };
    exceptionDetails?: { text: string; exception?: { description?: string } };
  }>('Runtime.evaluate', params, S);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function storyFrameId(): Promise<string> {
  const tree = await cdp.send<{
    frameTree: { frame: { id: string }; childFrames?: Array<{ frame: { id: string; url: string } }> };
  }>('Page.getFrameTree', {}, S);

  const child = tree.frameTree.childFrames?.find((c) => c.frame.url.includes('/iframe.html'));
  if (!child) throw new Error('story frame not found');
  return child.frame.id;
}

async function key(k: string, mods: { ctrl?: boolean; shift?: boolean } = {}, code?: string): Promise<void> {
  const modifiers = (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
  const text = !mods.ctrl && k.length === 1 ? k : undefined;
  const base = {
    key: k,
    code: code ?? (k.length === 1 ? `Key${k.toUpperCase()}` : k),
    modifiers,
    windowsVirtualKeyCode:
      k === 'Enter' ? 13 : k === 'Escape' ? 27 : k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0,
  };
  await cdp.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...base, text }, S);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, S);
}

async function click(x: number, y: number): Promise<void> {
  for (const type of ['mousePressed', 'mouseReleased'] as const) {
    await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, S);
  }
}

async function press(label: string): Promise<boolean> {
  return evalIn<boolean>(
    `(() => { const b = document.querySelector('[aria-label=${JSON.stringify(label)}]'); b?.click(); return !!b; })()`,
  );
}

async function pickOption(text: string): Promise<boolean> {
  await sleep(300);
  return evalIn<boolean>(
    `(() => { const o = [...document.querySelectorAll('[role=dialog] [data-idx], [role=menuitem]')].find((e) => e.textContent?.includes(${JSON.stringify(text)})); o?.click(); return !!o; })()`,
  );
}

async function iframeRect(): Promise<{ left: number; top: number; width: number; height: number }> {
  return evalIn(
    `(() => { const r = document.querySelector('iframe[title="Story"]').getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; })()`,
  );
}

async function hostState() {
  return evalIn<{ applied: number; frameH: number; ready: boolean; title: string; variant: string }>(`(() => {
    const kb = document.querySelector('[data-testid="keyboard"]');
    const f = document.querySelector('iframe[title="Story"]');
    return { applied: Number(kb?.dataset.applied ?? -1), frameH: f ? f.getBoundingClientRect().height : -1,
      ready: !!document.querySelector('[data-bridge="ready"]'), title: document.title,
      variant: new URLSearchParams(location.search).get('story') ?? '' };
  })()`);
}

async function waitView(spec: string): Promise<string> {
  return waitFor(
    `story frame ${spec}`,
    async () => {
      if (!(await hostState()).ready) return null;
      const f = await storyFrameId();
      const search = await evalIn<string>('location.search', f);
      // The Host appends its colour scheme (5th field); compare the device part.
      return new URLSearchParams(search).get('sbr')?.replace(/~[dl]$/, '') === spec ? f : null;
    },
    30_000,
  );
}

async function openHost(params: Record<string, string>): Promise<void> {
  const u = new URL('/', HOST_ORIGIN);
  if (!params.mode) u.searchParams.set('mode', 'focus');
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  await cdp.send('Page.navigate', { url: u.toString() }, S);
  await waitFor('bridge ready', async () => (await hostState()).ready, 30_000);
}

async function republish(): Promise<void> {
  if (!REPUBLISH) throw new Error('--republish not given');
  await new Promise<void>((resolve, reject) => {
    const child = spawn('bash', ['-lc', REPUBLISH], { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`republish exited ${code}`))));
  });
}

const SHOT = opt('shot');
try {
  if (SHOT) {
    // Screenshot mode: register, open the canvas, wait for snapshots, capture.
    await agentRequest(SOCKET, { op: 'register', path: reviewFile });
    await cdp.send('Page.navigate', { url: `${HOST_ORIGIN}/?review=${PUB}` }, S);
    await sleep(Number(opt('wait', '20000')));
    const shot = (await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, S)).data;
    fs.writeFileSync(SHOT, Buffer.from(shot, 'base64'));
    console.log(`wrote ${SHOT}`);
    if (flags.has('frames')) {
      console.log(JSON.stringify(await cdp.send('Page.getFrameTree', {}, S)).slice(0, 3000));
      console.log(consoleLines.slice(-20).join('\n'));
    }
    if (opt('probe')) console.log(JSON.stringify(await evalIn(opt('probe') ?? ''), null, 1));
    // `--steps "eval:<js>|shot:<png>|wait:<ms>|nav:<path>"` scripts visual checks.
    for (const step of (opt('steps') ?? '').split('|').filter(Boolean)) {
      const [kind, ...rest] = step.split(':');
      const arg = rest.join(':');
      if (kind === 'eval') console.log(JSON.stringify(await evalIn(arg)));
      else if (kind === 'wait') await sleep(Number(arg));
      else if (kind === 'clickat' || kind === 'dragat') {
        // clickat:<selector> | dragat:<selector>@dx,dy — real mouse input at the element's centre.
        const [sel, delta] = arg.split('@');
        const r = await evalIn<{ x: number; y: number } | null>(
          `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
        );
        if (!r) console.log(`missing ${sel}`);
        else {
          const [dx, dy] = (delta ?? '0,0').split(',').map(Number);
          await cdp.send(
            'Input.dispatchMouseEvent',
            { type: 'mousePressed', x: r.x, y: r.y, button: 'left', clickCount: 1 },
            S,
          );
          for (let i = 1; kind === 'dragat' && i <= 10; i++)
            await cdp.send(
              'Input.dispatchMouseEvent',
              { type: 'mouseMoved', x: r.x + (dx! * i) / 10, y: r.y + (dy! * i) / 10, button: 'left', buttons: 1 },
              S,
            );
          await cdp.send(
            'Input.dispatchMouseEvent',
            {
              type: 'mouseReleased',
              x: r.x + (kind === 'dragat' ? dx! : 0),
              y: r.y + (kind === 'dragat' ? dy! : 0),
              button: 'left',
              clickCount: 1,
            },
            S,
          );
        }
      } else if (kind === 'mouse') {
        const [x, y] = arg.split(',').map(Number);
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, S);
      } else if (kind === 'nav') await cdp.send('Page.navigate', { url: `${HOST_ORIGIN}${arg}` }, S);
      else if (kind === 'shot') {
        const data = (await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, S)).data;
        fs.writeFileSync(arg, Buffer.from(data, 'base64'));
      }
    }
    if (opt('then')) {
      for (const k of (opt('then') ?? '').split(',')) await key(k, {}, k.length === 1 ? undefined : k);
      await sleep(Number(opt('wait2', '6000')));
      const shot2 = (await cdp.send<{ data: string }>('Page.captureScreenshot', { format: 'png' }, S)).data;
      fs.writeFileSync(SHOT.replace(/\.png$/, '-2.png'), Buffer.from(shot2, 'base64'));
    }
    await agentRequest(SOCKET, { op: 'unregister', id: PUB });
    process.exit(0);
  }
  // 0. Register the review file through the agent socket.
  const reg = (await agentRequest(SOCKET, { op: 'register', path: reviewFile })) as {
    state: string;
    errors: unknown[];
  };
  check('0 register a review file', reg.state === 'ok', `${reg.state} ${JSON.stringify(reg.errors).slice(0, 160)}`);

  // C. Canvas: every variant on the canvas, live frames near the middle,
  // snapshots elsewhere; Enter opens the selected frame; Esc returns.
  await cdp.send('Page.navigate', { url: `${HOST_ORIGIN}/?review=${PUB}` }, S);
  const canvas = await waitFor(
    'canvas',
    async () => {
      const c = await evalIn<{ frames: number; live: number; shots: number }>(`({
        frames: document.querySelectorAll('[data-frame]').length,
        live: document.querySelectorAll('[data-frame] iframe').length,
        shots: [...document.querySelectorAll('[data-frame] img')].filter((i) => i.complete && i.naturalWidth > 0).length,
      })`);
      return c.frames > 0 && c.live > 0 ? c : null;
    },
    30_000,
  ).catch(() => null);
  check(
    'C1 canvas shows every variant with live frames',
    Boolean(canvas && canvas.frames >= 4 && canvas.live > 0),
    JSON.stringify(canvas),
  );
  const shots = await waitFor(
    'snapshots',
    () =>
      evalIn<number>(
        `[...document.querySelectorAll('[data-frame] img')].filter((i) => i.complete && i.naturalWidth > 0 && i.style.visibility !== 'hidden').length`,
      ),
    90_000,
  ).catch(() => 0);
  check('C2 off-screen frames show snapshots', shots > 0, `${shots} snapshot(s) loaded`);
  // Dragging the canvas must not mount/unmount (reload) frames mid-drag.
  await evalIn(
    `(() => { window.__sbrFrameChurn = 0; new MutationObserver((ms) => { for (const m of ms) for (const n of [...m.addedNodes, ...m.removedNodes]) if (n.nodeName === 'IFRAME') window.__sbrFrameChurn++; }).observe(document.body, { childList: true, subtree: true }); })()`,
  );
  const stage = await evalIn<{ x: number; y: number }>(
    `(() => { const r = document.querySelector('[data-frame]').parentElement.parentElement.getBoundingClientRect(); return { x: r.left + 30, y: r.top + 30 }; })()`,
  );
  await cdp.send(
    'Input.dispatchMouseEvent',
    { type: 'mousePressed', x: stage.x, y: stage.y, button: 'left', clickCount: 1 },
    S,
  );
  for (let i = 1; i <= 30; i++) {
    await cdp.send(
      'Input.dispatchMouseEvent',
      { type: 'mouseMoved', x: stage.x + i * 15, y: stage.y + i * 6, button: 'left', buttons: 1 },
      S,
    );
    await sleep(16);
  }
  const churnDuringDrag = await evalIn<number>('window.__sbrFrameChurn');
  await cdp.send(
    'Input.dispatchMouseEvent',
    { type: 'mouseReleased', x: stage.x + 450, y: stage.y + 180, button: 'left', clickCount: 1 },
    S,
  );
  check(
    'C4 dragging the canvas reloads no frames mid-drag',
    churnDuringDrag === 0,
    `${churnDuringDrag} iframe mounts/unmounts during the drag`,
  );

  // The selected frame's toolbar opens full screen; Back returns.
  await press('Full screen');
  const opened = await waitFor(
    'full screen',
    async () => ((await evalIn<string>('location.search')).includes('mode=focus') ? true : null),
    10_000,
  ).catch(() => false);
  await press('Back to the canvas (Esc)');
  const back = await waitFor(
    'canvas again',
    async () => (!(await evalIn<string>('location.search')).includes('mode=focus') ? true : null),
    10_000,
  ).catch(() => false);
  check('C3 Full screen opens the selected frame; Back returns to the canvas', Boolean(opened && back));

  // Standalone page: "Open in a new tab" opens mode=page. Desktop variants fill
  // the tab in review mode (bridge connected); phones keep the emulated device.
  // A floating dock controls the page and collapses to a handle.
  await evalIn(`window.open = (u) => { window.__sbrOpened = String(u); return null; }`);
  await press('Open in a new tab');
  const pageUrl = await evalIn<string | null>('window.__sbrOpened ?? null');
  let pageOk = false;
  let pageDetail = String(pageUrl);
  if (pageUrl?.includes('mode=page')) {
    await evalIn(`localStorage.removeItem('sbr-dock')`);
    const u = new URL(pageUrl, HOST_ORIGIN);
    u.searchParams.set('device', 'desktop-1512');
    await cdp.send('Page.navigate', { url: u.toString() }, S);
    const desk = await waitFor(
      'desktop page',
      () =>
        evalIn<{ full: boolean; sbr: boolean } | null>(
          `(() => { const f = document.querySelector('iframe[title="Story"]'); if (!f || document.querySelector('[data-bridge]')?.dataset.bridge !== 'ready') return null; const r = f.getBoundingClientRect(); return { full: r.width === innerWidth && r.height === innerHeight, sbr: f.src.includes('sbr=') }; })()`,
        ),
      30_000,
    ).catch(() => null);
    const handle = async (label: string) => {
      const r = await evalIn<{ x: number; y: number }>(
        `(() => { const b = document.querySelector('[aria-label="${label}"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`,
      );
      await click(r.x, r.y);
      await sleep(400);
      return evalIn<string>(`document.querySelector('[data-dock]').dataset.dock`);
    };
    const collapsed = await handle('Collapse controls');
    const reopened = await handle('Show controls');
    u.searchParams.set('device', 'iphone18Pro');
    await cdp.send('Page.navigate', { url: u.toString() }, S);
    const phone = await waitFor(
      'phone page',
      () =>
        evalIn<string | null>(
          `(() => { const f = document.querySelector('iframe[title="Story"]'); return f && f.src.includes('iphone18Pro') ? f.src : null; })()`,
        ),
      15_000,
    ).catch(() => null);
    pageOk = Boolean(desk?.full && desk.sbr && collapsed === 'collapsed' && reopened === 'open' && phone);
    pageDetail = `${JSON.stringify(desk)} dock=${collapsed}/${reopened} phone=${Boolean(phone)}`;
  }
  check('C5 Standalone page: full-tab app in review mode, collapsible dock, emulated phones', pageOk, pageDetail);

  // Appearance: light / dark / match system, persisted.
  await cdp.send('Page.navigate', { url: `${HOST_ORIGIN}/?review=${PUB}` }, S);
  await waitFor('canvas', () => evalIn<boolean>(`!!document.querySelector('[data-frame]')`), 20_000);
  const canvasBg = () =>
    evalIn<string>(`getComputedStyle(document.documentElement).getPropertyValue('--sbr-canvas').trim()`);
  await press('Appearance');
  await pickOption('Light');
  const light = await canvasBg();
  await press('Appearance');
  await pickOption('Dark');
  const dark = await canvasBg();
  const stored = await evalIn<string | null>(`localStorage.getItem('sbr-theme')`);
  await press('Appearance');
  await pickOption('Match system');
  check(
    'C6 Appearance switches light/dark and persists the choice',
    light !== dark && stored === 'dark',
    `light=${light} dark=${dark} stored=${stored}`,
  );

  // 1. Embedding, manager refusal, and variant navigation.
  await openHost({ review: PUB, story: DRAFT_STORY, device: 'desktop-1512', shell: 'browser', kb: 'auto' });
  const sbr = await waitFor(
    'story frame surface',
    async () => evalIn<string | null>('document.documentElement?.dataset.sbrSurface ?? null', await storyFrameId()),
    20_000,
  ).catch(() => null);
  check('1a Host embeds the story iframe in review mode', sbr === 'desktop', `surface=${sbr}`);
  const pubOrigin = (await evalIn<string>(`document.querySelector('iframe[title="Story"]').src`)).replace(
    /\/iframe\.html.*$/,
    '',
  );
  consoleLines.length = 0;
  await evalIn(
    `(() => { const f = document.createElement('iframe'); f.id = 'manager-probe'; f.src = ${JSON.stringify(`${pubOrigin}/`)}; document.body.appendChild(f); })()`,
  );
  const refused = await waitFor(
    'manager CSP refusal',
    async () => consoleLines.find((l) => /frame-ancestors/.test(l)) ?? null,
    10_000,
  ).catch(() => null);
  check('1b Manager page refuses to embed', Boolean(refused), refused?.slice(0, 120) ?? 'no CSP violation logged');
  await evalIn(`document.getElementById('manager-probe')?.remove()`);

  // 2. Live app on iPhone selected with the leader; cold render reads emulated values.
  await openHost({
    review: PUB,
    story: LIVE_STORY,
    board: LIVE_BOARD,
    device: 'desktop-1512',
    shell: 'browser',
    kb: 'auto',
  });
  let rect = await iframeRect();
  await press('Device');
  const picked = await pickOption('iPhone 18 Pro');
  check('2a Device picker switches the live app to iPhone 18 Pro', picked);
  const sf2 = await waitView('1~iphone18Pro~p~browser');
  // The theme base font (osBaseFontSize) is body/root × 14 (MUI's rem basis);
  // the root percentage is the app's own global text scale.
  const cold = await evalIn<{ surface: string; base: number; root: string; coarse: boolean; tp: number }>(
    `(() => { const root = parseFloat(getComputedStyle(document.documentElement).fontSize); const body = parseFloat(getComputedStyle(document.body).fontSize); return { surface: document.documentElement.dataset.sbrSurface, base: Math.round(14 * body / root * 10) / 10, root: document.documentElement.style.fontSize, coarse: matchMedia('(pointer: coarse)').matches, tp: navigator.maxTouchPoints }; })()`,
    sf2,
  );
  check(
    '2b Cold render on iPhone reports mobile and 16px base font',
    cold.surface === 'mobile' && cold.base === 16 && cold.coarse,
    JSON.stringify(cold),
  );
  await press('Rotate');
  const land = await evalIn<{ surface: string; w: number }>(
    `({ surface: document.documentElement.dataset.sbrSurface, w: innerWidth })`,
    await waitView('1~iphone18Pro~l~browser'),
  );
  check('2c Rotated landscape iPhone stays mobile', land.surface === 'mobile' && land.w > 800, JSON.stringify(land));

  // 3. Safari shell keyboard: composer focus opens the keyboard; Host draws exactly the applied overlap.
  for (const orientation of ['p', 'l'] as const) {
    await openHost({
      review: PUB,
      story: LIVE_STORY,
      board: LIVE_BOARD,
      device: 'iphone18Pro',
      o: orientation,
      shell: 'browser',
      kb: 'auto',
    });
    const f = await storyFrameId();
    await sleep(1500);
    const target = await evalIn<{ x: number; y: number } | null>(
      `(() => { const el = document.querySelector('[contenteditable="true"], textarea, input[type="text"]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
      f,
    );
    if (!target) {
      check(`3${orientation} Composer present`, false, 'no editable element in the live story');
      continue;
    }
    rect = await iframeRect();
    await click(rect.left + target.x, rect.top + target.y);
    const st = await waitFor(
      'keyboard applied',
      async () => {
        const s = await hostState();
        return s.applied > 0 ? s : null;
      },
      8000,
    ).catch(() => null);
    await sleep(700);
    const inner = await evalIn<{ vvh: number; ih: number; bottom: number; inset: string }>(
      `(() => { const el = document.activeElement; const r = el.getBoundingClientRect(); const box = el.closest('form, [data-composer], [class*="omposer"]') ?? el; return { vvh: visualViewport.height, ih: innerHeight, bottom: box.getBoundingClientRect().bottom, inset: getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim() }; })()`,
      f,
    );
    const applied = st?.applied ?? 0;
    const label = orientation === 'p' ? 'portrait' : 'landscape';
    check(
      `3${orientation} ${label}: keyboard opens and Host draws the applied overlap`,
      applied > 0 && Math.abs(inner.ih - inner.vvh - applied) <= 1,
      `applied=${applied} inner=${JSON.stringify(inner)}`,
    );
    check(
      `3${orientation} ${label}: composer bottom is above the keyboard top`,
      inner.bottom <= inner.ih - applied + 1,
      `bottom=${inner.bottom} keyboardTop=${inner.ih - applied}`,
    );
  }

  // 4. Native shell: the iframe shrinks and --kb-inset is 0.
  await openHost({
    review: PUB,
    story: LIVE_STORY,
    board: LIVE_BOARD,
    device: 'iphone18Pro',
    o: 'p',
    shell: 'native',
    kb: 'pinned',
  });
  await sleep(1500);
  const nf = await storyFrameId();
  const nat = await evalIn<{ ih: number; vvh: number; inset: string; flag: boolean }>(
    `({ ih: innerHeight, vvh: visualViewport.height, inset: getComputedStyle(document.documentElement).getPropertyValue('--kb-inset').trim(), flag: (${hasNativeShellFlag})(window) })`,
    nf,
  );
  const hs = await hostState();
  check(
    '4 Native shell shrinks the iframe and --kb-inset is 0',
    nat.flag && hs.frameH < 874 - 200 && (nat.inset === '' || nat.inset === '0px' || nat.inset === '0'),
    `${JSON.stringify(nat)} frameH=${hs.frameH}`,
  );

  // 5. Widget: runtime setting and arg echo.
  await openHost({
    review: PUB,
    story: LIVE_STORY,
    board: LIVE_BOARD,
    device: 'desktop-1512',
    shell: 'browser',
    kb: 'auto',
  });
  await waitFor('bridge ready', async () => (await hostState()).ready, 30_000);
  await press('Controls');
  await waitFor(
    'runtime schema',
    () => evalIn<boolean>(`document.body.innerText.includes('RUNTIME') || document.body.innerText.includes('Runtime')`),
    15_000,
  );
  const setOk = await evalIn<boolean>(`(async () => {
    const labels = [...document.querySelectorAll('p')].filter((p) => /run state/i.test(p.textContent ?? ''));
    const row = labels[0]?.parentElement; const sel = row?.querySelector('[role="combobox"]');
    if (!sel) return false; sel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const opt = [...document.querySelectorAll('li[role="option"]')].find((li) => li.textContent === 'running');
    if (!opt) return false; opt.click(); return true; })()`);
  const echoed = await waitFor(
    'runState echo',
    () =>
      evalIn<boolean>(
        `[...document.querySelectorAll('p')].some((p) => /run state/i.test(p.textContent ?? '') && p.parentElement?.textContent?.includes('running'))`,
      ),
    8000,
  ).catch(() => false);
  const runningUi = await waitFor(
    'running UI in the transcript',
    async () => {
      const f = await storyFrameId();
      return evalIn<string | null>(
        `(() => { const hit = [...document.querySelectorAll('button,[role=button],[aria-label]')].map((e) => e.getAttribute('aria-label') || e.textContent || '').find((t) => /stop|interrupt|cancel turn/i.test(t)); return hit ?? null; })()`,
        f,
      );
    },
    10_000,
  ).catch(() => null);
  check(
    '5a Widget sets run state "running"; the widget shows the applied value and the app shows a running turn',
    setOk && echoed && Boolean(runningUi),
    `running control: ${runningUi}`,
  );
  await openHost({ review: PUB, story: DRAFT_STORY, device: 'desktop-1512', shell: 'browser', kb: 'auto' });
  await waitFor('bridge ready', async () => (await hostState()).ready, 30_000);
  await press('Controls');
  await sleep(300);
  const argOk = await evalIn<boolean>(`(async () => {
    const row = [...document.querySelectorAll('p')].find((p) => p.textContent === 'density')?.parentElement; const sel = row?.querySelector('[role="combobox"]');
    if (!sel) return false; sel.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const opt = [...document.querySelectorAll('li[role="option"]')].find((li) => li.textContent === 'cozy'); if (!opt) return false; opt.click(); return true; })()`);
  const argEcho = await waitFor(
    'arg echo',
    () =>
      evalIn<boolean>(
        `[...document.querySelectorAll('p')].find((p) => p.textContent === 'density')?.parentElement?.textContent?.includes('cozy') ?? false`,
      ),
    8000,
  ).catch(() => false);
  check('5b Changing an arg shows the echoed applied value', argOk && argEcho);

  // 6. A republish reloads the open Host in place and the bridge reconnects.
  // The variant pill switches variants in full screen.
  await openHost({ review: PUB, story: DRAFT_STORY, device: 'desktop-1512', shell: 'browser', kb: 'auto' });
  await waitFor('bridge ready', async () => (await hostState()).ready, 30_000);
  await press('Variant');
  await pickOption('B · Docked');
  const viaPill = await waitFor(
    'variant via pill',
    async () => ((await hostState()).variant.includes('b-docked') ? true : null),
    10_000,
  ).catch(() => false);
  check('6a The variant pill switches variants in full screen', viaPill);
  if (REPUBLISH) {
    const before = await evalIn<string | null>(
      `(async () => { const r = await fetch('/api/reviews/${PUB}', { headers: { 'X-SBR-CSRF': document.querySelector('meta[name=sbr-csrf]').content } }); return (await r.json()).review.buildId; })()`,
    );
    console.log('… republishing (this takes a few minutes)');
    await republish();
    const reloaded = await waitFor(
      'reload after a new build',
      () => evalIn<boolean>(`document.body.innerText.includes('Storybook updated')`),
      90_000,
    ).catch(() => false);
    const ready = await waitFor('bridge ready', async () => ((await hostState()).ready ? true : null), 60_000).catch(
      () => false,
    );
    const after = await evalIn<string | null>(
      `(async () => { const r = await fetch('/api/reviews/${PUB}', { headers: { 'X-SBR-CSRF': document.querySelector('meta[name=sbr-csrf]').content } }); return (await r.json()).review.buildId; })()`,
    );
    const q = new URLSearchParams(await evalIn<string>('location.search'));
    check(
      '6b A republish reloads the Host in place, keeps the view, and reconnects the bridge',
      Boolean(reloaded && ready && before !== after && q.get('story')?.includes('b-docked')),
      `${before} → ${after}`,
    );
  }

  // 7. The agent's `open` switches the open Host.
  await agentRequest(SOCKET, { op: 'open', id: PUB, board: LIVE_BOARD, device: 'iphone18Pro', navigate: true });
  const navigated = await waitFor(
    'navigate',
    async () => {
      const q = new URLSearchParams(await evalIn<string>('location.search'));
      return q.get('board') === LIVE_BOARD && q.get('device') === 'iphone18Pro' ? q.toString() : null;
    },
    15_000,
  ).catch(() => '');
  check('7 `construct open` switches the open Host', Boolean(navigated), navigated);

  // 8. Deleting the review file: friendly state, last good version, recovery.
  fs.rmSync(reviewFile);
  const missingShown = await waitFor(
    'missing banner',
    () => evalIn<boolean>(`document.body.innerText.includes('The review file is gone')`),
    20_000,
  ).catch(() => false);
  const stillRendering = await evalIn<boolean>(`!!document.querySelector('iframe[title="Story"]')`);
  check('8a deleted file shows a friendly notice and keeps rendering', missingShown && stillRendering);
  fs.writeFileSync(reviewFile, reviewText);
  const recovered = await waitFor(
    'recovered',
    () => evalIn<boolean>(`!document.body.innerText.includes('The review file is gone')`),
    20_000,
  ).catch(() => false);
  check('8b restoring the file recovers automatically', recovered);
  await agentRequest(SOCKET, { op: 'unregister', id: PUB });
} catch (e) {
  check('acceptance run', false, e instanceof Error ? e.message : String(e));
  if (flags.has('debug')) {
    console.log('--- console ---');
    for (const l of consoleLines.slice(-25)) console.log(l.slice(0, 300));
    console.log('--- host ---');
    console.log(
      await evalIn<string>('location.href + "\\n" + document.body.innerText.slice(0, 1500)').catch((x) => String(x)),
    );
  }
} finally {
  fs.rmSync(reviewDir, { recursive: true, force: true });
  await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
  cdp.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
