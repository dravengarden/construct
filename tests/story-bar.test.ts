import { describe, expect, test } from 'bun:test';
import { createStateStore } from '@json-render/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StoryBar } from '../host/src/StoryBar';
import { barLayout, type StoryBarViewModel, visible } from '../host/src/storyBarModel';
import { type Bar, barCatalog, barSpec, validateBar } from '../shared/storyBar';

const toggle = { id: 'toggle', type: 'Toggle', label: 'Enabled', bind: 'settings.enabled' } as const;
const select = { id: 'select', type: 'Segmented', label: 'Scenario', bind: 'settings.scenario', priority: 1 } as const;
const action = { id: 'play', type: 'Action', label: 'Play', action: 'play' } as const;
const bar: Bar = [{ id: 'bar', type: 'Bar', children: ['toggle', 'select', 'play'] }, toggle, select, action];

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

test('layout reserves overflow and admits visible pinned controls before priority', () => {
  const values: Record<string, unknown> = { 'settings.enabled': false };
  const items: Bar = [
    toggle,
    select,
    { ...action, pin: 'bar' },
    { ...action, id: 'danger', tone: 'danger', pin: 'bar' },
    { ...action, id: 'menu', pin: 'menu' },
    { ...action, id: 'hidden', visibleWhen: { bind: 'settings.enabled', eq: true } },
  ];
  const widths = new Map(items.map((item) => [item.id, 70]));
  const shown = items.filter((item) => visible(item, (bind) => values[bind]));
  expect(barLayout(shown, 159, widths, 35)).toEqual({ collapsed: true, ids: [] });
  expect(barLayout(shown, 160, widths, 35).ids).toEqual(['play']);
  expect(barLayout(shown, 175, widths, 35).ids).toEqual(['select', 'play']);
  expect(barLayout(shown, 245, widths, 35).ids).toEqual(['toggle', 'select', 'play']);
});

test('the inline renderer mounts, alone and inside a dock', () => {
  const model: StoryBarViewModel = {
    store: createStateStore({}),
    configure: () => undefined,
    enabled: true,
    settingPending: false,
    read: () => undefined,
    options: () => [],
    writePath: () => undefined,
    available: () => true,
    press: () => undefined,
  };
  for (const dock of [false, true]) {
    const props = { model, bar, dock, inline: true, phone: false, anchor: null, setAnchor: () => undefined };
    expect(renderToStaticMarkup(createElement(StoryBar, props))).toContain('Story Bar');
  }
});
