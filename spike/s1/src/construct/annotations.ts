import type { AtomSeed, Fixture } from '../matrix/app-runtime';

export interface FixtureAnnotation {
  fixtureName: string;
  fixtures: Fixture;
  atoms?: readonly AtomSeed[];
}

// Storybook 11's CSF4 addon type extension only knows args, parameters,
// globals and tags; arbitrary annotation fields are not normalized into
// StoryContext. Keep Layer values in closure-returned symbol-keyed loader
// data; only names are parameters. Extend concatenates loaders in order.
const slotDescription = 'construct/fixture';
export function fixtureAnnotation(annotation: FixtureAnnotation) {
  const key = Symbol(slotDescription);
  return {
    loaders: [() => ({ [key]: annotation })],
    parameters: { constructFixture: annotation.fixtureName },
  };
}
export function collectFixtures(loaded: object): FixtureAnnotation[] {
  return Object.getOwnPropertySymbols(loaded)
    .filter((key) => key.description === slotDescription)
    .map((key) => Reflect.get(loaded, key) as FixtureAnnotation);
}

// Spread this annotation into the literal meta.story({...}) object. The
// unbound wrapper attempt is retained in tests/typing.case.tsx; the native
// meta.story contextual types are preserved by this form.
export function scene(annotation: FixtureAnnotation) {
  return { ...fixtureAnnotation(annotation), tags: ['scene'] };
}
