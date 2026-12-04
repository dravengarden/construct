/**
 * Canvas snapshots: one PNG per (story, device) for the current build of a
 * review, captured with a headless Chrome over CDP (Hawk: the anonymous
 * chrome-debug profile) in a disposable browser context. The Host shows them
 * for frames that are not live (off-screen or zoomed out).
 */
import fs from 'node:fs';
import path from 'node:path';
import { canvasCells, SCHEMES, type Scheme, snapshotName } from '../shared/canvas';
import type { DeviceGeometry, ReviewDetail, ServerEvent } from '../shared/types';
import type { Telemetry } from './telemetry';

const SETTLE_MS = 1200;
const RENDER_TIMEOUT_MS = 15_000;

interface Job {
  review: string;
  buildId: string;
  storybook: string;
  storyId: string;
  device: string;
  geometry: DeviceGeometry | null;
  mobile: boolean;
  spec: string;
  scheme: Scheme;
  file: string;
}

type Msg = {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
  method?: string;
  sessionId?: string;
};

export class Cdp {
  private id = 0;
  private listeners = new Set<(m: Msg & { params?: Record<string, unknown> }) => void>();
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();

  private constructor(private ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as Msg & { params?: Record<string, unknown> };
      if (!m.id && m.method) for (const l of this.listeners) l(m);
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!;
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result ?? {});
      }
    });
    ws.addEventListener('close', () => {
      for (const p of this.pending.values()) p.reject(new Error('CDP closed'));
      this.pending.clear();
    });
  }

  static async connect(httpUrl: string, deadline?: AbortSignal): Promise<Cdp> {
    const signal = deadline ?? AbortSignal.timeout(5000);
    const v = (await (await fetch(`${httpUrl}/json/version`, { signal })).json()) as {
      webSocketDebuggerUrl: string;
    };
    signal.throwIfAborted();
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    const abort = () => ws.close();
    signal.addEventListener('abort', abort, { once: true });
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('close', () => reject(new Error('CDP closed')), { once: true });
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP connect failed')), { once: true });
    });
    if (!deadline) signal.removeEventListener('abort', abort);
    return new Cdp(ws);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  /** Subscribe to protocol events; returns the unsubscribe function. */
  listen(fn: (m: Msg & { params?: Record<string, unknown> }) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  close(): void {
    this.ws.close();
  }
}

