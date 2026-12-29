import {
  type Bar,
  bindScript,
  type ConstructParameters,
  collectFixtures,
  composeFixtures,
  effectFixture,
  emptyFixture,
  fixtureAnnotation,
  fixtureDescriptors,
  generateEntity,
  InvalidFixture,
  initialSelection,
  resolveSelection,
  type ScriptContext,
  type ScriptHandle,
  scene,
  scriptPlay,
  selectFixture,
  step,
  validateConstructBar,
  valueFixture,
} from '@construct/core';
import { runStory } from '@construct/core/story';
import { composeReactStory, definePreview } from '@construct/react/story';
import { Context, Effect, Layer, Schema } from 'effect';
import { describe, expect, it } from 'vitest';

class Marker extends Context.Service<Marker, string>()('format/Marker') {}
class Resource extends Context.Service<Resource, string>()('format/Resource') {}
class ReadFailure extends Schema.TaggedError<ReadFailure>()('ReadFailure', { message: Schema.String }) {}

function loaded(...annotations: ReturnType<typeof fixtureAnnotation>[]) {
  return Object.assign(
    {},
    ...annotations.flatMap((a) =>
      a.loaders.map((load) => load({ abortSignal: new AbortController().signal, loaded: {} })),
    ),
  );
}

describe('T1 typed authoring and Fixture choices', () => {
  it('composes actual CSF 4 preview/meta/story/extend loader closures in order', async () => {
    let result: ReturnType<typeof collectFixtures> = [];
    let parameters: ConstructParameters = {};
    const preview = definePreview({
      ...fixtureAnnotation({
        fixtureName: 'preview',
        fixtures: valueFixture(Marker, 'preview'),
        parameters: { construct: { bar: false } },
      }),
      beforeEach: (context) => {
        result = collectFixtures(context.loaded);
        parameters = context.parameters;
      },
    }).type<{ parameters: ConstructParameters }>();
    const meta = preview.meta({
      title: 'Format',
      component: () => null,
      ...fixtureAnnotation({ fixtureName: 'meta', fixtures: valueFixture(Marker, 'meta') }),
    });
    const bar: Bar = [{ type: 'Bar', id: 'root', children: [] }];
    const story = meta
      .story(
        scene({ fixtureName: 'story', fixtures: valueFixture(Marker, 'story'), parameters: { construct: { bar } } }),
      )
      .extend(fixtureAnnotation({ fixtureName: 'extend', fixtures: valueFixture(Marker, 'extend') }));
    const run = runStory(composeReactStory(story, 'Extended'), {
      canvasElement: undefined as never,
      args: {},
      globals: {},
      abortSignal: new AbortController().signal,
      mount: async () => () => {},
      tools: () => Promise.reject(new Error('A Story without play needs no tools')),
    });
    await run.finished;
    await run.dispose();
    expect(result.map((s) => [s.id, s.defaultName])).toEqual([
      ['slot-0', 'preview'],
      ['slot-1', 'meta'],
      ['slot-2', 'story'],
      ['slot-3', 'extend'],
    ]);
    expect(parameters.construct).toEqual({ fixtureName: 'extend', bar });
    const chosen = resolveSelection(result, initialSelection(result));
    expect(
      await Effect.runPromise(Effect.provide(Marker, chosen.layer as unknown as Layer.Layer<Marker, unknown>)),
    ).toBe('extend');
  });

  it('resolves alternatives only in Story/slot, replaces instead of appending, and clears presets', async () => {
    const acquired: string[] = [];
    const released: string[] = [];
    const resource = (label: string) =>
      effectFixture(
        Resource,
        Effect.acquireRelease(
          Effect.sync(() => {
            acquired.push(label);
            return label;
          }),
          () =>
            Effect.sync(() => {
              released.push(label);
            }),
        ),
      );
    const slots = collectFixtures(
      loaded(
        fixtureAnnotation({
          fixtureName: 'base',
          fixtures: resource('base'),
          alternatives: {
            empty: { layer: resource('empty') },
            huge: {
              layer: resource('huge'),
              latency: { slow: resource('huge-slow') },
              failures: { unavailable: effectFixture(Resource, Effect.fail(new ReadFailure({ message: 'offline' }))) },
            },
          },
          latency: { slow: resource('slow') },
        }),
        fixtureAnnotation({ fixtureName: 'other', fixtures: valueFixture(Marker, 'other') }),
      ),
    );
    expect(fixtureDescriptors(slots)[0]?.choices.map((c) => c.name)).toEqual(['base', 'empty', 'huge']);
    const a = initialSelection(slots, 'huge');
    const b = selectFixture(slots, a, { type: 'setLatency', slot: 'slot-0', name: 'slow' });
    expect(acquired).toEqual([]);
    expect(
      await Effect.runPromise(Effect.provide(Resource, b.layer as unknown as Layer.Layer<Resource, unknown>)),
    ).toBe('huge-slow');
    expect(acquired).toEqual(['huge-slow']);
    expect(released).toEqual(acquired);
    const c = selectFixture(slots, b.selection, { type: 'injectFailure', slot: 'slot-0', name: 'unavailable' });
    const exit = await Effect.runPromiseExit(
      Effect.provide(Resource, c.layer as unknown as Layer.Layer<Resource, unknown>),
    );
    expect(exit._tag).toBe('Failure');
    expect(c.selection[0]?.variant).toEqual({ kind: 'failure', name: 'unavailable' });
    expect(
      selectFixture(slots, c.selection, { type: 'injectFailure', slot: 'slot-0', name: null }).selection[0],
    ).toEqual({ slot: 'slot-0', fixture: 'huge' });
    expect(
      selectFixture(slots, b.selection, { type: 'setFixture', slot: 'slot-0', name: 'empty' }).selection[0],
    ).toEqual({ slot: 'slot-0', fixture: 'empty' });
    expect(() => selectFixture(slots, a, { type: 'setFixture', slot: 'slot-1', name: 'huge' })).toThrow(InvalidFixture);
    expect(() => initialSelection(slots, 'missing')).toThrow(InvalidFixture);
    const ambiguous = collectFixtures(
      loaded(
        fixtureAnnotation({ fixtureName: 'same', fixtures: emptyFixture() }),
        fixtureAnnotation({ fixtureName: 'same', fixtures: emptyFixture() }),
      ),
    );
    expect(() => initialSelection(ambiguous, 'same')).toThrow(InvalidFixture);
    const conflict = collectFixtures(
      loaded(
        fixtureAnnotation({ fixtureName: 'a', fixtures: resource('a') }),
        fixtureAnnotation({ fixtureName: 'b', fixtures: resource('b') }),
      ),
    );
    expect(() => resolveSelection(conflict, initialSelection(conflict))).toThrow(InvalidFixture);
    expect(acquired).toEqual(['huge-slow']);
    expect(Layer.isLayer(composeFixtures([valueFixture(Marker, 'one')]))).toBe(true);
  });

  it('retains one combined parameter object; validates Bar shape, false and absence', () => {
    const bar: Bar = [
      { type: 'Bar', id: 'root', children: ['n'] },
      { type: 'Stepper', id: 'n', label: 'Count', bind: 'args.count', min: 0, max: 9, step: 1 },
    ];
    expect(
      scene({ fixtureName: 'a', fixtures: emptyFixture(), parameters: { construct: { bar }, layout: 'fullscreen' } })
        .parameters,
    ).toEqual({
      construct: { fixtureName: 'a', bar },
      layout: 'fullscreen',
    });
    expect(
      scene({ fixtureName: 'b', fixtures: emptyFixture(), parameters: { construct: { bar: false } } }).parameters
        .construct,
    ).toEqual({ fixtureName: 'b', bar: false });
    expect(Object.hasOwn(scene({ fixtureName: 'c', fixtures: emptyFixture() }).parameters.construct, 'bar')).toBe(
      false,
    );
    expect(validateConstructBar(undefined, 'Story')).toEqual({ state: 'absent' });
    expect(validateConstructBar(false, 'Story')).toEqual({ state: 'false' });
    expect(validateConstructBar([{ type: 'Bar', id: 'bad', children: ['bad'] }], 'Story').state).toBe('invalid');
    expect(validateConstructBar([{ type: 'Action', id: 'unrooted', label: 'A', action: 'a' }], 'Story').state).toBe(
      'invalid',
    );
  });

  it('derives Schema entities independently of ordering and identities', async () => {
    const Entity = Schema.Struct({ count: Schema.Int, name: Schema.String });
    const generate = (story: string, fixture: string, path: string) =>
      Effect.runPromise(generateEntity(Entity, story, fixture, path));
    const a = await Promise.all(['1', '2', '3'].map((p) => generate('story', 'fixture', p)));
    expect(await Promise.all(['3', '1', '2'].map((p) => generate('story', 'fixture', p)))).toEqual([a[2], a[0], a[1]]);
    expect(await generate('other', 'fixture', '1')).not.toEqual(a[0]);
    expect(await generate('story', 'other', '1')).not.toEqual(a[0]);
    expect(a.every((value) => Schema.is(Entity)(value))).toBe(true);
  });

  it('uses one typed Script runner for automatic and controlled play steps', async () => {
    const calls: string[] = [];
    type TestContext = ScriptContext & { args: { label: string } };
    const play = scriptPlay<TestContext>(
      step('one', (ctx) => {
        calls.push(ctx.args.label);
      }),
      step('two', () => {
        calls.push('two');
      }),
    );
    const run = async (mode: 'auto' | 'controlled') => {
      const loaded = {};
      let runner: ScriptHandle | undefined;
      bindScript(loaded, {
        mode,
        signal: new AbortController().signal,
        awaitIdle: async () => {
          calls.push('idle');
        },
        bind: (r) => {
          runner = r;
        },
      });
      // Unit test doesn't need a DOM; real CSF/DOM Script is exercised in T3.
      await play({ loaded, canvasElement: {} as HTMLElement, args: { label: 'one' } });
      if (!runner) throw new Error('Script did not bind');
      return runner;
    };
    const auto = await run('auto');
    expect(auto.state().cursor).toBe(2);
    expect(calls).toEqual(['one', 'idle', 'two', 'idle']);
    calls.length = 0;
    const controlled = await run('controlled');
    expect(calls).toEqual([]);
    await controlled.step();
    expect(controlled.state().cursor).toBe(1);
    await controlled.run();
    await controlled.run();
    expect(calls).toEqual(['one', 'idle', 'two', 'idle']);
  });
});
