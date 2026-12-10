import { Context, type Effect, type SubscriptionRef } from 'effect';
import type { CommitDetail, CommitPatch, ReviewUnavailable, SearchMode, SearchState } from './review.domain';

export interface ReviewDataApi {
  readonly label: string;
  readonly calls: SubscriptionRef.SubscriptionRef<number>;
  readonly commit: (sessionId: string, oid: string) => Effect.Effect<CommitDetail, ReviewUnavailable>;
  readonly patch: (sessionId: string, oid: string, path: string) => Effect.Effect<CommitPatch, ReviewUnavailable>;
  readonly search: (
    sessionId: string,
    query: string,
    mode: SearchMode,
  ) => Effect.Effect<SearchState, ReviewUnavailable>;
}

export class ReviewData extends Context.Service<ReviewData, ReviewDataApi>()('matrix/ReviewData') {}
export class FixtureMarker extends Context.Service<FixtureMarker, { readonly name: string }>()(
  'matrix/FixtureMarker',
) {}
