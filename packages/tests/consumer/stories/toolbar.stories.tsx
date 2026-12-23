import preview from '../.storybook/preview.ts';
import { ToolbarView } from '../src/toolbar.view.tsx';

const meta = preview.meta({ title: 'Toolbar', component: ToolbarView });
export default meta;
export const Compact = meta.story({});
export const Everywhere = meta.story({});

// What a stylesheet and a component can observe of the device they are on.
const phone = { dpr: 3, coarse: true, hover: false, touch: true };
const expected: Record<string, object> = {
  '402x728 of 402x874': phone,
  '834x1120 of 834x1194': { ...phone, dpr: 2 },
  // The default window: a headless browser has no pointer.
  '1280x800 of 800x600': { dpr: 1, coarse: false, hover: false, touch: false },
  '1512x982 of 1512x982': { dpr: 2, coarse: false, hover: true, touch: false },
};
export const Device = meta.story({
  render: () => <p>Device</p>,
  play: async () => {
    const window = `${innerWidth}x${innerHeight} of ${screen.width}x${screen.height}`;
    const actual = {
      dpr: devicePixelRatio,
      coarse: matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches,
      hover: matchMedia('(hover: hover)').matches && matchMedia('(any-hover: hover)').matches,
      touch: navigator.maxTouchPoints > 0 && 'ontouchstart' in globalThis,
    };
    if (JSON.stringify(actual) !== JSON.stringify(expected[window]))
      throw new Error(`Unexpected device ${window}: ${JSON.stringify(actual)}`);
  },
});
