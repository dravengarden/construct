import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DeviceId } from '@construct/device-catalogue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Browser, BrowserError, CallTimeout } from '../construct-core/src/browser';
import {
  checkStories,
  consoleText,
  distinctProblems,
  judgeStory,
  readStories,
  StoryCheckInputError,
  type StoryWindow,
  summary,
} from '../construct-core/src/story-check';
import { declaredWindows, deviceWindow } from '../construct-core/src/story-devices';
import type { StoryState } from '../construct-core/src/story-page';

let scratch: string;
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'construct-story-check-'));
});
afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

// A stand-in browser that speaks just enough of the pipe protocol to fail in
// one chosen way. It records its pid and the directory it was
// given, so the test can see that both are gone.
function fakeBrowser(body: string) {
  const path = join(scratch, 'browser.mjs');
  writeFileSync(
    path,
    `#!${process.execPath}
import { closeSync, writeFileSync, writeSync } from 'node:fs';
import { Socket } from 'node:net';
writeFileSync(${JSON.stringify(join(scratch, 'pid'))}, String(process.pid));
writeFileSync(${JSON.stringify(join(scratch, 'root'))}, process.env.TMPDIR);
let text = '';
const answer = (id, result, sessionId) => writeSync(4, JSON.stringify({ id, result, sessionId }) + '\\0');
const input = new Socket({ fd: 3 });
input.on('data', (data) => {
  text += data;
  for (let end = text.indexOf('\\0'); end !== -1; end = text.indexOf('\\0')) {
    const message = JSON.parse(text.slice(0, end));
    text = text.slice(end + 1);
    receive(message);
  }
});
${body}
`,
  );
  chmodSync(path, 0o755);
  return path;
}
const ownedRoot = () => readFileSync(join(scratch, 'root'), 'utf8');
function expectClean() {
  expect(ownedRoot()).toMatch(/\/cs-[^/]+$/);
  expect(existsSync(ownedRoot())).toBe(false);
  const pid = Number(readFileSync(join(scratch, 'pid'), 'utf8'));
  expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
}
function storybook(ids: readonly string[]) {
  const directory = join(scratch, 'storybook');
  mkdirSync(directory, { recursive: true });
  const entries = Object.fromEntries(ids.map((id) => [id, { type: 'story', id, title: 'T', name: id, tags: [] }]));
  writeFileSync(join(directory, 'index.json'), JSON.stringify({ v: 5, entries }));
  return directory;
}

