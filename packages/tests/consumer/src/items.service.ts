import { Context, type Effect, type Stream } from 'effect';
import type { Item, ItemsUnavailable } from './items.domain.ts';

export class Items extends Context.Service<
  Items,
  { readonly load: Effect.Effect<readonly Item[], ItemsUnavailable>; readonly changes: Stream.Stream<number> }
>()('consumer/Items') {}
