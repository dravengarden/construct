import { Effect, Layer } from 'effect';
import { Atom, type AtomRegistry } from 'effect/reactivity';
import { FrameWork, type MissingService, UnseededFrame, WorkTracker } from './work';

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
