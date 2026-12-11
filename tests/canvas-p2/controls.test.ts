import { describe, expect, test } from 'bun:test';
import { CanvasBarModel, type CanvasControlTarget } from '../../host/src/canvas/bar-model';
import { argTargets } from '../../packages/construct-core/src/arg-targets';
import { type CanvasApplied, decodeCanvasEvent } from '../../packages/construct-core/src/canvas-bridge';
import type { CanvasCommand } from '../../packages/construct-core/src/canvas-client';
import type { Bar } from '../../shared/storyBar';

const state = (): CanvasApplied => ({
  story: 'story',
  args: { title: 'Test' },
  globals: {},
  selection: [],
  fixtures: [],
  script: null,
  clock: { date: 0, performance: 0, steps: 0 },
  argTargets: { title: { name: 'Title', control: 'text' } },
  runtime: {
    settings: [{ key: 'count', label: 'Count', type: 'number', min: 0, max: 10, step: 1 }],
    appliedSettings: { count: 0 },
    actions: [
      { key: 'action', label: 'Action' },
      { key: 'disabled', label: 'Disabled', enabled: false },
    ],
  },
  focus: { editable: false },
  keyboard: { layout: 'none', height: 0, overlap: 0, viewport: { width: 400, height: 600 } },
});
const bar: Bar = [
  { type: 'Bar', id: 'root', children: ['count'] },
  { type: 'Stepper', id: 'count', label: 'Count', bind: 'settings.count', min: 0, max: 10, step: 1 },
];
describe('T8 current-generation control store', () => {
  test('reports never ACK or echo; value edits coalesce, actions do not queue, successor drops pending', async () => {
    let live: CanvasControlTarget | null = {
      id: 'frame1',
      memberId: 'member',
      documentId: 'doc',
      generation: 1,
      state: state(),
      busy: false,
    };
    const sent: CanvasCommand[] = [];
    const completions: Array<() => void> = [];
    const notices: string[] = [];
    const model = new CanvasBarModel(
      () => live,
      (_target, command) => {
        sent.push(command);
        return new Promise<void>((resolve) => completions.push(resolve));
      },
      (message) => {
        notices.push(message);
      },
    );
    model.configure(bar);
    model.sync(live);
    model.legacy('settings', 'count', 1);
    model.legacy('settings', 'count', 2);
    model.legacy('settings', 'count', 3);
    model.action('action');
    expect(sent).toEqual([{ type: 'setSetting', key: 'count', value: 1 }]);
    live = { ...live, state: { ...live.state, runtime: { ...live.state.runtime, appliedSettings: { count: 1 } } } };
    model.sync(live);
    expect(model.read('settings.count')).toBe(1);
    expect(sent).toHaveLength(1);
    completions.shift()!();
    await Bun.sleep(0);
    expect(sent.at(-1)).toEqual({ type: 'setSetting', key: 'count', value: 3 });
    model.legacy('settings', 'count', 4);
    live = { ...live, id: 'frame2', generation: 2, state: state() };
    model.sync(live);
    completions.shift()!();
    await Bun.sleep(0);
    expect(sent).toHaveLength(2);
    expect(model.read('settings.count')).toBe(0);
    model.action('disabled');
    model.legacy('settings', 'count', 11);
    expect(sent).toHaveLength(2);
    model.action('action');
    model.action('action');
    expect(sent).toHaveLength(3);
    completions.shift()!();
    await Bun.sleep(0);
    expect(notices).toContain('Applying…');
  });
  test('derives usable CSF targets and rejects incompatible applied descriptors', () => {
    const targets = argTargets(
      {
        count: { control: { type: 'range', min: 0, max: 4, step: 2 } },
        hidden: { control: false },
        mode: { control: 'select', options: ['a', 'b'] },
        bad: { control: 'radio', options: [{ not: 'scalar' }] },
      },
      { count: 2, hidden: true, mode: 'a', bad: 'a' },
    );
    expect(targets.count?.control).toBe('range');
    expect(targets.hidden?.control).toBeNull();
    expect(targets.mode?.options).toEqual(['a', 'b']);
    expect(targets.bad?.control).toBeNull();
    const applied = state();
    const event = { protocol: 2, type: 'ready', documentId: 'doc', generation: 1, state: applied };
    expect(decodeCanvasEvent(event)).toBeDefined();
    expect(decodeCanvasEvent({ ...event, state: { ...applied, args: { title: 3 } } })).toBeUndefined();
  });
});
