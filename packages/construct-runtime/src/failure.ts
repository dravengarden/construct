import { Cause } from 'effect';
import { missingServices } from './work';

// The message is what a console, an error boundary or a test report shows, so
// it names the reason; `cause` keeps the full Effect Cause.
function describe(cause: Cause.Cause<unknown>): string {
  const services = missingServices(cause);
  if (services.length) return `missing Service ${services.join(', ')}`;
  const error = Cause.squash(cause);
  return (error instanceof Error ? `${error.name}: ${error.message}` : String(error)).slice(0, 500);
}

export class RenderCause extends Error {
  constructor(readonly cause: Cause.Cause<unknown>) {
    super(`Effect render failure: ${describe(cause)}`);
  }
}
