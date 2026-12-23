import fs from 'node:fs';
import path from 'node:path';
import type { realTree } from './dev-harness';
import { installVariants } from './variant-fixture';

export const project = 'web';
export const nestedCanvas = `${project}/example/overview.canvas.ts`;
// An adopter whose web project lives in web/, beside a Git root that has its
// own unrelated manifest and a conflicting alias. Dependencies are installed
// only in web/, and web/tsconfig.json extends a config above it.
export function nestProject(tree: ReturnType<typeof realTree>) {
  const files = installVariants(path.join(tree.root, project));
  const put = (relative: string, value: unknown) => {
    const file = path.join(tree.root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  put('package.json', { name: 'server', private: true });
  put('tsconfig.json', { compilerOptions: { paths: { '@/*': ['./server/*'] } } });
  put('server/task.domain.ts', 'export const wrong = true;');
  put('tsconfig.base.json', {
    compilerOptions: { jsx: 'react-jsx', moduleResolution: 'Bundler', target: 'ES2022' },
  });
  const config = (paths: Record<string, string[]>) =>
    put(`${project}/tsconfig.json`, {
      extends: '../tsconfig.base.json',
      compilerOptions: { paths, types: ['vite/client'] },
      exclude: ['**/drafts/**', 'node_modules', 'dist'],
    });
  config({ '@/*': ['./example/*'] });
  return { ...files, put, config };
}
