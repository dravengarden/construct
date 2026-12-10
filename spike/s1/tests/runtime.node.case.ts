import { Cause, Context, Effect, Layer, Option } from 'effect';
import { AsyncResult, Atom, AtomRegistry } from 'effect/reactivity';
import { describe, expect, it } from 'vitest';
import { composeFixtures, createFrame } from '../src/construct/frame';
import { checked, MissingService, tracked, UnseededFrame } from '../src/construct/work';
import { AppRuntime, seed } from '../src/matrix/app-runtime';
import { commitDetail, commitKey, selectedPath } from '../src/matrix/commit/review-commit.model';
import { markerName, requestCount } from '../src/matrix/diagnostics.model';
import { makeAudit, marker, reviewFixture, sampleCommit } from '../src/matrix/review.fixtures';
import { FixtureMarker, ReviewData } from '../src/matrix/review.service';
import { queryAtom, reviewSearch } from '../src/matrix/search/review-search.model';

async function eventually(check: () => boolean, timeout = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error('timed out waiting for runtime');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function read<A, E>(registry: AtomRegistry.AtomRegistry, atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const unmount = registry.mount(atom);
  try {
    await eventually(() => {
      const result = registry.get(atom);
      return !AsyncResult.isInitial(result) && !AsyncResult.isWaiting(result);
    });
    return registry.get(atom);
  } finally {
    unmount();
  }
}

describe('one AppRuntime, registry-scoped service lifetime', () => {
  it('independent models share one acquired service; same atoms and layer isolate registries', async () => {
    const audit = makeAudit();
    const fixture = reviewFixture('same-layer-value', { latency: 15, audit });
    const a = createFrame([fixture, marker('a')], [seed(queryAtom, 'reader'), seed(selectedPath, 'first')]);
    const b = createFrame([fixture, marker('b')], [seed(queryAtom, 'docs')]);
    const key = commitKey('s', sampleCommit.oid);
    const aCount = a.registry.mount(requestCount);
    const bCount = b.registry.mount(requestCount);
    try {
      await Promise.all([
        read(a.registry, commitDetail(key)),
        read(a.registry, reviewSearch('s')),
        read(b.registry, reviewSearch('s')),
      ]);
      await eventually(
        () =>
          AsyncResult.isSuccess(a.registry.get(requestCount)) && AsyncResult.isSuccess(b.registry.get(requestCount)),
      );
      expect(audit.acquired).toBe(2);
      expect(AsyncResult.getOrThrow(a.registry.get(requestCount))).toBe(2);
      expect(AsyncResult.getOrThrow(b.registry.get(requestCount))).toBe(1);
      expect(a.service(ReviewData)).not.toBe(b.service(ReviewData));
      expect(a.registry.get(selectedPath)).toBe('first');
      expect(b.registry.get(selectedPath)).toBeUndefined();
      a.registry.set(queryAtom, 'different');
      expect(b.registry.get(queryAtom)).toBe('docs');
      expect(AsyncResult.getOrThrow(await read(a.registry, markerName))).toBe('a');
      expect(AsyncResult.getOrThrow(await read(b.registry, markerName))).toBe('b');
      // The AtomRuntime is a Context-building atom, not a ManagedRuntime;
      // each effectful atom has its own evaluation scope.
      const s1 = AppRuntime.atom(Effect.scope);
      const s2 = AppRuntime.atom(Effect.scope);
      expect(AsyncResult.getOrThrow(await read(a.registry, s1))).not.toBe(
        AsyncResult.getOrThrow(await read(a.registry, s2)),
      );
      expect(a.work.busy(true)).toContain('persistent request count');
      expect(a.work.busy()).not.toContain('persistent request count');
    } finally {
      aCount();
      bCount();
      await Promise.all([a.dispose(), b.dispose()]);
    }
    expect(audit.released).toBe(2);
    expect(a.work.busy(true)).toEqual([]);
    expect(b.work.busy(true)).toEqual([]);
    const again = createFrame([fixture, marker('again')]);
    expect(AsyncResult.getOrThrow(await read(again.registry, markerName))).toBe('again');
    await again.dispose();
    expect(audit.acquired).toBe(3);
    expect(audit.released).toBe(3);
  });

  it('unmount interrupts atom work and awaits scoped service fiber/finalizer', async () => {
    const audit = makeAudit();
    let scopeFiberStopped = false;
    let atomFinalized = false;
    const scopedMarker = Layer.effect(
      FixtureMarker,
      Effect.gen(function* () {
        yield* Effect.forkScoped(
          Effect.never.pipe(
            Effect.ensuring(
              Effect.sync(() => {
                scopeFiberStopped = true;
              }),
            ),
          ),
        );
        return { name: 'scope' };
      }),
    );
    const frame = createFrame([reviewFixture('slow', { latency: 5000, audit }), scopedMarker]);
    frame.registry.mount(commitDetail(commitKey('s', sampleCommit.oid)));
    const never = AppRuntime.atom(
      tracked(
        'long work',
        Effect.never.pipe(
          Effect.ensuring(
            Effect.sleep(25).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  atomFinalized = true;
                }),
              ),
            ),
          ),
        ),
      ),
    );
    frame.registry.mount(never);
    await eventually(() => audit.started === 1 && frame.work.busy().includes('long work'));
    await frame.dispose();
    expect(frame.disposed).toBe(true);
    expect(atomFinalized).toBe(true);
    expect(scopeFiberStopped).toBe(true);
    expect(audit.interrupted).toBe(1);
    expect(audit.released).toBe(1);
    expect(frame.registry.getNodes().size).toBe(0);
    expect(frame.work.busy(true)).toEqual([]);
  });

  it('no layer default; upstream missing service is a named defect, our boundary a typed failure', async () => {
    const registry = AtomRegistry.make();
    try {
      const noLayer = await read(registry, AppRuntime);
      expect(AsyncResult.isFailure(noLayer)).toBe(true);
      if (!AsyncResult.isFailure(noLayer)) throw new Error('expected failure');
      expect(Option.getOrUndefined(Cause.findErrorOption(noLayer.cause))).toBeInstanceOf(UnseededFrame);
    } finally {
      registry.dispose();
    }
    const frame = createFrame([marker('partial')]);
    try {
      const native = await read(frame.registry, AppRuntime.atom(Effect.map(ReviewData, (service) => service.label)));
      expect(AsyncResult.isFailure(native)).toBe(true);
      if (!AsyncResult.isFailure(native)) throw new Error('expected failure');
      const defect = native.cause.reasons.find((r) => r._tag === 'Die');
      expect(defect && Context.isServiceNotFoundError(defect.defect) && defect.defect.key).toBe('matrix/ReviewData');
      const result = await read(
        frame.registry,
        AppRuntime.atom(checked(Effect.map(ReviewData, (service) => service.label))),
      );
      expect(AsyncResult.isFailure(result)).toBe(true);
      if (!AsyncResult.isFailure(result)) throw new Error('expected failure');
      const missing = Option.getOrUndefined(Cause.findErrorOption(result.cause));
      expect(missing).toBeInstanceOf(MissingService);
      expect(missing).toMatchObject({ _tag: 'MissingService', service: 'matrix/ReviewData' });
    } finally {
      await frame.dispose();
    }
  });

  it('closes an interruptible layer build even before its runtime is ready', async () => {
    let started = false;
    let interrupted = false;
    const slow = Layer.effect(
      FixtureMarker,
      Effect.gen(function* () {
        started = true;
        yield* Effect.never;
        return { name: 'never' };
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            interrupted = true;
          }),
        ),
      ),
    );
    const frame = createFrame([slow]);
    await eventually(() => started);
    await frame.dispose();
    expect(interrupted).toBe(true);
    expect(frame.registry.getNodes().size).toBe(0);
  });

  it('documents the native disposal gap and duplicate scoped providers under provideMerge', async () => {
    let released = false;
    const rawFixture = Layer.effect(
      FixtureMarker,
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() =>
          Effect.sleep(30).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                released = true;
              }),
            ),
          ),
        );
        return { name: 'raw' };
      }),
    );
    const rawRuntime = Atom.runtime(rawFixture);
    const registry = AtomRegistry.make();
    const unmount = registry.mount(rawRuntime);
    expect(AsyncResult.isSuccess(await read(registry, rawRuntime))).toBe(true);
    expect(registry.dispose()).toBeUndefined();
    expect(released).toBe(false); // native dispose returns before the finalizer
    await eventually(() => released);
    unmount();

    const audit = makeAudit();
    const frame = createFrame([reviewFixture('base', { audit }), reviewFixture('override', { audit })]);
    try {
      await read(frame.registry, AppRuntime);
      expect(frame.service(ReviewData)?.label).toBe('override');
      expect(audit.acquired).toBe(2); // later wins visibility, not acquisition
    } finally {
      await frame.dispose();
    }
    expect(audit.released).toBe(2);
  });

  it('provideMerge produces later-wins precedence and retains earlier services', async () => {
    const fixture = composeFixtures([
      reviewFixture('data'),
      marker('preview'),
      marker('meta'),
      marker('story'),
      marker('extend'),
      marker('frame'),
    ]);
    const frame = createFrame([fixture]);
    try {
      expect(AsyncResult.getOrThrow(await read(frame.registry, markerName))).toBe('frame');
      expect(frame.service(ReviewData)?.label).toBe('data');
    } finally {
      await frame.dispose();
    }
  });
});
