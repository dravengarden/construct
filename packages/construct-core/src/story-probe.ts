import type { MissingRead } from '@construct/runtime';

// What a story document tells an outside observer (construct-stories) about
// its current Frame. It is read-only and carries no story content.
export interface StoryProbe {
  busy(): readonly string[];
  missing(): readonly MissingRead[];
}
export const STORY_PROBE = '__constructStoryProbe';

// Tag of a story that intentionally shows nothing.
export const RENDERS_NOTHING = 'renders-nothing';
