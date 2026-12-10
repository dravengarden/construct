import { Context, Effect, type Fiber, Schema, Stream } from 'effect';
import type { Atom } from 'effect/reactivity';

export class MissingService extends Schema.TaggedError<MissingService>()('MissingService', {
  service: Schema.String,
}) {}
export class UnseededFrame extends Schema.TaggedError<UnseededFrame>()('UnseededFrame', {
  message: Schema.String,
}) {}

// Only the named Effect defect changes channel; preserve A, E and R.
export function checked<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | MissingService, R> {
  return Effect.catchDefect(effect, (defect) =>
    Context.isServiceNotFoundError(defect)
      ? Effect.fail(new MissingService({ service: defect.key }))
      : Effect.die(defect),
  );
}

type Work = {
  readonly label: string;
  readonly persistent: boolean;
  readonly fiber: Fiber.Fiber<unknown, unknown>;
};

export class WorkTracker {
  private readonly active = new Map<number, Work>();
  private readonly waiters = new Set<() => void>();
  private next = 0;
  private closing = false;

  begin(work: Work): () => void {
    if (this.closing) throw new Error('Frame work admission is closed');
    const id = this.next++;
    this.active.set(id, work);
    return () => {
      this.active.delete(id);
      if (this.active.size === 0) {
        for (const resolve of this.waiters) resolve();
        this.waiters.clear();
      }
    };
  }
  busy(includePersistent = false): string[] {
    return [...this.active.values()].filter((work) => includePersistent || !work.persistent).map((w) => w.label);
  }
  drained(): Promise<void> {
    if (!this.active.size) return Promise.resolve();
    return new Promise((resolve) => this.waiters.add(resolve));
  }
  // The Frame owns cancellation, including work forked by a scoped service
  // rather than a Registry atom. Never wait for a persistent fiber to finish
  // naturally, and never close services while evaluations are still alive.
  stop(): Fiber.Fiber<unknown, unknown>[] {
    this.closing = true;
    return [...new Set([...this.active.values()].map((w) => w.fiber))];
  }
}
export class FrameWork extends Context.Service<FrameWork, WorkTracker>()('construct/FrameWork') {}

export function tracked<A, E, R>(label: string, effect: Effect.Effect<A, E, R>, persistent = false) {
  return checked(
    Effect.gen(function* () {
      const work = yield* FrameWork;
      const fiber = yield* Effect.fiber;
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => work.begin({ label, persistent, fiber })),
        () => effect,
        (release) => Effect.sync(release),
      );
    }),
  );
}

export function trackedStream<A, E, R>(label: string, stream: Stream.Stream<A, E, R>, persistent = false) {
  return Stream.unwrap(
    checked(
      Effect.gen(function* () {
        const work = yield* FrameWork;
        const fiber = yield* Effect.fiber;
        yield* Effect.acquireRelease(
          Effect.sync(() => work.begin({ label, persistent, fiber })),
          (release) => Effect.sync(release),
        );
        return stream;
      }),
    ),
  );
}

// Annotation metadata, not a Registry or application state.
const persistentAtoms = new WeakSet<object>();
export function persistent<A extends Atom.Atom<unknown>>(atom: A): A {
  persistentAtoms.add(atom);
  return atom;
}
export function isPersistent(atom: object): boolean {
  return persistentAtoms.has(atom);
}
