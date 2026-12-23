import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

let project: string;
beforeEach(() => {
  project = mkdtempSync(join(tmpdir(), 'construct-authoring-cli-'));
});
afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});
function write(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) {
    const path = join(project, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}
function check(...args: string[]) {
  const command = ['--root', 'src', '--tsconfig', 'tsconfig.json', ...args];
  const run = spawnSync('bun', [resolve('construct-core/src/authoring-cli.ts'), ...command], {
    cwd: project,
    encoding: 'utf8',
  });
  return { status: run.status, output: run.stdout + run.stderr };
}
const paths = { '#storybook/*': ['./.storybook/*'], '#shared/*': ['./shared/*'] };
const base = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', paths } }),
  '.storybook/preview.ts': 'export default {};',
  'src/items.view.tsx': 'export const ItemsView = () => <p>Items</p>;',
  'src/items.stories.tsx': "import preview from '../.storybook/preview.ts';void preview;",
};

describe('imports that leave the root', () => {
  it.each(['../.storybook/preview.ts', '#storybook/preview.ts', '../.storybook/preview'])(
    'lets a story import the Storybook configuration as %s',
    (specifier) => {
      write({ ...base, 'src/items.stories.tsx': `import preview from '${specifier}';void preview;` });
      expect(check()).toMatchObject({ status: 0 });
    },
  );

  it('lets a story import it through package imports', () => {
    write({
      ...base,
      'package.json': JSON.stringify({ type: 'module', imports: { '#sb/*': './.storybook/*' } }),
      'src/items.stories.tsx': "import preview from '#sb/preview.ts';void preview;",
    });
    expect(check()).toMatchObject({ status: 0 });
  });

  it.each([
    ['../.storybook/preview.ts', 'view cannot import story: ../.storybook/preview.ts'],
    ['#storybook/preview.ts', 'view cannot import story: #storybook/preview.ts'],
    ['../shared/api.ts', 'Local code import leaves checked authoring root: ../shared/api.ts'],
    ['#shared/api.ts', 'Local code import leaves checked authoring root: #shared/api.ts'],
  ])('rejects %s from a View, however it is written', (specifier, message) => {
    write({
      ...base,
      'shared/api.ts': 'export default 1;',
      'src/items.view.tsx': `import x from '${specifier}';export const ItemsView = () => <p>{String(x)}</p>;`,
    });
    expect(check()).toMatchObject({ status: 1, output: expect.stringContaining(message) });
  });

  it('treats a linked workspace package and a declaration file as they are', () => {
    write({
      ...base,
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          module: 'ESNext',
          moduleResolution: 'Bundler',
          paths: { ...paths, 'env-types': ['./env.d.ts'] },
        },
      }),
      'env.d.ts': 'export type Env = string;',
      'packages/linked/package.json': '{"name":"linked","types":"./index.ts"}',
      'packages/linked/index.ts': 'export default 1;',
      'src/items.view.tsx':
        "import x from 'linked';import type { Env } from 'env-types';import type { Env as E } from '../env.d.ts';export const ItemsView = (p: { a: Env; b: E }) => <p>{x}{p.a}{p.b}</p>;",
    });
    mkdirSync(join(project, 'node_modules'));
    symlinkSync('../packages/linked', join(project, 'node_modules/linked'));
    expect(check()).toMatchObject({ status: 0 });
  });
});

describe('--exclude', () => {
  const generated = {
    ...base,
    'src/api/generated/client.view.tsx': "export const x = () => fetch('/');",
    'src/api/generated/schema.ts': 'export const schema = 1;',
    'src/items.connector.tsx': "import {schema} from './api/generated/schema';void schema;",
  };

  it('is named in the output with the number of files, and treats an import of them as a package', () => {
    write(generated);
    const before = check();
    expect(before.status).toBe(1);
    expect(before.output).toContain('View side-effect global: fetch');
    const after = check('--exclude', 'api/generated');
    expect(after).toMatchObject({ status: 0 });
    expect(after.output).toContain('Not checked (--exclude): api/generated, 2 source file(s).');
    expect(JSON.parse(check('--exclude', 'api/generated', '--json').output).excluded).toEqual([
      { path: 'api/generated', files: 2 },
    ]);
  });

  it('still applies the layer that an excluded file name declares', () => {
    write({
      ...generated,
      'src/api/generated/client.service.ts': 'export const Client = 1;',
      'src/items.view.tsx': "import {Client} from './api/generated/client.service';void Client;",
    });
    expect(check('--exclude', 'api/generated')).toMatchObject({
      status: 1,
      output: expect.stringContaining('view cannot import service'),
    });
  });

  it('fails when it matches nothing or is not below the root', () => {
    write(generated);
    expect(check('--exclude', 'gone')).toMatchObject({
      status: 2,
      output: expect.stringContaining('--exclude matches no source file: gone'),
    });
    for (const path of ['..', '.', '../src2']) expect(check('--exclude', path).status).toBe(2);
  });
});

