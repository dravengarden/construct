import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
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
  windowName,
} from '../construct-core/src/story-check';
import { declaredWindows, deviceWindow, frameWindow } from '../construct-core/src/story-devices';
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
function site(ids: readonly string[]) {
  const directory = join(scratch, 'site');
  mkdirSync(directory, { recursive: true });
  const stories = ids.map((id) => ({
    id,
    title: 'T',
    name: id,
    file: 'a.stories.tsx',
    exported: id,
    tags: [],
    devices: [],
  }));
  writeFileSync(join(directory, 'construct.json'), JSON.stringify({ version: 1, buildId: '0'.repeat(64), stories }));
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
      site: site(['a--1', 'a--2', 'a--3']),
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
  if (method === 'Page.setFontSizes') appendFileSync(${JSON.stringify(log)}, JSON.stringify({ method, params }) + '\\n');
  if (method === 'Page.captureScreenshot') return answer(id, { data: btoa('picture') }, sessionId);
  if (method !== 'Runtime.evaluate') return answer(id, {}, sessionId);
  if (params.expression.startsWith('(function holdStill')) return answer(id, { result: { value: true } }, sessionId);
  const content = widths[sessionId] < ${until} ? 'content' : 'nothing';
  answer(id, { result: { value: { finished: true, phase: 'finished', problems: [], missing: [], busy: [], endless: [], revision: 1, content } } }, sessionId);
}`;
  const devices = (story: string, ...ids: DeviceId[]) => new Map([[story, ids.map(deviceWindow)]]);
  const run = (until: number, windows?: ReadonlyMap<string, readonly StoryWindow[]>) =>
    checkStories({
      site: site(['a--1']),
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

  it('applies the settings of a Frame, and names them in the result', async () => {
    const window = frameWindow({
      device: 'iphone18Pro',
      orientation: 'landscape',
      shell: 'pwa',
      theme: 'dark',
      textScale: 1.5,
      reducedMotion: true,
    });
    const report = await run(900, new Map([['a--1', [deviceWindow('iphone18Pro'), window]]]));
    expect(report.results[0]).not.toHaveProperty('settings');
    expect(report.results[1]).toMatchObject({
      device: 'iphone18Pro',
      settings: { orientation: 'landscape', shell: 'pwa', theme: 'dark', textScale: 1.5, reducedMotion: true },
    });
    const calls = readFileSync(join(scratch, 'log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    const only = (method: string) => calls.filter((call) => call.method === method).map((call) => call.params);
    expect(only('Emulation.setDeviceMetricsOverride')[1]).toMatchObject({
      width: 874,
      height: 402,
      screenWidth: 874,
      screenHeight: 402,
      screenOrientation: { type: 'landscapePrimary', angle: 90 },
    });
    expect(only('Emulation.setEmulatedMedia')).toEqual([
      {
        features: [
          { name: 'prefers-color-scheme', value: 'dark' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      },
    ]);
    expect(only('Page.setFontSizes')).toEqual([{ fontSizes: { standard: 24, fixed: 20 } }]);
    expect(only('Emulation.setSafeAreaInsetsOverride')).toEqual([
      { insets: { top: 0, topMax: 0, right: 62, rightMax: 62, bottom: 21, bottomMax: 21, left: 62, leftMax: 62 } },
    ]);
  });

  it('gives pages an idle limit only when there is one', async () => {
    const log = join(scratch, 'scripts');
    const body = responsive(2000, join(scratch, 'log')).replace(
      "if (method === 'Page.captureScreenshot')",
      `if (method === 'Page.addScriptToEvaluateOnNewDocument') appendFileSync(${JSON.stringify(log)}, params.source + '\\n');
  $&`,
    );
    const check = async (options: { idleTimeoutMs?: number }) => {
      rmSync(log, { force: true });
      await checkStories({ site: site(['a--1']), chromium: fakeBrowser(body), jobs: 1, ...options });
      return readFileSync(log, 'utf8');
    };
    expect(await check({})).not.toContain('__constructIdleLimitMs');
    expect(await check({ idleTimeoutMs: 12_500 })).toContain('globalThis["__constructIdleLimitMs"] = 12500;');
  });

  // A stand-in browser takes seconds to close, because it does not answer.
  describe('pictures', { timeout: 60_000 }, () => {
    const directory = () => join(scratch, 'pictures');
    const pictures = (options: Partial<Parameters<typeof checkStories>[0]> = {}) =>
      checkStories({
        jobs: 1,
        settleMs: 300,
        pictures: directory(),
        ...options,
        // Both write to a fixed place, so only one may be made.
        site: options.site ?? site(['a--1']),
        chromium: options.chromium ?? fakeBrowser(responsive(2000, join(scratch, 'log'))),
      });

    it('writes one per rendering, named after story, device and settings', async () => {
      const dark = frameWindow({ device: 'iphone18Pro', shell: 'pwa', theme: 'dark', textScale: 1.5 });
      const report = await pictures({
        site: site(['a--1', 'a--2']),
        windows: new Map([['a--1', [deviceWindow('iphone18Pro'), dark]]]),
      });
      const names = ['a--1@iphone18Pro.png', 'a--1@iphone18Pro@pwa@dark@text-1.5.png', 'a--2@default.png'];
      expect(report.results.map((r) => r.picture)).toEqual(names.map((file) => ({ file, stable: true })));
      expect(readdirSync(directory()).sort()).toEqual([...names].sort());
      expect(readFileSync(join(directory(), names[0]!), 'utf8')).toBe('picture');
    });

    it('says when a picture never settles, and reports none without the option', async () => {
      const changing = responsive(2000, join(scratch, 'log')).replace(
        "btoa('picture')",
        'btoa(String(process.hrtime()))',
      );
      const report = await pictures({ chromium: fakeBrowser(changing), storyTimeoutMs: 1000 });
      expect(report).toMatchObject({ ok: true, results: [{ picture: { file: 'a--1@default.png', stable: false } }] });
      expect((await pictures({ pictures: undefined })).results[0]).not.toHaveProperty('picture');
    });

    it('never writes outside its directory', async () => {
      for (const id of ['../a--1', 'a/../../b', 'a\\b', '.a', 'a\u0000b'])
        await expect(pictures({ site: site([id]) }), id).rejects.toThrow(
          /cannot name a picture|unsupported construct\.json/,
        );
      expect(existsSync(directory())).toBe(false);
      await expect(pictures({ site: site(['A--1', 'a--1']) })).rejects.toThrow(/the same picture/);

      // A link with the name of a picture is replaced, not followed.
      const outside = join(scratch, 'outside.png');
      writeFileSync(outside, 'not ours');
      mkdirSync(directory());
      symlinkSync(outside, join(directory(), 'a--1@default.png'));
      await pictures();
      expect(readFileSync(outside, 'utf8')).toBe('not ours');
      expect(readFileSync(join(directory(), 'a--1@default.png'), 'utf8')).toBe('picture');

      await expect(pictures({ pictures: outside })).rejects.toThrow(/Not a directory for pictures/);
    });

    it('leaves no picture of an earlier run for a story that did not finish', async () => {
      await pictures();
      const windows = devices('a--1', 'iphoneSE', 'iphone17');
      await pictures({ windows });
      expect(readdirSync(directory())).toHaveLength(3);
      const slow = { storyTimeoutMs: 300, totalTimeoutMs: 300 };
      const report = await pictures({ chromium: fakeBrowser(mute), windows, ...slow });
      expect(report.results.map((r) => r.status)).toEqual(['fail', 'not-run']);
      for (const result of report.results) expect(result).not.toHaveProperty('picture');
      // Files that this run does not name stay.
      expect(readdirSync(directory())).toEqual(['a--1@default.png']);
    });
  });

  it('still rejects a story that shows nothing on any of its devices', async () => {
    const report = await run(0, devices('a--1', 'iphone18Pro', 'desktop-1512'));
    expect(report.ok).toBe(false);
    expect(report.results.map((r) => r.problems[0]?.kind)).toEqual(['renders nothing', 'renders nothing']);
  });

  it('counts each device against the total time, and reports the ones it did not reach', async () => {
    const report = await checkStories({
      site: site(['a--1']),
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
      site: site(['a--1']),
      chromium: fakeBrowser(mute),
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(new Error('Interrupted')), 500);
    await expect(run).rejects.toThrow('Interrupted');
    expectClean();
  });

  it('rejects an empty site, which would pass a gate without checking anything', async () => {
    await expect(checkStories({ site: site([]), chromium: '/nonexistent' })).rejects.toBeInstanceOf(
      StoryCheckInputError,
    );
    await expect(readStories(scratch)).rejects.toThrow(/Not a site built by construct-build/);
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
      ...{ id: `a--${name.toLowerCase()}`, title: 'A', name, tags: [], devices: [] },
      ...{ file: 'ui/a.stories.tsx', exported: name },
    });
    mkdirSync(join(root, 'out'), { recursive: true });
    const manifest = { version: 1, buildId: '0'.repeat(64), stories: [story('One'), story('Two')] };
    writeFileSync(join(root, 'out/construct.json'), JSON.stringify(manifest));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    return root;
  }
  const read = async (root: string, ...paths: string[]) =>
    Object.fromEntries(
      [...declaredWindows(await readStories(join(root, 'out')), paths, root)].map(([id, all]) => [
        id,
        all.map(windowName),
      ]),
    );

  it('collects each device of a story once, in the order of its Frames', async () => {
    const root = project({
      'ui/a.canvas.ts': document(
        "frame('p', One, { device: 'iphone18Pro' }), frame('q', One, { device: 'iphone18Pro', theme: 'dark' }), variants(Second, './drafts/b/*.variant.tsx')",
      ),
      'ui/b/b.canvas.ts': document("frame('t', Second, { device: 'ipadMini' })", '../a.stories.tsx'),
    });
    expect(await read(root, 'ui')).toEqual({
      'a--one': ['iphone18Pro', 'iphone18Pro dark', 'iphoneSE'],
      'a--two': ['ipadMini'],
    });
    expect(await read(root, 'ui/a.canvas.ts')).toEqual({ 'a--one': ['iphone18Pro', 'iphone18Pro dark', 'iphoneSE'] });
    expect(await read(root, 'ui/a.canvas.ts', 'ui')).toEqual(await read(root, 'ui'));
  });

  it('renders a declared default like an omitted one', async () => {
    const root = project({
      'ui/a.canvas.ts': document(
        [
          "device: 'iphone18Pro'",
          "device: 'iphone18Pro', orientation: 'portrait', shell: 'browser', theme: 'light', textScale: 1, reducedMotion: false",
          "device: 'ipadMini'",
          // A tablet browser has a safe area, which a Frame gets by saying so.
          "device: 'ipadMini', shell: 'browser'",
          "device: 'desktop-1512', shell: 'pwa'",
        ]
          .map((options, i) => `frame('${i}', One, { ${options} })`)
          .join(', '),
      ),
    });
    const windows = declaredWindows(await readStories(join(root, 'out')), ['ui'], root).get('a--one')!;
    expect(windows.map(windowName)).toEqual([
      'iphone18Pro',
      'ipadMini',
      'ipadMini browser',
      'desktop-1512 pwa',
      'iphoneSE',
    ]);
    expect(windows.map((window) => window.safeArea?.bottom)).toEqual([undefined, undefined, 20, undefined, undefined]);
  });

  it('is an input error when it cannot be followed, never the default window', async () => {
    const root = project({
      'ui/a.canvas.ts': document("frame('t', Second, { device: 'ipadMini' })", './gone.stories'),
      'bad/a.canvas.ts': document("frame('t', Second, { device: 'phone' })", '../ui/a.stories'),
      'none/a.ts': '',
    });
    for (const [path, message] of [
      ['ui', /ui\/a\.canvas\.ts:3: Frame "t" shows Two from \.\/gone\.stories, which is not in the site/],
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

  it('names the options for a page that was not idle in time, and for nothing else', () => {
    const message = 'IdleTimeout: not idle after 6006 ms, waiting for Story a--1';
    const problems = [
      { kind: 'play function', message },
      { kind: 'console error', message: 'something else' },
    ];
    expect(judgeStory({ tags: [] }, { ...state, problems }, [])).toEqual([
      {
        kind: 'play function',
        message: `${message} (if the page is only slow, raise --idle-timeout or lower --jobs)`,
      },
      { kind: 'console error', message: 'something else' },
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
