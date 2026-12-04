import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BAR_BYTES, type BarResult, BUILD_BAR_BYTES, validateBar } from '../shared/storyBar';
import { Cdp } from './snapshots';

type Entry = [string, 'json' | 'invalid', unknown];
type Results = { truncated: boolean; stories: Record<string, BarResult> };

// Runs wholly in the preview before data crosses the CDP socket.
export function boundedBars(
  stories: Record<string, { parameters?: { review?: { bar?: unknown } } }>,
  storyLimit: number,
  buildLimit: number,
): { entries: Entry[]; truncated: boolean } {
  const encoder = new TextEncoder();
  const entries: Entry[] = [];
  let total = 32; // Envelope keys, array delimiters and truncation flag.
  let truncated = false;
  for (const [id, story] of Object.entries(stories)) {
    const bar = story.parameters?.review?.bar;
    if (bar === undefined) continue;
    let entry: Entry;
    try {
      const json = JSON.stringify(bar, (_, value: unknown) => {
        if (
          value === null ||
          ['boolean', 'string', 'object'].includes(typeof value) ||
          (typeof value === 'number' && Number.isFinite(value))
        )
          return value;
        throw new Error('expected static JSON');
      });
      entry = encoder.encode(json).length > storyLimit ? [id, 'invalid', 'too large'] : [id, 'json', JSON.parse(json)];
    } catch {
      entry = [id, 'invalid', 'expected static JSON'];
    }
    let size = encoder.encode(JSON.stringify(entry)).length + 1;
    if (total + size > buildLimit) {
      entry = [id, 'invalid', 'too large'];
      size = encoder.encode(JSON.stringify(entry)).length + 1;
    }
    if (total + size > buildLimit) truncated = true;
    else {
      entries.push(entry);
      total += size;
    }
  }
  return { entries, truncated };
}

export function storyBarResult(results: Results, id: string): BarResult {
  if (Object.hasOwn(results.stories, id)) return results.stories[id]!;
  return results.truncated
    ? { state: 'invalid', warnings: [`${id} parameters.review.bar: build payload too large`] }
    : { state: 'absent' };
}
const RETRY_MS = [30_000, 120_000, 600_000];
const CACHE_VERSION = 2;

export async function extractBars(cdpUrl: string, origin: string, build: string): Promise<Results> {
  // Closing the browser connection also disposes the target and aborts a
  // hung asynchronous Runtime.evaluate, which CDP's JS timeout alone cannot do.
  const signal = AbortSignal.timeout(20_000);
  const cdp = await Cdp.connect(cdpUrl, signal);
  try {
    const { browserContextId } = await cdp.send('Target.createBrowserContext', { disposeOnDetach: true });
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const session = String(sessionId);
    const nav = await cdp.send('Page.navigate', { url: new URL('/iframe.html?viewMode=story', origin).href }, session);
    if (nav.errorText) throw new Error('Storybook navigation failed');
    for (;;) {
      signal.throwIfAborted();
      const r = (await cdp.send(
        'Runtime.evaluate',
        {
          expression: `(async () => {
          if (location.origin !== ${JSON.stringify(origin)} || location.pathname !== '/iframe.html') return null;
          const build = () => document.querySelector('meta[name="sbr-build"]')?.content;
          if (build() && build() !== ${JSON.stringify(build)}) return false;
          const p = window.__STORYBOOK_PREVIEW__;
          const store = p?.storyStoreValue ?? p?.storyStore;
          if (!store?.cacheAllCSFFiles) return null;
          if (build() !== ${JSON.stringify(build)}) return false;
          await store.cacheAllCSFFiles();
          if (build() !== ${JSON.stringify(build)}) return false;
          return (${boundedBars.toString()})(store.extract(), ${BAR_BYTES}, ${BUILD_BAR_BYTES});
        })()`,
          awaitPromise: true,
          returnByValue: true,
          timeout: 4000,
        },
        session,
      )) as { exceptionDetails?: unknown; result?: { value?: ReturnType<typeof boundedBars> | false | null } };
      const value = r.result?.value;
      if (r.exceptionDetails) throw new Error('Storybook extraction failed');
      if (value === false) throw new Error('Storybook build changed during extraction');
      if (value) {
        return {
          truncated: value.truncated,
          stories: Object.fromEntries(
            value.entries.map(([id, state, entry]) => [
              id,
              state === 'json'
                ? validateBar(entry, id)
                : { state: 'invalid', warnings: [`${id} parameters.review.bar: ${String(entry)}`] },
            ]),
          ),
        };
      }
      await Bun.sleep(250);
    }
  } finally {
    cdp.close();
  }
}

export class BarJobs {
  private active = new Map<string, Promise<Results | null>>();
  private failures = new Map<string, { attempt: number; until: number }>();

  constructor(
    private dir: string,
    private cdp: string | null,
    private complete: (origin: string, build: string) => void,
    private extract = extractBars,
    private now = Date.now,
  ) {
    fs.mkdirSync(dir, { recursive: true });
  }

  private file(origin: string, build: string): string {
    return path.join(
      this.dir,
      `${createHash('sha256')
        .update(JSON.stringify([CACHE_VERSION, origin, build]))
        .digest('hex')}.json`,
    );
  }

  read(origin: string, build: string): Results | null {
    try {
      return JSON.parse(fs.readFileSync(this.file(origin, build), 'utf8')) as Results;
    } catch {
      return null;
    }
  }

  check(origin: string, build: string): Promise<Results | null> {
    const cached = this.read(origin, build);
    if (cached || !this.cdp) return Promise.resolve(cached);
    const key = this.file(origin, build);
    const active = this.active.get(key);
    if (active) return active;
    if (this.active.size >= 2) return Promise.resolve(null);
    const failure = this.failures.get(key);
    if (failure && this.now() < failure.until) return Promise.resolve(null);
    const cdp = this.cdp;
    const job = Promise.resolve()
      .then(() => this.extract(cdp, origin, build))
      .then((result) => {
        fs.writeFileSync(`${key}.tmp`, JSON.stringify(result));
        fs.renameSync(`${key}.tmp`, key);
        this.failures.delete(key);
        this.complete(origin, build);
        return result;
      })
      .catch(() => {
        const attempt = Math.min((failure?.attempt ?? -1) + 1, RETRY_MS.length - 1);
        this.failures.set(key, { attempt, until: this.now() + RETRY_MS[attempt]! });
        return null;
      })
      .finally(() => this.active.delete(key));
    this.active.set(key, job);
    return job;
  }
}