describe('--unlayered', () => {
  const root = { path: 'app-shell.tsx', reason: 'Composition root: passes PlayerConnector into the shell slot.' };
  const host = { path: 'audio-host.tsx', reason: 'Engine host: owns the audio element, publishes to Playback.' };
  const files = {
    ...base,
    'src/app-shell.tsx': 'export const AppShell = () => <main />;',
    'src/audio-host.tsx': 'export const AudioHost = () => <audio />;',
  };
  const record = (...components: unknown[]) =>
    write({ 'unlayered.json': `${JSON.stringify({ version: 1, components }, null, 2)}\n` });

  it('reports the components without failing until the project keeps a record', () => {
    write(files);
    const run = check();
    expect(run.status).toBe(0);
    expect(run.output).toContain('2 component(s) without a layer suffix are not checked');
    expect(JSON.parse(check('--json').output).unlayered.unrecorded).toEqual(['app-shell.tsx', 'audio-host.tsx']);
  });

  it('passes recorded components and fails a new one, which --update cannot add', () => {
    write(files);
    record(root, host);
    expect(check('--unlayered', 'unlayered.json')).toMatchObject({
      status: 0,
      output: expect.stringContaining('2 recorded without a layer'),
    });
    write({ 'src/panel.jsx': 'export const Panel = () => null;' });
    const recorded = readFileSync(join(project, 'unlayered.json'), 'utf8');
    for (const args of [[], ['--update']]) {
      const grown = check('--unlayered', 'unlayered.json', ...args);
      expect(grown.status).toBe(1);
      expect(grown.output).toContain('Component without a layer suffix: panel.jsx');
    }
    expect(readFileSync(join(project, 'unlayered.json'), 'utf8')).toBe(recorded);
  });

  it('fails an entry whose component is gone or has a layer until it is removed', () => {
    write(files);
    record(root, host, { path: 'items.view.tsx', reason: 'Was items.tsx.' });
    const stale = check('--unlayered', 'unlayered.json');
    expect(stale.status).toBe(1);
    expect(stale.output).toContain('Recorded, but no longer an unlayered component: items.view.tsx');
    expect(check('--unlayered', 'unlayered.json', '--update').status).toBe(0);
    expect(JSON.parse(readFileSync(join(project, 'unlayered.json'), 'utf8'))).toEqual({
      version: 1,
      components: [root, host],
    });
    expect(check('--unlayered', 'unlayered.json').status).toBe(0);
  });

  it.each([
    ['no reason', { path: 'app-shell.tsx' }],
    ['a blank reason', { path: 'app-shell.tsx', reason: ' ' }],
    ['an unknown field', { ...root, layer: 'root' }],
  ])('rejects an entry with %s', (_name, entry) => {
    write(files);
    record(entry, host);
    expect(check('--unlayered', 'unlayered.json').status).toBe(2);
  });

  it('is independent of the baseline, which cannot absorb an unlayered component', () => {
    write(files);
    record(root);
    const run = check('--unlayered', 'unlayered.json', '--baseline', 'baseline.json', '--update', '--allow-growth');
    expect(run).toMatchObject({ status: 1, output: expect.stringContaining('audio-host.tsx') });
    expect(existsSync(join(project, 'baseline.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(project, 'baseline.json'), 'utf8')).diagnostics).toEqual([]);
  });
});

it('says how features compose where a direct import is rejected, without changing the baseline identity', () => {
  write({
    ...base,
    'src/a.service.ts': 'export const A = 1;',
    'src/app-runtime.ts': "import {defineAppRuntime} from '@construct/runtime';export const app = defineAppRuntime();",
    'src/a.model.ts': 'export const a = 1;',
    'src/b.model.ts': "import {a} from './a.model';void a;",
    'src/a.fixtures.ts': 'export const F = 1;',
    'src/b.fixtures.ts': "import {F} from './a.fixtures';void F;",
    'src/a.connector.tsx': 'export const A = () => null;',
    'src/b.connector.tsx': "import {A} from './a.connector';void A;",
  });
  const run = check();
  expect(run.status).toBe(1);
  const after = (message: string) => {
    const lines = run.output.split('\n');
    return lines[lines.findIndex((line) => line.includes(message)) + 1];
  };
  expect(after('model cannot import model')).toMatch(/other feature's Service.*both Models in the Connector/);
  expect(after('fixture cannot import fixture')).toMatch(/story or test with mergeFixtures/);
  expect(after('connector cannot import connector')).toMatch(/slot prop.*composition root/);
  check('--baseline', 'baseline.json', '--update', '--allow-growth');
  const { diagnostics } = JSON.parse(readFileSync(join(project, 'baseline.json'), 'utf8'));
  expect(diagnostics).toContainEqual({
    path: 'b.model.ts',
    message: 'model cannot import model: ./a.model (from b.model.ts)',
    count: 1,
  });
  expect(check('--baseline', 'baseline.json').status).toBe(0);
});

it('fails for a Service key declared twice, with a remedy, and reports a computed key', () => {
  const service = (key: string) => `import { Context } from 'effect';export const S = Context.Service<string>(${key});`;
  write({
    ...base,
    'src/a.service.ts': service("'app/NativeRelease'"),
    'src/b.service.ts': service("'app/NativeRelease'"),
    'src/c.service.ts': service('String(1)'),
  });
  const run = check();
  expect(run.status).toBe(1);
  expect(run.output).toMatch(
    /b\.service\.ts:1:\d+: Service key "app\/NativeRelease" is also declared in a\.service\.ts\n {2}.*its own key/,
  );
  rmSync(join(project, 'src/b.service.ts'));
  expect(check()).toMatchObject({
    status: 0,
    output: expect.stringContaining('Service key is computed, not compared with others: c.service.ts:1'),
  });
  expect(JSON.parse(check('--json').output)).toMatchObject({
    ok: true,
    computedServiceKeys: [{ path: 'c.service.ts', line: 1 }],
  });
});
