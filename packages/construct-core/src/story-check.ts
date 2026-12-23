// Renders every story of a built Storybook in a real browser and reports what
// went wrong. The story document is the adopter's own preview, unchanged.
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import { Browser, BrowserError, CallTimeout, type ProtocolEvent } from './browser';
import { observeStory, STORY_STATE, type StoryState } from './story-page';
import { RENDERS_NOTHING, STORY_PROBE } from './story-probe';

export class StoryCheckInputError extends Error {}
export interface StoryProblem {
  readonly kind: string;
  readonly message: string;
}
export interface StoryResult {
  readonly id: string;
  readonly title: string;
  readonly name: string;
  readonly status: 'pass' | 'fail' | 'not-run';
  readonly problems: readonly StoryProblem[];
  // Work that was still pending when the story was judged, such as a Fixture
  // that never answers in order to show a loading state.
  readonly pending: readonly string[];
  // CSS animations without an end that ran when the story was judged. They are
  // accepted, because no later state would be more settled.
  readonly endless: readonly string[];
}
export interface StoryCheckOptions {
  readonly storybook: string;
  readonly chromium: string;
  readonly chromiumArgs?: readonly string[];
  // Exact story ids; all stories when omitted.
  readonly stories?: readonly string[];
  readonly jobs?: number;
  readonly storyTimeoutMs?: number;
  readonly settleMs?: number;
  readonly totalTimeoutMs?: number;
  readonly callTimeoutMs?: number;
  // Closes the browser and rejects.
  readonly signal?: AbortSignal;
  readonly onResult?: (result: StoryResult) => void;
}
export interface StoryCheckReport {
  readonly ok: boolean;
  readonly total: number;
  readonly results: readonly StoryResult[];
}
interface Story {
  readonly id: string;
  readonly title: string;
  readonly name: string;
  readonly tags: readonly string[];
}

const VIEWPORT = { width: 1280, height: 800 };
const POLL_MS = 50;
const QUIET_POLLS = 3;
const MAX_PROBLEMS = 8;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function readStories(directory: string): Promise<Story[]> {
  const path = join(directory, 'index.json');
  let entries: unknown;
  try {
    entries = (JSON.parse(await readFile(path, 'utf8')) as { entries?: unknown }).entries;
  } catch {
    throw new StoryCheckInputError(`Not a built Storybook (no readable index.json): ${directory}`);
  }
  if (typeof entries !== 'object' || entries === null)
    throw new StoryCheckInputError(`Unsupported Storybook index: ${path}`);
  return Object.values(entries as Record<string, Partial<Story> & { type?: string }>).flatMap((entry) =>
    entry.type === 'story' && entry.id
      ? [{ id: entry.id, title: entry.title ?? '', name: entry.name ?? '', tags: entry.tags ?? [] }]
      : [],
  );
}

const mime: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.map': 'application/json',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
};
async function serve(directory: string) {
  const root = resolve(directory);
  const server = createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
      const file = resolve(root, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(root + sep) || !(await stat(file)).isFile()) throw new Error('Not found');
      response.setHeader('Content-Type', mime[extname(file).toLowerCase()] ?? 'application/octet-stream');
      createReadStream(file)
        .on('error', () => response.destroy())
        .pipe(response);
    } catch {
      response.statusCode = 404;
      response.end('Not found');
    }
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

