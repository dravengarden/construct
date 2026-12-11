import { emptyFixture, fixtureAnnotation } from '@construct/core';
import preview from '../.storybook/preview';
import { TaskBadgeView } from './task.view';

const meta = preview.meta({
  title: 'Construct/Plain',
  component: TaskBadgeView,
  args: { title: 'No Bar', status: 'Open' },
});
export default meta;
export const NoBar = meta.story({ ...fixtureAnnotation({ fixtureName: 'empty', fixtures: emptyFixture() }) });
