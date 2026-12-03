import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { PublicationIndex, readBounded } from '../service/publications';
import { HOST, LABEL, tmpdir, writeRoutes } from './fixtures';

describe('PublicationIndex', () => {
  test('projects active storybook sites with the build manifest', () => {
    const dir = tmpdir('sbr-routes-');
    writeRoutes(dir);
    const idx = new PublicationIndex(dir);
    expect(idx.refresh()).toEqual([]);
    const list = idx.list(() => 3);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      label: LABEL,
      url: `https://${HOST}`,
      project: 'cowboy',
      buildId: 'b1-aaaa',
      bridge: true,
      dirty: true,
      boardCount: 2,
      draftBoardCount: 1,
      openComments: 3,
    });
    const detail = idx.get(LABEL, () => 0)!;
    expect(detail.devices[0]?.id).toBe('iphone18Pro');
    expect(idx.resolveStory(LABEL, 'app-cowboy-live--live')?.boardKey).toBe(
      'cowboy:src/stories/App/CowboyLiveApp.stories.tsx',
    );
    expect(idx.resolveStory(LABEL, 'missing')).toBeNull();
    expect(idx.resolveStory('storybook-nope', 'app-cowboy-live--live')).toBeNull();
  });

  test('reports changed generations and expiry', () => {
    const dir = tmpdir('sbr-routes-');
    writeRoutes(dir);
    const idx = new PublicationIndex(dir);
    idx.refresh();
    writeRoutes(dir, { gen: 'gen-2-bbbb', buildId: 'b2-bbbb' });
    expect(idx.refresh()).toEqual([LABEL]);
    expect(idx.get(LABEL, () => 0)?.buildId).toBe('b2-bbbb');
    expect(idx.refresh()).toEqual([]);
    writeRoutes(dir, { gen: 'gen-2-bbbb', expiresAt: '2000-01-01T00:00:00Z' });
    expect(idx.refresh()).toEqual([LABEL]);
    expect(idx.list(() => 0)).toHaveLength(0);
  });

  test('falls back to plain mode without a manifest', () => {
    const dir = tmpdir('sbr-routes-');
    writeRoutes(dir, { manifest: false });
    const idx = new PublicationIndex(dir);
    idx.refresh();
    const d = idx.get(LABEL, () => 0)!;
    expect(d.bridge).toBe(false);
    expect(d.buildId).toBeNull();
    expect(d.boards).toEqual([
      {
        key: 'cowboy:src/stories/Drafts/X.stories.tsx',
        importPath: 'src/stories/Drafts/X.stories.tsx',
        title: 'Drafts/X',
        draft: true,
        stories: [{ id: 'drafts-x--a', name: 'A' }],
      },
    ]);
  });

  test('readBounded refuses symlinks and oversized files', () => {
    const dir = tmpdir('sbr-read-');
    fs.writeFileSync(path.join(dir, 'a'), 'hello');
    fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'link'));
    expect(readBounded(path.join(dir, 'a'), 10)).toBe('hello');
    expect(readBounded(path.join(dir, 'a'), 2)).toBeNull();
    expect(readBounded(path.join(dir, 'link'), 10)).toBeNull();
    expect(readBounded(path.join(dir, 'missing'), 10)).toBeNull();
  });
});
