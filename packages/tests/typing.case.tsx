// Compile-only native CSF 4 and Effect boundary contracts.
import {
  type ConstructParameters,
  defineAppRuntime,
  effectFixture,
  emptyFixture,
  scene,
  seed,
  tracked,
  valueFixture,
} from '@construct/core';
import { frame } from '@construct/core/canvas';
import { definePreview } from '@storybook/react-vite';
import { Context, Effect } from 'effect';
import { Atom } from 'effect/reactivity';

class Data extends Context.Service<Data, { readonly count: number }>()('typing/Data') {}
class Other extends Context.Service<Other, { readonly value: number }>()('typing/Other') {}

const preview = definePreview({ addons: [] }).type<{ parameters: ConstructParameters }>();
function Count({ count, label }: { count: number; label: string }) {
  return (
    <div>
      {count}: {label}
    </div>
  );
}
const meta = preview.meta({ component: Count, title: 'Typing', args: { count: 1, label: 'one' } });
const fixture = valueFixture(Data, { count: 1 });
const countAtom = Atom.make(0);
meta.story({
  ...scene({
    fixtureName: 'seeded',
    fixtures: fixture,
    atoms: [seed(countAtom, 2)],
    parameters: { construct: { bar: false } },
  }),
  args: { count: 2 },
  render: (args) => <Count {...args} />,
  play: ({ args, canvas }) => {
    const count: number = args.count;
    const label: string = args.label;
    // @ts-expect-error native contextual type is preserved
    const wrong: string = args.count;
    // @ts-expect-error no undeclared args
    args.nonexistent;
    void [count, label, wrong, canvas];
  },
});
// @ts-expect-error wrong arg type
meta.story({ ...scene({ fixtureName: 'seeded', fixtures: fixture }), args: { count: 'x' } });
// @ts-expect-error Scene requires a Fixture
scene({ fixtureName: 'missing' });
// @ts-expect-error standalone atom seed preserves write type
seed(countAtom, 'bad');
// @ts-expect-error cannot provide a caller-defined Fixture name parameter
scene({ fixtureName: 'a', fixtures: emptyFixture(), parameters: { construct: { fixtureName: 'b' } } });
scene({
  fixtureName: 'a',
  fixtures: emptyFixture(),
  // @ts-expect-error invalid typed Bar item
  parameters: { construct: { bar: [{ id: 'x', type: 'Unknown' }] } },
});
scene({
  fixtureName: 'unclosed',
  // @ts-expect-error open R cannot cross the mount boundary
  fixtures: effectFixture(
    Other,
    Effect.map(Data, (data) => ({ value: data.count })),
  ),
});
// @ts-expect-error missing R outside renderer
Effect.runPromise(Data);

// The app owns one runtime; another service cannot be smuggled into a Model.
const application = defineAppRuntime<Data>();
application.AppRuntime.atom(tracked('read', Data));
// @ts-expect-error Other is not in this application's R
application.AppRuntime.atom(Other);

// Canvas accepts actual CSF 4 factories and catalogue ids only.
const indexedStory = meta.story({ ...scene({ fixtureName: 'typed', fixtures: emptyFixture() }) });
frame('State', indexedStory, { device: 'iphone18Pro', theme: 'dark' });
// @ts-expect-error unknown catalogue device
frame('Invalid', indexedStory, { device: 'not-a-device' });
// @ts-expect-error a framework component is not a Story reference
frame('Invalid', Count, { device: 'iphone18Pro' });
