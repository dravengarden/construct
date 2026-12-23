import {
  collectFixtures,
  composeFixtures,
  createFrame,
  defineAppRuntime,
  effectFixture,
  emptyFixture,
  fixtureAnnotation,
  initialSelection,
  MissingService,
  mergeFixtures,
  RenderCause,
  resolveSelection,
  seedTest,
  tracked,
  trackedStream,
  valueFixture,
} from '@construct/core';
import { Cause, Context, Effect, Option, Stream } from 'effect';
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity';
import { describe, expect, it } from 'vitest';

class Items extends Context.Service<Items, { readonly count: number }>()('test/Items') {}
class Player extends Context.Service<Player, { readonly titles: Stream.Stream<string> }>()('test/Player') {}
class Clockwork extends Context.Service<Clockwork, string>()('test/Clockwork') {}
const application = defineAppRuntime<Items | Player | Clockwork>();
const count = application.AppRuntime.atom(
  tracked(
    'count items',
    Effect.map(Items, (items) => items.count),
  ),
);
const clockwork = application.AppRuntime.atom(tracked('read clockwork', Clockwork));
const titles = application.AppRuntime.atom(
  trackedStream('watch titles', Stream.unwrap(Effect.map(Player, (player) => player.titles))),
);
const error = <A, E>(result: AsyncResult.AsyncResult<A, E>) =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(Cause.findErrorOption(result.cause)) : undefined;

describe('seedTest', () => {
  it('provides the given Services and fails any other read with MissingService', async () => {
    const registry = AtomRegistry.make();
    seedTest(application, registry, valueFixture(Items, { count: 3 }));
    for (const atom of [count, clockwork, titles]) registry.mount(atom as Atom.Atom<unknown>);
    await expect.poll(() => AsyncResult.isWaiting(registry.get(titles))).toBe(false);
    expect(AsyncResult.getOrThrow(registry.get(count))).toBe(3);
    expect(error(registry.get(clockwork))).toEqual(new MissingService({ service: 'test/Clockwork' }));
    // A stream reads its Service after the tracked boundary was entered.
    expect(error(registry.get(titles))).toEqual(new MissingService({ service: 'test/Player' }));
    registry.dispose();
  });

  it('takes a composed Fixture, and still fails the read of a Service that none of its members provides', async () => {
    const registry = AtomRegistry.make();
    seedTest(
      application,
      registry,
      composeFixtures([valueFixture(Items, { count: 3 }), valueFixture(Items, { count: 4 }), emptyFixture()]),
    );
    for (const atom of [count, clockwork]) registry.mount(atom as Atom.Atom<unknown>);
    await expect.poll(() => AsyncResult.isWaiting(registry.get(count))).toBe(false);
    expect(AsyncResult.getOrThrow(registry.get(count))).toBe(4);
    expect(error(registry.get(clockwork))).toEqual(new MissingService({ service: 'test/Clockwork' }));
    registry.dispose();
  });
});

it('a Frame remembers each missing Service with its reader, even after the atom is gone', async () => {
  const frame = createFrame(application, { layer: valueFixture(Items, { count: 1 }) });
  const unmount = frame.registry.mount(clockwork);
  await expect.poll(() => frame.missing()).toEqual([{ service: 'test/Clockwork', reader: 'read clockwork' }]);
  unmount();
  frame.registry.mount(count);
  expect(frame.missing()).toEqual([{ service: 'test/Clockwork', reader: 'read clockwork' }]);
  await frame.dispose();
});

it('a render failure names the missing Service or the original error', () => {
  expect(new RenderCause(Cause.fail(new MissingService({ service: 'test/Player' }))).message).toBe(
    'Effect render failure: missing Service test/Player',
  );
  expect(new RenderCause(Cause.die(new TypeError('bad'))).message).toBe('Effect render failure: TypeError: bad');
});

describe('overriding a preview Fixture in a story', () => {
  type Annotation = ReturnType<typeof fixtureAnnotation>;
  const compose = async (...annotations: Annotation[]) => {
    const loaded = {};
    const context = { abortSignal: new AbortController().signal, loaded };
    for (const annotation of annotations)
      for (const loader of annotation.loaders) Object.assign(loaded, await loader(context));
    const slots = collectFixtures(loaded);
    return resolveSelection(slots, initialSelection(slots));
  };
  const items = (value: number) => valueFixture(Items, { count: value });
  const acquired = effectFixture(Items, Effect.succeed({ count: 1 }));

  it('works between valueFixtures', async () => {
    const { layer } = await compose(
      fixtureAnnotation({ fixtureName: 'preview', fixtures: items(1) }),
      fixtureAnnotation({ fixtureName: 'story', fixtures: items(2) }),
    );
    const frame = createFrame(application, { layer });
    await expect.poll(() => frame.service(Items)?.count).toBe(2);
    await frame.dispose();
  });

  it('explains which Fixtures collide and what to do when one is an effectFixture', async () => {
    const run = compose(
      fixtureAnnotation({ fixtureName: 'preview', fixtures: acquired }),
      fixtureAnnotation({ fixtureName: 'story', fixtures: mergeFixtures(items(2), valueFixture(Clockwork, 'x')) }),
    );
    await expect(run).rejects.toMatchObject({
      _tag: 'InvalidFixture',
      message: expect.stringMatching(
        /^Overlapping resourceful provider: test\/Items comes from Fixture "preview" \(effectFixture\) and from Fixture "story" \(valueFixture\)\..*Use valueFixture in both/,
      ),
    });
  });
});

// The documented Effect behavior that Models and Connectors rely on.
describe('documented atom semantics', () => {
  it('AppRuntime.fn may start its Effect after the setter returned', async () => {
    const registry = AtomRegistry.make();
    const calls: string[] = [];
    // An app Layer with any asynchronous acquisition is not built yet at the
    // first call.
    seedTest(application, registry, effectFixture(Items, Effect.delay(Effect.succeed({ count: 1 }), 5)));
    const play = application.AppRuntime.fn(() =>
      tracked(
        'play',
        Effect.map(Items, () => {
          calls.push('play');
        }),
      ),
    );
    registry.mount(play);
    registry.set(play, undefined);
    calls.push('handler returned');
    await expect.poll(() => calls).toEqual(['handler returned', 'play']);
    registry.dispose();
  });

  it('atoms compare with Object.is unless given an equality', () => {
    const registry = AtomRegistry.make();
    const count = (atom: Atom.Writable<{ readonly id: number }>) => {
      let changes = 0;
      registry.subscribe(atom, () => {
        changes++;
      });
      registry.set(atom, { id: 1 });
      return changes;
    };
    expect(count(Atom.make({ id: 1 }))).toBe(1);
    expect(count(Atom.make({ id: 1 }).pipe(Atom.withEquality<{ readonly id: number }>((a, b) => a.id === b.id)))).toBe(
      0,
    );
    registry.dispose();
  });
});
