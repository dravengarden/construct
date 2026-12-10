import { Context, type Effect } from 'effect';
import type { ReadUnavailable, Task } from './task.domain';
export class Tasks extends Context.Service<
  Tasks,
  {
    readonly fixture: string;
    readonly load: Effect.Effect<readonly Task[], ReadUnavailable>;
  }
>()('example/Tasks') {}
export class Marker extends Context.Service<Marker, string>()('example/Marker') {}
