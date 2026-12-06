import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoryBar } from '../host/src/StoryBar';
import { barLayout, defaultBar, StoryBarModel, visible } from '../host/src/storyBarModel';
import { BarJobs, boundedBars } from '../service/bars';
import type { RuntimeSchema } from '../shared/protocol';
import { type Bar, barCatalog, barSpec, validateBar } from '../shared/storyBar';

const toggle = { id: 'toggle', type: 'Toggle', label: 'Enabled', bind: 'settings.enabled' } as const;
const select = { id: 'select', type: 'Segmented', label: 'Scenario', bind: 'settings.scenario', priority: 1 } as const;
const action = { id: 'play', type: 'Action', label: 'Play', action: 'play' } as const;
const bar: Bar = [{ id: 'bar', type: 'Bar', children: ['toggle', 'select', 'play'] }, toggle, select, action];
const schema: RuntimeSchema = {
  settings: [
    { key: 'enabled', type: 'boolean', label: 'Enabled' },
    { key: 'scenario', type: 'select', label: 'Scenario', options: [true, 'true', 1, '1', 'Other'] },
  ],
  actions: [{ key: 'play', label: 'Play' }],
};

describe('Story Bar declarations', () => {
  test('accepts an array, absent and disabled', () => {
    expect(validateBar(bar, 'demo')).toEqual({ state: 'ok', bar });
    expect(validateBar(undefined, 'demo')).toEqual({ state: 'absent' });
    expect(validateBar(false, 'demo')).toEqual({ state: 'false' });
    expect(barCatalog()).toContain('visibleWhen');
  });

  test.each(
    [
      [...bar, toggle],
      [bar[0], { ...toggle, extra: false }, select, action],
      [bar[0], { ...toggle, $bindState: '/settings' }, select, action],
      [bar[0], { ...toggle, bind: 'settings.a.b' }, select, action],
      [bar[0], toggle, select, { ...action, action: 'play now' }],
      [bar[0], toggle, select, { ...action, children: [] }],
      [{ ...bar[0], children: ['bar'] }],
      [{ ...bar[0], children: ['toggle', 'toggle'] }, toggle],
      [{ ...bar[0], children: ['missing'] }],
      [
        { ...bar[0], children: ['menu'] },
        { id: 'menu', type: 'ActionMenu', label: 'Menu', children: ['toggle'] },
        toggle,
      ],
      Array(65).fill(toggle),
      [
        { ...bar[0], children: ['toggle'] },
        { ...toggle, label: 'x'.repeat(17000) },
      ],
    ].map((value) => [value]),
  )('rejects malformed or oversized declarations %#', (value) => {
    const result = validateBar(value, 'demo');
    expect(result.state).toBe('invalid');
    if (result.state === 'invalid') expect(result.warnings[0]).toContain('demo parameters.review.bar');
  });

  test('creates the complete flat json-render spec', () => {
    expect(barSpec(bar)).toEqual({
      root: 'bar',
      elements: {
        bar: { type: 'Bar', props: { id: 'bar' }, children: ['toggle', 'select', 'play'] },
        toggle: {
          type: 'Toggle',
          props: {
            id: 'toggle',
            label: 'Enabled',
            bind: 'settings.enabled',
            value: { $bindState: '/pending/settings/enabled' },
          },
          children: [],
        },
        select: {
          type: 'Segmented',
          props: {
            id: 'select',
            label: 'Scenario',
            bind: 'settings.scenario',
            priority: 1,
            value: { $bindState: '/pending/settings/scenario' },
          },
          children: [],
        },
        play: {
          type: 'Action',
          props: { id: 'play', label: 'Play', action: 'play' },
          children: [],
          on: { press: { action: 'press', params: { id: 'play' } } },
        },
      },
    });
  });
});

function fixture() {
  const identity = { origin: 'https://demo.example', buildId: 'build', storyId: 'story' };
  const current = { identity, generation: 1 };
  const sends: unknown[][] = [];
  const model = new StoryBarModel(
    () => current,
    (...patch) => sends.push(patch),
    (key) => sends.push([key]),
  );
  model.ready(identity, 1);
  model.configure(bar);
  return { current, model, sends };
}

test('reports do not echo, typed writes queue, and a new generation drops pending writes', () => {
  const { current, model, sends } = fixture();
  model.story({}, {});
  expect(model.enabled).toBeFalse();
  model.settings(schema, { enabled: false, scenario: true });
  expect(model.enabled).toBeTrue();
  expect(sends).toEqual([]);
  model.store.set('/applied/settings/enabled', true);
  expect(model.read('settings.enabled')).toBe(false);
  model.store.set('/pending/settings/enabled', 'yes');
  model.store.set('/pending/settings/scenario', 'missing');
  expect(sends).toEqual([]);
  model.store.set('/pending/settings/scenario', 'true');
  model.store.set('/pending/settings/enabled', true);
  expect(sends).toEqual([['settings', 'scenario', 'true']]);
  model.settings(schema, { enabled: false, scenario: 'true' });
  expect(sends).toEqual([
    ['settings', 'scenario', 'true'],
    ['settings', 'enabled', true],
  ]);
  model.store.set('/pending/settings/scenario', 1);
  current.generation++;
  model.reset();
  model.settings(schema, {});
  model.press(action);
  expect(sends).toHaveLength(2);
  expect(model.store.get('/pending/settings/scenario')).toBeUndefined();
});

