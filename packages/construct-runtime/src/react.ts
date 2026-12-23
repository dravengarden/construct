import { useAtomValue } from '@effect/atom-react';
import { Cause, Option } from 'effect';
import { AsyncResult, type Atom } from 'effect/reactivity';
import { RenderCause } from './failure';
import { MissingService } from './work';

export { ScrollSurfaceContext, type ScrollSurfaces, useScrollSurface } from './scroll';

// Expected domain errors remain ordinary AsyncResult view states. Missing
// service failures and defects are render failures with the full Effect Cause.
export function useConstructResult<A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) {
  const result = useAtomValue(atom);
  if (AsyncResult.isFailure(result)) {
    const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
    if (
      error instanceof MissingService ||
      result.cause.reasons.some(
        (r) => Cause.isDieReason(r) || (Cause.isFailReason(r) && r.error instanceof MissingService),
      )
    )
      throw new RenderCause(result.cause);
  }
  return result;
}
