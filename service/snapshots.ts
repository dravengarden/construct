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

class Cdp {
  private id = 0;
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();

  private constructor(private ws: WebSocket) {
    ws.addEventListener('message', (ev) => {
      const m = JSON.parse(String(ev.data)) as Msg;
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

  static async connect(httpUrl: string): Promise<Cdp> {
    const v = (await (await fetch(`${httpUrl}/json/version`, { signal: AbortSignal.timeout(3000) })).json()) as {
      webSocketDebuggerUrl: string;
    };
    const ws = new WebSocket(v.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('CDP connect failed')), { once: true });
    });
    return new Cdp(ws);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  close(): void {
    this.ws.close();
  }
}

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
      await cdp.send('Page.navigate', { url: url.toString() }, sessionId);
      const deadline = Date.now() + RENDER_TIMEOUT_MS;
      for (;;) {
        const r = (await cdp.send(
          'Runtime.evaluate',
          {
            expression: `(document.querySelector('#storybook-root')?.innerHTML.length ?? 0) > 80`,
            returnByValue: true,
          },
          sessionId,
        )) as { result?: { value?: boolean } };
        if (r.result?.value) break;
        if (Date.now() > deadline) throw new Error('story did not render');
        await sleep(200);
      }
      await sleep(SETTLE_MS);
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
