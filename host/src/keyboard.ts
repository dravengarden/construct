import type { KeyboardLayout, ManifestDevice } from '../../shared/types';

export const ACCESSORY_HEIGHT = 44;

export const LAYOUTS: Array<{ id: KeyboardLayout; label: string }> = [
  { id: 'ios-en', label: 'iOS English' },
  { id: 'ios-zh', label: 'iOS Chinese (candidate bar)' },
  { id: 'ipad-docked', label: 'iPad docked' },
  { id: 'ipad-floating', label: 'iPad floating' },
  { id: 'hardware', label: 'Hardware keyboard (shortcut bar)' },
  { id: 'none', label: 'None' },
];

export function defaultLayout(device: ManifestDevice): KeyboardLayout {
  if (device.kind === 'desktop') return 'none';
  return device.kind === 'tablet' ? 'ipad-docked' : 'ios-en';
}

/**
 * Requested keyboard height (excluding the accessory bar) for a layout. The
 * bridge returns the applied overlap; the Host draws exactly that.
 */
export function requestedHeight(layout: KeyboardLayout, base: number, override: number | null): number {
  if (override !== null && override > 0) return override;
  switch (layout) {
    case 'ios-en':
    case 'ipad-docked':
      return base;
    case 'ios-zh':
      return base + 42;
    case 'hardware':
      return 55;
    case 'ipad-floating':
    case 'none':
      return 0;
  }
}
