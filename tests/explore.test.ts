import { expect, test } from 'bun:test';
import { groupFindings, isDestructive, signature } from '../tools/explore';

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
