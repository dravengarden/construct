import { describe, expect, test } from 'bun:test';
import { canvasCells, storyDevices } from '../shared/canvas';
import type { Board, ManifestDevice } from '../shared/types';

const dev = (id: string, kind: ManifestDevice['kind']) => ({ id, kind, name: id }) as unknown as ManifestDevice;
const DEVICES = [dev('desktop-1512', 'desktop'), dev('iphone18Pro', 'phone'), dev('ipadPro13', 'tablet')];
const board = (stories: Board['stories'], devices?: string[]): Board =>
  ({ key: 'b', importPath: 'b', title: 'B', draft: false, stories, ...(devices ? { devices } : {}) }) as Board;

describe('storyDevices', () => {
  test('undeclared stories use the board devices', () => {
    const b = board([{ id: 's', name: 'S' }]);
    expect(storyDevices(b, b.stories[0]!, DEVICES)).toEqual(['desktop-1512', 'iphone18Pro']);
  });
  test('kebab-case Apple ids map to the manifest ids', () => {
    const b = board([{ id: 's', name: 'S', devices: ['ipad-pro-13'] }]);
    expect(storyDevices(b, b.stories[0]!, DEVICES)).toEqual(['ipadPro13']);
  });
  test('"desktop" means the board desktop devices', () => {
    const b = board([{ id: 's', name: 'S', devices: ['desktop'] }]);
    expect(storyDevices(b, b.stories[0]!, DEVICES)).toEqual(['desktop-1512']);
  });
  test('unknown declarations fall back to the board', () => {
    const b = board([{ id: 's', name: 'S', devices: ['watch-ultra'] }], ['iphone18Pro']);
    expect(storyDevices(b, b.stories[0]!, DEVICES)).toEqual(['iphone18Pro']);
  });
  test('canvas cells follow each variant', () => {
    const b = board([
      { id: 'phone', name: 'Phone', devices: ['iphone-18-pro'] },
      { id: 'tablet', name: 'Tablet', devices: ['ipadPro13'] },
    ]);
    expect(canvasCells([b], DEVICES).map((c) => `${c.storyId}@${c.device}`)).toEqual([
      'phone@iphone18Pro',
      'tablet@ipadPro13',
    ]);
  });
});
