import { canvas, frame, section } from '@construct/core/canvas';
import { Device } from './settings.stories.tsx';

export default canvas({
  title: 'Settings',
  sections: [
    section('Shell', [
      frame('Browser', Device, { device: 'iphone18Pro' }),
      frame('Home screen', Device, { device: 'iphone18Pro', shell: 'pwa' }),
      frame('Tablet', Device, { device: 'ipadPro11' }),
      frame('Tablet app', Device, { device: 'ipadPro11', shell: 'native' }),
    ]),
    section('Preferences', [
      frame('Turned, dark, large text, no motion', Device, {
        device: 'iphone18Pro',
        orientation: 'landscape',
        theme: 'dark',
        textScale: 1.5,
        reducedMotion: true,
      }),
    ]),
  ],
});
