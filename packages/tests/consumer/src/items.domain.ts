import { Schema } from 'effect';

export type Item = { readonly id: string; readonly note?: string };
export class ItemsUnavailable extends Schema.TaggedError<ItemsUnavailable>()('ItemsUnavailable', {
  message: Schema.String,
}) {}
