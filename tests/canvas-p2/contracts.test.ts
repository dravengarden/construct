import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canvas, frame, section, variants } from '../../packages/construct-core/src/canvas';
import {
  acceptsSetting,
  type CanvasApplied,
  decodeCanvasEvent,
  decodeCanvasInit,
  decodeCanvasRequest,
  memberCheckSchema,
  verifiedReceiptIdentity,
} from '../../packages/construct-core/src/canvas-bridge';
import {
  assignmentIdentity,
  type BootEnvironment,
  canonicalJson,
  normalizeAssignment,
  normalizeBoot,
  sha256,
} from '../../packages/construct-core/src/identity';
import { indexCanvas, indexVariant, SourceSyntaxError } from '../../packages/construct-core/src/indexer';
import {
  canonicalLayout,
  decodeLayoutMutation,
  layoutReadSchema,
  layoutSchema,
} from '../../packages/construct-core/src/layout-contract';
import {
  canvasSourceSchema,
  commitGrantSchema,
  decodeDevIndex,
  decodeDevRequest,
  frameIdentitySchema,
  leaseSchema,
  routeClaimSchema,
  routeReceiptSchema,
  routeRetireSchema,
  sourceTextSchema,
} from '../../packages/construct-core/src/registry-contract';
import { defineVariant } from '../../packages/construct-core/src/variant';
import { decodeEvent, decodeRequest, type MountAssignment } from '../../packages/construct-core/src/wire';
import { frameGeometry } from '../../packages/device-catalogue/src/index';

const story = { _tag: 'Story' as const, input: {}, meta: { input: {} }, composed: { args: { count: 0 } } };
const imports = `import { canvas, section as group, frame, variants } from '@construct/core/canvas';
import { State as A, Next as B } from './screen.stories';\n`;
const entries = `[frame("A",A,{device:'iphone18Pro'}),frame("B",B,{device:'desktop-1280'}),variants(A,"./drafts/redesign/*.variant.tsx")]`;
const canvasText = (options = '') =>
  `${imports}export default canvas({title:"Design",sections:[group("Main",${entries}${options})]});`;
const descriptor = (options: string, storyRef = 'A') =>
  `import { defineVariant as variant } from '@construct/core/variant';\nimport { State as A } from '../../screen.stories';\nexport default variant(${storyRef},${options});`;

const hash = (char: string) => `sha256:${char.repeat(64)}`;
const ref = { module: 'ui/screen.stories.tsx', exported: 'State' };
const fixture = [{ slot: 'data', fixture: 'empty' }];
const baseAssignment = {
  story: ref,
  variant: null,
  args: { count: 0 },
  globals: { locale: 'en' },
  selection: fixture,
  playMode: 'auto',
};
const wireAssignment: MountAssignment = { story: 'state', playMode: 'auto' };
const boot = {
  device: 'iphone18Pro',
  orientation: 'portrait',
  shell: 'browser',
  viewport: frameGeometry('iphone18Pro', 'portrait', 'browser', 1).viewport,
  locale: 'en-US',
  timeZone: 'UTC',
  theme: 'light',
  mode: 'canvas',
} as const;
const identity = {
  sessionId: 'session',
  canvasId: 'canvas',
  sourceRevision: hash('a'),
  graphId: 'graph',
  graphRevision: 1,
  bootId: hash('b'),
};
const envelope = { protocol: 2, documentId: 'doc' } as const;
const command = { ...envelope, generation: 1, requestId: 'request' };
const applied: CanvasApplied = {
  story: 'state',
  args: { count: 0 },
  globals: { locale: 'en' },
  selection: fixture,
  fixtures: [{ slot: 'data', choices: [{ name: 'empty', latency: [], failures: [] }] }],
  script: null,
  clock: { date: 0, performance: 0, steps: 0 },
  argTargets: { count: { name: 'Count', control: 'number', min: 0, max: 10, step: 1 } },
  runtime: {
    settings: [{ key: 'volume', label: 'Volume', type: 'number', min: 0, max: 10, step: 2 }],
    actions: [{ key: 'refresh', label: 'Refresh' }],
    appliedSettings: { volume: 2 },
  },
  focus: { editable: false },
  keyboard: { layout: 'none', height: 0, overlap: 0, viewport: { width: 400, height: 800 } },
};

