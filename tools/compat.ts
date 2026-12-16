export const DEFAULT_LIVE_STORY = 'app-matrix-live-app--mobile-live-workspace';
export const DEFAULT_LIVE_BOARD = 'src/stories/App/MatrixLiveApp.stories.tsx';
export const LEGACY_LIVE_STORY_PREFIX = 'app-cowboy-live-app--';
export const LEGACY_LIVE_BOARD = 'src/stories/App/CowboyLiveApp.stories.tsx';

export function resolveAcceptanceLiveTarget(flags: Map<string, string | true>): {
  liveStory: string;
  liveBoard: string;
} {
  const storyFlag = flags.get('live-story');
  const boardFlag = flags.get('live-board');
  const liveStory = typeof storyFlag === 'string' ? storyFlag : DEFAULT_LIVE_STORY;
  const defaultBoard = liveStory.startsWith(LEGACY_LIVE_STORY_PREFIX) ? LEGACY_LIVE_BOARD : DEFAULT_LIVE_BOARD;
  const liveBoard = typeof boardFlag === 'string' ? boardFlag : defaultBoard;
  return { liveStory, liveBoard };
}

/**
 * Dual-read compatibility for the native shell global during the Cowboy -> Matrix rollout.
 * Serialized into CDP Runtime.evaluate; keep pure and free of module references.
 */
export function hasNativeShellFlag(win: { __matrixNativeShell?: unknown; __cowboyNativeShell?: unknown }): boolean {
  return win.__matrixNativeShell === true || win.__cowboyNativeShell === true;
}

/**
 * Dual-read compatibility for unmocked Storybook API reports during the Cowboy -> Matrix rollout.
 * Prefers the canonical Matrix global and falls back to the legacy Cowboy global.
 * Serialized into CDP Runtime.evaluate; keep pure and free of module references.
 */
export function readUnmockedApiCalls(win: {
  __MATRIX_STORYBOOK_UNMOCKED__?: unknown;
  __COWBOY_STORYBOOK_UNMOCKED__?: unknown;
}): unknown[] {
  const unmocked = Array.isArray(win.__MATRIX_STORYBOOK_UNMOCKED__)
    ? win.__MATRIX_STORYBOOK_UNMOCKED__
    : win.__COWBOY_STORYBOOK_UNMOCKED__;
  return Array.isArray(unmocked) ? unmocked : [];
}
