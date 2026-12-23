import { type Application, FrameWork, WorkTracker } from '@construct/runtime';
import { Layer } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

// Seeds a test's Registry with only the Services under test. `seedLive` keeps
// requiring the whole application, so an app entry cannot omit one by mistake.
// Reading a Service that is not in the Layer fails its tracked evaluation with
// MissingService, naming the Service; there is no fallback.
export function seedTest<R, E, Provided extends R, Failure extends E>(
  application: Application<R, E>,
  registry: AtomRegistry.AtomRegistry,
  services: Layer.Layer<Provided, Failure>,
): void {
  const partial = Layer.provideMerge(services, Layer.succeed(FrameWork, new WorkTracker()));
  // The one place where the requirement is erased. The missing part of R is
  // reported by the tracked boundary instead of the compiler.
  registry.set(application.layerAtom, partial as unknown as Layer.Layer<R | FrameWork, E>);
}
