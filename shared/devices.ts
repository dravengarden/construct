/**
 * Device table and geometry of reviews, shared by the Host (layout) and the
 * service (captures) so both use the same frames.
 */
import { DEVICES } from '../packages/device-catalogue/src';
import type { DeviceGeometry, ManifestDevice, Orientation } from './types';

const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The catalogue as a page of a site shows it: sizes only. Safe areas, browser
 * chrome and the software keyboard belong to Canvas documents.
 */
export const REVIEW_DEVICES: ManifestDevice[] = [
  // The default desktop first; the rest in the order of the catalogue.
  ...DEVICES.filter((d) => d.id === 'desktop-1512'),
  ...DEVICES.filter((d) => d.id !== 'desktop-1512'),
].map(({ id, name, kind, platform, width, height, cornerRadius }) => ({
  ...{ id, name, kind, platform, width, height, cornerRadius },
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

/** The page fills the whole screen of the device. */
export function geometryFor(device: ManifestDevice, orientation: Orientation): DeviceGeometry {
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
    keyboardHeight: 0,
  };
}
