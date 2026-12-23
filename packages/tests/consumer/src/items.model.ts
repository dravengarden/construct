import { persistent, tracked, trackedStream } from '@construct/runtime';
import { Effect, Stream } from 'effect';
import { AppRuntime } from '@/app-runtime.ts';
import { Items } from './items.service.ts';

export const items = AppRuntime.atom(
  tracked(
    'load items',
    Effect.gen(function* () {
      return yield* (yield* Items).load;
    }),
  ),
);
export const changes = persistent(
  AppRuntime.atom(trackedStream('watch items', Stream.unwrap(Effect.map(Items, (service) => service.changes)), true)),
);
