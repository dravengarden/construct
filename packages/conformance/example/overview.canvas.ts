import { canvas, frame, section, variants } from '@construct/core/canvas';
import { Pure, Overview as Review, Second } from './task.stories';

export default canvas({
  title: 'Example states',
  sections: [
    section('States', [
      frame('Review queue', Review, { device: 'iphone18Pro', fixture: 'huge', theme: 'light' }),
      frame('Second', Second, { device: 'ipadPro11' }),
      frame('Pure', Pure, { device: 'desktop-1512' }),
    ]),
    section('Alternatives', [variants(Review, './drafts/example/*.variant.tsx')]),
  ],
});
