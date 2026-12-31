/**
 * Canvas snapshots: static images per (story, device, scheme) for the current
 * content of a review, captured with a headless Chrome over CDP (Hawk: the
 * anonymous chrome-debug profile). The Host overview shows only these; the
 * app itself runs when a frame is opened.
 */
import fs from 'node:fs';
import path from 'node:path';
import { canvasCells, SCHEMES, type Scheme, snapshotFile, snapshotName } from '../shared/canvas';
import { geometryFor, REVIEW_DEVICES, resolveDevice } from '../shared/devices';
import { sitePage } from '../shared/site';
import type { ManifestDevice, ReviewDetail, ServerEvent, SnapshotState } from '../shared/types';
import { CaptureLane } from './capture-lane';
import type { Cdp } from './cdp';
import { captureImages } from './render-images';
import type { Telemetry } from './telemetry';

const RENDER_TIMEOUT_MS = 15_000;
/** Snapshots are shown on high-density screens. */
const SNAPSHOT_DPR = 2;
const LANES = 3;
/** A page of a site that is on the screen but still plays is captured as it is after this long. */
const PLAY_MS = 6000;
/** A story that failed twice is not captured again for this long. */
const FAILED_MS = 5 * 60_000;

export interface SnapshotJob {
  review: string;
  buildId: string;
  site: string;
  storyId: string;
  device: string;
  width: number;
  height: number;
  kind: ManifestDevice['kind'];
  scheme: Scheme;
  name: string;
  file: string;
  retried?: boolean;
  queuedAt?: number;
}

/** Visible frames first, then the rest of the scheme on screen, then everything else in order. */
export function prioritize(queue: SnapshotJob[], review: string, scheme: Scheme, visible: string[]): SnapshotJob[] {
  const rank = new Map(visible.map((name, i) => [name, i]));
  const score = (j: SnapshotJob) =>
    j.review !== review ? visible.length + 2 : (rank.get(j.name) ?? visible.length + (j.scheme === scheme ? 0 : 1));
  return queue
    .map((job, i) => ({ job, i, s: score(job) }))
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.job);
}

/**
 * Resolves once the story looks finished: fonts and images are in, finite
 * animations ended and the DOM was quiet for a moment. Bounded, because a
 * story may legitimately never settle (tickers, endless loaders).
 */
const SETTLED = `(async () => {
  const end = performance.now() + 2500;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await Promise.race([document.fonts.ready, wait(2000)]);
  // A page of a site knows its pending work, so a shorter silence is enough there.
  const probe = globalThis.__constructStoryProbe;
  const silence = probe ? 100 : 300;
  let quiet = performance.now();
  const watch = new MutationObserver(() => { quiet = performance.now(); });
  watch.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  while (performance.now() < end) {
    await wait(50);
    const loading = [...document.images].some((i) => !i.complete && i.loading !== 'lazy');
    const moving = document.getAnimations().some((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime));
    if (!loading && !moving && !probe?.busy().length && performance.now() - quiet >= silence) break;
  }
  watch.disconnect();
})()`;

/** The failure that the page reports. */
const PROBLEM = `(() => {
  const problem = globalThis.__constructStoryStatus?.problems[0];
  return problem ? problem.kind + ': ' + problem.message : null;
})()`;

/** The page answers and says what its story waits for: another try would wait for the same. */
class StoryStuck extends Error {}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class SnapshotService {
  private queue: SnapshotJob[] = [];
  private queued = new Set<string>();
  private failed = new Map<string, number>();
  private lanes: Array<{ lane: CaptureLane; busy: boolean }> = [];

  constructor(
    private readonly dir: string,
    private readonly cdpUrl: string | null,
    private readonly emit: (e: ServerEvent) => void,
    private readonly telemetry?: Telemetry,
  ) {
    if (cdpUrl)
      this.lanes = Array.from({ length: LANES }, () => ({
        lane: new CaptureLane(cdpUrl, () => undefined),
        busy: false,
      }));
  }

  close(): void {
    this.queue = [];
    for (const l of this.lanes) void l.lane.close();
  }

  get enabled(): boolean {
    return Boolean(this.cdpUrl);
  }

