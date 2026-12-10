import type { Task } from './task.domain';

export function TaskBadgeView({ title, status }: { title: string; status: Task['status'] }) {
  return (
    <div className="task-badge">
      <span>{title}</span>
      <span className="status">{status}</span>
    </div>
  );
}
export interface TaskListProps {
  readonly title: string;
  readonly items: readonly Task[];
  readonly fixture: string;
  readonly marker: string;
  readonly selected: number;
  readonly waiting: boolean;
  readonly failed: boolean;
  readonly onIncrement: () => void;
}
export function TaskListView(props: TaskListProps) {
  return (
    <section className="task-list" data-testid="tasks">
      <header>
        <h2>{props.title}</h2>
        <small data-testid="fixture">{props.fixture}</small>
      </header>
      <div className="meta">
        <span data-testid="marker">{props.marker}</span>
        <button type="button" data-testid="increment" onClick={props.onIncrement}>
          Selection {props.selected}
        </button>
      </div>
      {props.waiting ? (
        <p>Loading tasks…</p>
      ) : props.failed ? (
        <p data-testid="domain-error">Tasks unavailable</p>
      ) : (
        <div className="items" data-testid="task-count">
          {props.items.length} tasks
          {props.items.map((item) => (
            <TaskBadgeView key={item.title} {...item} />
          ))}
        </div>
      )}
    </section>
  );
}
export function SceneView({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="scene">
      <div className="eyebrow">CONSTRUCT / EXAMPLE</div>
      <h1>{title}</h1>
      {children}
    </main>
  );
}
