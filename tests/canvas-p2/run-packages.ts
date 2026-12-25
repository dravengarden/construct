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
  // Keep declarations inside the type checker's dependency roots. Link the real
  // runtime entry so its relative imports use the locked installation.
  const icons = 'node_modules/@mui/icons-material';
  const source = path.resolve(import.meta.dir, '../..', icons);
  for (const file of ['package.json', 'esm/index.d.ts'])
    put(path.join(icons, file), fs.readFileSync(path.join(source, file), 'utf8'));
  fs.symlinkSync(path.join(source, 'esm/index.js'), path.join(tree.root, icons, 'esm/index.js'));
  fs.appendFileSync(path.join(tree.root, icons, 'esm/index.d.ts'), '\nexport type IconPropsOnly = {size:number};\n');
  const parts = Array.from({ length: 40 }, (_, i) => i);
  put('node_modules/kit/package.json', JSON.stringify({ name: 'kit', version: '1.0.0', type: 'module' }));
  put('node_modules/kit/theme.js', "import {createContext} from 'react';export const Theme=createContext('unset');");
  for (const i of parts) put(`node_modules/kit/part-${i}.js`, `export const part${i}=${i};`);
  put(
    'node_modules/kit/index.js',
    `import units from 'units';export {Home as Shared} from '@mui/icons-material';export {Theme} from './theme.js';${parts.map((i) => `import {part${i}} from './part-${i}.js';`).join('')}
export const total=units.sum([${parts.map((i) => `part${i}`).join(',')}]);`,
  );
  put(
    'node_modules/kit/index.d.ts',
    'export {Home as Shared} from "@mui/icons-material";export declare const Theme:import("react").Context<string>;export const total:number;',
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

  const imports = {
    pair: "import {Home,Add} from '@mui/icons-material';",
    typed: "import {Home,Add,IconPropsOnly} from '@mui/icons-material';export type Props=IconPropsOnly;",
    more: "import {Home,Add,Delete} from '@mui/icons-material';if(!Delete)throw new Error('missing icon');",
    all: "import * as Icons from '@mui/icons-material';const {Home,Add}=Icons;if(Object.keys(Icons).length<1000)throw new Error('partial namespace');",
  };
  const view = (names: ('label' | 'badge')[], mode: keyof typeof imports = 'pair') =>
    put(
      'example/kit.view.tsx',
      `${imports[mode]}import {Shared,Theme,total} from 'kit';${names.map((name) => `import {Themed as Kit_${name}} from 'kit/${name}.js';`).join('')}
export function KitView({title,onOpen}:{title:string;onOpen:()=>string}){if(Home!==Shared||!Add)throw new Error('duplicate icons');return <Theme.Provider value="set"><button type="button">{title} {onOpen()} {total}</button>${names.map((name) => `<Kit_${name}/>`).join('')}</Theme.Provider>;}`,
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
    const scripts = await frame.evaluate(() =>
      (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
        .filter((r) => r.initiatorType === 'script')
        .map((r) => ({ url: r.name, decoded: r.decodedBodySize, transfer: r.transferSize })),
    );
    console.log(
      'Frame scripts',
      scripts.length,
      scripts.filter((s) => s.transfer).length,
      scripts.reduce((n, s) => n + s.decoded, 0),
      scripts.reduce((n, s) => n + s.transfer, 0),
    );
    return scripts;
  };
  const barrel = (scripts: Awaited<ReturnType<typeof show>>) => scripts.find((s) => s.url.includes('barrel-'))?.url;
  const first = barrel(await show(['label']));
  assert(first);
  assert.equal(barrel(await show(['label'])), first);
  const encoded = await fetch(first, { headers: { 'Accept-Encoding': 'br' } });
  const plain = await fetch(first, { headers: { 'Accept-Encoding': 'identity' } });
  assert.equal(encoded.headers.get('content-encoding'), 'br');
  assert.match(encoded.headers.get('cache-control') ?? '', /immutable/);
  assert.equal(plain.headers.get('content-encoding'), null);
  const refused = await fetch(first, { headers: { 'Accept-Encoding': 'br;q=0, *' } });
  assert.equal(refused.headers.get('content-encoding'), null);
  const code = await plain.text();
  assert.equal(await encoded.text(), code);
  assert.doesNotMatch(code, /sourceMappingURL/);

  const check = await ownerCli(tree.root, f.sockPath, ['check', canvasPath, '--json']);
  assert.equal(JSON.parse(check.stdout).runtime, 'pass', check.stdout);

  const edit = async (mode: keyof typeof imports, badge = false) => {
    const names: ('label' | 'badge')[] = badge ? ['label', 'badge'] : ['label'];
    const revision = f.registry.detail(id)!.members[0]!.graphRevision;
    view(names, mode);
    const deadline = performance.now() + 20000;
    while (f.registry.detail(id)!.members[0]!.graphRevision === revision) {
      assert(performance.now() < deadline, 'The edit was not registered');
      await Bun.sleep(50);
    }
    return barrel(await show(names));
  };
  assert.equal(await edit('typed'), first, 'A type-only name must not replace the bundle');
  const more = await edit('more');
  assert(more && more !== first);
  assert.equal(await edit('pair'), more);
  assert.equal(await edit('all'), undefined);
  await edit('all', true);
  await worker.stop();
  console.log('Worktree packages: one bundle, one shared instance, added package and native args passed.');
} finally {
  await close();
}