describe('the DevTools pipe client', () => {
  it('does not wait for a browser that closes stderr and never answers', async () => {
    const executable = fakeBrowser('closeSync(2); process.on("SIGTERM", () => {}); function receive() {}');
    await expect(Browser.launch(executable, { callTimeoutMs: 1000 })).rejects.toThrow(
      /no answer to Browser\.getVersion within 1000 ms/,
    );
    expectClean();
  });

  it('does not wait for a helper process that inherits stderr after the browser exits', async () => {
    const executable = fakeBrowser(`
import { spawn } from 'node:child_process';
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
writeFileSync(${JSON.stringify(join(scratch, 'helper'))}, String(helper.pid));
console.error('no usable sandbox');
setTimeout(() => process.exit(7), 100);
function receive() {}`);
    await expect(Browser.launch(executable)).rejects.toThrow(/exited \(status 7\)\nno usable sandbox/);
    expectClean();
    const helper = Number(readFileSync(join(scratch, 'helper'), 'utf8'));
    await expect
      .poll(() => {
        try {
          // An orphan stays a zombie until init collects it.
          return readFileSync(`/proc/${helper}/stat`, 'utf8').split(') ')[1]?.[0] ?? 'gone';
        } catch {
          return 'gone';
        }
      })
      .toMatch(/^(?:gone|Z)$/);
  });

  it('fails pending and later calls when the browser goes, and only the call that has no answer', async () => {
    const executable = fakeBrowser(`function receive({ id, method }) {
  if (method === 'Browser.getVersion') answer(id, { product: 'Fake' });
  if (method === 'Test.exit') process.exit(3);
}`);
    const browser = await Browser.launch(executable);
    try {
      await expect(browser.send('Test.silent', {}, { timeoutMs: 50 })).rejects.toBeInstanceOf(CallTimeout);
      expect(browser.failure).toBeUndefined();
      const pending = browser.send('Test.silent');
      const exit = browser.send('Test.exit');
      await expect(pending).rejects.toBeInstanceOf(BrowserError);
      await expect(exit).rejects.toThrow(/status 3/);
      await expect(browser.send('Browser.getVersion')).rejects.toBeInstanceOf(BrowserError);
    } finally {
      await browser.close();
    }
    expectClean();
  });

  it('removes only the directory it created, also when the browser links elsewhere', async () => {
    // Named as the browser names its own socket directory: neither the name
    // nor a link from the profile makes a directory ours.
    const outside = join(scratch, 'org.chromium.Chromium.abcdef');
    mkdirSync(outside);
    writeFileSync(join(outside, 'SingletonSocket'), 'not ours');
    const executable = fakeBrowser(`
import { mkdirSync, symlinkSync } from 'node:fs';
const profile = process.argv.find((arg) => arg.startsWith('--user-data-dir=')).slice(16);
symlinkSync(${JSON.stringify(join(outside, 'SingletonSocket'))}, profile + '/SingletonSocket');
symlinkSync(${JSON.stringify(outside)}, process.env.TMPDIR + '/linked');
mkdirSync(process.env.TMPDIR + '/org.chromium.Chromium.own');
function receive({ id }) { answer(id, {}); }`);
    const browser = await Browser.launch(executable);
    expect(existsSync(join(ownedRoot(), 'org.chromium.Chromium.own'))).toBe(true);
    await browser.close();
    expectClean();
    expect(readFileSync(join(outside, 'SingletonSocket'), 'utf8')).toBe('not ours');
  });

  it('explains a temporary directory that is too long for the browser socket', async () => {
    const long = join(scratch, 'x'.repeat(80));
    mkdirSync(long);
    vi.stubEnv('TMPDIR', long);
    try {
      await expect(Browser.launch(fakeBrowser('function receive() {}'))).rejects.toThrow(/set TMPDIR to a shorter one/);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(readdirSync(long)).toEqual([]);
  });

  it('reports an executable that cannot start', async () => {
    const path = join(scratch, 'not-a-browser');
    writeFileSync(path, 'text', { mode: 0o755 });
    await expect(Browser.launch(path)).rejects.toBeInstanceOf(BrowserError);
  });
});

describe('checkStories', () => {
  // Answers everything except the calls that would tell a story's state.
  const mute = `function receive({ id, method }) {
  const results = { 'Target.createBrowserContext': { browserContextId: 'c' }, 'Target.createTarget': { targetId: 't' }, 'Target.attachToTarget': { sessionId: 's' } };
  if (method !== 'Runtime.evaluate') answer(id, results[method] ?? {});
}`;

  it('bounds each story and the whole run when a page never answers', async () => {
    const started = performance.now();
    const report = await checkStories({
      storybook: storybook(['a--1', 'a--2', 'a--3']),
      chromium: fakeBrowser(mute),
      jobs: 1,
      storyTimeoutMs: 400,
      totalTimeoutMs: 600,
    });
    expect(report.ok).toBe(false);
    expect(report.results.at(-1)).toMatchObject({ id: 'a--3', status: 'not-run' });
    expect(report.results[0]?.problems[0]).toMatchObject({
      kind: 'timeout',
      message: expect.stringContaining('no answer to Runtime.evaluate'),
    });
    expect(performance.now() - started).toBeLessThan(9000);
    expectClean();
  });

  // A page that has finished and shows something below a chosen width only.
  const responsive = (until: number, log: string) => `
import { appendFileSync } from 'node:fs';
let count = 0;
const widths = {};
function receive({ id, method, params, sessionId }) {
  if (method === 'Target.createBrowserContext') return answer(id, { browserContextId: 'c' + ++count });
  if (method === 'Target.createTarget') return answer(id, { targetId: 't' + count });
  if (method === 'Target.attachToTarget') return answer(id, { sessionId: params.targetId });
  if (method.startsWith('Emulation.')) appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + '\\n');
  if (method === 'Emulation.setDeviceMetricsOverride') widths[sessionId] = params.width;
  if (method !== 'Runtime.evaluate') return answer(id, {}, sessionId);
  const content = widths[sessionId] < ${until} ? 'content' : 'nothing';
  answer(id, { result: { value: { finished: true, phase: 'finished', problems: [], missing: [], busy: [], endless: [], revision: 1, content } } }, sessionId);
}`;
  const devices = (story: string, ...ids: DeviceId[]) => new Map([[story, ids.map(deviceWindow)]]);
  const run = (until: number, windows?: ReadonlyMap<string, readonly StoryWindow[]>) =>
    checkStories({
      storybook: storybook(['a--1']),
      chromium: fakeBrowser(responsive(until, join(scratch, 'log'))),
      jobs: 1,
      ...(windows ? { windows } : {}),
    });

  it('renders a story on each of its devices, and in the default window without one', async () => {
    const wide = await run(700);
    expect(wide).toMatchObject({ ok: false, total: 1 });
    expect(wide.results).toMatchObject([{ device: null, problems: [{ kind: 'renders nothing' }] }]);

    rmSync(join(scratch, 'log'));
    const both = await run(700, devices('a--1', 'iphone18Pro', 'desktop-1512'));
    expect(both).toMatchObject({ ok: true, total: 1 });
    expect(both.results).toMatchObject([
      { id: 'a--1', device: 'iphone18Pro', status: 'pass', showsNothing: false },
      { id: 'a--1', device: 'desktop-1512', status: 'pass', showsNothing: true },
    ]);
    const calls = readFileSync(join(scratch, 'log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(calls.filter((call) => call.method === 'Emulation.setTouchEmulationEnabled')).toHaveLength(1);
    expect(calls.filter((call) => call.method === 'Emulation.setDeviceMetricsOverride').map((c) => c.params)).toEqual([
      {
        width: 402,
        height: 728,
        screenWidth: 402,
        screenHeight: 874,
        deviceScaleFactor: 3,
        mobile: true,
        screenOrientation: { type: 'portraitPrimary', angle: 0 },
      },
      {
        width: 1512,
        height: 982,
        screenWidth: 1512,
        screenHeight: 982,
        deviceScaleFactor: 2,
        mobile: false,
        screenOrientation: { type: 'landscapePrimary', angle: 0 },
      },
    ]);
  });

  it('still rejects a story that shows nothing on any of its devices', async () => {
    const report = await run(0, devices('a--1', 'iphone18Pro', 'desktop-1512'));
    expect(report.ok).toBe(false);
    expect(report.results.map((r) => r.problems[0]?.kind)).toEqual(['renders nothing', 'renders nothing']);
  });

  it('counts each device against the total time, and reports the ones it did not reach', async () => {
    const report = await checkStories({
      storybook: storybook(['a--1']),
      chromium: fakeBrowser(mute),
      jobs: 1,
      storyTimeoutMs: 400,
      totalTimeoutMs: 600,
      windows: devices('a--1', 'iphoneSE', 'iphone17', 'ipadMini'),
    });
    expect(report.ok).toBe(false);
    expect(report.results.map((r) => r.device)).toEqual(['iphoneSE', 'iphone17', 'ipadMini']);
    expect(report.results[0]?.status).toBe('fail');
    expect(report.results.at(-1)?.status).toBe('not-run');
  });

  it('stops the browser when the caller aborts', async () => {
    const abort = new AbortController();
    const run = checkStories({
      storybook: storybook(['a--1']),
      chromium: fakeBrowser(mute),
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(new Error('Interrupted')), 500);
    await expect(run).rejects.toThrow('Interrupted');
    expectClean();
  });

  it('rejects an empty Storybook, which would pass a gate without checking anything', async () => {
    await expect(checkStories({ storybook: storybook([]), chromium: '/nonexistent' })).rejects.toBeInstanceOf(
      StoryCheckInputError,
    );
    await expect(readStories(scratch)).rejects.toThrow(/Not a built Storybook/);
  });
});

describe('devices that a Canvas declares', () => {
  const document = (frames: string, from = './a.stories') =>
    `import { canvas as c, frame, section, variants } from '@construct/core/canvas';
import { One, Two as Second } from '${from}';
export default c({ title: 'A', sections: [section('S', [${frames}]), section('T', [frame('x', One, { device: 'iphoneSE' })])] });`;
  function project(files: Record<string, string>) {
    const root = join(scratch, 'project');
    const story = (name: string) => ({
      ...{ type: 'story', id: `a--${name.toLowerCase()}`, title: 'A', name, tags: [] },
      ...{ importPath: './ui/a.stories.tsx', exportName: name },
    });
    mkdirSync(join(root, 'out'), { recursive: true });
    writeFileSync(
      join(root, 'out/index.json'),
      JSON.stringify({ v: 5, entries: { 1: story('One'), 2: story('Two') } }),
    );
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    return root;
  }
  const read = async (root: string, ...paths: string[]) =>
    Object.fromEntries(
      [...(await declaredWindows(join(root, 'out'), paths, root))].map(([id, all]) => [id, all.map((w) => w.device)]),
    );

  it('collects each device of a story once, in the order of its Frames', async () => {
    const root = project({
      'ui/a.canvas.ts': document(
        "frame('p', One, { device: 'iphone18Pro' }), frame('q', One, { device: 'iphone18Pro', theme: 'dark' }), variants(Second, './drafts/b/*.variant.tsx')",
      ),
      'ui/b/b.canvas.ts': document("frame('t', Second, { device: 'ipadMini' })", '../a.stories.tsx'),
    });
    expect(await read(root, 'ui')).toEqual({ 'a--one': ['iphone18Pro', 'iphoneSE'], 'a--two': ['ipadMini'] });
    expect(await read(root, 'ui/a.canvas.ts')).toEqual({ 'a--one': ['iphone18Pro', 'iphoneSE'] });
    expect(await read(root, 'ui/a.canvas.ts', 'ui')).toEqual(await read(root, 'ui'));
  });

  it('is an input error when it cannot be followed, never the default window', async () => {
    const root = project({
      'ui/a.canvas.ts': document("frame('t', Second, { device: 'ipadMini' })", './gone.stories'),
      'bad/a.canvas.ts': document("frame('t', Second, { device: 'phone' })", '../ui/a.stories'),
      'none/a.ts': '',
    });
    for (const [path, message] of [
      ['ui', /ui\/a\.canvas\.ts:3: Frame "t" shows Two from \.\/gone\.stories, which is not in the Storybook/],
      ['bad', /bad\/a\.canvas\.ts:3:\d+: Unknown catalogue device/],
      ['none', /No Canvas document/],
      ['absent', /No Canvas document/],
    ] as const) {
      const run = read(root, path);
      await expect(run).rejects.toThrow(message);
      await expect(run).rejects.toBeInstanceOf(StoryCheckInputError);
    }
  });
});

describe('story problems', () => {
  const state: StoryState = {
    finished: true,
    phase: 'finished',
    problems: [],
    missing: [],
    busy: [],
    endless: [],
    revision: 1,
    content: 'content',
  };

  it('reports one failure once, whoever repeats it', () => {
    expect(
      distinctProblems([
        { kind: 'render error', message: 'TypeError: x is undefined' },
        { kind: 'console error', message: "Error rendering story 'a--b':" },
        { kind: 'console error', message: 'TypeError: x is undefined\n    at Story (a.js:1:2)' },
        { kind: 'console error', message: 'something else' },
      ]),
    ).toEqual([
      { kind: 'render error', message: 'TypeError: x is undefined' },
      { kind: 'console error', message: 'something else' },
    ]);
    expect(summary('Error: a\n  detail\n    at x (y.js:1:1)')).toBe('Error: a detail');
    expect(consoleText([{ value: '%o\n%s' }, { description: 'Error: a' }, { value: 'note' }, { value: 3 }])).toBe(
      'Error: a\nnote 3',
    );
  });

  it('names a missing Service once with its readers and drops the errors that follow from it', () => {
    const missing = [
      { service: 'app/Player', reader: 'read player' },
      { service: 'app/Player', reader: 'watch player' },
    ];
    const events = [{ kind: 'console error', message: 'Error: Effect render failure: missing Service app/Player' }];
    expect(judgeStory({ tags: [] }, { ...state, missing }, events)).toEqual([
      { kind: 'missing Service', message: 'app/Player, read by "read player", "watch player"' },
    ]);
  });

  it('requires a declaration for an empty story, and rejects one on a story with content', () => {
    const kinds = (content: StoryState['content'], tags: string[]) =>
      judgeStory({ tags }, { ...state, content }, []).map((problem) => problem.kind);
    expect(kinds('nothing', [])).toEqual(['renders nothing']);
    expect(kinds('nothing', ['renders-nothing'])).toEqual([]);
    expect(kinds('content', ['renders-nothing'])).toEqual(['stale tag']);
    // A decorator may paint around a story that shows nothing itself.
    expect(kinds('paint', [])).toEqual([]);
    expect(kinds('paint', ['renders-nothing'])).toEqual([]);
  });
});
