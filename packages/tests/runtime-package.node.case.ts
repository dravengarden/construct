import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import * as core from '@construct/core';
import { checkAuthoring } from '@construct/core/authoring';
import { indexPreviewAnnotations, indexStoryAnnotations } from '@construct/core/indexer';
import * as react from '@construct/react';
import * as runtime from '@construct/runtime';
import * as runtimeReact from '@construct/runtime/react';
import { expect, it } from 'vitest';

function messages(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'construct-runtime-rules-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    return checkAuthoring({ root }).map((d) => `${d.path} ${d.message}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const production = {
  'task.service.ts': 'export const Tasks={};',
  'app-runtime.ts': "import {defineAppRuntime} from '@construct/runtime';export const AppRuntime=defineAppRuntime();",
  'task.model.ts':
    "import {AppRuntime} from './app-runtime';import {tracked,trackedStream} from '@construct/runtime';import {Tasks} from './task.service';export const atom=AppRuntime.atom(tracked('read',Tasks));export const live=AppRuntime.atom(trackedStream('watch',Tasks));export const save=AppRuntime.fn(()=>tracked('save',Tasks));",
  'task.view.tsx': 'export const View=({title}:{title:string})=> <p>{title}</p>;',
  'task.connector.tsx':
    "import {useConstructResult} from '@construct/runtime/react';import {atom} from './task.model';import {View} from './task.view';export const Screen=()=> <View title={String(useConstructResult(atom))}/>;",
};

it('core and react re-export the one runtime instance', () => {
  const exported = Object.entries(runtime);
  expect(exported.map(([name]) => name)).toEqual(
    expect.arrayContaining(['defineAppRuntime', 'tracked', 'trackedStream', 'persistent', 'MissingService']),
  );
  for (const [name, value] of exported) expect(Reflect.get(core, name), name).toBe(value);
  expect(react.useConstructResult).toBe(runtimeReact.useConstructResult);
  expect(react.useScrollSurface).toBe(runtimeReact.useScrollSurface);
  const atom = {} as Parameters<typeof runtime.persistent>[0];
  runtime.persistent(atom);
  expect(core.isPersistent(atom)).toBe(true);
});

it('accepts a production graph authored only against @construct/runtime', () => {
  expect(messages(production)).toEqual([]);
});

it.each([
  [
    'a Model binding its own runtime',
    { 'bad.model.ts': "import {defineAppRuntime as d} from '@construct/runtime';export const own=d();" },
    ['bad.model.ts Model cannot bind its own AppRuntime', 'Define AppRuntime only in the app-runtime module'],
  ],
  [
    'a namespace alias of the runtime package',
    { 'bad.model.ts': "import * as r from '@construct/runtime';const d=r.defineAppRuntime;export const own=d();" },
    ['bad.model.ts Model cannot bind its own AppRuntime'],
  ],
  [
    'untracked Model atoms and functions, including a lookalike tracked()',
    {
      'bad.model.ts':
        "import {AppRuntime} from './app-runtime';import {tracked} from 'elsewhere';import {Tasks} from './task.service';export const a=AppRuntime.atom(tracked('x',Tasks));export const f=AppRuntime.fn(()=>tracked('x',Tasks));",
    },
    ['Effectful Model atoms must use the tracked boundary', 'Effectful Model functions must use the tracked boundary'],
  ],
  [
    'a second app-runtime module',
    {
      'other/app-runtime.ts':
        "import {defineAppRuntime} from '@construct/runtime';export const Second=defineAppRuntime();",
    },
    ['Expected exactly one root AppRuntime, found 2'],
  ],
  [
    'a View importing the runtime',
    {
      'bad.view.tsx': "import {tracked} from '@construct/runtime';export const V=()=> <p>{String(tracked)}</p>;",
      'hook.view.tsx':
        "import {useConstructResult} from '@construct/runtime/react';export const H=()=> <p>{String(useConstructResult)}</p>;",
    },
    [
      'bad.view.tsx View cannot import runtime/data/state library: @construct/runtime',
      'hook.view.tsx View cannot import runtime/data/state library: @construct/runtime/react',
    ],
  ],
  [
    'framework bindings below the Connector',
    {
      'bad.service.ts': "import {useConstructResult} from '@construct/runtime/react';void useConstructResult;",
      'bad.model.ts': "import {useConstructResult} from '@construct/runtime/react';void useConstructResult;",
    },
    [
      'service cannot import UI framework/binding: @construct/runtime/react',
      'model cannot import UI framework/binding: @construct/runtime/react',
    ],
  ],
  [
    'scene() from the runtime package, which does not own it',
    {
      'bad.stories.tsx':
        "import {scene} from '@construct/runtime';import {Screen} from './task.connector';const meta=preview.meta({component:Screen});export default meta;export const S=meta.story({tags:['scene'],...scene({})});",
    },
    ['Scene tag requires the typed scene() helper'],
  ],
] as const)('rejects %s', (_name, files, expected) => {
  const text = messages({ ...production, ...files } as Record<string, string>).join('\n');
  for (const message of expected) expect(text).toContain(message);
});