type RemoteObject = { type?: string; value?: unknown; description?: string; unserializableValue?: string };
function remoteText(value: RemoteObject): string {
  if (typeof value.value === 'string') return value.value;
  return value.description ?? value.unserializableValue ?? JSON.stringify(value.value) ?? value.type ?? '';
}
// console.error('%o\n\n%s', error, note), as React logs, reads as its text.
export function consoleText(args: readonly RemoteObject[]): string {
  const rest = args.map(remoteText);
  if (typeof args[0]?.value !== 'string') return rest.join(' ');
  const format = rest.shift()!.replace(/%([sdifoOc%])/g, (match, kind: string) => {
    if (kind === '%') return '%';
    if (!rest.length) return match;
    const value = rest.shift()!;
    return kind === 'c' ? '' : value;
  });
  return [format, ...rest].join(' ');
}
// The reason, without the stack frames that follow it.
export function summary(message: string): string {
  const lines = message.split('\n').map((line) => line.trim());
  const end = lines.findIndex((line, index) => index > 0 && /^at\s/.test(line));
  const text = (end === -1 ? lines : lines.slice(0, end)).filter(Boolean).join(' ');
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

// Storybook, React and the browser each report one failure; show it once.
export function distinctProblems(problems: readonly StoryProblem[]): StoryProblem[] {
  const kept: StoryProblem[] = [];
  for (const { kind, message } of problems) {
    const text = summary(message);
    const core = text.replace(/^(?:Uncaught (?:\(in promise\) )?)?/, '').replace(/^Error: /, '');
    if (/^Error rendering story\b/.test(text) && kept.length) continue;
    if (!core || kept.some((other) => other.message.includes(core) || core.includes(other.message))) continue;
    kept.push({ kind, message: core });
  }
  if (kept.length <= MAX_PROBLEMS) return kept;
  return [
    ...kept.slice(0, MAX_PROBLEMS),
    { kind: 'more', message: `${kept.length - MAX_PROBLEMS} more problems are not shown` },
  ];
}

function eventProblem({ method, params }: ProtocolEvent): StoryProblem | undefined {
  if (method === 'Runtime.exceptionThrown') {
    const details = params.exceptionDetails as { text?: string; exception?: RemoteObject };
    return {
      kind: 'uncaught error',
      message: details.exception ? remoteText(details.exception) : (details.text ?? 'unknown error'),
    };
  }
  if (method === 'Runtime.consoleAPICalled' && (params.type === 'error' || params.type === 'assert'))
    return { kind: 'console error', message: consoleText(params.args as RemoteObject[]) || 'console.error()' };
  if (method === 'Log.entryAdded') {
    const entry = params.entry as { level?: string; text?: string; url?: string };
    if (entry.level !== 'error' || entry.url?.endsWith('/favicon.ico')) return undefined;
    // The loopback port differs in every run and would hide equal failures.
    const url = entry.url?.replace(/^http:\/\/127\.0\.0\.1:\d+/, '');
    return { kind: 'console error', message: `${entry.text ?? ''}${url ? ` (${url})` : ''}` };
  }
  if (method === 'Inspector.targetCrashed') return { kind: 'render error', message: 'the page crashed' };
  return undefined;
}

export function judgeStory(
  story: Pick<Story, 'tags'>,
  state: StoryState | undefined,
  events: readonly StoryProblem[],
): StoryProblem[] {
  const missing = new Map<string, Set<string>>();
  for (const { service, reader } of state?.missing ?? [])
    missing.set(service, (missing.get(service) ?? new Set()).add(reader));
  const services = [...missing].map(([service, readers]) => ({
    kind: 'missing Service',
    message: `${service}, read by ${[...readers].map((reader) => `"${reader}"`).join(', ')}`,
  }));
  // The rendered consequence of a missing Service repeats its key.
  const consequence = (problem: StoryProblem) =>
    [...missing.keys()].some((service) => problem.message.includes(service));
  const problems = [
    ...services,
    ...distinctProblems([...(state?.problems ?? []), ...events].filter((problem) => !consequence(problem))),
  ];
  if (problems.length || !state?.finished) return problems;
  const declared = story.tags.includes(RENDERS_NOTHING);
  if (state.content === 'nothing' && !declared)
    problems.push({
      kind: 'renders nothing',
      message: `no visible text, control, image or box; if that is intended, add the tag '${RENDERS_NOTHING}'`,
    });
  if (state.content === 'content' && declared)
    problems.push({ kind: 'stale tag', message: `the story has the tag '${RENDERS_NOTHING}' but shows content` });
  return problems;
}

export async function checkStories(options: StoryCheckOptions): Promise<StoryCheckReport> {
  const storyTimeout = options.storyTimeoutMs ?? 30_000;
  const settle = options.settleMs ?? 2_000;
  const deadline = performance.now() + (options.totalTimeoutMs ?? 600_000);
  const all = await readStories(options.storybook);
  if (!all.length) throw new StoryCheckInputError(`The Storybook has no stories: ${options.storybook}`);
  const unknown = options.stories?.filter((id) => !all.some((story) => story.id === id)) ?? [];
  if (unknown.length) throw new StoryCheckInputError(`Unknown story: ${unknown.join(', ')}`);
  const stories = options.stories ? all.filter((story) => options.stories!.includes(story.id)) : all;

  options.signal?.throwIfAborted();
  const server = await serve(options.storybook);
  let browser: Browser | undefined;
  const abort = () => void browser?.close();
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    browser = await Browser.launch(options.chromium, {
      ...(options.chromiumArgs ? { args: options.chromiumArgs } : {}),
      ...(options.callTimeoutMs ? { callTimeoutMs: options.callTimeoutMs } : {}),
    });
    options.signal?.throwIfAborted();
    const running = browser;

    async function check(story: Story): Promise<StoryResult> {
      const end = Math.min(performance.now() + storyTimeout, deadline);
      const events: StoryProblem[] = [];
      let state: StoryState | undefined;
      let failure: StoryProblem | undefined;
      let contextId: unknown;
      let stop = () => {};
      let sessionId = '';
      const send = (method: string, params: Record<string, unknown> = {}) =>
        running.send(method, params, {
          ...(sessionId ? { sessionId } : {}),
          // A call started just before the limit still gets time to answer, so
          // that a slow story is not reported as an unresponsive page.
          timeoutMs: Math.max(1000, end - performance.now()),
        });
      try {
        // Each story gets its own storage, cookies and renderer process.
        contextId = (await send('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
        const { targetId } = await send('Target.createTarget', {
          url: 'about:blank',
          browserContextId: contextId,
          ...VIEWPORT,
        });
        sessionId = String((await send('Target.attachToTarget', { targetId, flatten: true })).sessionId);
        stop = running.listen(sessionId, (event) => {
          const problem = eventProblem(event);
          // A story that logs in a loop must not exhaust memory.
          if (problem && events.length < 200) events.push(problem);
        });
        await Promise.all([
          send('Page.enable'),
          send('Runtime.enable'),
          send('Log.enable'),
          send('Inspector.enable'),
          send('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: 1, mobile: false }),
          send('Emulation.setFocusEmulationEnabled', { enabled: true }),
          send('Page.addScriptToEvaluateOnNewDocument', {
            source: `(${observeStory.toString()})(${JSON.stringify(STORY_STATE)}, ${JSON.stringify(STORY_PROBE)});`,
          }),
        ]);
        await send('Page.navigate', {
          url: `${server.url}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`,
        });
        let quiet = 0;
        let settleEnd = 0;
        while (quiet < QUIET_POLLS) {
          if (performance.now() >= end) {
            const waiting = state?.busy.length ? `; waiting for ${state.busy.join(', ')}` : '';
            failure = {
              kind: 'timeout',
              message: `the story did not finish within its time (phase: ${state?.phase ?? 'loading the page'}${waiting})`,
            };
            break;
          }
          await delay(POLL_MS);
          if (events.some((event) => event.message === 'the page crashed')) break;
          const answer = await send('Runtime.evaluate', {
            expression: `globalThis[${JSON.stringify(STORY_STATE)}]?.()`,
            returnByValue: true,
          }).catch((error: unknown) => {
            // A document that is being replaced has no context to ask; the
            // story's own limit still applies.
            if (error instanceof CallTimeout || running.failure) throw error;
            return undefined;
          });
          if (!answer) continue;
          const broken = answer.exceptionDetails as { text?: string; exception?: RemoteObject } | undefined;
          if (broken) throw new Error(broken.exception ? remoteText(broken.exception) : broken.text);
          // The new document may not have run the observer yet.
          const next = (answer.result as { value?: StoryState } | undefined)?.value;
          if (!next) continue;
          const still = state?.finished && next.finished && next.revision === state.revision && !next.busy.length;
          state = next;
          if (!next.finished) continue;
          settleEnd ||= performance.now() + settle;
          quiet = still ? quiet + 1 : 0;
          // Work that never ends (a loading state, a ticking clock) is
          // legitimate; judge what is on the screen after the settle time.
          if (performance.now() >= settleEnd) break;
        }
      } catch (error) {
        if (running.failure) throw running.failure;
        failure =
          error instanceof CallTimeout
            ? { kind: 'timeout', message: `the page does not respond: ${error.message}` }
            : { kind: 'render error', message: `the page cannot be checked: ${(error as Error).message}` };
      } finally {
        stop();
        if (contextId && !running.failure)
          await running
            .send('Target.disposeBrowserContext', { browserContextId: contextId }, { timeoutMs: 5000 })
            .catch(() => {});
      }
      const problems = [...judgeStory(story, state, events), ...(failure ? [failure] : [])];
      return {
        id: story.id,
        title: story.title,
        name: story.name,
        status: problems.length ? 'fail' : 'pass',
        problems,
        pending: state?.finished ? state.busy : [],
        endless: state?.finished ? state.endless : [],
      };
    }

    const results = new Array<StoryResult>(stories.length);
    let next = 0;
    async function worker() {
      while (next < stories.length) {
        const index = next++;
        const story = stories[index]!;
        const result: StoryResult =
          performance.now() < deadline
            ? await check(story)
            : {
                id: story.id,
                title: story.title,
                name: story.name,
                status: 'not-run',
                problems: [{ kind: 'timeout', message: 'the total time ran out before this story' }],
                pending: [],
                endless: [],
              };
        results[index] = result;
        options.onResult?.(result);
      }
    }
    await Promise.all(Array.from({ length: Math.min(options.jobs ?? 4, stories.length) }, worker));
    return { ok: results.every((result) => result.status === 'pass'), total: all.length, results };
  } catch (error) {
    options.signal?.throwIfAborted();
    throw error instanceof BrowserError ? new BrowserError(`Story check stopped: ${error.message}`) : error;
  } finally {
    options.signal?.removeEventListener('abort', abort);
    await browser?.close();
    server.close();
  }
}
