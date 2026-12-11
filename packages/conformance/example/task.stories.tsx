import { emptyFixture, fixtureAnnotation, scene, scriptPlay, seed, step } from '@construct/core';
import type { StoryContext } from '@storybook/react';
import preview, { after, before, decorate, loader } from '../.storybook/preview';
import { pause, recordTrace } from '../trace';
import { TaskListConnector } from './task.connector';
import { alternatives, Base, failures, latency, marker } from './task.fixtures';
import { selection } from './task.model';
import { SceneView, TaskBadgeView } from './task.view';

const meta = preview.meta({
  title: 'Construct/Task',
  component: TaskListConnector,
  args: { title: 'Tasks' },
  argTypes: { title: { control: 'text' } },
  ...fixtureAnnotation({
    fixtureName: 'meta',
    fixtures: marker('meta'),
    parameters: { construct: { bar: [{ type: 'Bar', id: 'root', children: [] }] } },
    loaders: [loader('meta')],
  }),
  beforeEach: before('meta'),
  afterEach: after('meta'),
  decorators: [decorate('meta')],
});
export default meta;

const play = scriptPlay<StoryContext<{ title: string }>>(
  step('first task selection', async (context) => {
    await pause(24);
    recordTrace('play:' + context.args.title);
    await context.userEvent.click(context.canvas.getByTestId('increment'));
  }),
  step('second task selection', async (context) => {
    await pause(16);
    recordTrace('play:second');
    await context.userEvent.click(context.canvas.getByTestId('increment'));
  }),
);
export const BaseOverview = meta.story({
  ...scene({
    fixtureName: 'base',
    fixtures: Base,
    atoms: [seed(selection, 2)],
    alternatives,
    latency,
    failures,
    parameters: { construct: { bar: false } },
    loaders: [loader('story')],
  }),
  args: { title: 'Overview tasks' },
  render: ({ title }) => (
    <SceneView title={title}>
      <TaskListConnector title="Review queue" />
    </SceneView>
  ),
  beforeEach: before('story'),
  afterEach: after('story'),
  decorators: [decorate('story')],
  play,
});
export const Overview = BaseOverview.extend({
  ...fixtureAnnotation({ fixtureName: 'extend', fixtures: marker('extend'), loaders: [loader('extend')] }),
  beforeEach: before('extend'),
  afterEach: after('extend'),
  decorators: [decorate('extend')],
});
export const Second = meta.story({
  ...scene({
    fixtureName: 'base',
    fixtures: Base,
    atoms: [seed(selection, 0)],
    alternatives,
    latency,
    failures,
    loaders: [loader('story')],
  }),
  args: { title: 'Second story' },
  render: ({ title }) => (
    <SceneView title={title}>
      <TaskListConnector title="Review queue" />
    </SceneView>
  ),
  beforeEach: before('story'),
  afterEach: after('story'),
  decorators: [decorate('story')],
});
export const Delayed = meta.story({
  ...scene({
    fixtureName: 'base',
    fixtures: Base,
    loaders: [
      async (context) => {
        recordTrace('loader:delayed-start');
        try {
          await pause(1000, context.abortSignal);
        } finally {
          recordTrace('loader:delayed-end');
        }
        return {};
      },
    ],
  }),
  args: { title: 'Delayed loader' },
});
export const DelayedScript = meta.story({
  ...scene({ fixtureName: 'base', fixtures: Base, atoms: [seed(selection, 2)] }),
  args: { title: 'Delayed Script' },
  play: scriptPlay<StoryContext<{ title: string }>>(
    step('delayed step', async (context, signal) => {
      recordTrace('script:delayed-start');
      try {
        await pause(1000, signal);
        await context.userEvent.click(context.canvas.getByTestId('increment'));
        recordTrace('script:late-click');
      } finally {
        recordTrace('script:delayed-end');
      }
    }),
  ),
});
export const Missing = meta.story({
  ...scene({ fixtureName: 'missing', fixtures: emptyFixture() }),
  args: { title: 'Missing service' },
});
export const DomainError = meta.story({
  ...scene({ fixtureName: 'failure', fixtures: failures.unavailable }),
  args: { title: 'Expected error' },
});
export const Uncooperative = meta.story({
  ...scene({
    fixtureName: 'base',
    fixtures: Base,
    loaders: [
      async () => {
        recordTrace('loader:uncooperative');
        await new Promise<void>(() => {});
        return {};
      },
    ],
  }),
  args: { title: 'Uncooperative loader' },
});

// The same adapter supports ordinary pure and async Stories without a Scene.
export const Pure = meta.story({
  ...fixtureAnnotation({ fixtureName: 'empty', fixtures: emptyFixture() }),
  args: { title: 'Pure view' },
  render: ({ title }) => <TaskBadgeView title={title} status="Review" />,
});
export const Async = meta.story({
  ...fixtureAnnotation({ fixtureName: 'base', fixtures: Base }),
  args: { title: 'Async data' },
});

export const ArrayAfterFalse = Overview.extend({
  parameters: {
    construct: {
      bar: [
        { type: 'Bar', id: 'restored', children: ['title'] },
        { type: 'Select', id: 'title', label: 'Title', bind: 'args.title' },
      ],
    },
  },
});
export const DirectDisabled = Second.extend({ parameters: { construct: { bar: false } } });
