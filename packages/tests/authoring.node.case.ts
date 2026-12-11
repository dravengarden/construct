import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { checkAuthoring } from '@construct/core/authoring';
import { expect, it } from 'vitest';

function project<T>(
  files: Record<string, string>,
  run: (root: string, diagnostics: ReturnType<typeof checkAuthoring>) => T,
): T {
  const root = mkdtempSync(join(tmpdir(), 'construct-authoring-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    const config = join(root, 'tsconfig.json');
    writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@app/*': ['./*'] }, module: 'ESNext', moduleResolution: 'Bundler' },
      }),
    );
    return run(root, checkAuthoring({ root, tsconfig: config }));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const valid = {
  'task.domain.ts': 'export type Task={title:string};',
  'types.ts': "export type {Task} from './task.domain';",
  'task.service.ts': "import type {Task} from './task.domain';export const Tasks={};export type Service=Task;",
  'app-runtime.ts':
    "import {defineAppRuntime} from '@construct/core';import type {Service} from './task.service';export const AppRuntime=defineAppRuntime<Service>();",
  'task.model.ts':
    "import {AppRuntime} from '@app/app-runtime';import {tracked} from '@construct/core';import {Tasks} from './task.service';export const atom=AppRuntime.atom(tracked('read',Tasks));",
  'task.view.tsx':
    "import type {Task} from '@app/types';import {useState as useLocal,useRef,useId,useEffect} from 'react';export function View({title}:Task){const [open,setOpen]=useLocal(false);const ref=useRef(null);useEffect(()=>{const observer=new ResizeObserver(()=>{});return ()=>observer.disconnect();},[]);return <button id={useId()} ref={ref} onClick={()=>setOpen(!open)}>{title}</button>;}",
  'task.connector.tsx':
    "import {atom} from './task.model';import {View} from './task.view';export function Connector(){return <View title={String(atom)}/>;}",
  'connector-barrel.ts': "export {Connector as Screen} from './task.connector';",
  'task.fixtures.ts':
    "import {effectFixture} from '@construct/core';import {Effect} from 'effect';import {Tasks} from './task.service';export const Mock=effectFixture(Tasks,Effect.succeed({}));",
  'task.live.ts':
    "import {Layer} from 'effect';import {Tasks} from './task.service';export const Live=Layer.succeed(Tasks,{});",
  'app-entry.ts': "import {Live} from './task.live';void Live;",
  'task.stories.tsx':
    "import {scene} from '@construct/core';import {Screen} from './connector-barrel';import {Mock} from './task.fixtures';const meta=preview.meta({component:Screen});export default meta;export const State=meta.story({...scene({fixtureName:'mock',fixtures:Mock}),render:()=> <Screen/>});",
  'future.view.vue':
    "<template><div/></template><script setup lang='ts'>import type {Task} from '@app/types';const value = {} as Task;</script>",
  'future.view.svelte':
    "<script lang='ts'>import type {Task} from './task.domain';let value={} as Task;</script><p>{value.title}</p>",
};

it('accepts the authoring DAG, aliases/type reexports, local UI state/observers and future Vue/Svelte script blocks', () => {
  project(valid, (_root, diagnostics) => expect(diagnostics).toEqual([]));
});

it('rejects direct and disguised upper-layer imports, type/runtime escapes, UI data state/effects and API globals', () => {
  project(
    {
      ...valid,
      'model-barrel.ts': "export {atom} from './task.model';",
      'api.ts': "export const request=()=>globalThis['fetch']('/data');",
      'bad.view.tsx':
        "import {atom} from '@app/model-barrel';import {Task} from './task.domain';import {request} from './api';import * as React from 'react';const state=React.useState;const [items,setItems]=state([]);const reducer=React.useReducer;reducer(()=>{},{});React.useEffect(()=>{request();},[]);export const V=()=> <div>{String(atom)}</div>;",
      'bad.domain.ts': "import React from 'react';import {atom} from './task.model';",
      'bad.view.vue': "<script setup lang='ts'>import {atom} from '@app/model-barrel';</script><template/>",
      'bad.view.svelte': "<script lang='ts'>const path='./task.model';void import(path);</script>",
    },
    (_root, diagnostics) => {
      const text = diagnostics.map((d) => `${d.path}:${d.line} ${d.message}`).join('\n');
      expect(text).toContain('view cannot import model');
      expect(text).toContain('view cannot import domain values');
      expect(text).toContain('View side-effect global: fetch');
      expect(text).toContain('View useState must be named ephemeral');
      expect(text).toContain('View cannot use framework state/effect hook: useReducer');
      expect(text).toContain('View effects are limited to local DOM observers');
      expect(text).toContain('domain cannot import UI framework');
      expect(text).toContain('domain cannot import model');
      expect(text).toMatch(/bad\.view\.svelte:1 Dynamic import/);
      expect(text).toContain('bad.view.vue');
      expect(diagnostics.every((d) => d.line >= 1 && d.column >= 1)).toBe(true);
    },
  );
});

it('rejects hidden/raw Fixture construction, additional Model runtimes, untracked effects and illegal live/fixture/draft imports', () => {
  project(
    {
      ...valid,
      'hidden.ts':
        "import {Layer as L} from 'effect';import {Effect as Fx} from 'effect';export const hidden=L.provide(L.succeed({},{}),L.empty);export const acquire=()=>Fx.runSync(Fx.void);",
      'bad.fixtures.ts':
        "import {hidden,acquire} from './hidden';import {effectFixture} from '@construct/core';export const Bad=effectFixture({},acquire());",
      'runtime-barrel.ts': "export {AppRuntime as ModelRuntime} from './app-runtime';",
      'bad.model.ts':
        "import {Atom as A} from 'effect/reactivity';import {Effect as Fx,Layer as L} from 'effect';import {defineAppRuntime} from '@construct/core';import {ModelRuntime} from '@app/runtime-barrel';import {Live} from './task.live';const r=defineAppRuntime();const other=A.runtime(L.empty);export const a=ModelRuntime.atom(Fx.sleep(1));export const b=A.make(Fx.succeed(1));",
      'drafts/choice/alternative.variant.tsx': 'export const x=1;',
      'production.ts': "import {Mock} from './task.fixtures';void import('./drafts/choice/alternative.variant');",
    },
    (_root, diagnostics) => {
      const text = diagnostics.map((d) => `${d.path} ${d.message}`).join('\n');
      expect(text).toContain('fixture cannot import raw Layer construction');
      expect(text).toContain('fixture cannot run/provide a hidden runtime or Layer');
      expect(text).toContain('Model cannot bind its own AppRuntime');
      expect(text).toContain('Model cannot create another AtomRuntime');
      expect(text).toContain('Effectful Model atoms must use the tracked boundary');
      expect(text).toContain('Effectful Model atoms must use the shared AppRuntime');
      expect(text).toContain('Live Layers may be imported only by app entries');
      expect(text).toContain('Fixtures may be imported only by stories');
      expect(text).toContain('Production imports from drafts/ are forbidden');
    },
  );
});

it('rejects a raw scene tag, View bypass, and cyclic authoring imports', () => {
  project(
    {
      ...valid,
      'bad.stories.tsx':
        "import {scene} from '@construct/core';import {View} from './task.view';import {Mock} from './task.fixtures';const meta=preview.meta({component:View});export default meta;export const Raw=meta.story({tags:['scene']});export const Bypass=meta.story({...scene({fixtureName:'mock',fixtures:Mock}),render:()=> <View title='x'/>});",
      'a.domain.ts': "import './b.domain';",
      'b.domain.ts': "import './a.domain';",
    },
    (_root, diagnostics) => {
      const text = diagnostics.map((d) => d.message).join('\n');
      expect(text).toContain('Scene tag requires the typed scene() helper');
      expect(text).toContain('Scene default component must be a Connector');
      expect(text).toContain('Scene render must mount imported Connectors only');
      expect(text).toContain('Import graph cycle');
    },
  );
});

it('the reusable Biome overrides independently reject View globals', () => {
  const root = mkdtempSync(join(tmpdir(), 'construct-biome-'));
  try {
    const path = join(root, 'probe.view.tsx');
    writeFileSync(path, "export const View=()=>{fetch('/data');return <div/>;};\n");
    const run = spawnSync(
      resolve('../node_modules/.bin/biome'),
      ['lint', '--config-path', resolve('biome.authoring.json'), path],
      { encoding: 'utf8' },
    );
    expect(run.status).not.toBe(0);
    expect(run.stdout + run.stderr).toContain('noRestrictedGlobals');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
