import { expect, test } from 'bun:test';
import {
  DEFAULT_LIVE_BOARD,
  DEFAULT_LIVE_STORY,
  hasNativeShellFlag,
  LEGACY_LIVE_BOARD,
  resolveAcceptanceLiveTarget,
} from '../tools/compat';
import { groupFindings, isDestructive, readUnmockedApiCalls, signature } from '../tools/explore';

test('signatures normalize whitespace and distinguish roles and DOM paths', () => {
  const key = signature('button', '  Session\n settings ', 'nav:1/button:2');
  expect(key).toBe('button "Session settings" @ nav:1/button:2');
  expect(signature('tab', 'Session settings', 'nav:1/button:2')).not.toBe(key);
  expect(signature('button', 'Session settings', 'nav:1/button:3')).not.toBe(key);
  expect(signature('button', 'x'.repeat(200), 'button:1')).toBe(signature('button', 'x'.repeat(100), 'button:1'));
});

test('destructive labels match regardless of case and whitespace', () => {
  for (const label of ['Delete session', 'REMOVE', 'Move to trash', 'Sign\n out', 'Log out', 'Logout']) {
    expect(isDestructive(label)).toBe(true);
  }
  for (const label of ['Session settings', 'Tools', 'Reload', 'Sign in']) {
    expect(isDestructive(label)).toBe(false);
  }
});

test('findings group by message and preserve the shortest path with its context', () => {
  const long = {
    story: 'story-a',
    device: 'desktop' as const,
    path: ['Settings', 'Tools'],
    kind: 'exception',
    message: 'Failure',
  };
  const short = { ...long, story: 'story-b', device: 'iphone17' as const, path: ['Tools'], kind: 'console.error' };
  const other = { ...long, path: [], message: 'Boot failure' };
  expect(groupFindings([long, short, other])).toEqual([
    { shortest: short, count: 2 },
    { shortest: other, count: 1 },
  ]);
});

test('readUnmockedApiCalls prefers canonical Matrix global and falls back to legacy Cowboy global', () => {
  const evalRead = new Function('win', `return (${readUnmockedApiCalls})(win);`) as typeof readUnmockedApiCalls;
  for (const fn of [readUnmockedApiCalls, evalRead]) {
    expect(fn({ __MATRIX_STORYBOOK_UNMOCKED__: ['GET /api/matrix'] })).toEqual(['GET /api/matrix']);
    expect(fn({ __COWBOY_STORYBOOK_UNMOCKED__: ['GET /api/legacy'] })).toEqual(['GET /api/legacy']);
    expect(
      fn({
        __MATRIX_STORYBOOK_UNMOCKED__: ['GET /api/matrix'],
        __COWBOY_STORYBOOK_UNMOCKED__: ['GET /api/legacy'],
      }),
    ).toEqual(['GET /api/matrix']);
    expect(
      fn({ __MATRIX_STORYBOOK_UNMOCKED__: 'invalid', __COWBOY_STORYBOOK_UNMOCKED__: ['GET /api/legacy'] }),
    ).toEqual(['GET /api/legacy']);
    expect(fn({})).toEqual([]);
  }
});

test('hasNativeShellFlag accepts canonical __matrixNativeShell and legacy __cowboyNativeShell', () => {
  const evalFlag = new Function('win', `return (${hasNativeShellFlag})(win);`) as typeof hasNativeShellFlag;
  for (const fn of [hasNativeShellFlag, evalFlag]) {
    expect(fn({ __matrixNativeShell: true })).toBe(true);
    expect(fn({ __cowboyNativeShell: true })).toBe(true);
    expect(fn({ __matrixNativeShell: false, __cowboyNativeShell: true })).toBe(true);
    expect(fn({ __matrixNativeShell: true, __cowboyNativeShell: false })).toBe(true);
    expect(fn({ __matrixNativeShell: 'yes', __cowboyNativeShell: 1 })).toBe(false);
    expect(fn({})).toBe(false);
  }
});

test('resolveAcceptanceLiveTarget defaults to Matrix and stays compatible with legacy cowboy live-story flags', () => {
  expect(resolveAcceptanceLiveTarget(new Map())).toEqual({
    liveStory: DEFAULT_LIVE_STORY,
    liveBoard: DEFAULT_LIVE_BOARD,
  });
  expect(resolveAcceptanceLiveTarget(new Map([['live-story', 'app-cowboy-live-app--mobile-live-workspace']]))).toEqual({
    liveStory: 'app-cowboy-live-app--mobile-live-workspace',
    liveBoard: LEGACY_LIVE_BOARD,
  });
  expect(
    resolveAcceptanceLiveTarget(
      new Map([
        ['live-story', 'app-matrix-live-app--custom'],
        ['live-board', 'src/stories/App/Custom.stories.tsx'],
      ]),
    ),
  ).toEqual({
    liveStory: 'app-matrix-live-app--custom',
    liveBoard: 'src/stories/App/Custom.stories.tsx',
  });
});
