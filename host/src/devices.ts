export { FALLBACK_DEVICES, geometryFor, resolveDevice } from '../../shared/devices';

export const KNOWN_LIMITS = [
  'Touch input needs a Storybook built with the current addon; older builds get mouse events.',
  'Browser pinch-zoom of the page is not emulated (the gesture still reaches the app).',
  'Browser chrome heights are a simplified model (status bar + toolbar).',
];
