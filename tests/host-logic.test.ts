import { describe, expect, test } from 'bun:test';
import { geometryFor, REVIEW_DEVICES, resolveDevice } from '../host/src/devices';
import { screenGap } from '../host/src/screenGap';
import { parseView, serializeView } from '../host/src/viewState';
import { sitePage } from '../shared/site';

describe('view state and devices', () => {
  test('round-trips URL parameters and drops unknown values', () => {
    const v = parseView('?review=matrix-composer&board=src%2Fx.tsx&story=a--b&device=iphone18Pro&o=l&evil=1');
    expect(v).toEqual({
      mode: 'canvas',
      review: 'matrix-composer',
      board: 'src/x.tsx',
      story: 'a--b',
      device: 'iphone18Pro',
      orientation: 'landscape',
    });
    expect(parseView(serializeView(v))).toEqual(v);
    expect(parseView('?review=javascript:x').review).toBeNull();
    expect(sitePage('https://site-x.example', 'a--b', { theme: 'dark', kind: 'phone' }).toString()).toBe(
      'https://site-x.example/iframe.html?id=a--b&theme=dark&kind=phone',
    );
  });

  test('a device is its size, custom ones included', () => {
    const d = resolveDevice('custom:1000x700:tablet', REVIEW_DEVICES)!;
    expect(geometryFor(d, 'landscape').viewport).toEqual({ width: 700, height: 1000 });
    expect(resolveDevice('custom:1x1:tablet', [])).toBeNull();
  });
});

describe('screen gap of an installed Host', () => {
  const phone = { standalone: true, screenHeight: 874, innerHeight: 812, safeTop: 62 };
  test('is the status bar that iOS left out of the viewport', () => {
    expect(screenGap(phone)).toBe(62);
  });
  test('is zero when the viewport is complete or the difference has another cause', () => {
    expect(screenGap({ ...phone, innerHeight: 874 })).toBe(0);
    expect(screenGap({ ...phone, innerHeight: 500 })).toBe(0);
    expect(screenGap({ ...phone, innerHeight: 402, safeTop: 0 })).toBe(0);
    expect(screenGap({ ...phone, standalone: false })).toBe(0);
  });
});
