import { scene, scriptPlay, step } from '@construct/core';
import { ItemsConnector } from '../src/items.connector.tsx';
import { Seeded } from './items.fixtures.ts';
import preview from './preview.ts';

const meta = preview.meta({ title: 'Items', component: ItemsConnector });
export default meta;
export const Default = meta.story({
  ...scene({ fixtureName: 'seeded', fixtures: Seeded }),
  play: scriptPlay(step('Nothing to do', async () => {})),
});
