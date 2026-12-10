import { Schema } from 'effect';
export const Task = Schema.Struct({
  title: Schema.String,
  status: Schema.Literals(['Open', 'Review', 'Done']),
});
export type Task = typeof Task.Type;
export class ReadUnavailable extends Schema.TaggedError<ReadUnavailable>()('ReadUnavailable', {
  message: Schema.String,
}) {}
