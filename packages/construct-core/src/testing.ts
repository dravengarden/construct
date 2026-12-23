import { type Application, FrameWork, WorkTracker } from '@construct/runtime';
import { Layer } from 'effect';
import type { AtomRegistry } from 'effect/reactivity';

type DeclaredFailure<Failure, E> = [unknown] extends [Failure]
  ? unknown
  : [Failure] extends [E]
    ? unknown
    : { readonly 'error that the application does not declare': Exclude<Failure, E> };

// Seeds a test's Registry with only the Services under test. `seedLive` keeps
// requiring the whole application, so an app entry cannot omit one by mistake.
// Reading a Service that is not in the Layer fails its tracked evaluation with
// MissingService, naming the Service; there is no fallback.
//
// A known error must be one that the application declares. A ClosedFixture, the
// type of any Fixture whose Services and errors were erased, has an unknown
// error and is accepted as it is.
export function seedTest<R, E, Provided extends R, Failure>(
  application: Application<R, E>,
  registry: AtomRegistry.AtomRegistry,
  services: Layer.Layer<Provided, Failure> & DeclaredFailure<Failure, E>,
): void {
  const partial = Layer.provideMerge(services, Layer.succeed(FrameWork, new WorkTracker()));
  // The one place where the requirement is erased. The missing part of R is
  // reported by the tracked boundary instead of the compiler.
  registry.set(application.layerAtom, partial as unknown as Layer.Layer<R | FrameWork, E>);
}
