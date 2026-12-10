import { Context, type Effect, Layer, Schema, type Scope } from 'effect';
import type { Atom, AtomRegistry } from 'effect/reactivity';

export class InvalidFixture extends Schema.TaggedError<InvalidFixture>()('InvalidFixture', {
  message: Schema.String,
}) {}

const proofKey: unique symbol = Symbol('construct/verified-fixture');
const seal = Object.freeze({});
type Provider = Readonly<{ key: string; resourceful: boolean }>;

// The proof is bound to the exact, immutable Layer produced by the constructor.
// Neither a caller-provided manifest nor a copied property can attest another Layer.
class Proof {
  #layer: object;
  #providers: readonly Provider[];

  constructor(token: object, layer: object, providers: readonly Provider[]) {
    if (token !== seal) throw new InvalidFixture({ message: 'Unverified Fixture construction' });
    this.#layer = layer;
    this.#providers = Object.freeze(providers.map((p) => Object.freeze({ ...p })));
    Object.freeze(this);
  }

  static read(proof: unknown, layer: object): readonly Provider[] {
    if (!(proof instanceof Proof) || !(#layer in proof) || proof.#layer !== layer) {
      throw new InvalidFixture({ message: 'Missing or mismatched Fixture provenance' });
    }
    return proof.#providers;
  }
}

export type Fixture<Out, E = never, In = never> = Layer.Layer<Out, E, In> & {
  readonly [proofKey]: Proof;
};
export type ClosedFixture = Fixture<never, unknown, never>;

function attest<O, E, I>(layer: Layer.Layer<O, E, I>, providers: readonly Provider[]): Fixture<O, E, I> {
  Object.defineProperty(layer, proofKey, { value: new Proof(seal, layer, providers) });
  return Object.freeze(layer) as Fixture<O, E, I>;
}

export function providersOf(value: unknown): readonly Provider[] {
  if (!Layer.isLayer(value) || !Object.isFrozen(value)) {
    throw new InvalidFixture({ message: 'Only verified Fixture constructors/combinators are accepted' });
  }
  return Proof.read(Object.getOwnPropertyDescriptor(value, proofKey)?.value, value);
}

export function emptyFixture(): Fixture<never> {
  // Do not brand or mutate Effect's shared Layer.empty singleton.
  return attest(Layer.succeedContext(Context.empty()), []);
}

export function valueFixture<I, S>(tag: Context.Key<I, S>, value: NoInfer<S>): Fixture<I> {
  return attest(Layer.succeed(tag, value), [{ key: tag.key, resourceful: false }]);
}

// Effectful leaves are conservatively resourceful. Provider bodies are subject
// to the closed construction boundary (no hidden Layer builds/provision).
export function effectFixture<I, S, E, R>(
  tag: Context.Key<I, S>,
  acquire: Effect.Effect<NoInfer<S>, E, R>,
): Fixture<I, E, Exclude<R, Scope.Scope>> {
  return attest(Layer.effect(tag, acquire), [{ key: tag.key, resourceful: true }]);
}

export function mergeFixtures<A, EA, IA, B, EB, IB>(
  a: Fixture<A, EA, IA>,
  b: Fixture<B, EB, IB>,
): Fixture<A | B, EA | EB, IA | IB> {
  return attest(Layer.merge(a, b), [...providersOf(a), ...providersOf(b)]);
}

export function provideFixture<A, EA, IA, B, EB, IB>(
  layer: Fixture<A, EA, IA>,
  dependency: Fixture<B, EB, IB>,
): Fixture<A, EA | EB, Exclude<IA, B> | IB> {
  // Include dependencies whether or not the resulting Context exposes them.
  return attest(Layer.provide(layer, dependency), [...providersOf(dependency), ...providersOf(layer)]);
}

export function provideMergeFixtures<A, EA, IA, B, EB, IB>(
  later: Fixture<A, EA, IA>,
  earlier: Fixture<B, EB, IB>,
): Fixture<A | B, EA | EB, Exclude<IA, B> | IB> {
  return attest(Layer.provideMerge(later, earlier), [...providersOf(earlier), ...providersOf(later)]);
}

export function verifyProviders(fixtures: readonly ClosedFixture[]): void {
  const keys = new Map<string, boolean>();
  for (const fixture of fixtures) {
    for (const provider of providersOf(fixture)) {
      if (keys.has(provider.key) && (provider.resourceful || keys.get(provider.key))) {
        throw new InvalidFixture({ message: `Overlapping resourceful provider: ${provider.key}` });
      }
      keys.set(provider.key, provider.resourceful);
    }
  }
}

export function composeFixtures(fixtures: readonly ClosedFixture[]): ClosedFixture {
  verifyProviders(fixtures);
  return fixtures.reduce<ClosedFixture>((earlier, later) => provideMergeFixtures(later, earlier), emptyFixture());
}

export type AtomSeed = (registry: AtomRegistry.AtomRegistry) => void;

export function seed<A, W>(atom: Atom.Writable<A, W>, value: NoInfer<W>): AtomSeed {
  return (registry) => {
    // The seed is a Frame-lifetime value, including time spent in async
    // loaders/hooks before the first Connector subscribes. The Registry
    // owns this mount and releases it on disposal.
    registry.mount(atom);
    registry.set(atom, value);
  };
}
