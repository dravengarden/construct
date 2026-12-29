import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  indexCanvas,
  indexPreviewAnnotations,
  indexStoryAnnotations,
  SourceSyntaxError,
} from '@construct/core/indexer';
import { expect, it } from 'vitest';

const valid = `import {canvas as C,section,frame,variants} from '@construct/core/canvas';
import {Overview as Review} from './state.stories';
export default C({title:'Study',sections:[section('States',[
frame('One',Review,{device:'iphone18Pro',fixture:'seeded',theme:'dark'}),
variants(Review,'./drafts/brief-1/*.variant.tsx')
])]});`;

it('indexes the closed Canvas grammar with aliases, options, literal globs and source locations', () => {
  const result = indexCanvas('valid.canvas.ts', valid);
  expect(result.sections[0]?.entries[0]).toMatchObject({
    kind: 'frame',
    title: 'One',
    story: { module: './state.stories', exported: 'Overview', local: 'Review' },
    device: 'iphone18Pro',
    fixture: 'seeded',
    theme: 'dark',
    at: { line: 4, column: 1 },
  });
  expect(result.sections[0]?.entries[1]).toMatchObject({ kind: 'variants', glob: './drafts/brief-1/*.variant.tsx' });
  const path = 'conformance/example/overview.canvas.ts';
  expect(JSON.parse(execFileSync('dist/index-canvas', [path], { encoding: 'utf8' }))).toEqual(
    indexCanvas(path, readFileSync(path, 'utf8')),
  );
});

it('indexes the settings of a Frame, and only the ones it declares', () => {
  const frameWith = (options: string) =>
    indexCanvas('a.canvas.ts', valid.replace("theme:'dark'", options)).sections[0]?.entries[0];
  expect(frameWith("orientation:'landscape',shell:'pwa',textScale:1.5,reducedMotion:true")).toMatchObject({
    orientation: 'landscape',
    shell: 'pwa',
    textScale: 1.5,
    reducedMotion: true,
  });
  expect(Object.keys(frameWith("theme:'dark'")!)).toEqual([
    'kind',
    'title',
    'story',
    'device',
    'fixture',
    'theme',
    'at',
  ]);
  for (const [options, message] of [
    ["orientation:'up'", 'Unknown orientation'],
    ["shell:'standalone'", 'Unknown shell'],
    ["textScale:'large'", 'Text scale must be a number from 0.5 to 4'],
    ['textScale:9', 'Text scale must be a number from 0.5 to 4'],
    ['textScale:big', 'Expected literal JSON'],
    ["reducedMotion:'reduce'", 'Reduced motion must be true or false'],
  ] as const)
    expect(() => frameWith(options), options).toThrow(new RegExp(`a\\.canvas\\.ts:4:\\d+: ${message}`));
  expect(() =>
    indexCanvas(
      'a.canvas.ts',
      valid.replace('iphone18Pro', 'desktop-1512').replace("theme:'dark'", "orientation:'landscape'"),
    ),
  ).toThrow(/A desktop device has no orientation/);
});

it('rejects malformed, computed, spread, duplicate, dynamic, unknown and nonliteral Canvas nodes with locations', () => {
  const bad = [
    valid.replace("device:'iphone18Pro'", 'device:chosen'),
    valid.replace("device:'iphone18Pro'", "device:'not-a-device'"),
    valid.replace("theme:'dark'", "theme:'system'"),
    valid.replace("fixture:'seeded'", '...options'),
    valid.replace("fixture:'seeded'", "['fixture']:'seeded'"),
    valid.replace("theme:'dark'", "theme:'dark',theme:'light'"),
    valid.replace("theme:'dark'", 'unknown:1'),
    valid.replace("frame('One',Review", "frame('One',getStory()"),
    valid.replace("'./drafts/brief-1/*.variant.tsx'", 'getGlob()'),
    valid.replace("'./drafts/brief-1/*.variant.tsx'", "'../drafts/x/*.variant.tsx'"),
    valid.replace("title:'Study'", 'title:`Study`'),
    valid.replace('import {Overview as Review}', 'import Review'),
    valid.replace('import {Overview as Review}', 'import * as Review'),
    valid.replace('import {Overview as Review}', 'import type {Overview as Review}'),
    valid.replace("from './state.stories'", "from 'adopter/state.stories'"),
    valid.replace('C({title:', 'other({title:'),
    valid.replace('variants(Review,', "frame('One',Review,{device:'desktop-1512'}),variants(Review,"),
    valid.replace('])]});', "]) ,section('States',[])]});"),
    `${valid}\nconsole.log('side effect');`,
    valid.slice(0, -2),
  ];
  for (const [i, source] of bad.entries()) {
    expect(() => indexCanvas(`bad-${i}.canvas.ts`, source)).toThrow(SourceSyntaxError);
    expect(() => indexCanvas(`bad-${i}.canvas.ts`, source)).toThrow(/\.canvas\.ts:\d+:\d+:/);
  }
});

