import { Effect, Layer } from 'effect';
import { Atom, type AtomRegistry } from 'effect/reactivity';
import { type FrameWork, type MissingService, UnseededFrame } from '../construct/work';
import type { ReviewUnavailable } from './review.domain';
import type { FixtureMarker, ReviewData } from './review.service';

export type AppServices = ReviewData | FixtureMarker | FrameWork;
export type FrameError = MissingService | UnseededFrame | ReviewUnavailable;
export type Fixture = Layer.Layer<never, FrameError, never>;
export type AppLayer = Layer.Layer<AppServices, FrameError>;

// No live default. A registry that is not seeded fails in the error channel.
const unseeded = Layer.effectContext<AppServices, UnseededFrame, never>(
  Effect.fail(new UnseededFrame({ message: 'Frame layer was not seeded' })),
);
export const frameLayerAtom = Atom.keepAlive(Atom.make<AppLayer | undefined>(undefined));
export const AppRuntime = Atom.keepAlive(Atom.runtime((get) => get(frameLayerAtom) ?? unseeded));

// Type-erased heterogeneous collection with a checked constructor. No casts at
// author sites; values are not service Layers and are seeded independently.
export type AtomSeed = (registry: AtomRegistry.AtomRegistry) => void;
export function seed<A>(atom: Atom.Writable<A, A>, value: NoInfer<A>): AtomSeed {
  return (registry) => registry.set(atom, value);
}
