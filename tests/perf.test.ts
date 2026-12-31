import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { activityAt, describeLongFrame, gestureStats, isStoryFrame, slowestEvent } from '../host/src/perf';
import { originalPosition, StallSources } from '../service/stall-sources';
import { tmpdir } from './fixtures';

describe('perf', () => {
  test('a late frame counts only the time that it was late, at 60 and at 120 Hz', () => {
    const smooth = gestureStats(Array(20).fill(16.7));
    expect(smooth).toMatchObject({ hitch: 0, longFrames: 0 });
    expect(gestureStats([...Array(20).fill(16), 66]).hitch).toBe(50);
    // Half the frames of a 120 Hz display missed is not smooth.
    expect(gestureStats([...Array(10).fill(8), ...Array(10).fill(16)]).hitch).toBe(80);
  });

  test('a stall belongs to the latest activity that it overlaps', () => {
    const list = [
      { name: 'gesture', from: 100, to: 500 },
      { name: 'frame_load', from: 400, to: 900 },
    ];
    expect(activityAt(150, 250, list)).toBe('gesture');
    expect(activityAt(450, 480, list)).toBe('frame_load');
    expect(activityAt(1000, 1100, list)).toBe('frame_load');
    expect(activityAt(1300, 1400, list)).toBe('idle');
  });

  test('a long frame names its slowest script without ids, sources or queries', () => {
    const script = (duration: number, more = {}) => ({
      ...{
        duration,
        forcedStyleAndLayoutDuration: 4,
        invoker: 'DIV#secret-story.onclick',
        invokerType: 'event-listener',
      },
      ...{ sourceURL: 'https://host/assets/a.js?x=1', sourceFunctionName: 'f', sourceCharPosition: 9, ...more },
    });
    globalThis.location ??= { origin: 'https://host' } as Location;
    const frame = { startTime: 100, duration: 200, blockingDuration: 120, renderStart: 280, styleAndLayoutStart: 290 };
    const out = describeLongFrame({ ...frame, scripts: [script(10), script(90)] } as never);
    expect(out).toMatchObject({ script_ms: 90, render_ms: 20, layout_ms: 10, script_src: '/assets/a.js' });
    expect(out.invoker).toBe('DIV.onclick');
    const image = script(1, { invoker: 'IMG[src=https://host/api/x].onload' });
    expect(describeLongFrame({ ...frame, scripts: [image] } as never).invoker).toBe('IMG.onload');
  });

  test('the work of a story counts once, not again as a frame of the Host', () => {
    const frame = { startTime: 100, duration: 200 };
    expect(
      isStoryFrame(frame, [
        { startTime: 110, duration: 60 },
        { startTime: 180, duration: 60 },
      ]),
    ).toBe(true);
    expect(isStoryFrame(frame, [{ startTime: 280, duration: 300 }])).toBe(false);
    expect(isStoryFrame(frame, [])).toBe(false);
  });

  test('the handler time of a tap covers the click that follows in the same frame', () => {
    const up = { startTime: 1000, duration: 240, processingStart: 1001, processingEnd: 1001 };
    const click = { startTime: 1000, duration: 240, processingStart: 1002, processingEnd: 1232 };
    const down = { startTime: 900, duration: 16, processingStart: 901, processingEnd: 902 };
    expect(slowestEvent([down, up, click]).handlers).toEqual({ from: 1001, to: 1232 });
  });

  test('stall positions become source lines; a caller cannot supply one', () => {
    // Column 0 is a.ts:1, column 4 is b.ts:3.
    const map = { mappings: 'AAAA,ICEA', sources: ['../../src/a.ts', '../../../node_modules/lib/b.ts'] };
    expect(originalPosition(map, 0, 2)).toEqual({ source: '../../src/a.ts', line: 1 });
    const dir = tmpdir('construct-maps-');
    fs.mkdirSync(path.join(dir, 'assets'));
    fs.writeFileSync(path.join(dir, 'assets/x.js'), 'abcdefgh');
    fs.writeFileSync(path.join(dir, 'assets/x.js.map'), JSON.stringify(map));
    const sources = new StallSources(dir);
    const at = (script_src: string, script_pos: number) =>
      sources.name({
        ...{ level: 'info', source: 'host', event: 'perf.stall' },
        attrs: { script_src, script_pos, script_at: 'fake' },
      }).attrs?.script_at;
    expect(at('/assets/x.js', 1)).toBe('src/a.ts:1');
    expect(at('/assets/x.js', 6)).toBe('lib/b.ts:3');
    expect(at('/assets/old.js', 6)).toBeUndefined();
    expect(at('/assets/../../etc/passwd', 6)).toBeUndefined();
  });
});
