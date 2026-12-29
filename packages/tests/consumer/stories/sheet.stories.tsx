import { emptyFixture, scene } from '@construct/core';
import type { StoryContext } from '@construct/react/story';
import preview from '../.construct/preview.ts';
import { ItemsConnector } from '../src/items.connector.tsx';
import { Sheet } from '../src/sheet.frame.tsx';
import { Seeded } from './items.fixtures.ts';

// A Frame component is a Scene's subject like a Connector, without a wrapper.
const meta = preview.meta({ title: 'Sheet', component: Sheet, args: { title: 'Settings', open: true } });
export default meta;
export const Open = meta.story({ ...scene({ fixtureName: 'none', fixtures: emptyFixture() }) });
export const Closed = meta.story({
  ...scene({ fixtureName: 'none', fixtures: emptyFixture() }),
  args: { open: false },
  tags: ['scene', 'renders-nothing'],
});
export const Nested = meta.story({
  ...scene({ fixtureName: 'seeded', fixtures: Seeded }),
  render: (args) => (
    <Sheet {...args}>
      <Sheet title="Items" open>
        <ItemsConnector />
      </Sheet>
    </Sheet>
  ),
  play: async (context: StoryContext) => {
    const inner = context.canvas.getByRole('region', { name: 'Items' });
    if (inner.dataset.depth !== '1' || !context.canvas.getByText('From a Fixture'))
      throw new Error('The inner Sheet has no depth or no Fixture content');
  },
});
