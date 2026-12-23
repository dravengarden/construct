// A feature test without casts, also when its Fixtures are composed. It runs in
// any test runner; the gate runs it as a plain script.
import { composeFixtures, seedTest, valueFixture } from '@construct/core';
import { Effect, Stream } from 'effect';
import { AsyncResult, AtomRegistry } from 'effect/reactivity';
import { application } from '../src/app-runtime.ts';
import { items } from '../src/items.model.ts';
import { Items } from '../src/items.service.ts';
import { Seeded } from './items.fixtures.ts';

const own = valueFixture(Items, { load: Effect.succeed([{ id: 'own' }]), changes: Stream.empty });
const registry = AtomRegistry.make();
seedTest(application, registry, composeFixtures([Seeded, own]));
registry.mount(items);
for (let turn = 0; turn < 100 && !AsyncResult.isSuccess(registry.get(items)); turn++)
  await new Promise((resolve) => setTimeout(resolve, 10));
const result = registry.get(items);
if (!AsyncResult.isSuccess(result) || result.value[0]?.id !== 'own') throw new Error(`Unexpected: ${result._tag}`);
registry.dispose();
