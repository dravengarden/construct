import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromiumPath } from '../scripts/chromium.ts';

// The adopter's view of Construct: packed tarballs installed by URL in a
// repository that shares nothing with this workspace. Third-party packages
// come from the public registry, as in the adopter's own CI.
const GZIP_BUDGET = 95 * 1024;
const scratch = mkdtempSync(join(tmpdir(), 'construct-consumer-'));
const project = join(scratch, 'web');
const tarballs = join(scratch, 'packages');
let server: Server;

function run(command: string, args: readonly string[], cwd = project) {
  return new Promise<{ status: number; output: string }>((done, fail) => {
    // Package-manager and Vitest variables (NODE_ENV=test) would leak this
    // workspace's settings into the consumer's install and production build.
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(?:npm_|VITE|NODE_(?:PATH|ENV)$)/.test(key)),
    );
    execFile(command, args, { cwd, env, encoding: 'utf8', maxBuffer: 1 << 26 }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') fail(error);
      else done({ status: Number(error?.code ?? 0), output: stdout + stderr });
    });
  });
}
async function succeed(command: string, args: readonly string[], cwd?: string) {
  const result = await run(command, args, cwd);
  expect(result.output.slice(-8000) || 'ok', `${command} ${args.join(' ')}`).toSatisfy(() => result.status === 0);
  return result.output;
}
const checker = (...args: string[]) =>
  run('node_modules/.bin/construct-authoring', ['--root', '.', '--tsconfig', 'tsconfig.json', ...args]);

const buildStorybook = (output: string) =>
  succeed('node_modules/.bin/storybook', ['build', '--quiet', '--config-dir', '.storybook', '--output-dir', output]);
// Records the directory that the checker gives the browser, then becomes it.
const stories = async (directory: string, ...args: string[]) => {
  const record = join(scratch, 'browser-root');
  const browser = join(scratch, 'browser.sh');
  rmSync(record, { force: true });
  writeFileSync(browser, `#!/bin/sh\nprintf %s "$TMPDIR" > '${record}'\nexec '${chromiumPath()}' "$@"\n`, {
    mode: 0o755,
  });
  const command = ['--storybook', directory, '--chromium', browser, ...args];
  const result = await run('node_modules/.bin/construct-stories', command);
  const root = existsSync(record) ? readFileSync(record, 'utf8') : undefined;
  return { ...result, left: root !== undefined && existsSync(root) };
};