/** Storybook's error display, if the story failed to render. */
const ERROR_DISPLAY = `(() => {
  if (!document.body?.classList.contains('sb-show-errordisplay')) return null;
  const msg = (document.querySelector('#error-message')?.textContent ?? '').trim();
  const stack = (document.querySelector('#error-stack')?.textContent ?? '').trim();
  return { msg: msg || stack.split('\\n')[0] || 'render error', stack: stack.slice(0, 2000) };
})()`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SnapshotService {
  private queue: Job[] = [];
  private queued = new Set<string>();
  private running = false;

  constructor(
    private readonly dir: string,
    private readonly cdpUrl: string | null,
    private readonly emit: (e: ServerEvent) => void,
    private readonly telemetry?: Telemetry,
  ) {}

  get enabled(): boolean {
    return Boolean(this.cdpUrl);
  }

  /**
   * Devices each story declares (`parameters.review.devices`, else
   * `parameters.appleDevice.defaults.device`), read once per build from the
   * Storybook preview in a disposable context. Ids are returned as declared;
   * `storyDevices()` maps them onto the manifest.
   */
  async declaredDevices(storybook: string): Promise<Record<string, string[]>> {
    if (!this.cdpUrl) return {};
    const cdp = await Cdp.connect(this.cdpUrl);
    const { browserContextId } = (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })) as {
      browserContextId: string;
    };
    try {
      const { targetId } = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId })) as {
        targetId: string;
      };
      const { sessionId } = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })) as {
        sessionId: string;
      };
      await cdp.send('Page.navigate', { url: new URL('/iframe.html?viewMode=story', storybook).toString() }, sessionId);
      const deadline = Date.now() + RENDER_TIMEOUT_MS * 2;
      for (;;) {
        const r = (await cdp.send(
          'Runtime.evaluate',
          {
            expression: `(async () => {
              const p = window.__STORYBOOK_PREVIEW__;
              const store = p && (p.storyStoreValue ?? p.storyStore);
              if (!store || typeof store.cacheAllCSFFiles !== 'function') return null;
              await store.cacheAllCSFFiles();
              const out = {};
              for (const [id, s] of Object.entries(store.extract())) {
                const review = s.parameters?.review?.devices;
                const apple = s.parameters?.appleDevice?.defaults?.device;
                const list = Array.isArray(review) ? review.filter((d) => typeof d === 'string') : typeof apple === 'string' ? [apple] : [];
                if (list.length) out[id] = list.slice(0, 4);
              }
              return out;
            })()`,
            awaitPromise: true,
            returnByValue: true,
          },
          sessionId,
        )) as { result?: { value?: Record<string, string[]> | null } };
        if (r.result?.value) return r.result.value;
        if (Date.now() > deadline) throw new Error('Storybook preview did not load');
        await sleep(400);
      }
    } finally {
      await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
      cdp.close();
    }
  }

  /** Absolute path of a stored snapshot, or null when the name is invalid. */
  file(review: string, buildId: string, name: string): string | null {
    if (
      !/^[a-z0-9][a-z0-9-]{0,62}$/.test(review) ||
      !/^[a-z0-9-]{1,64}$/.test(buildId) ||
      !/^[A-Za-z0-9:._@-]{1,600}\.png$/.test(name)
    ) {
      return null;
    }
    return path.join(this.dir, review, buildId, name);
  }

  /** Queue missing snapshots for a review's current build; drop older builds. */
  enqueue(r: ReviewDetail): void {
    if (!this.cdpUrl || r.state !== 'ok' || !r.buildId || !r.storybook) return;
    const reviewDir = path.join(this.dir, r.id);
    try {
      for (const d of fs.readdirSync(reviewDir))
        if (d !== r.buildId) fs.rmSync(path.join(reviewDir, d), { recursive: true, force: true });
    } catch {
      /* none yet */
    }
    const byId = new Map(r.devices.map((d) => [d.id, d]));
    for (const cell of canvasCells(r.boards, r.devices)) {
      for (const scheme of SCHEMES) {
        const name = snapshotName(cell.storyId, cell.device, scheme);
        const file = name && this.file(r.id, r.buildId, name);
        if (!file || fs.existsSync(file) || this.queued.has(file)) continue;
        const dev = byId.get(cell.device);
        this.queued.add(file);
        this.queue.push({
          review: r.id,
          buildId: r.buildId,
          storybook: r.storybook,
          storyId: cell.storyId,
          device: cell.device,
          geometry: dev?.geometry[`${cell.orientation}:${cell.shell}`] ?? null,
          mobile: dev ? dev.kind !== 'desktop' : false,
          spec: ['1', cell.device, 'p', cell.shell, scheme === 'dark' ? 'd' : 'l'].join('~'),
          scheme,
          file,
        });
      }
    }
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.running || !this.cdpUrl) return;
    this.running = true;
    let cdp: Cdp | null = null;
    try {
      while (this.queue.length) {
        const job = this.queue.shift()!;
        const t0 = performance.now();
        const kind = job.mobile ? (job.device.startsWith('ipad') ? 'tablet' : 'phone') : 'desktop';
        try {
          cdp ??= await Cdp.connect(this.cdpUrl);
          await this.capture(cdp, job);
          this.telemetry?.record({
            level: 'info',
            source: 'server',
            event: 'perf.snapshot_capture',
            attrs: {
              kind,
              scheme: job.scheme,
              duration_ms: Math.round(performance.now() - t0),
              queue: this.queue.length,
            },
          });
          this.emit({
            type: 'snapshot-ready',
            review: job.review,
            buildId: job.buildId,
            storyId: job.storyId,
            device: job.device,
            scheme: job.scheme,
          });
        } catch (e) {
          console.error('snapshot failed', job.storyId, job.device, e instanceof Error ? e.message : e);
          this.telemetry?.record({
            level: 'error',
            source: 'server',
            event: 'server.snapshot_failed',
            msg: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
            attrs: { kind, device: job.device, story: job.storyId, review: job.review },
          });
          cdp?.close();
          cdp = null;
        } finally {
          this.queued.delete(job.file);
        }
      }
    } finally {
      cdp?.close();
      this.running = false;
    }
  }

  private async capture(cdp: Cdp, job: Job): Promise<void> {
    const width = job.geometry?.viewport.width ?? 1512;
    const height = job.geometry?.viewport.height ?? 982;
    const { browserContextId } = (await cdp.send('Target.createBrowserContext', { disposeOnDetach: true })) as {
      browserContextId: string;
    };
    try {
      const { targetId } = (await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId })) as {
        targetId: string;
      };
      const { sessionId } = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })) as {
        sessionId: string;
      };
      await cdp.send(
        'Emulation.setDeviceMetricsOverride',
        { width, height, deviceScaleFactor: 1, mobile: job.mobile },
        sessionId,
      );
      // CSS media queries too, not only the shimmed matchMedia.
      await cdp.send(
        'Emulation.setEmulatedMedia',
        { features: [{ name: 'prefers-color-scheme', value: job.scheme }] },
        sessionId,
      );
      const url = new URL('/iframe.html', job.storybook);
      url.searchParams.set('id', job.storyId);
      url.searchParams.set('viewMode', 'story');
      url.searchParams.set('sbr', job.spec);
      // Every capture doubles as an integration check: exceptions, console
      // errors/warnings, and Storybook's error display are recorded.
      const problems: Array<{ level: 'warning' | 'error'; event: string; msg: string; stack?: string }> = [];
      const seen = new Set<string>();
      const note = (level: 'warning' | 'error', event: string, msg: string, stack?: string) => {
        const key = `${event}|${msg}`;
        if (seen.has(key) || problems.length >= 8) return;
        seen.add(key);
        problems.push({ level, event, msg: msg.slice(0, 500), stack });
      };
      const unlisten = cdp.listen((m) => {
        if (m.sessionId !== sessionId) return;
        const p = m.params ?? {};
        if (m.method === 'Runtime.exceptionThrown') {
          const d = p.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
          const text = d?.exception?.description ?? d?.text ?? 'exception';
          note('error', 'server.story_exception', text.split('\n')[0]!, text.slice(0, 2000));
        } else if (m.method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'warning')) {
          const args = (p.args as Array<{ value?: unknown; description?: string }>) ?? [];
          const text = args.map((a) => String(a.value ?? a.description ?? '')).join(' ');
          note(p.type === 'error' ? 'error' : 'warning', 'server.story_console', text);
        }
      });
      await cdp.send('Runtime.enable', {}, sessionId);
      await cdp.send('Page.navigate', { url: url.toString() }, sessionId);
      const deadline = Date.now() + RENDER_TIMEOUT_MS;
      try {
        for (;;) {
          const r = (await cdp.send(
            'Runtime.evaluate',
            {
              expression: `({ ok: (document.querySelector('#storybook-root')?.innerHTML.length ?? 0) > 80, err: ${ERROR_DISPLAY} })`,
              returnByValue: true,
            },
            sessionId,
          )) as { result?: { value?: { ok: boolean; err: { msg: string; stack: string } | null } } };
          const v = r.result?.value;
          if (v?.err) {
            note('error', 'server.story_render_error', v.err.msg, v.err.stack);
            break; // capture the error display: it is what the reviewer sees
          }
          if (v?.ok) break;
          if (Date.now() > deadline) throw new Error('story did not render');
          await sleep(200);
        }
        await sleep(SETTLE_MS);
        const late = (await cdp.send(
          'Runtime.evaluate',
          { expression: ERROR_DISPLAY, returnByValue: true },
          sessionId,
        )) as {
          result?: { value?: { msg: string; stack: string } | null };
        };
        if (late.result?.value)
          note('error', 'server.story_render_error', late.result.value.msg, late.result.value.stack);
      } finally {
        unlisten();
        for (const pr of problems)
          this.telemetry?.record({
            level: pr.level,
            source: 'server',
            event: pr.event,
            msg: pr.msg,
            attrs: {
              review: job.review,
              story: job.storyId,
              device: job.device,
              scheme: job.scheme,
              ...(pr.stack ? { stack: pr.stack } : {}),
            },
          });
      }
      const shot = (await cdp.send(
        'Page.captureScreenshot',
        { format: 'png', clip: { x: 0, y: 0, width, height, scale: 1 } },
        sessionId,
      )) as { data: string };
      fs.mkdirSync(path.dirname(job.file), { recursive: true });
      const tmp = `${job.file}.tmp`;
      fs.writeFileSync(tmp, Buffer.from(shot.data, 'base64'));
      fs.renameSync(tmp, job.file);
    } finally {
      await cdp.send('Target.disposeBrowserContext', { browserContextId }).catch(() => undefined);
    }
  }
}
