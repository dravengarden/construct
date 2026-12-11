import { Clock, Context, Effect, Exit, Fiber, Layer, Option, Scope } from 'effect';
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity';
import { RenderCause } from './bridge';
import { type AtomSeed, type ClosedFixture, InvalidFixture, providersOf, verifyProviders } from './fixture';
import { checked, FrameWork, isPersistent, type MissingService, tracked, UnseededFrame, WorkTracker } from './work';

type RuntimeError = MissingService | UnseededFrame;
type AppLayer<R, E> = Layer.Layer<R | FrameWork, E | RuntimeError>;
export interface Application<R, E> {
  readonly layerAtom: Atom.Writable<AppLayer<R, E> | undefined>;
  readonly AppRuntime: Atom.AtomRuntime<R | FrameWork, E | RuntimeError>;
  readonly seedLive: (registry: AtomRegistry.AtomRegistry, live: Layer.Layer<R, E>) => void;
}

// Call once in the adopter's app-runtime module. A layer is never selected
// inside a Model; the app entry or Frame explicitly seeds the Registry.
export function defineAppRuntime<R, E = never>(): Application<R, E> {
  const unseeded = Layer.effectContext<R | FrameWork, UnseededFrame, never>(
    Effect.fail(new UnseededFrame({ message: 'AppRuntime layer atom was not seeded' })),
  );
  const layerAtom = Atom.keepAlive(Atom.make<AppLayer<R, E> | undefined>(undefined));
  const AppRuntime = Atom.keepAlive(Atom.runtime((get) => get(layerAtom) ?? unseeded));
  return {
    layerAtom,
    AppRuntime,
    seedLive: (registry, live) =>
      registry.set(layerAtom, Layer.provideMerge(live, Layer.succeed(FrameWork, new WorkTracker()))),
  };
}

export interface FrameOptions {
  readonly layer: ClosedFixture;
  readonly atoms?: readonly AtomSeed[];
  readonly clock?: Clock.Clock;
  readonly scheduleTask?: (f: () => void) => () => void;
}

export function createFrame<R, E>(app: Application<R, E>, options: FrameOptions) {
  // Before any Scope/fiber/acquisition exists, reject unverified, overlapping
  // or infrastructure-shadowing Fixture providers.
  verifyProviders([options.layer]);
  for (const p of providersOf(options.layer)) {
    if (p.key === FrameWork.key || p.key === Clock.Clock.key) {
      throw new InvalidFixture({ message: `Reserved Frame service: ${p.key}` });
    }
  }

  const scope = Scope.makeUnsafe();
  const work = new WorkTracker();
  const environment = options.clock
    ? Layer.merge(Layer.succeed(FrameWork, work), Layer.succeed(Clock.Clock, options.clock))
    : Layer.succeed(FrameWork, work);
  // UI stories erase R. The checked authoring and Model boundaries retain R;
  // translate unprovided services at the render/evaluation boundary instead.
  const fixture = options.layer as unknown as Layer.Layer<R, E>;
  const complete = Layer.provideMerge(fixture, environment);
  let closing: Promise<void> | undefined;
  let disposed = false;
  let build: Fiber.Fiber<Context.Context<R | FrameWork>, E | MissingService> | undefined;
  const seeded = Layer.effectContext(
    checked(
      Effect.gen(function* () {
        if (disposed) return yield* Effect.interrupt;
        const fiber = yield* Effect.forkIn(checked(Layer.buildWithScope(complete, scope)), scope);
        build = fiber;
        if (disposed) {
          yield* Fiber.interrupt(fiber);
          return yield* Effect.interrupt;
        }
        return yield* Fiber.join(fiber);
      }),
    ),
  );
  const registry = AtomRegistry.make({
    initialValues: [[app.layerAtom, seeded]],
    scheduleTask: options.scheduleTask,
    defaultIdleTTL: 0,
    timeoutResolution: 1,
  });
  for (const seed of options.atoms ?? []) seed(registry);
  registry.mount(app.AppRuntime);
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
      const result = registry.get(app.AppRuntime);
      if (!AsyncResult.isSuccess(result)) return undefined;
      return Option.getOrUndefined(Context.getOption(result.value, tag));
    },
    async runOperation<A, E2, R2>(label: string, operation: Effect.Effect<A, E2, R2>, signal: AbortSignal): Promise<A> {
      if (disposed || signal.aborted) throw new Error('Frame operation retired');
      const result = registry.get(app.AppRuntime);
      if (AsyncResult.isFailure(result)) throw new RenderCause(result.cause);
      if (!AsyncResult.isSuccess(result)) throw new Error('Frame runtime is not ready');
      // The actual already-built AppRuntime Context, Registry and Scope.
      // Each operation has its own evaluation fiber, tracked by this Frame.
      // The adapter erases R at this boundary; checked() retains the named
      // missing-service error if a binding requires an unseeded service.
      const context = Context.add(Context.add(result.value, Scope.Scope, scope), AtomRegistry.AtomRegistry, registry);
      const exit = await Effect.runPromiseExitWith(context as unknown as Context.Context<R2 | FrameWork>)(
        tracked(label, operation),
        { signal },
      );
      if (Exit.isFailure(exit)) throw new RenderCause(exit.cause);
      return exit.value;
    },
    dispose(): Promise<void> {
      if (closing) return closing;
      disposed = true;
      const fibers = work.stop();
      if (build) fibers.push(build);
      registry.dispose();
      closing = (async () => {
        try {
          await Effect.runPromise(Fiber.interruptAll(new Set(fibers)));
          await work.drained();
        } finally {
          // Native Registry.dispose is synchronous. This is the actual awaited
          // acquisition lifetime, including async resource finalizers.
          await Effect.runPromise(Scope.close(scope, Exit.void));
        }
      })();
      return closing;
    },
  };
}

export type Frame = ReturnType<typeof createFrame>;
