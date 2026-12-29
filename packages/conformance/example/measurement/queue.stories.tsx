import { scene, scriptPlay, seed, step } from '@construct/core';
import type { StoryContext } from '@construct/react/story';
import preview, { after, before, loader } from '../../.construct/preview';
import { ScreenConnector } from '../task.connector';
import { alternatives, failures, latency, MeasurementQueue } from '../task.fixtures';
import { selection } from '../task.model';
import { MeasurementInputConnector } from './input.connector';

const meta = preview.meta({
  title: 'Construct/T12 queue',
  component: ScreenConnector,
  args: { title: 'Measurement queue' },
});
export default meta;

export const Queue = meta.story({
  ...scene({
    fixtureName: 'measurement-queue',
    fixtures: MeasurementQueue,
    alternatives,
    latency,
    failures,
    atoms: [seed(selection, 2)],
    loaders: [loader('measurement')],
    parameters: { construct: { bar: false } },
  }),
  render: ({ title }) => (
    <>
      <MeasurementInputConnector />
      <ScreenConnector title={title} />
    </>
  ),
  beforeEach: before('measurement'),
  afterEach: after('measurement'),
  play: scriptPlay<StoryContext<{ title: string }>>(
    step('select first task', async (context) => {
      await context.userEvent.click(context.canvas.getByTestId('increment'));
    }),
    step('select next task', async (context) => {
      await context.userEvent.click(context.canvas.getByTestId('increment'));
    }),
  ),
});
