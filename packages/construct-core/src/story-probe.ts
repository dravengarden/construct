import type { MissingRead } from '@construct/runtime';

// What a story document tells an outside observer (construct-stories) about
// its current Frame. It is read-only and carries no story content.
export interface StoryProbe {
  busy(): readonly string[];
  missing(): readonly MissingRead[];
}
export const STORY_PROBE = '__constructStoryProbe';

// What a page of a built site publishes about its Story. The story check and
// the Host's picture of a Frame read it; nothing else decides readiness.
export interface StoryStatus {
  readonly phase: string;
  finished: boolean;
  readonly problems: { readonly kind: string; readonly message: string }[];
}
export const STORY_STATUS = '__constructStoryStatus';

// Set by construct-stories in every document before any other script runs, when
// it is given a limit for idle waits. Milliseconds of real time.
export const IDLE_LIMIT = '__constructIdleLimitMs';

// Tag of a story that intentionally shows nothing.
export const RENDERS_NOTHING = 'renders-nothing';
