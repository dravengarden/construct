import { canvas, frame, section } from '@construct/core/canvas';
import { Compact, Device, Everywhere } from './toolbar.stories.tsx';

export default canvas({
  title: 'Toolbar',
  sections: [
    section('Compact', [
      frame('Phone', Compact, { device: 'iphone18Pro' }),
      frame('Phone, dark', Compact, { device: 'iphone18Pro', theme: 'dark' }),
    ]),
    section('Every width', [
      frame('Phone', Everywhere, { device: 'iphone18Pro' }),
      frame('Desktop', Everywhere, { device: 'desktop-1512' }),
    ]),
    section('Device', [
      frame('Phone', Device, { device: 'iphone18Pro' }),
      frame('Tablet', Device, { device: 'ipadPro11' }),
      frame('Desktop', Device, { device: 'desktop-1512' }),
    ]),
  ],
});