  /** Absolute path of a stored snapshot, or null when the name is invalid. */
  file(review: string, buildId: string, name: string): string | null {
    if (
      !/^[a-z0-9][a-z0-9-]{0,62}$/.test(review) ||
      !/^[a-z0-9-]{1,64}$/.test(buildId) ||
      !/^[A-Za-z0-9:._@-]{1,600}\.(png|webp)$/.test(name)
    ) {
      return null;
    }
    return path.join(this.dir, review, buildId, name);
  }

  private jobs(r: ReviewDetail): SnapshotJob[] {
    if (!r.buildId || !r.site) return [];
    const jobs = new Map<string, SnapshotJob>();
    for (const cell of canvasCells(r.boards, REVIEW_DEVICES)) {
      const dev = resolveDevice(cell.device, REVIEW_DEVICES);
      if (!dev) continue;
      const { width, height } = geometryFor(dev, cell.orientation).viewport;
      for (const scheme of SCHEMES) {
        const name = snapshotName(cell.storyId, cell.device, scheme);
        const file = name && this.file(r.id, r.buildId, name);
        if (!name || !file) continue;
        jobs.set(name, {
          review: r.id,
          buildId: r.buildId,
          site: r.site,
          storyId: cell.storyId,
          device: cell.device,
          width,
          height,
          kind: dev.kind,
          scheme,
          name,
          file,
        });
      }
    }
    return [...jobs.values()];
  }

  /** The smallest copy is written last, so it marks a complete snapshot. */
  private done(file: string): boolean {
    return fs.existsSync(snapshotFile(file, 's'));
  }

  private hasFailed(file: string): boolean {
    const at = this.failed.get(file);
    if (at === undefined) return false;
    if (Date.now() - at < FAILED_MS) return true;
    this.failed.delete(file);
    return false;
  }

  /** Queue missing snapshots for a review's current content; drop older content. */
  enqueue(r: ReviewDetail): void {
    if (!this.cdpUrl || r.state !== 'ok' || !r.buildId || !r.site) return;
    const reviewDir = path.join(this.dir, r.id);
    try {
      for (const d of fs.readdirSync(reviewDir))
        if (d !== r.buildId) fs.rmSync(path.join(reviewDir, d), { recursive: true, force: true });
    } catch {
      /* none yet */
    }
    this.queue = this.queue.filter((j) => {
      const keep = j.review !== r.id || j.buildId === r.buildId;
      if (!keep) this.queued.delete(j.file);
      return keep;
    });
    for (const job of this.jobs(r)) {
      if (this.queued.has(job.file) || this.done(job.file) || this.hasFailed(job.file)) continue;
      this.queued.add(job.file);
      this.queue.push({ ...job, queuedAt: performance.now() });
    }
    this.drain();
  }

  /** What the Host can show for one scheme; queues the rest, visible frames first. */
  request(r: ReviewDetail, scheme: Scheme, visible: string[]): SnapshotState {
    this.enqueue(r);
    this.queue = prioritize(this.queue, r.id, scheme, visible);
    const state: SnapshotState = { buildId: r.buildId, ready: [], failed: [] };
    for (const job of this.jobs(r)) {
      if (job.scheme !== scheme) continue;
      if (this.done(job.file)) state.ready.push(job.name);
      // Nothing will capture it now: say so instead of leaving it pending.
      else if (!this.queued.has(job.file)) state.failed.push(job.name);
    }
    return state;
  }

  private drain(): void {
    for (const slot of this.lanes) {
      if (slot.busy) continue;
      const job = this.queue.shift();
      if (!job) return;
      slot.busy = true;
      void this.process(slot.lane, job).finally(() => {
        slot.busy = false;
        this.drain();
      });
    }
  }

