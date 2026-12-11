import { effectFixture, generateEntity, valueFixture } from '@construct/core';
import { Effect } from 'effect';
import { recordTrace } from '../trace';
import { ReadUnavailable, Task } from './task.domain';
import { Marker, Tasks } from './task.service';

const curated: readonly Task[] = [
  { title: 'Prepare workspace', status: 'Done' },
  { title: 'Review proposed change', status: 'Review' },
  { title: 'Share feedback', status: 'Open' },
];
export const acquisitionAudit = { acquired: [] as string[], released: [] as string[] };
export const graphBoot = { date: Date.now(), locale: Intl.DateTimeFormat().resolvedOptions().locale };
export function marker(name: string) {
  return valueFixture(Marker, name);
}
export function tasksFixture(name: string, options: { latency?: number; count?: number; failure?: boolean } = {}) {
  return effectFixture(
    Tasks,
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          acquisitionAudit.acquired.push(name);
          recordTrace(`acquire:${name}`);
        }),
        () =>
          Effect.gen(function* () {
            recordTrace(`release-start:${name}`);
            yield* Effect.sleep(25);
            acquisitionAudit.released.push(name);
            recordTrace(`release-end:${name}`);
          }),
      );
      const data =
        options.count === undefined
          ? curated
          : yield* Effect.forEach(
              Array.from({ length: options.count }, (_, i) => i),
              (i) =>
                generateEntity(Task, 'example/overview', name, `task/${i}`).pipe(
                  Effect.map((value) => ({ ...value, title: `Task ${i + 1} — ${value.status}` })),
                  Effect.orDie,
                ),
            );
      const load = Effect.gen(function* () {
        yield* Effect.sleep(options.latency ?? 30);
        if (options.failure) return yield* new ReadUnavailable({ message: 'Fixture unavailable' });
        return data;
      });
      return { fixture: name, load };
    }),
  );
}
export const Base = tasksFixture('base');
export const MeasurementQueue = tasksFixture('measurement-queue', { count: 96, latency: 150 });
export const alternatives = {
  empty: { layer: tasksFixture('empty', { count: 0 }) },
  huge: {
    layer: tasksFixture('huge', { count: 24 }),
    latency: { slow: tasksFixture('huge-slow', { count: 24, latency: 120 }) },
  },
};
export const latency = { slow: tasksFixture('base-slow', { latency: 120 }) };
export const failures = { unavailable: tasksFixture('failure', { failure: true }) };
