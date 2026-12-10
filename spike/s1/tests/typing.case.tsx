// Compile-only regressions: this file is never executed by a runner.

import type { ReactRenderer, ReactTypes } from '@storybook/react';
import { Context, Effect, Layer } from 'effect';
import type { Args, StoryAnnotations } from 'storybook/internal/types';
import preview from '../.storybook/preview';
import { type FixtureAnnotation, scene } from '../src/construct/annotations';
import { AppRuntime, seed } from '../src/matrix/app-runtime';
import { ReviewData } from '../src/matrix/review.service';
import { queryAtom } from '../src/matrix/search/review-search.model';

function Count({ count, label }: { count: number; label: string }) {
  return (
    <div>
      {count}: {label}
    </div>
  );
}
const meta = preview.meta({ component: Count, title: 'Typing', args: { count: 1, label: 'label' } });
const fixture = { fixtureName: 'empty', fixtures: Layer.empty };

// The proposal's literal wrapper with a free generic loses meta's full
// renderer/Args context. Record the failed hypothesis, not an any-cast.
declare function proposedScene<A extends Args, R = Partial<A>>(
  input: StoryAnnotations<ReactRenderer, A, R> & FixtureAnnotation,
): StoryAnnotations<ReactRenderer, A, R>;
meta.story(
  // @ts-expect-error CSF4 ReactTypes/MetaTypes are not the free ReactRenderer generic.
  proposedScene({ ...fixture, args: { count: 2 }, render: (args) => <Count count={args.count} label="test" /> }),
);

// Making the renderer itself generic still doesn't propagate the MetaTypes
// args into the input callback. A generic identity return can be admitted
// by meta.story, but its play context is unknown, not the meta's props.
declare function proposedGeneric<
  T extends ReactTypes,
  R = Partial<T['args']>,
  I extends StoryAnnotations<T, T['args'], R> = StoryAnnotations<T, T['args'], R>,
>(input: I & FixtureAnnotation): I;
meta.story(
  proposedGeneric({
    ...fixture,
    args: { count: 2 },
    play: ({ args }) => {
      // @ts-expect-error the callback sees unknown instead of Count props.
      const count: number = args.count;
      void count;
    },
  }),
);

meta.story({
  ...scene(fixture),
  args: { count: 2 },
  render: (args) => <Count {...args} />,
  play: ({ args, canvas }) => {
    const count: number = args.count;
    const label: string = args.label;
    // @ts-expect-error args are specific, not any.
    const wrong: string = args.count;
    // @ts-expect-error no unknown args through the annotation.
    args.nonexistent;
    void [count, label, wrong, canvas];
  },
});
// @ts-expect-error wrong arg type.
meta.story({ ...scene(fixture), args: { count: 'x' } });
// @ts-expect-error fixture is mandatory in scene builder.
scene({ fixtureName: 'missing' });
// @ts-expect-error typed initial atom seed.
seed(queryAtom, 123);

// R remains visible outside the renderer boundary.
// @ts-expect-error no provider for ReviewData.
Effect.runPromise(ReviewData);
class Alien extends Context.Service<Alien, { x: number }>()('Alien') {}
// @ts-expect-error not an AppRuntime service.
AppRuntime.atom(Alien);
scene({
  fixtureName: 'unprovided',
  // @ts-expect-error dependent fixture is not closed.
  fixtures: Layer.effect(
    Alien,
    Effect.map(ReviewData, () => ({ x: 1 })),
  ),
});
