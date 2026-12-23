import { tracked } from '@construct/runtime';
import { Clock, Effect } from 'effect';
import { Atom } from 'effect/reactivity';
import { AppRuntime } from './app-runtime';
import { Marker, Tasks } from './task.service';

export const selection = Atom.make(0);
export const tasks = AppRuntime.atom(
  tracked(
    'load tasks',
    Effect.gen(function* () {
      const service = yield* Tasks;
      return { fixture: service.fixture, items: yield* service.load };
    }),
  ),
);
export const marker = AppRuntime.atom(tracked('read marker', Marker));
export const clockReading = AppRuntime.atom(
  tracked(
    'clock observation',
    Effect.gen(function* () {
      return { date: yield* Clock.currentTimeMillis, performance: Number(yield* Clock.monotonicTimeNanos) / 1_000_000 };
    }),
  ),
);
