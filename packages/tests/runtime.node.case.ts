import {
  type ClosedFixture,
  checked,
  collectFixtures,
  composeFixtures,
  createFrame,
  defineAppRuntime,
  effectFixture,
  emptyFixture,
  fixtureAnnotation,
  InvalidFixture,
  initialSelection,
  MissingService,
  persistent,
  provideFixture,
  providersOf,
  resolveSelection,
  seed,
  selectFixture,
  tracked,
  trackedStream,
  UnseededFrame,
  valueFixture,
} from '@construct/core';
import { Cause, Context, Effect, Layer, Option, Schema, Stream, SubscriptionRef } from 'effect';
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity';
import { describe, expect, it } from 'vitest';

class Data extends Context.Service<Data, { label: string; count: SubscriptionRef.SubscriptionRef<number> }>()(
  'p1/Data',
) {}
class Marker extends Context.Service<Marker, string>()('p1/Marker') {}
class Other extends Context.Service<Other, string>()('p1/Other') {}
class DomainFailure extends Schema.TaggedError<DomainFailure>()('DomainFailure', { message: Schema.String }) {}

const app = defineAppRuntime<Data | Marker | Other, DomainFailure>();
const standalone = Atom.make('initial');
const counter = app.AppRuntime.atom(
  tracked(
    'increment',
    Effect.gen(function* () {
      const service = yield* Data;
      yield* SubscriptionRef.update(service.count, (n) => n + 1);
      return yield* SubscriptionRef.get(service.count);
    }),
  ),
);
const marker = app.AppRuntime.atom(checked(Marker));
const audit = () => ({ acquired: [] as string[], released: [] as string[] });
function resource(label: string, a: ReturnType<typeof audit>) {
  return effectFixture(
    Data,
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          a.acquired.push(label);
        }),
        () =>
          Effect.sleep(10).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                a.released.push(label);
              }),
            ),
          ),
      );
      const count = yield* SubscriptionRef.make(0);
      return { label, count };
    }),
  );
}
async function eventually(check: () => boolean, timeout = 2000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('Timed out waiting for runtime');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}
async function read<A, E>(registry: AtomRegistry.AtomRegistry, atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const unmount = registry.mount(atom);
  try {
    await eventually(() => !AsyncResult.isInitial(registry.get(atom)) && !AsyncResult.isWaiting(registry.get(atom)));
    return registry.get(atom);
  } finally {
    unmount();
  }
}
function failure<A, E>(result: AsyncResult.AsyncResult<A, E>) {
  if (!AsyncResult.isFailure(result)) throw new Error('Expected failure');
  return Option.getOrUndefined(Cause.findErrorOption(result.cause));
}

