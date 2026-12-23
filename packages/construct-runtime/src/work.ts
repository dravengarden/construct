import { Cause, Context, Effect, type Fiber, Schema, Stream } from 'effect';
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

// The Service keys that a failed evaluation could not find, whether or not a
// checked boundary already translated the defect.
export function missingServices(cause: Cause.Cause<unknown>): string[] {
  const keys = cause.reasons.flatMap((reason) => {
    if (Cause.isFailReason(reason) && reason.error instanceof MissingService) return [reason.error.service];
    if (Cause.isDieReason(reason) && Context.isServiceNotFoundError(reason.defect)) return [reason.defect.key];
    return [];
  });
  return [...new Set(keys)];
}

// Which evaluation asked for a Service that its runtime does not provide.
export interface MissingRead {
  readonly service: string;
  readonly reader: string;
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
  private readonly absent = new Map<string, MissingRead>();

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
  // Recorded at the evaluation, because a Connector may render the failure as
  // an ordinary error state or drop the result.
  recordMissing(reader: string, cause: Cause.Cause<unknown>): void {
    for (const service of missingServices(cause))
      this.absent.set(JSON.stringify([service, reader]), { service, reader });
  }
  missing(): MissingRead[] {
    return [...this.absent.values()];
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
        () => Effect.tapCause(effect, (cause) => Effect.sync(() => work.recordMissing(label, cause))),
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
        return stream.pipe(
          Stream.tapCause((cause) => Effect.sync(() => work.recordMissing(label, cause))),
          Stream.catchDefect((defect) =>
            Context.isServiceNotFoundError(defect)
              ? Stream.fail(new MissingService({ service: defect.key }))
              : Stream.die(defect),
          ),
        );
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
