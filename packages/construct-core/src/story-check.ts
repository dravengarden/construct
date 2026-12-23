// Renders every story of a built Storybook in a real browser and reports what
// went wrong. The story document is the adopter's own preview, unchanged.
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve, sep } from 'node:path';
import type { Orientation, SafeInsets, Shell } from '@construct/device-catalogue';
import { Browser, BrowserError, CallTimeout, type ProtocolEvent } from './browser';
import { declareSafeArea, holdStill, observeStory, STORY_STATE, type StoryState } from './story-page';
import { openPictures, PictureError, type WritePicture } from './story-pictures';
import { IDLE_LIMIT, RENDERS_NOTHING, STORY_PROBE } from './story-probe';

export class StoryCheckInputError extends Error {}
export interface StoryProblem {
  readonly kind: string;
  readonly message: string;
}
// What a Frame declares beside its device, without the values that a story has
// anyway: upright, in a browser, light, with normal text and motion.
export interface StorySettings {
  readonly orientation?: Orientation;
  readonly shell?: Shell;
  readonly theme?: 'dark';
  readonly textScale?: number;
  readonly reducedMotion?: true;
}
// What a story is rendered in.
export interface StoryWindow {
  // A device of the catalogue, or null for the default window.
  readonly device: string | null;
  readonly width: number;
  readonly height: number;
  // The whole screen, when the window does not fill it or has an orientation.
  readonly screen?: { readonly width: number; readonly height: number };
  readonly pixelRatio: number;
  readonly touch: boolean;
  readonly safeArea?: SafeInsets;
  readonly settings?: StorySettings;
}
// One rendering. A story that declares several devices has a result for each.
export interface StoryResult {
  readonly id: string;
  readonly title: string;
  readonly name: string;
  readonly device: string | null;
  // Absent when the Frame declares none.
  readonly settings?: StorySettings;
  readonly status: 'pass' | 'fail' | 'not-run';
  readonly problems: readonly StoryProblem[];
  // Work that was still pending when the story was judged, such as a Fixture
  // that never answers in order to show a loading state.
  readonly pending: readonly string[];
  // CSS animations without an end that ran when the story was judged. They are
  // accepted, because no later state would be more settled.
  readonly endless: readonly string[];
  // Nothing was visible, as the story declares or because it shows its content
  // on another of its devices.
  readonly showsNothing: boolean;
  // Only when pictures are requested, and the story could be judged. A picture
  // that still changed after some seconds is not stable.
  readonly picture?: StoryPicture;
}
export interface StoryPicture {
  readonly file: string;
  readonly stable: boolean;
}
export interface StoryCheckOptions {
  readonly storybook: string;
  readonly chromium: string;
  readonly chromiumArgs?: readonly string[];
  // Exact story ids; all stories when omitted.
  readonly stories?: readonly string[];
  // Where to render a story, by id; the default window for any other story.
  readonly windows?: ReadonlyMap<string, readonly StoryWindow[]>;
  readonly jobs?: number;
  readonly storyTimeoutMs?: number;
  readonly settleMs?: number;
  // Real time that a page may take to become idle; its own default when omitted.
  readonly idleTimeoutMs?: number;
  readonly totalTimeoutMs?: number;
  readonly callTimeoutMs?: number;
  // Directory for one PNG per rendering; no other file is written there.
  readonly pictures?: string | undefined;
  // Closes the browser and rejects.
  readonly signal?: AbortSignal;
  readonly onResult?: (result: StoryResult) => void;
}
export interface StoryCheckReport {
  readonly ok: boolean;
  // Stories in the Storybook, whether or not they were selected.
  readonly total: number;
  readonly results: readonly StoryResult[];
}
interface Story {
  readonly id: string;
  readonly title: string;
  readonly name: string;
  readonly tags: readonly string[];
  readonly importPath?: string;
  readonly exportName?: string;
}
interface Rendering {
  readonly story: Story;
  readonly window: StoryWindow;
  readonly state?: StoryState;
  readonly events: readonly StoryProblem[];
  readonly picture?: StoryPicture;
  // Why the story could not be judged.
  readonly failure?: StoryProblem;
  readonly notRun?: true;
}