it('compiled indexer never resolves, opens or executes adopter Story modules', () => {
  const directory = mkdtempSync(join(tmpdir(), 'construct-index-'));
  try {
    const sentinel = join(directory, 'executed');
    const story = join(directory, 'state.stories.ts');
    writeFileSync(
      story,
      `import {writeFileSync} from 'node:fs';writeFileSync(${JSON.stringify(sentinel)},'executed');throw new Error('must not execute');`,
    );
    const path = join(directory, 'static.canvas.ts');
    writeFileSync(path, valid);
    expect(JSON.parse(execFileSync('dist/index-canvas', [path], { encoding: 'utf8' })).title).toBe('Study');
    expect(existsSync(sentinel)).toBe(false);
    // The reference remains indexable even when its module does not exist.
    rmSync(story);
    expect(JSON.parse(execFileSync('dist/index-canvas', [path], { encoding: 'utf8' })).title).toBe('Study');
    writeFileSync(path, valid.replace("device:'iphone18Pro'", 'device:bad()'));
    const failed = spawnSync('dist/index-canvas', [path], { encoding: 'utf8' });
    expect(failed.status).toBe(1);
    expect(failed.stderr).toMatch(/static\.canvas\.ts:\d+:\d+:/);
    expect(existsSync(sentinel)).toBe(false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

const bar = `[{id:'root',type:'Bar',children:[]}]`;
const previewSource = `import {definePreview as dp} from '@construct/react/story';
import {fixtureAnnotation as fx} from '@construct/core';
export default dp({...fx({fixtureName:'preview',fixtures:OpaqueLayer,parameters:{construct:{bar:${bar}}}})}).type<{}>();`;
const metaSource = `import preview from './preview';
import {scene as s,fixtureAnnotation as fx} from '@construct/core';
const meta=preview.meta({...fx({fixtureName:'meta',fixtures:OpaqueLayer})});export default meta;
`;
it('indexes helper and direct Bar metadata with atomic false/array/absence inheritance and reserved Fixture names', () => {
  const preview = indexPreviewAnnotations('preview.ts', previewSource);
  expect(preview).toEqual({ fixtureName: 'preview', bar: [{ id: 'root', type: 'Bar', children: [] }] });
  const stories = indexStoryAnnotations(
    'state.stories.ts',
    metaSource +
      `
export const Base=meta.story({...s({fixtureName:'seeded',fixtures:NeverEvaluate(),parameters:{construct:{bar:false}}})});
export const Extended=Base.extend({...fx({fixtureName:'extend',fixtures:OpaqueLayer})});
export const Restored=Extended.extend({parameters:{construct:{bar:${bar}}}});
export const Inherited=meta.story({...s({fixtureName:'other',fixtures:OpaqueLayer})});
`,
    preview,
  );
  expect(stories).toEqual({
    Base: { fixtureName: 'seeded', bar: false },
    Extended: { fixtureName: 'extend', bar: false },
    Restored: { fixtureName: 'extend', bar: [{ id: 'root', type: 'Bar', children: [] }] },
    Inherited: { fixtureName: 'other', bar: [{ id: 'root', type: 'Bar', children: [] }] },
  });
  expect(indexStoryAnnotations('state.stories.ts', `${metaSource}export const Absent=meta.story({});`, {})).toEqual({
    Absent: { fixtureName: 'meta' },
  });
});
it('rejects ambiguous/overwriting parameters, nonliteral metadata and invalid static Bar values', () => {
  const bad = [
    `...s({fixtureName:'x',fixtures:OpaqueLayer}),parameters:{construct:{bar:false}}`,
    `...s({fixtureName:dynamic,fixtures:OpaqueLayer})`,
    `...unknown({fixtureName:'x',fixtures:OpaqueLayer})`,
    `parameters:{construct:{fixtureName:'forged'}}`,
    `parameters:{construct:{bar:computed}}`,
    `parameters:{...other,construct:{bar:false}}`,
    `parameters:{construct:{bar:[...other]}}`,
    `parameters:{construct:{bar:[{id:'x',type:'Unknown'}]}}`,
    `parameters:{construct:{['bar']:false}}`,
    `parameters:{construct:{bar:false,bar:${bar}}}`,
  ];
  for (const source of bad)
    expect(() =>
      indexStoryAnnotations('bad.stories.ts', `${metaSource}export const Bad=meta.story({${source}});`, {}),
    ).toThrow(/bad\.stories\.ts:\d+:\d+:/);
});
