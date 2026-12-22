import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { CommitRequest, LeaseWindow } from '../../cli/canvas/layout';
import { Worktree } from '../../cli/canvas/worktree';
import type { CommitGrant } from '../../packages/construct-core/src/registry-contract';

// What an adopter's own source or tsconfig names, it installs itself. Shared
// packages (react, effect, @construct/*, ...) stay absent on purpose, so the
// tests prove that Construct supplies those from its format workspace.
export function installOwn(root: string, name: string) {
  const link = path.join(root, 'node_modules', name);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  fs.symlinkSync(fs.realpathSync(path.resolve(import.meta.dir, '../../packages/node_modules', name)), link);
}
export const design = (
  names = ['First', 'Second'],
  variant = true,
) => `import { canvas, section, frame, variants } from '@construct/core/canvas';
import { Base } from './screen.stories';
export default canvas({title:'Same title',sections:[section('Main',[${names.map((n) => `frame(${JSON.stringify(n)},Base,{device:'iphone18Pro'})`).join(',')}${variant ? ',variants(Base,"./drafts/brief/*.variant.tsx")' : ''}])]});`;
export const preview = `import {definePreview} from '@storybook/react-vite';import type {ConstructParameters} from '@construct/core';export default definePreview({addons:[]}).type<{parameters:ConstructParameters}>();`;
export const stories = `import preview from './preview';import {fixtureAnnotation,emptyFixture} from '@construct/core';
function Pure({count}:{count:number}) {return <div>{count}</div>;}
const meta=preview.meta({title:'Example',component:Pure,parameters:{construct:{bar:false}}});export default meta;
export const Base=meta.story({...fixtureAnnotation({fixtureName:'base',fixtures:emptyFixture()}),args:{count:1}});`;
export function makeWorktree() {
  const scratch = fs.mkdtempSync(path.join(tmpdir(), 'construct-p2-tree-'));
  const root = path.join(scratch, 'repo');
  fs.mkdirSync(root);
  execFileSync('git', ['init', '-q', root], { stdio: 'ignore' });
  fs.mkdirSync(path.join(root, 'ui'));
  fs.symlinkSync(path.resolve(import.meta.dir, '../../packages/node_modules'), path.join(root, 'node_modules'));
  fs.writeFileSync(
    path.join(root, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { jsx: 'react-jsx', moduleResolution: 'Bundler', target: 'ES2022' },
      exclude: ['**/drafts/**', 'node_modules'],
    }),
  );
  const put = (relative: string, text: string | Uint8Array) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  put('ui/design.canvas.ts', design());
  put('ui/preview.ts', preview);
  put('ui/screen.stories.tsx', stories);
  const tree = Worktree.select(root);
  const stateRoot = path.join(scratch, 'state');
  return {
    scratch,
    root,
    tree,
    stateRoot,
    put,
    dispose() {
      tree.close();
      fs.rmSync(scratch, { recursive: true, force: true });
    },
  };
}
export const canvasPath = 'ui/design.canvas.ts';
export const sidecar = 'ui/design.canvas.layout.json';
export function leaseWindow(epoch = 1, ttl = 20000): LeaseWindow {
  return {
    value: {
      sessionId: `session-${epoch}`,
      incarnation: `inc-${epoch}`,
      lease: `lease-${epoch}`,
      writeFence: epoch,
      writeReady: true,
      validForMs: ttl,
    },
    expiresAt: performance.now() + ttl,
  };
}
export function grant(request: CommitRequest, validForMs = 20000): CommitGrant {
  return {
    sessionId: request.sessionId,
    incarnation: request.incarnation,
    writeFence: request.writeFence,
    canvasId: request.canvasId,
    semanticRevision: request.semanticRevision,
    layoutRevision: request.layoutRevision,
    mutationId: request.mutationId,
    grantId: crypto.randomUUID(),
    validForMs,
  };
}
