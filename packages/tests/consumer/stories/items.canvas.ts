import { canvas, frame, section } from '@construct/core/canvas';
import { Default } from './items.stories.tsx';
import { Open } from './sheet.stories.tsx';

export default canvas({
  title: 'Items',
  sections: [
    section('Main', [
      frame('Phone', Default, { device: 'iphone18Pro' }),
      frame('Sheet', Open, { device: 'iphone18Pro' }),
    ]),
  ],
});