export const DEFAULT_WINDOW: StoryWindow = {
  device: null,
  width: 1280,
  height: 800,
  pixelRatio: 1,
  touch: false,
};
const settingNames = ({ settings = {} }: Pick<StoryWindow, 'settings'>): string[] => [
  ...(settings.orientation ? [settings.orientation] : []),
  ...(settings.shell ? [settings.shell] : []),
  ...(settings.theme ? [settings.theme] : []),
  ...(settings.textScale ? [`text-${settings.textScale}`] : []),
  ...(settings.reducedMotion ? ['reduced-motion'] : []),
];
// Distinct for windows that differ.
export const windowName = (window: Pick<StoryWindow, 'device' | 'settings'>) =>
  [window.device ?? 'default window', ...settingNames(window)].join(' ');
const pictureName = (story: string, window: StoryWindow) =>
  `${[story, window.device ?? 'default', ...settingNames(window)].join('@')}.png`;

// For two equal captures. One takes up to a second where many run at a time.
const PICTURE_MS = 5000;
const POLL_MS = 50;
const QUIET_POLLS = 3;
const MAX_PROBLEMS = 8;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// A headless browser reports no pointer at all, and only a launch option
// changes that: (pointer: fine) and (hover: hover), as with a mouse.
const MOUSE = '--blink-settings=primaryPointerType=4,availablePointerTypes=4,primaryHoverType=2,availableHoverTypes=2';
// Pictures must not depend on the display settings of the machine or on how
// earlier paints were batched.
const PICTURE_ARGS = [
  '--force-color-profile=srgb',
  '--font-render-hinting=none',
  '--disable-lcd-text',
  '--disable-font-subpixel-positioning',
  '--disable-partial-raster',
];
// The browser's own default sizes, which every relative size starts from.
const fontSizes = (scale: number) => ({ standard: Math.round(16 * scale), fixed: Math.round(13 * scale) });
function screenOrientation({ screen, touch }: StoryWindow) {
  if (!screen || screen.height > screen.width) return { type: 'portraitPrimary', angle: 0 };
  // A display is made that way; a phone or tablet has been turned.
  return { type: 'landscapePrimary', angle: touch ? 90 : 0 };
}
const hasMouse = (window: StoryWindow) => window.device !== null && !window.touch;

type ProtocolCall = [method: string, params: Record<string, unknown>];
function emulateSettings({ settings = {}, safeArea }: StoryWindow): ProtocolCall[] {
  const calls: ProtocolCall[] = [];
  const features = [
    ...(settings.theme ? [{ name: 'prefers-color-scheme', value: settings.theme }] : []),
    ...(settings.reducedMotion ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : []),
  ];
  if (features.length) calls.push(['Emulation.setEmulatedMedia', { features }]);
  if (settings.textScale) calls.push(['Page.setFontSizes', { fontSizes: fontSizes(settings.textScale) }]);
  if (safeArea) {
    // Max is the value while browser bars are hidden, which is the same here.
    const insets = Object.entries(safeArea).flatMap(([side, inset]) => [
      [side, inset],
      [`${side}Max`, inset],
    ]);
    calls.push(['Emulation.setSafeAreaInsetsOverride', { insets: Object.fromEntries(insets) }]);
    const source = `(${declareSafeArea.toString()})(${JSON.stringify(safeArea)});`;
    calls.push(['Page.addScriptToEvaluateOnNewDocument', { source }]);
  }
  return calls;
}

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
      ? [
          {
            id: entry.id,
            title: entry.title ?? '',
            name: entry.name ?? '',
            tags: entry.tags ?? [],
            ...(entry.importPath ? { importPath: entry.importPath } : {}),
            ...(entry.exportName ? { exportName: entry.exportName } : {}),
          },
        ]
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

