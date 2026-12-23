import { useConstructResult } from '@construct/runtime/react';
import { AsyncResult } from 'effect/reactivity';
import { changes, items } from './items.model.ts';
import { ItemsView } from './items.view.tsx';

export function ItemsConnector() {
  const result = useConstructResult(items);
  const revision = useConstructResult(changes);
  return (
    <ItemsView
      items={AsyncResult.isSuccess(result) ? result.value : []}
      {...(AsyncResult.isSuccess(revision) ? { revision: revision.value } : {})}
    />
  );
}