describe('P2 closed static grammar', () => {
  test('old Canvas and literal Flow preserve semantic import refs and locations', () => {
    const old = indexCanvas('design.canvas.ts', canvasText());
    const flow = indexCanvas('design.canvas.ts', canvasText(',{flow:["B","A"]}'));
    expect(old.sections[0]?.flow).toBeUndefined();
    expect(flow.sections[0]?.flow).toEqual(['B', 'A']);
    expect(flow.sections[0]?.entries).toEqual(
      old.sections[0]?.entries as NonNullable<(typeof old.sections)[0]>['entries'],
    );
    expect(flow.sections[0]?.entries[0]).toMatchObject({
      story: { module: './screen.stories', exported: 'State', local: 'A' },
      at: { line: 3 },
    });
    const actual = canvas({
      title: 'Design',
      sections: [
        section(
          'Main',
          [
            frame('A', story, { device: 'iphone18Pro' }),
            frame('B', story, { device: 'desktop-1280' }),
            variants(story, './drafts/redesign/*.variant.tsx'),
          ],
          { flow: ['B', 'A'] },
        ),
      ],
    });
    expect(actual.sections[0]?.flow).toEqual(flow.sections[0]?.flow as string[]);
    expect(() => section('S', [frame('A', story, { device: 'iphone18Pro' })], { flow: ['A', 'A'] })).toThrow(
      'distinct',
    );
  });
  test('rejects duplicate/unknown flow members, unknown/duplicate fields and dynamic forms at source locations', () => {
    for (const invalid of [
      ',{flow:["A","A"]}',
      ',{flow:["A","Missing"]}',
      ',{flow:["A"]}',
      ',{flow:["A","B"],flow:["A","B"]}',
      ',{flow:["A","B"],other:true}',
      ',{flow:order}',
      ',{flow:[`A`,"B"]}',
      ',{...options}',
      ',calculate()',
    ]) {
      expect(() => indexCanvas('design.canvas.ts', canvasText(invalid))).toThrow(SourceSyntaxError);
    }
    try {
      indexCanvas('design.canvas.ts', canvasText(',{flow:["B","missing"]}'));
      throw new Error('Expected diagnostic');
    } catch (e) {
      expect(e).toMatchObject({ path: 'design.canvas.ts', at: { line: 3, column: expect.any(Number) } });
    }
  });
  test('Variant literal data equals typed helper, including Fixture-only and multiple modules', () => {
    const options = {
      args: { count: 3 },
      fixture: 'huge',
      modules: [
        { from: '../../a.tsx', to: './red/a.tsx' },
        { from: '../../b.ts', to: './red/b.ts' },
      ],
    };
    const result = indexVariant('red.variant.tsx', descriptor(JSON.stringify(options)));
    expect(result).toMatchObject({
      story: { module: '../../screen.stories', exported: 'State', local: 'A' },
      options: defineVariant(story, options).options,
      at: { line: 3 },
    });
    expect(indexVariant('red.variant.tsx', descriptor('{selection:[{slot:"data",fixture:"empty"}]}')).options).toEqual(
      defineVariant(story, { selection: fixture }).options,
    );
    expect(indexVariant('red.variant.tsx', descriptor('{fixture:"huge"}')).options).toEqual({
      fixture: 'huge',
    } as ReturnType<typeof indexVariant>['options']);
  });
  test('Variant rejects nonliteral data, extra statements, duplicate maps/slots, ambiguous choices and empty changes', () => {
    for (const invalid of [
      '{}',
      '{args:{}}',
      '{modules:[]}',
      '{fixture:"a",selection:[]}',
      '{fixture:unknown}',
      '{fixture:`empty`}',
      '{fixture:"a",fixture:"b"}',
      '{args:{count:Math.random()}}',
      '{args:{...base}}',
      '{other:true}',
      '{modules:[{from:"a",to:"b"},{from:"a",to:"c"}]}',
      '{modules:[{from:"a",to:"b"},{from:"c",to:"b"}]}',
      '{selection:[{slot:"data",fixture:"a"},{slot:"data",fixture:"b"}]}',
      '{modules:[{from:"a",to:"b",extra:true}]}',
      '{args:{count:1e999}}',
    ])
      expect(() => indexVariant('bad.variant.tsx', descriptor(invalid))).toThrow(SourceSyntaxError);
    expect(() => indexVariant('bad.variant.tsx', descriptor('{fixture:"a"}', 'notImported'))).toThrow(
      SourceSyntaxError,
    );
    expect(() => indexVariant('bad.variant.tsx', `${descriptor('{fixture:"a"}')}\nconst unexpected=1`)).toThrow(
      SourceSyntaxError,
    );
    expect(() =>
      indexVariant('bad.variant.tsx', descriptor('{fixture:"a"}').replace('@construct/core/variant', './fake')),
    ).toThrow(SourceSyntaxError);
  });
  test('AST indexer never opens or executes imported modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'construct-variant-index-'));
    try {
      const path = join(dir, 'test.variant.tsx');
      const marker = join(dir, 'opened');
      writeFileSync(
        join(dir, 'screen.stories.ts'),
        `import { writeFileSync } from 'node:fs';writeFileSync(${JSON.stringify(marker)},'executed');throw new Error('must not run');`,
      );
      writeFileSync(path, descriptor('{fixture:"empty"}').replace('../../screen.stories', './screen.stories'));
      const indexed = indexVariant(path, readFileSync(path, 'utf8'));
      expect(indexed.options.fixture).toBe('empty');
      const binary = process.env.CONSTRUCT_INDEX_BIN;
      if (binary) {
        const result = Bun.spawnSync([binary, '--variant', path]);
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout.toString())).toEqual(indexed);
      }
      expect(() => readFileSync(marker)).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('P2 bounded data identities', () => {
  test('complete canonical digests separate every changed assignment and boot environment', async () => {
    const baseline = await assignmentIdentity(baseAssignment, boot);
    expect(baseline.digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(baseline.boot).toEqual(normalizeBoot(boot));
    expect(
      (
        await assignmentIdentity(
          { ...baseAssignment, args: { count: 0 } },
          { ...boot, locale: 'en-us', timeZone: 'Etc/UTC', animations: [] },
        )
      ).digest,
    ).toBe(baseline.digest);
    for (const change of [
      { ...baseAssignment, story: { ...ref, exported: 'Other' } },
      { ...baseAssignment, variant: 'drafts/b/a.variant.tsx' },
      { ...baseAssignment, args: { count: 1 } },
      { ...baseAssignment, globals: { locale: 'fr' } },
      { ...baseAssignment, selection: [{ slot: 'data', fixture: 'huge' }] },
      { ...baseAssignment, playMode: 'controlled' },
    ])
      expect((await assignmentIdentity(change, boot)).digest).not.toBe(baseline.digest);
    const desktop = {
      ...boot,
      device: 'desktop-1280',
      viewport: frameGeometry('desktop-1280', 'portrait', 'browser').viewport,
    };
    for (const change of [
      desktop,
      { ...boot, locale: 'fr-FR' },
      { ...boot, timeZone: 'Asia/Tokyo' },
      { ...boot, theme: 'dark' },
      { ...boot, mode: 'capture' },
      { ...boot, shell: 'native', viewport: frameGeometry('iphone18Pro', 'portrait', 'native').viewport },
      { ...boot, orientation: 'landscape', viewport: frameGeometry('iphone18Pro', 'landscape', 'browser').viewport },
      { ...boot, viewport: { ...boot.viewport, dpr: 2 } },
      { ...boot, epoch: 0 },
      { ...boot, animations: ['pulse'] },
    ])
      expect((await assignmentIdentity(baseAssignment, change)).digest).not.toBe(baseline.digest);
    expect(await sha256(canonicalJson({ b: 1, a: [2, 3] }))).toBe(await sha256(canonicalJson({ a: [2, 3], b: 1 })));
    for (const invalid of [
      { ...boot, userAgent: 'not-supported' },
      { ...boot, viewport: { ...boot.viewport, width: 10 } },
      { ...boot, timeZone: 'invalid' },
      { ...boot, locale: 'not_a_locale' },
      { ...boot, epoch: Infinity },
      { ...boot, viewport: { ...boot.viewport, dpr: -1 } },
    ])
      expect(() => normalizeBoot(invalid)).toThrow();
    for (const invalid of [
      { ...baseAssignment, unrecognized: 1 },
      { ...baseAssignment, args: { count: NaN } },
      { ...baseAssignment, selection: [...fixture, ...fixture] },
      { ...baseAssignment, args: { count: undefined } },
      { ...baseAssignment, args: { x: Array(2) } },
    ])
      expect(() => normalizeAssignment(invalid)).toThrow();
  });
  test('layout key grammar, raw revisions, finite positions and bounded mutation/repair', () => {
    const first = { key: ['frame', 'A', 'B'], x: 2, y: 1 } as const;
    const second = { key: ['section', 'A'], x: 0, y: 0 } as const;
    const doc = layoutSchema.parse({ version: 1, positions: [second, first] });
    expect(canonicalLayout(doc)).toBe(canonicalLayout(layoutSchema.parse({ version: 1, positions: [first, second] })));
    expect(canonicalLayout(doc).endsWith('\n')).toBe(true);
    for (const bad of [
      { ...doc, positions: [first, first] },
      { ...doc, positions: [{ ...first, x: Infinity }] },
      { ...doc, positions: [{ ...first, y: 1000001 }] },
      { ...doc, positions: [{ ...first, key: ['frame', 'A'] }] },
      {
        ...doc,
        positions: [
          { ...first, key: ['comparison', 'A', '../outside.stories.ts', 'A', './drafts/a/*.variant.tsx', 'base'] },
        ],
      },
      { ...doc, zoom: 0.5 },
    ])
      expect(layoutSchema.safeParse(bad).success).toBe(false);
    expect(layoutReadSchema.safeParse({ state: 'invalid', revision: hash('c'), diagnostics: [] }).success).toBe(true);
    const request = {
      type: 'edit',
      canvasId: 'canvas',
      semanticRevision: hash('a'),
      layoutRevision: 'missing',
      edits: [{ type: 'set-position', ...first }],
    };
    expect(decodeLayoutMutation(request)).toBeDefined();
    expect(decodeLayoutMutation({ ...request, edits: [request.edits[0], request.edits[0]] })).toBeUndefined();
    expect(decodeLayoutMutation({ ...request, path: 'unsafe' })).toBeUndefined();
    const repair = {
      type: 'repair',
      canvasId: 'canvas',
      semanticRevision: hash('a'),
      rawLayoutSha256: hash('b'),
      confirmed: true,
      document: doc,
    };
    expect(decodeLayoutMutation(repair)).toBeDefined();
    expect(decodeLayoutMutation({ ...repair, confirmed: false })).toBeUndefined();
    expect(decodeLayoutMutation({ ...repair, rawLayoutSha256: 'missing' })).toBeUndefined();
    expect(
      decodeLayoutMutation({
        ...repair,
        document: {
          version: 1,
          positions: Array.from({ length: 1000 }, (_, i) => ({ key: ['section', String(i).repeat(32)], x: 0, y: 0 })),
        },
      }),
    ).toBeUndefined();
  });
  test('route/lease/commit authority and supplied source/index are closed and bounded', () => {
    const claim = {
      origin: 'https://dev.example.test',
      ownerUid: 1000,
      incarnation: 'inc',
      endpoint: { host: '127.0.0.1', port: 1234 },
      operationId: 'create',
    };
    const receipt = { ...claim, routeId: 'route' };
    const register = { op: 'dev-register', worktree: '/worktree', incarnation: 'inc', route: receipt };
    expect(routeClaimSchema.safeParse(claim).success).toBe(true);
    expect(routeReceiptSchema.safeParse(receipt).success).toBe(true);
    expect(decodeDevRequest(register)).toBeDefined();
    for (const invalid of [
      { ...claim, origin: 'https://dev.example.test/path' },
      { ...claim, origin: 'http://dev.example.test' },
      { ...claim, endpoint: { host: '192.0.2.1', port: 1234 } },
      { ...claim, ownerUid: -1 },
    ])
      expect(routeClaimSchema.safeParse(invalid).success).toBe(false);
    expect(decodeDevRequest({ ...register, route: { ...receipt, origin: 'http://127.0.0.1:1234' } })).toBeUndefined();
    expect(
      decodeDevRequest({ ...register, route: { ...receipt, origin: 'http://127.0.0.1:1234' } }, true),
    ).toBeDefined();
    expect(
      routeRetireSchema.safeParse({ origin: claim.origin, routeId: 'route', incarnation: 'inc', ownerUid: 1000 })
        .success,
    ).toBe(true);
    const lease = {
      sessionId: 's',
      incarnation: 'i',
      lease: 'secret',
      writeFence: 1,
      writeReady: false,
      validForMs: 20000,
    };
    expect(leaseSchema.safeParse(lease).success).toBe(true);
    expect(leaseSchema.safeParse({ ...lease, writeFence: 0 }).success).toBe(false);
    expect(leaseSchema.safeParse({ ...lease, validForMs: 20001 }).success).toBe(false);
    const authorization = {
      op: 'dev-authorize-layout-commit',
      sessionId: 's',
      incarnation: 'i',
      lease: 'secret',
      writeFence: 1,
      canvasId: 'c',
      semanticRevision: hash('b'),
      layoutRevision: 'missing',
      mutationId: 'm',
    };
    expect(decodeDevRequest(authorization)).toBeDefined();
    expect(decodeDevRequest({ ...authorization, extra: true })).toBeUndefined();
    const grant = {
      sessionId: 's',
      incarnation: 'i',
      writeFence: 1,
      canvasId: 'c',
      semanticRevision: hash('b'),
      layoutRevision: 'missing',
      mutationId: 'm',
      grantId: 'g',
      validForMs: 50,
    };
    expect(commitGrantSchema.safeParse(grant).success).toBe(true);
    expect(commitGrantSchema.safeParse({ ...grant, validForMs: 0 }).success).toBe(false);
    const source = { path: 'design.canvas.ts', text: canvasText(), sha256: hash('a') };
    const member = {
      id: 'm',
      key: ['frame', 'A', 'B'],
      title: 'B',
      story: ref,
      preview: 'ui/preview.ts',
      device: 'desktop-1280',
      theme: null,
      variant: null,
      assignment: wireAssignment,
      sourceRevision: hash('c'),
      graphId: 'g',
      graphRevision: 1,
      graphDigest: hash('d'),
      status: 'static-only',
      diagnostics: [],
    };
    const doc = {
      path: source.path,
      id: 'c',
      title: 'Design',
      source,
      semanticRevision: hash('a'),
      layout: { state: 'missing', revision: 'missing', document: { version: 1, positions: [] } },
      previews: [],
      stories: [],
      variants: [],
      sections: [{ id: 'sec', title: 'A' }],
      members: [member],
      status: 'static-only',
      diagnostics: [],
    };
    const index = { incarnation: 'i', indexRevision: 1, canvases: [doc] };
    expect(decodeDevIndex(index)).toBeDefined();
    expect(decodeDevIndex({ ...index, canvases: [doc, doc] })).toBeUndefined();
    expect(decodeDevIndex({ ...index, canvases: [{ ...doc, members: [member, member] }] })).toBeUndefined();
    expect(
      decodeDevIndex({
        ...index,
        canvases: [{ ...doc, sections: [{ id: 'sec', title: 'A', flow: ['B', 'missing'] }] }],
      }),
    ).toBeUndefined();
    expect(canvasSourceSchema.safeParse({ ...doc, members: [{ ...member, status: 'runtime-verified' }] }).success).toBe(
      false,
    );
    expect(sourceTextSchema.safeParse({ ...source, path: '../out.ts' }).success).toBe(false);
    expect(sourceTextSchema.safeParse({ ...source, text: '文'.repeat(400000) }).success).toBe(false);
    expect(
      decodeDevIndex({
        ...index,
        canvases: Array.from({ length: 7 }, (_, i) => ({
          ...doc,
          id: String(i),
          path: `d${i}.canvas.ts`,
          source: { ...source, text: 'x'.repeat(900000) },
        })),
      }),
    ).toBeUndefined();
  });
});

describe('P2 closed v2 extensions', () => {
  test('base request compatibility, exact hello identity/features and reply validation', () => {
    const init = { ...envelope, type: 'construct-init', assignment: wireAssignment };
    const ready = { ...envelope, generation: 1, type: 'ready', state: applied };
    const awaitIdle = { ...command, type: 'awaitIdle' };
    expect(decodeCanvasInit(init)).toBeDefined();
    expect(decodeCanvasRequest(awaitIdle)).toEqual(decodeRequest(awaitIdle));
    expect(decodeCanvasEvent(ready)).toBeDefined();
    expect(decodeEvent(ready)).toBeUndefined();
    expect(frameIdentitySchema.safeParse(identity).success).toBe(true);
    const hello = {
      ...envelope,
      type: 'hello',
      identity,
      features: ['mountFrame', 'runtimeControls', 'keyboard', 'scrollSync'],
    };
    expect(decodeCanvasEvent(hello)).toBeDefined();
    for (const invalid of [
      { ...hello, features: ['keyboard', 'keyboard'] },
      { ...hello, features: ['future'] },
      { ...hello, identity: { ...identity, graphRevision: 0 } },
      { ...hello, identity: { ...identity, url: 'unexpected' } },
      { ...ready, extra: 1 },
      { ...ready, state: { ...applied, runtime: { ...applied.runtime, appliedSettings: { volume: 3 } } } },
      { ...ready, state: { ...applied, keyboard: { ...applied.keyboard, overlap: 999 } } },
    ])
      expect(decodeCanvasEvent(invalid)).toBeUndefined();
    expect(decodeCanvasRequest({ ...command, type: 'dispose', scope: 'frame' })).toBeDefined();
    expect(decodeCanvasRequest({ ...envelope, requestId: 'r', type: 'dispose', scope: 'document' })).toBeDefined();
    expect(decodeCanvasEvent({ ...envelope, requestId: 'r', type: 'disposed', scope: 'document' })).toBeDefined();
    expect(decodeCanvasEvent({ ...command, type: 'disposed', scope: 'document' })).toBeUndefined();
  });
  test('all P2 commands and observations are strict, bounded and independently validated', () => {
    for (const request of [
      { ...command, type: 'mountFrame', assignment: wireAssignment },
      { ...command, type: 'setSetting', key: 'volume', value: 2 },
      { ...command, type: 'invokeAction', action: 'refresh' },
      { ...command, type: 'setKeyboard', layout: 'ios-en', heightOverride: null },
      { ...command, type: 'setScroll', surface: 'document', x: 0.1, y: 1 },
    ]) {
      expect(decodeCanvasRequest(request)).toBeDefined();
      expect(decodeRequest(request)).toBeUndefined();
      expect(decodeCanvasRequest({ ...request, extra: true })).toBeUndefined();
    }
    const report = { ...envelope, generation: 1, seq: 1 };
    const scroll = { ...report, type: 'scroll', surface: 'document', x: 0, y: 1, cause: 'user' };
    for (const event of [
      { ...report, type: 'runtimeState', state: applied },
      { ...report, type: 'focus', editable: true },
      { ...report, type: 'outsidePress' },
      scroll,
      { ...scroll, cause: 'applied', requestId: 'request' },
      {
        ...command,
        type: 'applied',
        appliedGeneration: 1,
        state: { ...applied, scroll: { surface: 'document', x: 0, y: 1 } },
      },
    ])
      expect(decodeCanvasEvent(event)).toBeDefined();
    for (const invalid of [
      { ...scroll, cause: 'applied' },
      { ...scroll, requestId: 'r' },
      { ...scroll, x: 1.1 },
      { ...scroll, seq: 0 },
      { ...report, type: 'focus', editable: true, text: 'unexpected' },
      { ...report, type: 'outsidePress', selector: 'unexpected' },
    ])
      expect(decodeCanvasEvent(invalid)).toBeUndefined();
    for (const invalid of [
      { ...command, type: 'setScroll', surface: 'document', x: NaN, y: 0 },
      { ...command, type: 'setSetting', key: 'volume', value: { value: 2 } },
      { ...command, type: 'invokeAction', action: 'refresh', payload: 1 },
      { ...command, type: 'setKeyboard', layout: 'unknown', heightOverride: 1 },
      { ...command, type: 'setKeyboard', layout: 'ios-en', heightOverride: -1 },
      { ...command, type: 'setKeyboard', layout: 'ios-en', heightOverride: 1e12 },
      { ...command, type: 'updateArgs', args: { count: 'x'.repeat(70000) } },
      { ...command, type: 'updateArgs', args: { count: Array(2) } },
    ])
      expect(decodeCanvasRequest(invalid)).toBeUndefined();
    expect(acceptsSetting(applied.runtime.settings[0]!, 2)).toBe(true);
    expect(acceptsSetting(applied.runtime.settings[0]!, 3)).toBe(false);
    expect(acceptsSetting(applied.runtime.settings[0]!, '2')).toBe(false);
  });
  test('runtime receipt identity binds all effective inputs; static-only never claims runtime pass', async () => {
    const normalized = await assignmentIdentity(baseAssignment, boot);
    const receipt = {
      identity: { ...identity, bootId: normalized.bootId },
      documentId: 'doc',
      generation: 1,
      assignment: normalized.assignment,
      boot: normalized.boot,
      digest: normalized.digest,
      completed: 'document-disposed',
    };
    expect(await verifiedReceiptIdentity(receipt)).toBeDefined();
    expect(
      await verifiedReceiptIdentity({ ...receipt, boot: { ...receipt.boot, theme: 'dark' } satisfies BootEnvironment }),
    ).toBeUndefined();
    expect(
      await verifiedReceiptIdentity({ ...receipt, assignment: { ...receipt.assignment, args: { count: 8 } } }),
    ).toBeUndefined();
    expect(
      memberCheckSchema.safeParse({ memberId: 'm', static: 'pass', runtime: 'not_run', diagnostics: [] }).success,
    ).toBe(true);
    expect(memberCheckSchema.safeParse({ memberId: 'm', static: 'pass', runtime: 'pass' }).success).toBe(false);
  });
});