test('layout reserves overflow and admits visible pinned controls before priority', () => {
  const { model } = fixture();
  model.story({}, {});
  model.settings(schema, { enabled: false });
  const items: Bar = [
    toggle,
    select,
    { ...action, pin: 'bar' },
    { ...action, id: 'danger', tone: 'danger', pin: 'bar' },
    { ...action, id: 'menu', pin: 'menu' },
    { ...action, id: 'hidden', visibleWhen: { bind: 'settings.enabled', eq: true } },
  ];
  const widths = new Map(items.map((item) => [item.id, 70]));
  const shown = items.filter((item) => visible(item, (bind) => model.read(bind)));
  expect(barLayout(shown, 159, widths, 35)).toEqual({ collapsed: true, ids: [] });
  expect(barLayout(shown, 160, widths, 35).ids).toEqual(['play']);
  expect(barLayout(shown, 175, widths, 35).ids).toEqual(['select', 'play']);
  expect(barLayout(shown, 245, widths, 35).ids).toEqual(['toggle', 'select', 'play']);
});

test('default bar uses two compatible settings and the inline renderer mounts', () => {
  const { model } = fixture();
  expect(defaultBar(null)).toEqual([{ id: 'bar', type: 'Bar', children: [] }]);
  const fallback = defaultBar(schema);
  expect(fallback.map((item) => item.type)).toEqual(['Bar', 'Toggle', 'Segmented']);
  model.story({}, {});
  model.settings(schema, { enabled: false, scenario: 'true' });
  expect(
    renderToStaticMarkup(
      createElement(StoryBar, {
        model,
        bar: fallback,
        inline: true,
        phone: false,
        anchor: null,
        setAnchor: () => undefined,
      }),
    ),
  ).toContain('Story Bar');
  expect(
    renderToStaticMarkup(
      createElement(StoryBar, {
        model,
        bar: fallback,
        inline: true,
        dock: true,
        phone: false,
        anchor: null,
        setAnchor: () => undefined,
      }),
    ),
  ).toContain('Story Bar');
});

test('failed extraction is not cached and retries after backoff without crossing builds', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bar-jobs-'));
  try {
    let now = 0;
    let calls = 0;
    const completed: string[] = [];
    const jobs = new BarJobs(
      dir,
      'cdp',
      (_, build) => completed.push(build),
      async () => {
        calls++;
        if (calls === 1) throw new Error('build changed');
        if (calls === 2) throw new Error('CDP timeout');
        return { truncated: false, stories: { story: { state: 'ok', bar } } };
      },
      () => now,
    );
    const origin = 'https://demo.example';
    expect(await jobs.check(origin, 'a')).toBeNull();
    expect(await jobs.check(origin, 'a')).toBeNull();
    expect(calls).toBe(1);
    now += 30_000;
    expect(await jobs.check(origin, 'a')).toBeNull();
    expect(jobs.read(origin, 'a')).toBeNull();
    now += 120_000;
    expect(await jobs.check(origin, 'a')).toEqual({ truncated: false, stories: { story: { state: 'ok', bar } } });
    expect(completed).toEqual(['a']);
    expect(jobs.read(origin, 'b')).toBeNull();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('preview bounds the per-story and total payload before CDP', () => {
  const story = (value: unknown) => ({ parameters: { review: { bar: value } } });
  const result = boundedBars(
    {
      ignored: story(undefined),
      disabled: story(false),
      oversized: story('😀'.repeat(20)),
      nonjson: story({ bad: () => null }),
      ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`story-${i}`, story('x'.repeat(40))])),
    },
    64,
    256,
  );
  expect(result.entries).toContainEqual(['disabled', 'json', false]);
  expect(result.entries).toContainEqual(['oversized', 'invalid', 'too large']);
  expect(result.entries).toContainEqual(['nonjson', 'invalid', 'expected static JSON']);
  expect(result.entries.some(([, state, reason]) => state === 'invalid' && reason === 'too large')).toBeTrue();
  expect(result.truncated).toBeTrue();
  expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(256);
});

test('stepper validates the live range and clamps to a valid step', () => {
  const { model, sends } = fixture();
  const stepper = {
    id: 'count',
    type: 'Stepper',
    label: 'Count',
    bind: 'args.count',
    min: 0,
    max: 9,
    step: 2,
  } as const;
  model.story({ count: { name: 'Count', control: 'range', min: 0, max: 9, step: 2 } }, { count: 2 });
  model.settings(null, {});
  model.write(stepper, '4');
  model.write(stepper, Infinity);
  expect(sends).toEqual([]);
  model.write(stepper, 100);
  expect(sends).toEqual([['args', 'count', 8]]);
});