  private async process(lane: CaptureLane, job: SnapshotJob): Promise<void> {
    const t0 = performance.now();
    const event = {
      review: job.review,
      buildId: job.buildId,
      storyId: job.storyId,
      device: job.device,
      scheme: job.scheme,
    };
    try {
      await lane.run(
        {
          url: job.site,
          config: {
            origin: job.site,
            identity: { sessionId: job.buildId },
            deadlineMs: RENDER_TIMEOUT_MS,
            mode: 'snapshot',
          },
        },
        async (cdp, session) => {
          await this.capture(cdp, session, job);
          return { status: 'pass' };
        },
      );
      this.queued.delete(job.file);
      this.telemetry?.record({
        level: 'info',
        source: 'server',
        event: 'perf.snapshot_capture',
        attrs: {
          kind: job.kind,
          scheme: job.scheme,
          duration_ms: Math.round(performance.now() - t0),
          wait_ms: Math.round(t0 - (job.queuedAt ?? t0)),
          queue: this.queue.length,
        },
      });
      this.emit({ type: 'snapshot-ready', ...event });
    } catch (e) {
      if (!job.retried && !(e instanceof StoryStuck)) {
        // Possibly the browser, not the story: once more, after the others.
        this.queue.push({ ...job, retried: true });
        await sleep(500);
        return;
      }
      this.queued.delete(job.file);
      this.failed.set(job.file, Date.now());
      console.error('snapshot failed', job.storyId, job.device, e instanceof Error ? e.message : e);
      this.telemetry?.record({
        level: 'error',
        source: 'server',
        event: 'server.snapshot_failed',
        msg: e instanceof Error ? e.message.slice(0, 300) : String(e).slice(0, 300),
        attrs: { kind: job.kind, device: job.device, story: job.storyId, review: job.review },
      });
      this.emit({ type: 'snapshot-failed', ...event });
    }
  }

  private async capture(cdp: Cdp, sessionId: string, job: SnapshotJob): Promise<void> {
    const { width, height, kind } = job;
    const touch = kind !== 'desktop';
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: SNAPSHOT_DPR, mobile: touch },
      sessionId,
    );
    await cdp.send(
      'Emulation.setTouchEmulationEnabled',
      { enabled: touch, ...(touch && { maxTouchPoints: 5 }) },
      sessionId,
    );
    await cdp.send(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-color-scheme', value: job.scheme }] },
      sessionId,
    );
    const url = sitePage(job.site, job.storyId, { theme: job.scheme, kind });
    // Every capture doubles as an integration check: exceptions, console
    // errors/warnings, and the problems of the page are recorded.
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
    const started = Date.now();
    const deadline = started + RENDER_TIMEOUT_MS;
    try {
      for (;;) {
        const r = (await cdp.send(
          'Runtime.evaluate',
          {
            expression: `(() => { const s = globalThis.__constructStoryStatus; return { ok: !!s && (s.finished || (${Date.now() - started >= PLAY_MS} && ['playing', 'finishing'].includes(s.phase))), problem: ${PROBLEM}, phase: s?.phase }; })()`,
            returnByValue: true,
          },
          sessionId,
        )) as { result?: { value?: { ok: boolean; phase?: string; problem: string | null } } };
        const v = r.result?.value;
        if (v?.problem) {
          note('error', 'server.story_render_error', v.problem);
          break; // capture the page with its error: it is what the reviewer sees
        }
        if (v?.ok) break;
        if (Date.now() > deadline) {
          if (v?.phase) throw new StoryStuck(`story did not render; phase: ${v.phase}`);
          throw new Error('story did not render');
        }
        await sleep(50);
      }
      await cdp.send('Runtime.evaluate', { expression: SETTLED, awaitPromise: true }, sessionId);
      const late = (await cdp.send('Runtime.evaluate', { expression: PROBLEM, returnByValue: true }, sessionId)) as {
        result?: { value?: string | null };
      };
      if (late.result?.value) note('error', 'server.story_render_error', late.result.value);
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
    const { images } = await captureImages(cdp, sessionId, { width, height, dpr: SNAPSHOT_DPR });
    if (!images.some((i) => i.info.tier === 's')) throw new Error('snapshot exceeds its size bound');
    fs.mkdirSync(path.dirname(job.file), { recursive: true });
    // Largest first: the smallest copy marks the snapshot complete.
    for (const image of [...images].reverse()) {
      const file = snapshotFile(job.file, image.info.tier);
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, image.data);
      fs.renameSync(tmp, file);
    }
  }
}
