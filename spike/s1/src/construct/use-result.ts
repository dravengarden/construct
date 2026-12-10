import { useAtomValue } from '@effect/atom-react';
import { Cause, Option } from 'effect';
import { AsyncResult, type Atom } from 'effect/reactivity';
import { ReviewUnavailable } from '../matrix/review.domain';

// Expected domain failures become view props. Missing dependencies and defects
// go to the error boundary, with the typed service key intact.
export function useRead<A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const result = useAtomValue(atom);
  if (AsyncResult.isFailure(result)) {
    const failure = Cause.findErrorOption(result.cause);
    if (Option.isSome(failure) && failure.value instanceof ReviewUnavailable) {
      return { value: undefined, waiting: false, failed: true };
    }
    throw Cause.squash(result.cause);
  }
  return {
    value: AsyncResult.isSuccess(result) ? result.value : undefined,
    waiting: AsyncResult.isWaiting(result),
    failed: false,
  };
}
