import type { DeviceGeometry, ManifestDevice, Orientation, Shell } from '../../shared/types';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Plain-mode fallback (publication without a build manifest): sizes only, no
 * safe areas or shims. With a manifest the Host uses the manifest table.
 */
export const FALLBACK_DEVICES: ManifestDevice[] = [
  ['desktop-1512', 'Desktop 1512×982', 'desktop', 1512, 982],
  ['desktop-1920', 'Desktop 1920×1080', 'desktop', 1920, 1080],
  ['iphone18Pro', 'iPhone 18 Pro', 'phone', 402, 874],
  ['ipadPro11', 'iPad Pro 11"', 'tablet', 834, 1194],
].map(([id, name, kind, width, height]) => ({
  id: id as string,
  name: name as string,
  kind: kind as ManifestDevice['kind'],
  platform: kind === 'desktop' ? 'desktop' : kind === 'phone' ? 'ios' : 'ipados',
  width: width as number,
  height: height as number,
  cornerRadius: kind === 'desktop' ? 0 : 40,
  topCutout: 'none',
  hasHomeIndicator: false,
  geometry: {},
}));

const CUSTOM_RE = /^custom:(\d{3,4})x(\d{3,4}):(phone|tablet|desktop)$/;

export function resolveDevice(id: string, table: ManifestDevice[]): ManifestDevice | null {
  const found = table.find((d) => d.id === id);
  if (found) return found;
  const m = CUSTOM_RE.exec(id);
  if (!m) return null;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (width < 200 || height < 200 || width > 4000 || height > 4000) return null;
  const kind = m[3] as ManifestDevice['kind'];
  return {
    id,
    name: `Custom ${width}×${height}`,
    kind,
    platform: kind === 'desktop' ? 'desktop' : kind === 'phone' ? 'ios' : 'ipados',
    width,
    height,
    cornerRadius: kind === 'desktop' ? 0 : 24,
    topCutout: 'none',
    hasHomeIndicator: false,
    geometry: {},
  };
}

/** Geometry from the manifest; custom and plain-mode devices use the full screen. */
export function geometryFor(device: ManifestDevice, orientation: Orientation, shell: Shell): DeviceGeometry {
  const g = device.geometry[`${orientation}:${shell}`];
  if (g) return g;
  const landscape = orientation === 'landscape';
  const screen = landscape
    ? { width: device.height, height: device.width }
    : { width: device.width, height: device.height };
  return {
    viewport: { ...screen },
    offset: { top: 0, left: 0 },
    chrome: { top: 0, bottom: 0 },
    safe: ZERO,
    screen,
    keyboardHeight: device.kind === 'desktop' ? 0 : landscape ? 216 : device.kind === 'tablet' ? 313 : 301,
  };
}

export const KNOWN_LIMITS = [
  'Touch input needs a Storybook built with the current addon; older builds get mouse events.',
  'Browser pinch-zoom of the page is not emulated (the gesture still reaches the app).',
  'Browser chrome heights are a simplified model (status bar + toolbar).',
];
