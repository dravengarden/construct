import { scene, scriptPlay, step } from '@construct/core';
import preview from '../.storybook/preview.ts';
import { ItemsConnector } from '../src/items.connector.tsx';
import { Loading, Seeded } from './items.fixtures.ts';

const meta = preview.meta({ title: 'Items', component: ItemsConnector });
export default meta;
export const Default = meta.story({
  ...scene({ fixtureName: 'seeded', fixtures: Seeded }),
  play: scriptPlay(step('Nothing to do', async () => {})),
});
// A Fixture that never answers: the check judges what is on the screen.
export const Pending = meta.story({
  ...scene({ fixtureName: 'loading', fixtures: Loading }),
  render: () => (
    <section aria-label="Pending items">
      <h1>Items</h1>
      <ItemsConnector />
    </section>
  ),
});
export const Empty = meta.story({
  ...scene({ fixtureName: 'loading', fixtures: Loading }),
  tags: ['scene', 'renders-nothing'],
});