describe('T2 Frame runtime and provenance', () => {
  it('shares services inside one Registry and isolates the same Layer and atoms across Registries/remount', async () => {
    const a = audit();
    const layer = resource('shared', a);
    const x = createFrame(app, {
      layer: composeFixtures([layer, valueFixture(Marker, 'x')]),
      atoms: [seed(standalone, 'x')],
    });
    const y = createFrame(app, {
      layer: composeFixtures([layer, valueFixture(Marker, 'y')]),
      atoms: [seed(standalone, 'y')],
    });
    try {
      const first = await read(x.registry, counter);
      const second = await read(
        x.registry,
        app.AppRuntime.atom(
          tracked(
            'independent',
            Effect.gen(function* () {
              const d = yield* Data;
              return yield* SubscriptionRef.get(d.count);
            }),
          ),
        ),
      );
      const third = await read(y.registry, counter);
      expect([first, second, third].map(AsyncResult.getOrThrow)).toEqual([1, 1, 1]);
      expect(x.service(Data)).not.toBe(y.service(Data));
      expect(a.acquired).toEqual(['shared', 'shared']);
      expect(AsyncResult.getOrThrow(await read(x.registry, marker))).toBe('x');
      x.registry.set(standalone, 'changed');
      expect(y.registry.get(standalone)).toBe('y');
    } finally {
      await Promise.all([x.dispose(), y.dispose()]);
    }
    expect(a.released).toEqual(a.acquired);
    const z = createFrame(app, { layer: composeFixtures([layer, valueFixture(Marker, 'again')]) });
    expect(AsyncResult.getOrThrow(await read(z.registry, counter))).toBe(1);
    expect(z.registry.get(standalone)).toBe('initial');
    await z.dispose();
    expect(a.acquired).toHaveLength(3);
    expect(a.released).toHaveLength(3);
  });

  it('cancelling one evaluation does not cancel another evaluation or release Frame services', async () => {
    const a = audit();
    const frame = createFrame(app, { layer: resource('scope', a) });
    let firstScope: unknown,
      secondScope: unknown,
      firstDone = false,
      secondStarted = false,
      secondDone = false;
    let finishSecond: (() => void) | undefined;
    const first = app.AppRuntime.atom(
      tracked(
        'first',
        Effect.gen(function* () {
          firstScope = yield* Effect.scope;
          yield* Data;
          yield* Effect.never;
        }).pipe(
          Effect.ensuring(
            Effect.sleep(15).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  firstDone = true;
                }),
              ),
            ),
          ),
        ),
      ),
    );
    const second = app.AppRuntime.atom(
      tracked(
        'second',
        Effect.gen(function* () {
          secondScope = yield* Effect.scope;
          const d = yield* Data;
          secondStarted = true;
          yield* Effect.callback<void>((resume) => {
            finishSecond = () => resume(Effect.void);
          });
          secondDone = true;
          return d;
        }),
      ),
    );
    const offFirst = frame.registry.mount(first);
    const offSecond = frame.registry.mount(second);
    await eventually(() => firstScope !== undefined && secondStarted && finishSecond !== undefined);
    const service = frame.service(Data);
    expect(firstScope).not.toBe(secondScope);
    expect(firstScope).not.toBe(frame.scope);
    expect(secondScope).not.toBe(frame.scope);
    offFirst();
    await eventually(() => firstDone && !frame.work.busy().includes('first'));
    expect(frame.work.busy()).toContain('second');
    expect(a.released).toEqual([]);
    expect(secondDone).toBe(false);
    finishSecond?.();
    await eventually(() => secondDone && AsyncResult.isSuccess(frame.registry.get(second)));
    expect(AsyncResult.getOrThrow(frame.registry.get(second))).toBe(service);
    expect(frame.service(Data)).toBe(service);
    expect(a.released).toEqual([]);
    offSecond();
    await frame.dispose();
    expect(a.released).toEqual(['scope']);
  });

  it('excludes annotated persistent nodes from idle but tracks finite work and awaits both on disposal', async () => {
    const a = audit();
    const frame = createFrame(app, { layer: resource('work', a) });
    let streamFinalized = false,
      finiteFinalized = false;
    const stream = persistent(
      app.AppRuntime.atom(
        trackedStream(
          'persistent stream',
          Stream.fromEffect(Effect.never).pipe(
            Stream.ensuring(
              Effect.sleep(15).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    streamFinalized = true;
                  }),
                ),
              ),
            ),
          ),
          true,
        ),
      ),
    );
    const finite = app.AppRuntime.atom(
      tracked(
        'finite request',
        Effect.never.pipe(
          Effect.ensuring(
            Effect.sleep(20).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  finiteFinalized = true;
                }),
              ),
            ),
          ),
        ),
      ),
    );
    frame.registry.mount(stream);
    await eventually(() => frame.work.busy(true).includes('persistent stream'));
    expect(frame.work.busy()).toEqual([]);
    expect(frame.pendingAtoms()).toEqual([]);
    frame.registry.mount(finite);
    await eventually(() => frame.work.busy().includes('finite request'));
    expect(frame.work.busy(true)).toEqual(expect.arrayContaining(['persistent stream', 'finite request']));
    await frame.dispose();
    expect(streamFinalized).toBe(true);
    expect(finiteFinalized).toBe(true);
    expect(frame.work.busy(true)).toEqual([]);
    expect(frame.registry.getNodes().size).toBe(0);
    expect(a.released).toEqual(['work']);
  });

  it('interrupts an in-progress acquisition and awaits scope-owned fiber cleanup', async () => {
    let started = false,
      stopped = false;
    const layer = effectFixture(
      Marker,
      Effect.gen(function* () {
        started = true;
        yield* Effect.never;
        return 'never';
      }).pipe(
        Effect.ensuring(
          Effect.sleep(10).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                stopped = true;
              }),
            ),
          ),
        ),
      ),
    );
    const frame = createFrame(app, { layer });
    await eventually(() => started);
    await frame.dispose();
    expect(stopped).toBe(true);
    expect(frame.registry.getNodes().size).toBe(0);
    let scopeStopped = false;
    const scoped = effectFixture(
      Marker,
      Effect.gen(function* () {
        yield* Effect.forkScoped(
          Effect.never.pipe(
            Effect.ensuring(
              Effect.sleep(10).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    scopeStopped = true;
                  }),
                ),
              ),
            ),
          ),
        );
        return 'ready';
      }),
    );
    const other = createFrame(app, { layer: scoped });
    expect(AsyncResult.getOrThrow(await read(other.registry, marker))).toBe('ready');
    await other.dispose();
    expect(scopeStopped).toBe(true);
  });

  it('fails without a seed, preserves typed domain errors and translates only the named missing-service defect', async () => {
    const unseeded = AtomRegistry.make();
    expect(failure(await read(unseeded, app.AppRuntime))).toBeInstanceOf(UnseededFrame);
    unseeded.dispose();
    const live = defineAppRuntime<Marker>();
    const registry = AtomRegistry.make();
    live.seedLive(registry, Layer.succeed(Marker, 'live'));
    expect(AsyncResult.getOrThrow(await read(registry, live.AppRuntime.atom(Marker)))).toBe('live');
    registry.dispose();
    const frame = createFrame(app, { layer: emptyFixture() });
    try {
      expect(failure(await read(frame.registry, app.AppRuntime.atom(checked(Data))))).toMatchObject({
        _tag: 'MissingService',
        service: 'p1/Data',
      });
      expect(failure(await read(frame.registry, app.AppRuntime.atom(checked(Data))))).toBeInstanceOf(MissingService);
      expect(
        failure(
          await read(
            frame.registry,
            app.AppRuntime.atom(checked(Effect.fail(new DomainFailure({ message: 'ordinary error' })))),
          ),
        ),
      ).toBeInstanceOf(DomainFailure);
      const defect = await read(frame.registry, app.AppRuntime.atom(checked(Effect.die('unrelated'))));
      expect(AsyncResult.isFailure(defect) && defect.cause.reasons).toEqual(
        expect.arrayContaining([expect.objectContaining({ _tag: 'Die', defect: 'unrelated' })]),
      );
    } finally {
      await frame.dispose();
    }
  });

  it('binds provenance to actual Layer construction including hidden provide dependencies; every rejected graph acquires zero', async () => {
    const a = audit();
    const leaf = resource('verified', a);
    const dependent = effectFixture(
      Other,
      Effect.map(Data, (d) => d.label),
    );
    const hidden = provideFixture(dependent, leaf);
    expect(providersOf(hidden).map((p) => p.key)).toEqual(['p1/Data', 'p1/Other']);
    let rawAcquisitions = 0;
    const raw = () =>
      Layer.effect(
        Data,
        Effect.sync(() => {
          rawAcquisitions++;
          return { label: 'raw', count: Effect.runSync(SubscriptionRef.make(0)) };
        }),
      );
    const opaque = raw();
    const rawProvide = Layer.provide(dependent, raw());
    const rawProvideMerge = Layer.provideMerge(dependent, raw());
    const symbol = Object.getOwnPropertySymbols(leaf).find((s) => s.description === 'construct/verified-fixture');
    if (!symbol) throw new Error('Missing proof');
    const forged = raw();
    Object.defineProperty(forged, symbol, { value: Object.freeze({ providers: [] }) });
    Object.freeze(forged);
    const copied = raw();
    Object.defineProperty(copied, symbol, Object.getOwnPropertyDescriptor(leaf, symbol)!);
    Object.freeze(copied);
    const incomplete = raw();
    Object.defineProperty(incomplete, symbol, {
      value: Object.create(Object.getPrototypeOf(Reflect.get(leaf, symbol))),
    });
    Object.freeze(incomplete);
    for (const invalid of [opaque, rawProvide, rawProvideMerge, forged, copied, incomplete]) {
      expect(() => createFrame(app, { layer: invalid as unknown as ClosedFixture })).toThrow(InvalidFixture);
      expect(rawAcquisitions).toBe(0);
      expect(a.acquired).toEqual([]);
    }
    expect(() => composeFixtures([hidden, resource('conflict', a)])).toThrow(InvalidFixture);
    expect(() =>
      composeFixtures([leaf, valueFixture(Data, { label: 'pure', count: Effect.runSync(SubscriptionRef.make(0)) })]),
    ).toThrow(InvalidFixture);
    expect(a.acquired).toEqual([]);
    const frame = createFrame(app, { layer: hidden });
    expect(AsyncResult.getOrThrow(await read(frame.registry, app.AppRuntime.atom(checked(Other))))).toBe('verified');
    expect(frame.service(Data)).toBeUndefined();
    expect(a.acquired).toEqual(['verified']);
    await frame.dispose();
    expect(a.released).toEqual(['verified']);
  });

  it('scoped choice replacement tears down old provider before acquiring only the final selected provider', async () => {
    const a = audit();
    const annotation = fixtureAnnotation({
      fixtureName: 'base',
      fixtures: resource('base', a),
      alternatives: {
        huge: { layer: resource('huge', a), latency: { slow: resource('huge-slow', a) } },
      },
    });
    const slots = collectFixtures(annotation.loaders[0]!({ abortSignal: new AbortController().signal, loaded: {} }));
    const selected = resolveSelection(slots, initialSelection(slots));
    const old = createFrame(app, selected);
    await read(old.registry, app.AppRuntime);
    const huge = selectFixture(slots, selected.selection, { type: 'setFixture', slot: 'slot-0', name: 'huge' });
    const slow = selectFixture(slots, huge.selection, { type: 'setLatency', slot: 'slot-0', name: 'slow' });
    expect(a.acquired).toEqual(['base']);
    await old.dispose();
    expect(a.released).toEqual(['base']);
    const next = createFrame(app, slow);
    await read(next.registry, app.AppRuntime);
    expect(next.service(Data)?.label).toBe('huge-slow');
    expect(a.acquired).toEqual(['base', 'huge-slow']);
    await next.dispose();
    expect(a.released).toEqual(a.acquired);
  });
});
