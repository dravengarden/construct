import { Effect, Stream, SubscriptionRef } from 'effect';
import { Atom } from 'effect/reactivity';
import { checked, FrameWork, persistent } from '../construct/work';
import { AppRuntime } from './app-runtime';
import { FixtureMarker, ReviewData } from './review.service';

// Independently mounted persistent model observing the same mutable service as
// the commit and search models. No additional Layer/runtime.
export const requestCount = persistent(
  AppRuntime.atom(
    Stream.unwrap(
      checked(
        Effect.gen(function* () {
          const data = yield* ReviewData;
          const work = yield* FrameWork;
          return SubscriptionRef.changes(data.calls).pipe(
            Stream.ensuring(Effect.sync(work.begin('persistent request count', true))),
          );
        }),
      ),
    ),
  ).pipe(Atom.withLabel('persistent request count')),
);
export const markerName = AppRuntime.atom(checked(Effect.map(FixtureMarker, (marker) => marker.name)));
