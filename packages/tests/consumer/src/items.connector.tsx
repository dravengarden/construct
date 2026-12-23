import { useConstructResult, useScrollSurface } from '@construct/runtime/react';
import { AsyncResult } from 'effect/reactivity';
import { changes, items } from './items.model.ts';
import { ItemsView } from './items.view.tsx';

export function ItemsConnector() {
  const result = useConstructResult(items);
  const list = useScrollSurface('items');
  const revision = useConstructResult(changes);
  return (
    <ItemsView
      list={list}
      items={AsyncResult.isSuccess(result) ? result.value : []}
      {...(AsyncResult.isSuccess(revision) ? { revision: revision.value } : {})}
    />
  );
}
