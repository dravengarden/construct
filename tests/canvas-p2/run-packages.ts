// Packages of the worktree in the owner renderer: one bundle, one instance of
// what they share, also for a package that is first imported while dev runs,
// and Stories whose native args are not JSON.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canvasUrl } from '../../shared/canvasNavigation';
import { browserHarness, readyFrame } from './browser-harness';
import { ownerCli } from './dev-harness';

const { f, browser, close } = await browserHarness();
try {
  const tree = f.tree('packages');
  const put = (relative: string, text: string) => {
    const file = path.join(tree.root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const parts = Array.from({ length: 40 }, (_, i) => i);
  put('node_modules/kit/package.json', JSON.stringify({ name: 'kit', version: '1.0.0', type: 'module' }));
  put('node_modules/kit/theme.js', "import {createContext} from 'react';export const Theme=createContext('unset');");
  for (const i of parts) put(`node_modules/kit/part-${i}.js`, `export const part${i}=${i};`);
  put(
    'node_modules/kit/index.js',
    `import units from 'units';export {Theme} from './theme.js';${parts.map((i) => `import {part${i}} from './part-${i}.js';`).join('')}
export const total=units.sum([${parts.map((i) => `part${i}`).join(',')}]);`,
  );
  put(
    'node_modules/kit/index.d.ts',
    'export declare const Theme:import("react").Context<string>;export const total:number;',
  );
  for (const name of ['label', 'badge']) {
    put(
      `node_modules/kit/${name}.js`,
      `import {createElement,useContext} from 'react';import {Theme} from './theme.js';
export function Themed(){const theme=useContext(Theme);if(theme!=='set')throw new Error('Second instance of the theme: ${name}');return createElement('p',{'data-kit':'${name}'},theme);}`,
    );
    put(`node_modules/kit/${name}.d.ts`, 'export declare function Themed():import("react").ReactElement;');
  }
  // A CommonJS dependency cannot be served as it is.
  put('node_modules/units/package.json', JSON.stringify({ name: 'units', version: '1.0.0', main: 'index.js' }));
  put('node_modules/units/index.js', 'exports.sum=function(list){return list.reduce((a,b)=>a+b,0);};');

  const view = (names: ('label' | 'badge')[]) =>
    put(
      'example/kit.view.tsx',
      `import {Theme,total} from 'kit';${names.map((name) => `import {Themed as Kit_${name}} from 'kit/${name}.js';`).join('')}
export function KitView({title,onOpen}:{title:string;onOpen:()=>string}){return <Theme.Provider value="set"><button type="button">{title} {onOpen()} {total}</button>${names.map((name) => `<Kit_${name}/>`).join('')}</Theme.Provider>;}`,
    );
  view(['label']);
  put(
    'example/kit.stories.tsx',
    `import {emptyFixture,fixtureAnnotation} from '@construct/core';import preview from '../.storybook/preview';import {KitView} from './kit.view';
const meta=preview.meta({title:'Kit',component:KitView,args:{title:'Kit',onOpen:()=>'opened'}});export default meta;
export const Open=meta.story({...fixtureAnnotation({fixtureName:'none',fixtures:emptyFixture()})});`,
  );
  // A comparison keeps its base live in the overview, unlike a single frame.
  const canvasPath = 'example/kit.canvas.ts';
  put(
    canvasPath,
    "import {canvas,section,variants} from '@construct/core/canvas';import {Open} from './kit.stories';export default canvas({title:'Kit',sections:[section('Open',[variants(Open,'./drafts/kit/*.variant.tsx')])]});",
  );

  const worker = f.dev(tree, 'packages-dev');
  const ready = await worker.ready();
  const listed = () => f.registry.list().find((canvas) => canvas.path === canvasPath)!;
  const id = listed().id;
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await page.goto(f.hostOrigin);
  await page.evaluate(
    (key) => localStorage.setItem(key, JSON.stringify({ x: 60, y: 150, z: 0.25 })),
    `construct-camera:${id}`,
  );
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith(ready.origin)) requests.push(new URL(request.url()).pathname);
  });
  // Every document gets the args it renders with, and state lists only data.
  const show = async (kit: string[]) => {
    requests.length = 0;
    const canvas = f.registry.detail(id)!;
    await page.goto(canvasUrl(f.hostOrigin, { canvas: canvas.id }));
    await page.bringToFront();
    await page.getByRole('button', { name: 'Compare live' }).click();
    const frame = await readyFrame(page, canvas.members[0]!.id);
    assert.equal(await frame.locator('button').textContent(), 'Kit opened 780');
    assert.deepEqual(
      await frame.locator('[data-kit]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-kit'))),
      kit,
    );
    const unbundled = requests.filter((url) => /\/node_modules\/(?:kit|units|zod)\//.test(url));
    assert.deepEqual(unbundled, []);
  };
  await show(['label']);
  const check = await ownerCli(tree.root, f.sockPath, ['check', canvasPath, '--json']);
  assert.equal(JSON.parse(check.stdout).runtime, 'pass', check.stdout);

  const revision = f.registry.detail(id)!.members[0]!.graphRevision;
  view(['label', 'badge']);
  const deadline = performance.now() + 20000;
  while (f.registry.detail(id)!.members[0]!.graphRevision === revision) {
    assert(performance.now() < deadline, 'The edit was not registered');
    await Bun.sleep(50);
  }
  await show(['label', 'badge']);
  await worker.stop();
  console.log('Worktree packages: one bundle, one shared instance, added package and native args passed.');
} finally {
  await close();
}
