import { valueFixture } from '@construct/core';
import { Effect, Stream } from 'effect';
import { Items } from '../src/items.service.ts';

export const Seeded = valueFixture(Items, {
  load: Effect.succeed([{ id: 'fixture', note: 'From a Fixture' }]),
  changes: Stream.make(1),
});
export const Loading = valueFixture(Items, { load: Effect.never, changes: Stream.never });
