import { Effect, Layer, Stream } from 'effect';
import { Items } from './items.service.ts';

export const ItemsLive = Layer.succeed(Items, {
  load: Effect.succeed([{ id: 'live' }]),
  changes: Stream.make(1, 2, 3),
});
