import { useConstructResult } from '@construct/react';
import { useAtom } from '@effect/atom-react';
import { AsyncResult } from 'effect/reactivity';
import { marker, selection, tasks } from './task.model';
import { SceneView, TaskListView } from './task.view';

export function TaskListConnector({ title }: { title: string }) {
  const result = useConstructResult(tasks);
  const tag = useConstructResult(marker);
  const [selected, setSelected] = useAtom(selection);
  const value = AsyncResult.isSuccess(result) ? result.value : undefined;
  return (
    <TaskListView
      title={title}
      items={value?.items ?? []}
      fixture={value?.fixture ?? 'pending'}
      marker={AsyncResult.isSuccess(tag) ? tag.value : 'pending'}
      selected={selected}
      waiting={AsyncResult.isInitial(result) || AsyncResult.isWaiting(result)}
      failed={AsyncResult.isFailure(result)}
      onIncrement={() => setSelected((n) => n + 1)}
    />
  );
}

export function ScreenConnector({ title }: { title: string }) {
  return (
    <SceneView title={title}>
      <TaskListConnector title="Review queue" />
    </SceneView>
  );
}