beforeAll(async () => {
  await succeed('bun', [resolve('scripts/pack.ts'), tarballs], resolve('.'));
  const sums = readFileSync(join(tarballs, 'SHA256SUMS'), 'utf8').trim().split('\n');
  server = createServer((req, res) => {
    const path = join(tarballs, basename(req.url ?? ''));
    if (!existsSync(path)) res.writeHead(404).end();
    else res.writeHead(200, { 'content-type': 'application/gzip' }).end(readFileSync(path));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  // Bun caches a tarball by its URL; name the bytes so a reused port is safe.
  const url = (name: string) => {
    const [sha, file] = sums
      .map((line) => line.split('  '))
      .find(([, file]) => file?.startsWith(`construct-${name}-`))!;
    return `http://127.0.0.1:${port}/${sha}/${file}`;
  };
  cpSync('tests/consumer', project, { recursive: true });
  const { devDependencies: pinned } = JSON.parse(readFileSync('package.json', 'utf8')) as {
    devDependencies: Record<string, string>;
  };
  const pick = (names: readonly string[]) => Object.fromEntries(names.map((name) => [name, pinned[name]]));
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({
      name: 'consumer',
      private: true,
      type: 'module',
      dependencies: {
        '@construct/runtime': url('runtime'),
        ...pick(['@effect/atom-react', 'effect', 'react', 'react-dom']),
      },
      devDependencies: {
        '@construct/core': url('core'),
        '@construct/device-catalogue': url('device-catalogue'),
        '@construct/react': url('react'),
        ...pick([
          '@storybook/react',
          '@storybook/react-vite',
          '@types/react',
          '@types/react-dom',
          'storybook',
          'typescript',
          'vite',
        ]),
      },
    }),
  );
  const registry = '--registry=https://registry.npmjs.org';
  await succeed('bun', ['install', registry]);
  rmSync(join(project, 'node_modules'), { recursive: true });
  await succeed('bun', ['install', '--frozen-lockfile', registry]);
}, 300_000);
afterAll(() => {
  server?.close();
  rmSync(scratch, { recursive: true, force: true });
});

describe('external adopter', () => {
  it('installs one copy of every identity-bearing package from the tarballs', async () => {
    const copies = (name: string) =>
      readdirSync(join(project, 'node_modules'), { recursive: true, encoding: 'utf8' }).filter(
        (path) => path === `${name}/package.json` || path.endsWith(`/node_modules/${name}/package.json`),
      );
    for (const name of [
      '@construct/runtime',
      '@construct/core',
      '@construct/device-catalogue',
      'effect',
      'react',
      'storybook',
    ])
      expect(copies(name), name).toEqual([`${name}/package.json`]);
    await succeed('node', ['identity.mjs']);
  }, 60_000);

  it('typechecks production modules, Fixtures, Scenes and Canvases under strict adopter options', async () => {
    await succeed('node_modules/.bin/tsc', ['--noEmit', '-p', 'tsconfig.json']);
    await succeed('bun', ['stories/items.test.ts']);
  }, 120_000);

  it('ships only the runtime in a production bundle within its size budget', async () => {
    await succeed('node_modules/.bin/vite', ['build', '--logLevel', 'warn']);
    const modules = JSON.parse(readFileSync(join(project, 'modules.json'), 'utf8')) as string[];
    expect(modules.some((id) => id.includes('/@construct/runtime/dist/react.js'))).toBe(true);
    expect(
      modules.filter((id) =>
        /storybook|\/zod\/|fake-timers|\/typescript\/|@construct\/(?:core|react|device-catalogue)\//.test(id),
      ),
    ).toEqual([]);
    const assets = join(project, 'dist/assets');
    const scripts = readdirSync(assets).filter((name) => name.endsWith('.js'));
    const code = Buffer.concat(scripts.map((name) => readFileSync(join(assets, name))));
    const gzip = gzipSync(code, { level: 9 }).length;
    process.stdout.write(`Consumer production bundle, React external: ${code.length} B raw, ${gzip} B gzip\n`);
    expect(code.length).toBeGreaterThan(50_000);
    expect(gzip).toBeLessThan(GZIP_BUDGET);
  }, 120_000);

  it('runs the installed checker as a ratchet that ignores line shifts', async () => {
    const baseline = ['--baseline', 'authoring-baseline.json'];
    const file = join(project, 'authoring-baseline.json');
    const legacy = join(project, 'src/legacy.view.tsx');
    const bad = "import { Items } from './items.service.ts';\nexport const Legacy = () => <p>{Items.key}</p>;\n";

    expect(await checker()).toMatchObject({ status: 0, output: expect.stringContaining('pass') });
    expect((await checker(...baseline)).status).toBe(2);
    writeFileSync(legacy, bad);
    expect(await checker()).toMatchObject({
      status: 1,
      output: expect.stringContaining('src/legacy.view.tsx:1:1: view cannot import service'),
    });
    expect((await checker(...baseline, '--update')).status).toBe(2);
    expect((await checker(...baseline, '--update', '--allow-growth')).status).toBe(0);
    const recorded = readFileSync(file, 'utf8');
    expect(JSON.parse(recorded)).toMatchObject({
      version: 1,
      diagnostics: [{ path: 'src/legacy.view.tsx', count: 1 }],
    });

    writeFileSync(legacy, `// moved\n\n\n${bad}`);
    expect((await checker(...baseline)).status).toBe(0);

    // A second occurrence of a known diagnostic is new, and plain --update
    // must not absorb it.
    writeFileSync(legacy, `${bad}import type {} from './items.service.ts';\n`);
    for (const args of [baseline, [...baseline, '--update']]) {
      const grown = await checker(...args);
      expect(grown.status).toBe(1);
      expect(grown.output).toContain('New (1; 1 more in the baseline): src/legacy.view.tsx');
    }
    expect(readFileSync(file, 'utf8')).toBe(recorded);

    rmSync(legacy);
    const fixed = await checker(...baseline);
    expect(fixed.status).toBe(1);
    expect(fixed.output).toContain('Shrink the baseline');
    const json = await checker(...baseline, '--json');
    expect(JSON.parse(json.output)).toMatchObject({ ok: false, added: [], removed: [{ count: 1 }] });
    expect((await checker(...baseline, '--update')).status).toBe(0);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, diagnostics: [] });
    expect((await checker(...baseline)).status).toBe(0);
  }, 60_000);

  it('rejects a merge that declares one Service key in two files', async () => {
    const file = join(project, 'src/catalogue.service.ts');
    const { key } = /\('(?<key>consumer\/[^']+)'/.exec(readFileSync(join(project, 'src/items.service.ts'), 'utf8'))!
      .groups!;
    writeFileSync(
      file,
      `import { Context } from 'effect';
export class Items extends Context.Service<Items, { readonly url: string }>()('${key}') {}
`,
    );
    try {
      expect(await checker()).toMatchObject({
        status: 1,
        output: expect.stringContaining(
          `src/items.service.ts:7:5: Service key "${key}" is also declared in src/catalogue.service.ts`,
        ),
      });
    } finally {
      rmSync(file);
    }
    expect((await checker()).status).toBe(0);
  });

  it('renders every story of its built Storybook without a declared exception', async () => {
    await buildStorybook('storybook-static');
    const passed = await stories('storybook-static', '--settle', '0.5', '--canvas', 'stories');
    expect(passed).toMatchObject({ status: 0, left: false });
    expect(passed.output).toContain('12 of 12 stories passed');
    // Every device and setting that a Canvas Frame declares, once; the rest as before.
    const line = /^Rendered on: (.*)$/m.exec(passed.output)?.[1]?.split(', ').sort();
    expect(line).toEqual(
      [
        ...['default window (6)', 'desktop-1512 (2)', 'ipadPro11 (2)', 'ipadPro11 native (1)', 'iphone18Pro (6)'],
        ...['iphone18Pro dark (1)', 'iphone18Pro landscape dark text-1.5 reduced-motion (1)', 'iphone18Pro pwa (1)'],
      ].sort(),
    );
    // The control is absent on the wide one, and that is reported.
    expect(passed.output).toContain('Shows nothing here, but on another device: toolbar--everywhere on desktop-1512\n');
    // A loading state is judged as it is shown, and that is reported.
    expect(passed.output).toContain('Still pending when judged: items--pending: ');
    // An endless focus animation after a click is accepted, and that is reported.
    for (const id of ['ripple--after-script', 'ripple--after-play'])
      expect(passed.output).toContain(`Endless animation, not waited for: ${id}: focus-ripple`);
    expect(await stories('storybook-static', '--story', 'items--absent')).toMatchObject({
      status: 2,
      output: expect.stringContaining('Unknown story: items--absent'),
    });
    // Without the declaration the check sees the wide layout only.
    const wide = await stories('storybook-static', '--story', 'toolbar--compact');
    expect(wide).toMatchObject({ status: 1, output: expect.stringContaining('renders nothing: ') });
    const one = await stories(
      ...(['storybook-static', '--story', 'toolbar--compact', '--json'] as const),
      ...['--canvas', 'stories/toolbar.canvas.ts'],
    );
    expect(JSON.parse(one.output)).toMatchObject({
      ok: true,
      total: 12,
      results: [
        { id: 'toolbar--compact', device: 'iphone18Pro', status: 'pass', showsNothing: false },
        { id: 'toolbar--compact', device: 'iphone18Pro', settings: { theme: 'dark' }, status: 'pass' },
      ],
    });
    expect(await stories('storybook-static', '--canvas', 'src')).toMatchObject({
      status: 2,
      output: expect.stringContaining('No Canvas document (*.canvas.ts): src'),
    });
    expect(await stories('src')).toMatchObject({ status: 2, output: expect.stringContaining('Not a built Storybook') });
  }, 120_000);

  it('writes the same pictures in every run', async () => {
    const run = async (name: string) => {
      const directory = join(scratch, name);
      const result = await stories(
        'storybook-static',
        '--settle',
        '0.5',
        '--canvas',
        'stories',
        '--pictures',
        directory,
      );
      expect(result.output.slice(-4000)).toContain('Pictures: 20 of 20 written to ');
      expect(result.output).not.toContain('Picture still changing');
      expect(result).toMatchObject({ status: 0, left: false });
      return Object.fromEntries(
        readdirSync(directory).map((file) => [file, readFileSync(join(directory, file)).toString('base64')]),
      );
    };
    const first = await run('pictures-1');
    const second = await run('pictures-2');
    expect(Object.keys(first)).toContain('settings--device@iphone18Pro@landscape@dark@text-1.5@reduced-motion.png');
    // With endless animations, a focused field and a page in a frame.
    expect(Object.keys(first).filter((file) => first[file] !== second[file])).toEqual([]);
    const size = (file: string) => {
      const png = Buffer.from(first[file]!, 'base64');
      return [png.readUInt32BE(16), png.readUInt32BE(20)];
    };
    expect(size('settings--device@iphone18Pro.png')).toEqual([402 * 3, 728 * 3]);
    expect(size('ripple--after-play@default.png')).toEqual([1280, 800]);
  }, 120_000);

  it('names the story and the Service after a merge that broke a composition, and every other failure', async () => {
    // Each branch was green: one added the Player feature with its stories, the
    // other a screen around Items. Together the screen reads Player, which the
    // Items Fixture does not provide.
    const files: Record<string, string> = {
      'src/player.service.ts': `import { Context } from 'effect';
export class Player extends Context.Service<Player, { readonly title: string }>()('consumer/Player') {}
`,
      'src/player.model.ts': `import { tracked } from '@construct/runtime';
import { AppRuntime } from './app-runtime.ts';
import { Player } from './player.service.ts';
export const player = AppRuntime.atom(tracked('read player', Player));
`,
      'src/player.connector.tsx': `import { useConstructResult } from '@construct/runtime/react';
import { useAtomValue } from '@effect/atom-react';
import { AsyncResult } from 'effect/reactivity';
import { player } from './player.model.ts';
export function PlayerConnector() {
  const result = useConstructResult(player);
  return <p>{AsyncResult.isSuccess(result) ? result.value.title : 'No track'}</p>;
}
// Shows the failure as an ordinary state, so nothing throws or logs.
export function QuietPlayerConnector() {
  const result = useAtomValue(player);
  return <p>{AsyncResult.isSuccess(result) ? result.value.title : 'No track'}</p>;
}
`,
      'stories/broken.stories.tsx': `import { scene, scriptPlay, step } from '@construct/core';
import { useEffect } from 'react';
import preview from '../.storybook/preview.ts';
import { ItemsConnector } from '../src/items.connector.tsx';
import { PlayerConnector, QuietPlayerConnector } from '../src/player.connector.tsx';
import { Seeded } from './items.fixtures.ts';
const meta = preview.meta({ title: 'Broken', component: ItemsConnector });
export default meta;
const seeded = scene({ fixtureName: 'seeded', fixtures: Seeded });
export const Merged = meta.story({ ...seeded, render: () => <><ItemsConnector /><PlayerConnector /></> });
export const Quiet = meta.story({ ...seeded, render: () => <><ItemsConnector /><QuietPlayerConnector /></> });
function Throws(): never { throw new Error('render exploded'); }
export const Render = meta.story({ render: () => <Throws /> });
function Logs() { useEffect(() => console.error('bad prop %s', 'size'), []); return <p>Logs</p>; }
export const Console = meta.story({ render: () => <Logs /> });
function Late() { useEffect(() => { setTimeout(() => { throw new Error('late failure'); }, 100); }, []); return <p>Late</p>; }
export const Uncaught = meta.story({ render: () => <Late /> });
function Rejects() { useEffect(() => { void Promise.reject(new Error('nobody waits')); }, []); return <p>Rejects</p>; }
export const Rejected = meta.story({ render: () => <Rejects /> });
export const Play = meta.story({ render: () => <p>Play</p>, play: async () => { throw new Error('no such button'); } });
export const Nothing = meta.story({ render: () => <div style={{ padding: 8 }} /> });
export const Backdrop = meta.story({ render: () => <div style={{ position: 'fixed', inset: 0, background: 'navy' }} /> });
export const Box = meta.story({ render: () => <div style={{ height: 8, width: 90, background: 'navy' }} /> });
export const Declared = meta.story({ render: () => null, tags: ['renders-nothing'] });
export const Stale = meta.story({ render: () => <p>Content</p>, tags: ['renders-nothing'] });
export const Hangs = meta.story({ loaders: [() => new Promise<never>(() => {})], render: () => <p>Hangs</p> });
function Animates() {
  useEffect(() => { document.getElementById('box')?.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 500, iterations: Infinity }); }, []);
  return <p id="box">Animates</p>;
}
export const ScriptAnimation = meta.story({ ...seeded, render: () => <Animates />, play: scriptPlay(step('Look', async () => {})) });
export const Spins = meta.story({ render: () => { for (;;); } });
`,
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(project, name), text);
    try {
      await buildStorybook('storybook-broken');
      const result = await stories('storybook-broken', '--json', '--timeout', '15', '--settle', '1');
      expect(result).toMatchObject({ status: 1, left: false });
      const report = JSON.parse(result.output) as {
        ok: boolean;
        results: { id: string; status: string; problems: { kind: string; message: string }[] }[];
      };
      const problems = Object.fromEntries(
        report.results.map(({ id, problems }) => [id, problems.map((p) => `${p.kind}: ${p.message}`)]),
      );
      const missing = ['missing Service: consumer/Player, read by "read player"'];
      expect(problems).toEqual({
        'items--default': [],
        'items--pending': [],
        'items--empty': [],
        'settings--device': [expect.stringMatching(/^play function: Unexpected settings, 1280x800/)],
        'sheet--open': [],
        'toolbar--compact': [expect.stringMatching(/^renders nothing: /)],
        'toolbar--device': [],
        'toolbar--everywhere': [expect.stringMatching(/^renders nothing: /)],
        'sheet--closed': [],
        'sheet--nested': [],
        'ripple--after-script': [],
        'ripple--after-play': [],
        'broken--script-animation': expect.arrayContaining([
          expect.stringMatching(/^play function: .*waiting for animation without an end: script/),
        ]),
        'broken--merged': missing,
        'broken--quiet': missing,
        'broken--render': ['render error: render exploded'],
        'broken--console': ['console error: bad prop size'],
        'broken--uncaught': ['uncaught error: late failure'],
        'broken--rejected': ['uncaught error: nobody waits'],
        'broken--play': ['play function: no such button'],
        'broken--nothing': [expect.stringMatching(/^renders nothing: .*'renders-nothing'/)],
        'broken--backdrop': [expect.stringMatching(/^renders nothing: /)],
        'broken--box': [],
        'broken--declared': [],
        'broken--stale': [expect.stringMatching(/^stale tag: /)],
        // The document clock reports the stuck loader first.
        'broken--hangs': [
          expect.stringMatching(/^console error: IdleTimeout: .*waiting for native Storybook broken--hangs/),
          expect.stringMatching(/^timeout: .*phase: loading/),
        ],
        'broken--spins': [expect.stringMatching(/^timeout: the page does not respond/)],
      });
      const text = await stories('storybook-broken', '--story', 'broken--merged');
      expect(text.output).toContain(`FAIL broken--merged (Broken / Merged)\n  ${missing[0]}\n`);
      // The total limit holds however many stories are left.
      const bounded = await stories(
        ...(['storybook-broken', '--jobs', '1', '--total-timeout', '3'] as const),
        ...['--story', 'broken--hangs', '--story', 'broken--spins', '--json'],
      );
      expect(bounded).toMatchObject({ status: 1, left: false });
      expect(JSON.parse(bounded.output).results.map((r: { status: string }) => r.status)).toEqual(['fail', 'not-run']);
    } finally {
      for (const name of Object.keys(files)) rmSync(join(project, name));
    }
  }, 180_000);

  it('checks a board of many pages with the default jobs when it is given the time, and never an endless page', async () => {
    // Same-origin pages share one thread. The work of each is a fixed time, so
    // that a board takes more than the default limit on any machine.
    const file = join(project, 'stories/board.stories.tsx');
    writeFileSync(
      file,
      `import { emptyFixture, scene, scriptPlay, step } from '@construct/core';
import { useEffect } from 'react';
import preview from '../.storybook/preview.ts';
import { Sheet } from '../src/sheet.frame.tsx';
const meta = preview.meta({ title: 'Board', component: Sheet });
export default meta;
const none = scene({ fixtureName: 'none', fixtures: emptyFixture() });
let worked = false;
function work() {
  for (const end = performance.now() + 180; !worked && performance.now() < end; );
  worked = true;
}
export const Page = meta.story({ ...none, render: () => { work(); return <p>Page ready</p>; } });
const pages = Array.from({ length: 40 }, (_, i) => i);
const Pages = () => <>{pages.map((i) => <iframe key={i} title={String(i)} src="./iframe.html?id=board--page&viewMode=story" />)}</>;
const ready = () => [...document.querySelectorAll('iframe')].filter((f) => f.contentDocument?.body?.textContent?.includes('Page ready')).length;
const play = scriptPlay(step('Every page', async () => { while (ready() < pages.length) await new Promise((r) => setTimeout(r, 50)); }));
export const One = meta.story({ ...none, render: Pages, play });
export const Two = meta.story({ ...none, render: Pages, play });
export const Three = meta.story({ ...none, render: Pages, play });
function Endless() {
  useEffect(() => { document.getElementById('box')?.animate([{ opacity: 0.5 }, { opacity: 1 }], { duration: 500, iterations: Infinity }); }, []);
  return <p id="box">Endless</p>;
}
export const Never = meta.story({ ...none, render: () => <Endless />, play: scriptPlay(step('Look', async () => {})) });
`,
    );
    const select = (...names: string[]) => names.flatMap((name) => ['--story', `board--${name}`]);
    const boards = select('one', 'two', 'three');
    const hint = '(if the page is only slow, raise --idle-timeout or lower --jobs)';
    try {
      await buildStorybook('storybook-board');
      const short = await stories('storybook-board', ...boards, '--timeout', '60');
      expect(short).toMatchObject({ status: 1, left: false });
      expect(short.output).toMatch(/IdleTimeout: not idle after \d+ ms, waiting for /);
      expect(short.output).toContain(hint);

      const enough = await stories('storybook-board', ...boards, '--timeout', '60', '--idle-timeout', '50');
      expect(enough).toMatchObject({ status: 0, left: false });
      expect(enough.output).toContain('3 of 3 stories (selected from 17) passed');

      const started = performance.now();
      const never = await stories('storybook-board', ...select('never'), '--idle-timeout', '8');
      expect(never).toMatchObject({ status: 1, left: false });
      expect(performance.now() - started).toBeLessThan(30_000);
      const [, elapsed] =
        /not idle after (\d+) ms, waiting for animation without an end: script/.exec(never.output) ?? [];
      expect(Number(elapsed)).toBeGreaterThanOrEqual(8000);
      expect(never.output).toContain(hint);

      for (const [value, message] of [
        ['0', '--idle-timeout requires a positive number: 0'],
        ['-1', '--idle-timeout'],
        ['soon', '--idle-timeout requires a positive number: soon'],
        ['', '--idle-timeout requires a positive number: '],
        ['Infinity', '--idle-timeout requires a positive number: Infinity'],
        ['30', '--idle-timeout must be less than --timeout (30): 30'],
      ] as const)
        expect(await stories('storybook-board', `--idle-timeout=${value}`), value).toMatchObject({
          status: 2,
          output: expect.stringContaining(message),
        });
    } finally {
      rmSync(file);
    }
  }, 240_000);

  it('ships the Biome guidance the adopter can run by path', async () => {
    const config = 'node_modules/@construct/core/biome.authoring.json';
    const lint = () => run(resolve('../node_modules/.bin/biome'), ['lint', '--config-path', config, 'src']);
    expect(await lint()).toMatchObject({ status: 0 });
    mkdirSync(join(project, 'src/lint'));
    writeFileSync(
      join(project, 'src/lint/bad.view.tsx'),
      "import { tracked } from '@construct/runtime';\nexport const Bad = () => <p>{String(tracked)}</p>;\n",
    );
    const rejected = await lint();
    expect(rejected.status).not.toBe(0);
    expect(rejected.output).toContain('noRestrictedImports');
  }, 60_000);
});
