import fs from 'node:fs';
import path from 'node:path';
import { installOwn } from './worktree-fixture';

export function installVariants(root: string) {
  installOwn(root, 'vite');
  const put = (relative: string, text: string) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
  put(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        jsx: 'react-jsx',
        moduleResolution: 'Bundler',
        target: 'ES2022',
        baseUrl: '.',
        paths: { '@/*': ['example/*'] },
        types: ['vite/client'],
      },
      exclude: ['**/drafts/**', 'node_modules', 'dist'],
    }),
  );
  const outerOriginal = read('example/task.view.tsx')
    .replace(
      "import type { Task } from './task.domain';",
      "import type { Task } from '@/task.domain';\nimport { Leaf } from '@/leaf-barrel';",
    )
    .replace('<header>', '<div data-testid="outer-variant">BASE_OUTER</div><Leaf/><header>');
  put('example/task.view.tsx', outerOriginal);
  put('example/leaf-barrel.ts', "export { Leaf, lazyMarker } from './leaf.view';");
  const leaf = (label: string) => `import './leaf.css';import icon from './leaf.svg';
export function Leaf(){return <div className="scope-leaf" data-testid="scope-leaf">${label}_LEAF<img data-testid="scope-image" src={icon} alt="scope"/></div>}
export async function lazyMarker():Promise<string>{return (await import('./lazy.view')).marker;}`;
  const svg = (label: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><title>${label}</title><rect width="4" height="4" fill="#112233"/></svg>`;
  const assets = (dir: string, label: string, color: string) => {
    put(`${dir}/leaf.css`, '@import "./nested.css"; .scope-leaf { background-image: url("./leaf.svg"); }');
    put(`${dir}/nested.css`, `.scope-leaf { color: ${color}; }`);
    put(`${dir}/leaf.svg`, svg(label));
    put(`${dir}/lazy.view.tsx`, `export const marker:string=${JSON.stringify(`${label}_LAZY`)};`);
  };
  put('example/leaf.view.tsx', leaf('BASE'));
  assets('example', 'BASE', 'rgb(17, 34, 51)');
  const story = read('example/task.stories.tsx').replace(
    "  afterEach: after('extend'),",
    `  afterEach: async (context) => {
    await after('extend')();
    const root = context.canvasElement;
    const outer = root.querySelector('[data-testid="outer-variant"]');
    const leaf = root.querySelector('[data-testid="scope-leaf"]');
    const img = root.querySelector<HTMLImageElement>('[data-testid="scope-image"]');
    const { lazyMarker } = await import('@/leaf-barrel');
    if (outer && leaf && img) recordTrace('scope:' + outer.textContent + '|' + leaf.textContent + '|' + getComputedStyle(leaf).color + '|' + await lazyMarker() + '|' + img.src);
  },`,
  );
  put('example/task.stories.tsx', story);
  const descriptor = (options: unknown) =>
    `import {defineVariant} from '@construct/core/variant';import {Overview} from '../../task.stories';export default defineVariant(Overview,${JSON.stringify(options)});`;
  const maps = (id: string) => [
    { from: '../../task.view.tsx', to: `./${id}/outer.tsx` },
    { from: '../../leaf.view.tsx', to: `./${id}/leaf.tsx` },
  ];
  for (const [id, label, color] of [
    ['a', 'A', 'rgb(34, 68, 102)'],
    ['b', 'B', 'rgb(51, 102, 153)'],
  ] as const) {
    const dir = `example/drafts/example/${id}`;
    put(`${dir}/outer.tsx`, outerOriginal.replace('BASE_OUTER', `${label}_OUTER`));
    put(`${dir}/leaf.tsx`, leaf(label));
    assets(dir, label, color);
    put(
      `example/drafts/example/${id}.variant.tsx`,
      descriptor({ args: { title: `${label} tasks` }, fixture: id === 'a' ? 'huge' : 'empty', modules: maps(id) }),
    );
  }
  return { put, read, outerOriginal, leaf, descriptor, maps, svg, assets };
}