// The document clock of a story, or of a page in it, gave up. It cannot know
// whether the page is stuck or only slow, or how it was started.
const slowHint = (problem: StoryProblem): StoryProblem =>
  /\bnot idle after \d+ ms, waiting for /.test(problem.message)
    ? { ...problem, message: `${problem.message} (if the page is only slow, raise --idle-timeout or lower --jobs)` }
    : problem;

export function judgeStory(
  story: Pick<Story, 'tags'>,
  state: StoryState | undefined,
  events: readonly StoryProblem[],
  // The story shows something, or could not be judged, on another device.
  elsewhere = false,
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
    ...distinctProblems([...(state?.problems ?? []), ...events].filter((problem) => !consequence(problem))).map(
      slowHint,
    ),
  ];
  if (problems.length || !state?.finished) return problems;
  const declared = story.tags.includes(RENDERS_NOTHING);
  if (state.content === 'nothing' && !declared && !elsewhere)
    problems.push({
      kind: 'renders nothing',
      message: `no visible text, control, image or box; if that is intended, add the tag '${RENDERS_NOTHING}'`,
    });
  if (state.content === 'content' && declared)
    problems.push({ kind: 'stale tag', message: `the story has the tag '${RENDERS_NOTHING}' but shows content` });
  return problems;
}

