import { scheduleTask } from '@effect/atom-react';
import { Clock, Context, Effect, Exit, Fiber, Layer, Option, Scope } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { type AppLayer, AppRuntime, type AtomSeed, type Fixture, frameLayerAtom } from '../matrix/app-runtime';
import { checked, FrameWork, isPersistent, WorkTracker } from './work';

export function composeFixtures(layers: readonly Fixture[]): Fixture {
  // Later wins: provideMerge(later, earlier), not the reverse.
  return layers.reduce<Fixture>((earlier, later) => Layer.provideMerge(later, earlier), Layer.empty);
}

export function createFrame(fixtures: readonly Fixture[], atoms: readonly AtomSeed[] = [], clock?: Clock.Clock) {
  const work = new WorkTracker();
  const scope = Scope.makeUnsafe();
  const complete = Layer.mergeAll(
    composeFixtures(fixtures),
    Layer.succeed(FrameWork, work),
    clock ? Layer.succeed(Clock.Clock, clock) : Layer.empty,
  );
  // R is lost at the story mount boundary, but not inside Model or Layer code.
  // AtomRuntime internally creates an evaluation Scope. Own the Fixture scope
  // explicitly here because Registry.dispose() is synchronous/fire-and-forget.
  const seeded = Layer.effectContext(
    checked(
      Effect.gen(function* () {
        // AtomRuntime's own layer-build evaluation isn't interrupted by registry
        // disposal. Fork construction in the explicit Frame scope so an
        // interruptible in-progress acquisition is cancelled too.
        const build = yield* Effect.forkIn(Layer.buildWithScope(complete, scope), scope);
        return yield* Fiber.join(build);
      }),
    ),
  ) as unknown as AppLayer;
  const registry = AtomRegistry.make({
    initialValues: [[frameLayerAtom, seeded]],
    scheduleTask,
    defaultIdleTTL: 0,
    timeoutResolution: 1,
  });
  for (const apply of atoms) apply(registry);
  registry.mount(AppRuntime);
  let disposed = false;
  let closing: Promise<void> | undefined;
  return {
    registry,
    work,
    scope,
    get disposed() {
      return disposed;
    },
    pendingAtoms(): string[] {
      return [...registry.getNodes().values()].flatMap((node) => {
        if (isPersistent(node.atom)) return [];
        const value = node.valueOption();
        if (Option.isSome(value) && AsyncResult.isAsyncResult(value.value) && AsyncResult.isWaiting(value.value)) {
          return [node.atom.label?.[0] ?? 'atom evaluation'];
        }
        return [];
      });
    },
    service<I, S>(tag: Context.Key<I, S>): S | undefined {
      const result = registry.get(AppRuntime);
      if (!AsyncResult.isSuccess(result)) return undefined;
      return Option.getOrUndefined(Context.getOption(result.value, tag));
    },
    dispose(): Promise<void> {
      if (closing) return closing;
      disposed = true;
      registry.dispose();
      closing = work.drained().then(() => Effect.runPromise(Scope.close(scope, Exit.void)));
      return closing;
    },
  };
}
export type Frame = ReturnType<typeof createFrame>;
