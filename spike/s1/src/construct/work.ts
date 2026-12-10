import { Context, Effect, Schema } from 'effect';
import type { Atom } from 'effect/reactivity';

export class MissingService extends Schema.TaggedError<MissingService>()('MissingService', {
  service: Schema.String,
}) {}

export class UnseededFrame extends Schema.TaggedError<UnseededFrame>()('UnseededFrame', {
  message: Schema.String,
}) {}

// Effect retains R here; only the framework mount boundary erases it.
export function checked<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | MissingService, R> {
  return Effect.catchDefect(effect, (defect) =>
    Context.isServiceNotFoundError(defect)
      ? Effect.fail(new MissingService({ service: defect.key }))
      : Effect.die(defect),
  );
}

export class WorkTracker {
  private nextId = 0;
  private readonly waiters = new Set<() => void>();
  private readonly work = new Map<number, { label: string; persistent: boolean }>();
  begin(label: string, persistent = false): () => void {
    const id = this.nextId++;
    this.work.set(id, { label, persistent });
    return () => {
      this.work.delete(id);
      if (!this.work.size) {
        for (const resolve of this.waiters) resolve();
        this.waiters.clear();
      }
    };
  }
  drained(): Promise<void> {
    if (!this.work.size) return Promise.resolve();
    return new Promise((resolve) => this.waiters.add(resolve));
  }
  busy(includePersistent = false): string[] {
    return [...this.work.values()].filter((work) => includePersistent || !work.persistent).map((work) => work.label);
  }
}

export class FrameWork extends Context.Service<FrameWork, WorkTracker>()('construct/FrameWork') {}

export function tracked<A, E, R>(label: string, effect: Effect.Effect<A, E, R>, persistent = false) {
  return checked(
    Effect.gen(function* () {
      const tracker = yield* FrameWork;
      return yield* Effect.acquireUseRelease(
        Effect.sync(() => tracker.begin(label, persistent)),
        () => effect,
        (release) => Effect.sync(release),
      );
    }),
  );
}

const persistentAtoms = new WeakSet<object>();
export function persistent<A extends Atom.Atom<unknown>>(atom: A): A {
  persistentAtoms.add(atom);
  return atom;
}
export function isPersistent(atom: object): boolean {
  return persistentAtoms.has(atom);
}