// Two equal captures in a row show that nothing moves any more.
async function takePicture(
  send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>,
  end: number,
): Promise<{ stable: boolean; png: Buffer }> {
  let last: string | undefined;
  for (;;) {
    const answer = await send('Runtime.evaluate', {
      expression: `(${holdStill.toString()})()`,
      returnByValue: true,
    });
    const ready = (answer.result as { value?: unknown } | undefined)?.value === true;
    const data = String((await send('Page.captureScreenshot', { format: 'png' })).data);
    const stable = ready && data === last;
    if (stable || performance.now() >= end) return { stable, png: Buffer.from(data, 'base64') };
    last = ready ? data : undefined;
    await delay(POLL_MS);
  }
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

  const planned = stories.map((story) => {
    const windows = options.windows?.get(story.id);
    return { story, windows: windows?.length ? windows : [DEFAULT_WINDOW], done: [] as Rendering[] };
  });
  const queue = planned.flatMap((plan) => plan.windows.map((window, index) => ({ plan, window, index })));

  options.signal?.throwIfAborted();
  let writePicture: WritePicture | undefined;
  if (options.pictures !== undefined)
    writePicture = await openPictures(
      options.pictures,
      queue.map(({ plan, window }) => pictureName(plan.story.id, window)),
    ).catch((error: unknown) => {
      throw error instanceof PictureError ? new StoryCheckInputError(error.message) : error;
    });
  const server = await serve(options.storybook);
  const browsers = new Map<boolean, Browser>();
  const close = () => Promise.all([...browsers.values()].map((browser) => browser.close()));
  const abort = () => void close();
  options.signal?.addEventListener('abort', abort, { once: true });
  try {
    // Only the devices that need a mouse get a browser with one, so that the
    // default window is the same with and without them.
    for (const mouse of new Set(queue.map(({ window }) => hasMouse(window)))) {
      const args = [...(mouse ? [MOUSE] : []), ...(writePicture ? PICTURE_ARGS : []), ...(options.chromiumArgs ?? [])];
      const browser = await Browser.launch(options.chromium, {
        ...(args.length ? { args } : {}),
        ...(options.callTimeoutMs ? { callTimeoutMs: options.callTimeoutMs } : {}),
      });
      browsers.set(mouse, browser);
      options.signal?.throwIfAborted();
    }

    async function render(story: Story, window: StoryWindow): Promise<Rendering> {
      const running = browsers.get(hasMouse(window))!;
      const end = Math.min(performance.now() + storyTimeout, deadline);
      const events: StoryProblem[] = [];
      let state: StoryState | undefined;
      let failure: StoryProblem | undefined;
      let picture: { file: string; stable: boolean; png: Buffer } | undefined;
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
          width: window.width,
          height: window.height,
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
          send('Emulation.setDeviceMetricsOverride', {
            width: window.width,
            height: window.height,
            deviceScaleFactor: window.pixelRatio,
            mobile: window.touch,
            ...(window.screen
              ? {
                  screenWidth: window.screen.width,
                  screenHeight: window.screen.height,
                  screenOrientation: screenOrientation(window),
                }
              : {}),
          }),
          // Also makes the pointer coarse and removes hover.
          ...(window.touch ? [send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })] : []),
          // Pages in a frame have a document clock of their own and get it too.
          ...(options.idleTimeoutMs
            ? [
                send('Page.addScriptToEvaluateOnNewDocument', {
                  source: `globalThis[${JSON.stringify(IDLE_LIMIT)}] = ${Number(options.idleTimeoutMs)};`,
                }),
              ]
            : []),
          ...emulateSettings(window).map(([method, params]) => send(method, params)),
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
        if (writePicture && state?.finished && !failure) {
          // Holding the page still must not change what was judged.
          stop();
          const until = Math.min(end, performance.now() + PICTURE_MS);
          picture = { file: pictureName(story.id, window), ...(await takePicture(send, until)) };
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
      if (picture) await writePicture!(picture.file, picture.png);
      return {
        ...{ story, window, ...(state ? { state } : {}), events },
        ...(picture ? { picture: { file: picture.file, stable: picture.stable } } : {}),
        ...(failure ? { failure } : {}),
      };
    }

    // Judged together, because a story can show nothing on one device and its
    // content on another, such as a control that only narrow screens have.
    function judge(renderings: readonly Rendering[]): StoryResult[] {
      return renderings.map((rendering) => {
        const { story, window, state, events, failure, notRun, picture } = rendering;
        const elsewhere = renderings.some(
          (other) => other !== rendering && !(other.state?.finished && other.state.content === 'nothing'),
        );
        const problems = [...judgeStory(story, state, events, elsewhere), ...(failure ? [failure] : [])];
        return {
          id: story.id,
          title: story.title,
          name: story.name,
          device: window.device,
          ...(window.settings ? { settings: window.settings } : {}),
          status: notRun ? 'not-run' : problems.length ? 'fail' : 'pass',
          problems,
          pending: state?.finished ? state.busy : [],
          endless: state?.finished ? state.endless : [],
          showsNothing: !!state?.finished && state.content === 'nothing',
          ...(picture ? { picture } : {}),
        };
      });
    }

    const results = new Map<string, StoryResult[]>();
    let next = 0;
    async function worker() {
      while (next < queue.length) {
        const { plan, window, index } = queue[next++]!;
        const { story, windows, done } = plan;
        done[index] =
          performance.now() < deadline
            ? await render(story, window)
            : {
                story,
                window,
                events: [],
                failure: { kind: 'timeout', message: 'the total time ran out before this story' },
                notRun: true,
              };
        // Assigned entries only: the devices finish in any order.
        if (Object.keys(done).length < windows.length) continue;
        const judged = judge(done);
        results.set(story.id, judged);
        for (const result of judged) options.onResult?.(result);
      }
    }
    await Promise.all(Array.from({ length: Math.min(options.jobs ?? 4, queue.length) }, worker));
    const ordered = stories.flatMap((story) => results.get(story.id) ?? []);
    return { ok: ordered.every((result) => result.status === 'pass'), total: all.length, results: ordered };
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof PictureError) throw new StoryCheckInputError(error.message);
    throw error instanceof BrowserError ? new BrowserError(`Story check stopped: ${error.message}`) : error;
  } finally {
    options.signal?.removeEventListener('abort', abort);
    await close();
    server.close();
  }
}