it('indexes stories beside runtime imports, and only core supplies annotation helpers', () => {
  const imports = "import {tracked} from '@construct/runtime';import {scene} from '@construct/core';";
  const story = (source: string) =>
    `import preview from './preview';${source}const meta=preview.meta({});export default meta;export const A=meta.story({...scene({fixtureName:'a',fixtures:X})});`;
  expect(indexStoryAnnotations('a.stories.ts', story(imports), {})).toEqual({ A: { fixtureName: 'a' } });
  expect(() => indexStoryAnnotations('a.stories.ts', story("import {scene} from '@construct/runtime';"), {})).toThrow(
    /Only recognized Fixture\/Scene helper spreads/,
  );
  const preview = (module: string) =>
    `import {definePreview} from '@construct/react/story';import {persistent} from '@construct/runtime';import {fixtureAnnotation} from '${module}';export default definePreview({...fixtureAnnotation({fixtureName:'p',fixtures:X})}).type<{}>();`;
  expect(indexPreviewAnnotations('preview.ts', preview('@construct/core'))).toEqual({ fixtureName: 'p' });
  expect(() => indexPreviewAnnotations('preview.ts', preview('@construct/runtime'))).toThrow(
    /Only recognized Fixture\/Scene helper spreads/,
  );
});

it('ignores bundler data imports and the directory above the checked root', () => {
  const root = mkdtempSync(join(tmpdir(), 'construct-data-'));
  try {
    const app = join(root, 'tests/drafts/app');
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'data.json'), '{"a":1}');
    writeFileSync(join(app, 'worker.ts'), 'export {};');
    writeFileSync(join(app, 'tsconfig.json'), '{"compilerOptions":{"resolveJsonModule":true}}');
    writeFileSync(
      join(app, 'a.view.tsx'),
      "import './a.scss';import data from './data.json';import icon from './icon.webp?url';import W from './worker.ts?worker';export const V=()=> <img alt={String(data)} src={icon+W}/>;",
    );
    writeFileSync(join(app, 'b.view.tsx'), "import {useReducer} from 'react';export const V=()=>useReducer(()=>0,0);");
    expect(checkAuthoring({ root: app, tsconfig: join(app, 'tsconfig.json') }).map((d) => d.message)).toEqual([
      'View cannot use framework state/effect hook: useReducer',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([
  ['probe.view.tsx', '@construct/runtime'],
  ['probe.view.tsx', '@construct/runtime/react'],
  ['probe.view.tsx', '@construct/core'],
  ['probe.frame.tsx', '@effect/atom-react'],
  ['probe.frame.tsx', '@construct/runtime/react'],
  ['probe.model.ts', '@construct/runtime/react'],
])('Biome guidance rejects %s importing %s', (name, module) => {
  const root = mkdtempSync(join(tmpdir(), 'construct-biome-'));
  const lint = (specifier: string) => {
    writeFileSync(join(root, name), `import {x} from '${specifier}';\nexport const y = x;\n`);
    const run = spawnSync(
      resolve('../node_modules/.bin/biome'),
      ['lint', '--config-path', resolve('biome.authoring.json'), join(root, name)],
      { encoding: 'utf8' },
    );
    return { status: run.status, output: run.stdout + run.stderr };
  };
  try {
    const rejected = lint(module);
    expect(rejected.status).not.toBe(0);
    expect(rejected.output).toContain('noRestrictedImports');
    if (name.endsWith('.model.ts')) expect(lint('@construct/runtime').status).toBe(0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
