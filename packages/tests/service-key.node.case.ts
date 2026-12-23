import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { composeFixtures, effectFixture, mergeFixtures, provideMergeFixtures, valueFixture } from '@construct/core';
import { inspectAuthoring } from '@construct/core/authoring';
import { Context, Effect } from 'effect';
import { describe, expect, it } from 'vitest';

function inspect(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'construct-service-key-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), content);
    }
    const report = inspectAuthoring({ root });
    return {
      messages: report.diagnostics.map((d) => `${d.path}:${d.line} ${d.message}`),
      computed: report.computedServiceKeys,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
const service = (key: string, shape = '{ readonly version: string }') =>
  `import { Context } from 'effect';
export class NativeRelease extends Context.Service<NativeRelease, ${shape}>()(${key}) {}
`;
const first = { 'release/release.service.ts': service("'app/NativeRelease'") };
const clash = 'Service key "app/NativeRelease" is also declared in release/release.service.ts';

describe('a Service key declared in more than one place', () => {
  it('names both files after a merge of two branches', () => {
    expect(
      inspect({ ...first, 'update/update.service.ts': service("'app/NativeRelease'", '{ readonly url: URL }') }),
    ).toEqual({ messages: [`update/update.service.ts:2 ${clash}`], computed: [] });
  });

  it.each([
    ["import { Context as C } from 'effect';export const S = C.Service<string>('app/NativeRelease');"],
    ["import * as C from 'effect/Context';export const S = C.Service<string>('app/NativeRelease');"],
    ["import * as E from 'effect';export const S = E.Context.Service<string>('app/NativeRelease');"],
    ["import { Service } from 'effect/Context';export class S extends Service<S, string>()('app/NativeRelease') {}"],
    [
      "import { Context } from 'effect';export const S = Context.Reference('app/NativeRelease', { defaultValue: () => 1 });",
    ],
    ["import { LayerMap } from 'effect';export class S extends LayerMap.Service<S>()('app/NativeRelease', {}) {}"],
    [
      "import { AtomRpc } from 'effect/reactivity';export class S extends AtomRpc.Service<S>()('app/NativeRelease', {}) {}",
    ],
    ["import { Context } from 'effect';export const S = Context.Service<string>(`app/NativeRelease`);"],
    [
      `import { Context } from 'effect';const ns = 'app';export const S = Context.Service<string>(\`\${ns}/NativeRelease\`);`,
    ],
    [
      "import { Context } from 'effect';const ns = 'app/' as const;export const S = Context.Service<string>(ns + 'NativeRelease');",
    ],
    [
      `import { Context } from 'effect';import { ns as n } from './keys.ts';export const S = Context.Service<string>(\`\${n}/NativeRelease\`);`,
    ],
  ])('reads %s', (source) => {
    const files = { ...first, 'z/keys.ts': "export const ns = 'app';", 'z/z.service.ts': source };
    expect(inspect(files)).toEqual({ messages: [`z/z.service.ts:1 ${clash}`], computed: [] });
  });

  it('is found in one file, in every further file, and between a test and the application', () => {
    const { messages } = inspect({
      ...first,
      'release/a.test.ts': service("'app/NativeRelease'"),
      'z/twice.ts': `import { Context } from 'effect';
export const A = Context.Service<string>('app/Twice');
export const B = Context.Service<string>('app/Twice');
`,
      'z/z.service.ts': service("'app/NativeRelease'"),
    });
    expect(messages).toEqual([
      `release/a.test.ts:2 ${clash}`,
      'z/twice.ts:3 Service key "app/Twice" is also declared in z/twice.ts',
      `z/z.service.ts:2 ${clash}`,
    ]);
  });

  it('is not reported for two test files, re-exports, other keys or other functions', () => {
    expect(
      inspect({
        ...first,
        'a.test.ts': service("'test/Marker'"),
        'b.test.ts': service("'test/Marker'"),
        'release/index.ts': "export { NativeRelease } from './release.service.ts';",
        'other.service.ts': service("'app/Other'"),
        'own.ts':
          "const Context = { Service: (key: string) => key };export const own = Context.Service('app/NativeRelease');",
      }),
    ).toEqual({ messages: [], computed: [] });
  });

  it('lists a computed key instead of guessing or failing', () => {
    expect(
      inspect({
        ...first,
        'factory.ts': `import { Context } from 'effect';
const key = 'app/NativeRelease';
export const make = (key: string) => Context.Service<string>()(key);
export const curried = Context.Service<string>();
export const named = Context.Service<string>(String(key));
`,
      }),
    ).toEqual({ messages: [], computed: [3, 4, 5].map((line) => ({ path: 'factory.ts', line })) });
  });
});

describe('Fixtures that provide two Services with one key', () => {
  class Release extends Context.Service<Release, { readonly version: string }>()('app/NativeRelease') {}
  class Update extends Context.Service<Update, { readonly url: string }>()('app/NativeRelease') {}
  const release = valueFixture(Release, { version: '1' });
  const update = valueFixture(Update, { url: '/' });
  const message = /^Two different Services share the key app\/NativeRelease/;

  it('fail when they are merged, in either order', () => {
    expect(() => mergeFixtures(release, update)).toThrow(message);
    expect(() => provideMergeFixtures(update, release)).toThrow(message);
    expect(() => mergeFixtures(release, effectFixture(Update, Effect.succeed({ url: '/' })))).toThrow(message);
  });

  it('fail across annotations and name both', () => {
    expect(() => composeFixtures([release, update], ['preview', 'story'])).toThrow(
      /share the key app\/NativeRelease, from Fixture "preview" and from Fixture "story"/,
    );
  });

  it('do not affect replacing a value of the same Service', () => {
    expect(() => composeFixtures([release, valueFixture(Release, { version: '2' })])).not.toThrow();
    expect(() => mergeFixtures(release, valueFixture(Release, { version: '2' }))).not.toThrow();
  });
});
