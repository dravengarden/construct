// Compile-only native CSF 4 and Effect boundary contracts.
import {
  bindSetting,
  type ConstructParameters,
  defineAppRuntime,
  effectFixture,
  emptyFixture,
  scene,
  seed,
  seedTest,
  tracked,
  valueFixture,
} from '@construct/core';
import { canvas, frame, section, variants } from '@construct/core/canvas';
import { defineVariant } from '@construct/core/variant';
import { definePreview } from '@storybook/react-vite';
import { Context, Effect } from 'effect';
import { Atom, type AtomRegistry } from 'effect/reactivity';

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

const first = frame('First', indexedStory, { device: 'iphone18Pro' });
const second = frame('Second', indexedStory, { device: 'desktop-1280' });
canvas({
  title: 'Flow',
  sections: [
    section('Old', [first]),
    section('Sequence', [first, second, variants(indexedStory, './drafts/a/*.variant.tsx')], {
      flow: ['First', 'Second'],
    }),
  ],
});
// @ts-expect-error a Flow cannot name an unknown Frame
section('Wrong', [first, second], { flow: ['First', 'Missing'] });
// @ts-expect-error a Flow needs at least two members
section('Short', [first], { flow: ['First'] });
defineVariant(indexedStory, {
  args: { count: 4 },
  fixture: 'large',
  modules: [
    { from: '../a.ts', to: './a/a.ts' },
    { from: '../b.ts', to: './a/b.ts' },
  ],
});
defineVariant(indexedStory, { selection: [{ slot: 'data', fixture: 'empty' }] });
// @ts-expect-error native Story args cannot be widened to unrelated types
defineVariant(indexedStory, { args: { count: 'bad' } });
// @ts-expect-error unknown native Story arg
defineVariant(indexedStory, { args: { unexpected: true } });
// @ts-expect-error mutually exclusive fixture inputs
defineVariant(indexedStory, { fixture: 'a', selection: [] });
// @ts-expect-error not a native Story
defineVariant(Count, { fixture: 'a' });

// P2 runtime controls bind the atom's real scalar write type.
const modeAtom = Atom.make<'normal' | 'large'>('normal');
bindSetting(countAtom, { key: 'count', label: 'Count', type: 'number', min: 0, step: 1 });
bindSetting(modeAtom, { key: 'mode', label: 'Mode', type: 'select', options: ['normal', 'large'] });
// @ts-expect-error wrong scalar kind
bindSetting(countAtom, { key: 'count', label: 'Count', type: 'boolean' });
// @ts-expect-error an enum atom is not an arbitrary text setting
bindSetting(modeAtom, { key: 'mode', label: 'Mode', type: 'text' });
// @ts-expect-error select option not in the atom's write type
bindSetting(modeAtom, { key: 'mode', label: 'Mode', type: 'select', options: ['other'] });

// A test may omit Services of the application, but not add foreign ones or
// leave a dependency open.
declare const registry: AtomRegistry.AtomRegistry;
const pair = defineAppRuntime<Data | Other>();
seedTest(pair, registry, valueFixture(Data, { count: 1 }));
// @ts-expect-error Other is not a Service of this application
seedTest(application, registry, valueFixture(Other, { value: 1 }));
// @ts-expect-error seedLive still requires every Service
pair.seedLive(registry, valueFixture(Data, { count: 1 }));
seedTest(
  pair,
  registry,
  // @ts-expect-error the Layer itself must be complete
  effectFixture(
    Other,
    Effect.map(Data, (data) => ({ value: data.count })),
  ),
);
