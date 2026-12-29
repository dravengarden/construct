import { scene, scriptPlay, step } from '@construct/core';
import type { StoryContext } from '@construct/react/story';
import preview from '../.construct/preview.ts';
import { ItemsConnector } from '../src/items.connector.tsx';
import { Seeded } from './items.fixtures.ts';

const meta = preview.meta({ title: 'Ripple', component: ItemsConnector });
export default meta;
const css = `
@keyframes focus-ripple { from { transform: scale(0.8) } to { transform: scale(1) } }
.ripple { display: inline-block; width: 8px; height: 8px; background: teal }
button:focus .ripple { animation: focus-ripple 2.5s infinite }`;
const focusable = () => (
  <>
    <style>{css}</style>
    <ItemsConnector />
    <button type="button">
      Refresh <span className="ripple" />
    </button>
  </>
);
const seeded = scene({ fixtureName: 'seeded', fixtures: Seeded });
// Like a focus ripple of a component library: it animates for as long as the
// element that the script clicked keeps the focus.
export const AfterScript = meta.story({
  ...seeded,
  render: focusable,
  play: scriptPlay<StoryContext>(
    step('Refresh', async (context) => {
      await context.userEvent.click(context.canvas.getByRole('button', { name: 'Refresh' }));
    }),
  ),
});
export const AfterPlay = meta.story({
  ...seeded,
  render: focusable,
  play: async (context) => {
    await context.userEvent.click(context.canvas.getByRole('button', { name: 'Refresh' }));
  },
});
