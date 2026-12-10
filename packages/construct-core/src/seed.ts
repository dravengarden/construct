import { Arbitrary, Effect, type Schema } from 'effect';

// A seed is a function of identity, not a shared PRNG or generation order.
export function entitySeed(storyId: string, fixtureName: string, entityPath: string): number {
  let hash = 2166136261;
  for (const ch of JSON.stringify([storyId, fixtureName, entityPath])) {
    hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619);
  }
  return hash >>> 0;
}

export function generateEntity<S extends Schema.Constraint>(
  schema: S,
  storyId: string,
  fixtureName: string,
  entityPath: string,
) {
  return Arbitrary.sampleEffect(Arbitrary.schema(schema), {
    count: 1,
    seed: entitySeed(storyId, fixtureName, entityPath),
  }).pipe(
    Effect.map((values) => {
      if (values.length !== 1) throw new Error('Expected one generated entity');
      return values[0] as S['Type'];
    }),
  );
}
