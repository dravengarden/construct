import type { Cause } from 'effect';

export class RenderCause extends Error {
  constructor(readonly cause: Cause.Cause<unknown>) {
    super('Effect render failure');
  }
}
