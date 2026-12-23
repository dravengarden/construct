// Geometry data ported from the read-only Apple-device addon's review table
// (48d1887d). The P1 source receipt covers all 14 devices x 6 geometries;
// legacy publication manifests remain authoritative for v1.
export type Orientation = 'portrait' | 'landscape';
export type Shell = 'browser' | 'pwa' | 'native';
export type DeviceKind = 'phone' | 'tablet' | 'desktop';
export type Platform = 'ios' | 'ipados' | 'android' | 'desktop';
export type SafeInsets = Readonly<{ top: number; right: number; bottom: number; left: number }>;
type Cutout = 'dynamic-island' | 'dynamic-island-compact' | 'status-bar-only' | 'punch-hole' | 'none';

const APPLE_DEVICES = {
  iphoneSE: {
    id: 'iphoneSE',
    name: 'iPhone SE',
    shortName: 'iPhone SE',
    family: 'iphone',
    viewportType: 'mobile',
    width: 375,
    height: 667,
    cornerRadius: 0,
    topCutout: 'status-bar-only',
    hasHomeIndicator: false,
    safeAreaPortrait: { top: 20, right: 0, bottom: 0, left: 0 },
    safeAreaLandscape: { top: 0, right: 0, bottom: 0, left: 0 },
    keyboardHeightPortrait: 216,
    keyboardHeightLandscape: 162,
  },
  iphone17: {
    id: 'iphone17',
    name: 'iPhone 17',
    shortName: 'iPhone 17',
    family: 'iphone',
    viewportType: 'mobile',
    width: 402,
    height: 874,
    cornerRadius: 55,
    topCutout: 'dynamic-island',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 62, right: 0, bottom: 34, left: 0 },
    safeAreaLandscape: { top: 0, right: 62, bottom: 21, left: 62 },
    keyboardHeightPortrait: 301,
    keyboardHeightLandscape: 216,
  },
  iphone18Pro: {
    id: 'iphone18Pro',
    name: 'iPhone 18 Pro',
    shortName: 'iPhone 18 Pro',
    family: 'iphone',
    viewportType: 'mobile',
    width: 402,
    height: 874,
    cornerRadius: 55,
    topCutout: 'dynamic-island-compact',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 62, right: 0, bottom: 34, left: 0 },
    safeAreaLandscape: { top: 0, right: 62, bottom: 21, left: 62 },
    keyboardHeightPortrait: 301,
    keyboardHeightLandscape: 216,
  },
  iphone18ProMax: {
    id: 'iphone18ProMax',
    name: 'iPhone 18 Pro Max',
    shortName: '18 Pro Max',
    family: 'iphone',
    viewportType: 'mobile',
    width: 440,
    height: 956,
    cornerRadius: 55,
    topCutout: 'dynamic-island-compact',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 62, right: 0, bottom: 34, left: 0 },
    safeAreaLandscape: { top: 0, right: 62, bottom: 21, left: 62 },
    keyboardHeightPortrait: 301,
    keyboardHeightLandscape: 216,
  },
  ipadMini: {
    id: 'ipadMini',
    name: 'iPad mini',
    shortName: 'iPad mini',
    family: 'ipad',
    viewportType: 'tablet',
    width: 744,
    height: 1133,
    cornerRadius: 21,
    topCutout: 'status-bar-only',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 24, right: 0, bottom: 20, left: 0 },
    safeAreaLandscape: { top: 24, right: 0, bottom: 20, left: 0 },
    keyboardHeightPortrait: 313,
    keyboardHeightLandscape: 365,
  },
  ipadPro11: {
    id: 'ipadPro11',
    name: 'iPad Pro 11"',
    shortName: 'iPad Pro 11"',
    family: 'ipad',
    viewportType: 'tablet',
    width: 834,
    height: 1194,
    cornerRadius: 18,
    topCutout: 'status-bar-only',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 24, right: 0, bottom: 20, left: 0 },
    safeAreaLandscape: { top: 24, right: 0, bottom: 20, left: 0 },
    keyboardHeightPortrait: 313,
    keyboardHeightLandscape: 382,
  },
  ipadPro13: {
    id: 'ipadPro13',
    name: 'iPad Pro 13"',
    shortName: 'iPad Pro 13"',
    family: 'ipad',
    viewportType: 'tablet',
    width: 1024,
    height: 1366,
    cornerRadius: 18,
    topCutout: 'status-bar-only',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 24, right: 0, bottom: 20, left: 0 },
    safeAreaLandscape: { top: 24, right: 0, bottom: 20, left: 0 },
    keyboardHeightPortrait: 328,
    keyboardHeightLandscape: 410,
  },
} as const;

const DESKTOPS = [
  [1280, 800, 1],
  // The default scaled sizes of built-in Retina displays.
  [1470, 956, 2],
  [1512, 982, 2],
  [1728, 1117, 2],
  [1920, 1080, 1],
  [2560, 1440, 1],
] as const;
export type DeviceId = keyof typeof APPLE_DEVICES | 'android-medium' | `desktop-${(typeof DESKTOPS)[number][0]}`;
export interface DeviceSpec {
  readonly id: DeviceId;
  readonly name: string;
  readonly kind: DeviceKind;
  readonly platform: Platform;
  readonly width: number;
  readonly height: number;
  // Physical pixels per CSS pixel of the hardware. A Canvas Frame does not use
  // it: it is drawn on the reviewer's screen, or at 1 for a reference.
  readonly pixelRatio: number;
  readonly cornerRadius: number;
  readonly topCutout: Cutout;
  readonly hasHomeIndicator: boolean;
  readonly safeAreaPortrait: SafeInsets;
  readonly safeAreaLandscape: SafeInsets;
  readonly keyboardHeightPortrait: number;
  readonly keyboardHeightLandscape: number;
}
const ZERO = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
const rawDevices: DeviceSpec[] = [
  ...Object.values(APPLE_DEVICES).map(
    (d): DeviceSpec => ({
      id: d.id,
      name: d.name,
      kind: d.family === 'iphone' ? 'phone' : 'tablet',
      platform: d.family === 'iphone' ? 'ios' : 'ipados',
      width: d.width,
      height: d.height,
      pixelRatio: d.id === 'iphoneSE' || d.family === 'ipad' ? 2 : 3,
      cornerRadius: d.cornerRadius,
      topCutout: d.topCutout,
      hasHomeIndicator: d.hasHomeIndicator,
      safeAreaPortrait: d.safeAreaPortrait,
      safeAreaLandscape: d.safeAreaLandscape,
      keyboardHeightPortrait: d.keyboardHeightPortrait,
      keyboardHeightLandscape: d.keyboardHeightLandscape,
    }),
  ),
  {
    id: 'android-medium',
    name: 'Android medium',
    kind: 'phone',
    platform: 'android',
    width: 412,
    height: 915,
    pixelRatio: 2.625,
    cornerRadius: 28,
    topCutout: 'punch-hole',
    hasHomeIndicator: true,
    safeAreaPortrait: { top: 24, right: 0, bottom: 24, left: 0 },
    safeAreaLandscape: { top: 0, right: 24, bottom: 24, left: 0 },
    keyboardHeightPortrait: 315,
    keyboardHeightLandscape: 210,
  },
  ...DESKTOPS.map(
    ([width, height, pixelRatio]): DeviceSpec => ({
      id: `desktop-${width}`,
      name: `Desktop ${width}×${height}`,
      kind: 'desktop',
      platform: 'desktop',
      width,
      height,
      pixelRatio,
      cornerRadius: 0,
      topCutout: 'none',
      hasHomeIndicator: false,
      safeAreaPortrait: ZERO,
      safeAreaLandscape: ZERO,
      keyboardHeightPortrait: 0,
      keyboardHeightLandscape: 0,
    }),
  ),
];
export const DEVICES: readonly DeviceSpec[] = Object.freeze(
  rawDevices.map((device) =>
    Object.freeze({
      ...device,
      safeAreaPortrait: Object.freeze({ ...device.safeAreaPortrait }),
      safeAreaLandscape: Object.freeze({ ...device.safeAreaLandscape }),
    }),
  ),
);
export const DEVICE_IDS: readonly DeviceId[] = Object.freeze(DEVICES.map((d) => d.id));
export const ORIENTATIONS = ['portrait', 'landscape'] as const;
export const SHELLS = ['browser', 'pwa', 'native'] as const;
export class InvalidDevice extends Error {
  readonly _tag = 'InvalidDevice';
}
export function isDeviceId(value: unknown): value is DeviceId {
  return typeof value === 'string' && DEVICES.some((d) => d.id === value);
}
export function deviceFor(id: unknown): DeviceSpec {
  const device = DEVICES.find((d) => d.id === id);
  if (!device) throw new InvalidDevice(`Unknown catalogue device: ${String(id)}`);
  return device;
}
export interface DeviceGeometry {
  viewport: { width: number; height: number };
  offset: { top: number; left: number };
  chrome: { top: number; bottom: number };
  safe: SafeInsets;
  screen: { width: number; height: number };
  keyboardHeight: number;
}

// Pure model port: browser chrome outside web view; PWA/native cover screen.
export function geometryFor(id: DeviceId, orientation: Orientation, shell: Shell): DeviceGeometry {
  if (!ORIENTATIONS.includes(orientation) || !SHELLS.includes(shell))
    throw new InvalidDevice('Invalid orientation or shell');
  const device = deviceFor(id);
  const landscape = orientation === 'landscape';
  const screen = landscape
    ? { width: device.height, height: device.width }
    : { width: device.width, height: device.height };
  const insets = landscape ? device.safeAreaLandscape : device.safeAreaPortrait;
  const keyboardHeight = landscape ? device.keyboardHeightLandscape : device.keyboardHeightPortrait;
  if (device.kind === 'desktop' || shell !== 'browser') {
    return {
      viewport: { ...screen },
      offset: { top: 0, left: 0 },
      chrome: { top: 0, bottom: 0 },
      safe: device.kind === 'desktop' ? ZERO : { ...insets },
      screen,
      keyboardHeight,
    };
  }
  let chromeTop: number, chromeBottom: number, safe: SafeInsets;
  if (device.kind === 'phone') {
    if (landscape) {
      chromeTop = 0;
      chromeBottom = 0;
      safe = { top: 0, right: insets.right, bottom: insets.bottom, left: insets.left };
    } else {
      chromeTop = insets.top;
      chromeBottom = 50 + insets.bottom;
      safe = { ...ZERO };
    }
  } else {
    chromeTop = insets.top + 50;
    chromeBottom = 0;
    safe = { top: 0, right: insets.right, bottom: insets.bottom, left: insets.left };
  }
  return {
    viewport: { width: screen.width, height: Math.max(0, screen.height - chromeTop - chromeBottom) },
    offset: { top: chromeTop, left: 0 },
    chrome: { top: chromeTop, bottom: chromeBottom },
    safe,
    screen,
    keyboardHeight,
  };
}

export function frameGeometry(id: DeviceId, orientation: Orientation, shell: Shell, dpr = 1) {
  if (!Number.isFinite(dpr) || dpr <= 0) throw new InvalidDevice('Invalid DPR');
  const device = deviceFor(id),
    geometry = geometryFor(id, orientation, shell);
  return {
    device,
    orientation,
    shell,
    geometry,
    viewport: { ...geometry.viewport, dpr },
    surface: device.kind === 'phone' ? ('mobile' as const) : device.kind,
    touch: device.kind !== 'desktop',
    displayMode: shell === 'browser' ? ('browser' as const) : ('standalone' as const),
  };
}

export const KEYBOARD_LAYOUTS = ['ios-en', 'ios-zh', 'ipad-docked', 'ipad-floating', 'hardware', 'none'] as const;
export type KeyboardLayout = (typeof KEYBOARD_LAYOUTS)[number];
export const ACCESSORY_HEIGHT = 44;
export function defaultKeyboardLayout(id: DeviceId): KeyboardLayout {
  const kind = deviceFor(id).kind;
  return kind === 'desktop' ? 'none' : kind === 'tablet' ? 'ipad-docked' : 'ios-en';
}
export function requestedKeyboardHeight(layout: KeyboardLayout, base: number, override: number | null = null): number {
  if (!Number.isFinite(base) || base < 0 || (override !== null && (!Number.isFinite(override) || override < 0)))
    throw new InvalidDevice('Invalid keyboard height');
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
    default:
      throw new InvalidDevice('Invalid keyboard layout');
  }
}
// Calculation only. P1 does not issue keyboard/focus commands or claim an
// applied overlap from a running app; v2 runtime keyboard integration is P2.
export function keyboardOverlap(requested: number, shell: Shell, layoutHeight: number, detectRatio: number): number {
  if (
    !SHELLS.includes(shell) ||
    !Number.isFinite(requested) ||
    !Number.isFinite(layoutHeight) ||
    !(detectRatio > 0 && detectRatio <= 1)
  )
    throw new InvalidDevice('Invalid keyboard overlap inputs');
  if (shell === 'native' || !(requested > 0) || !(layoutHeight > 0)) return 0;
  const cap = Math.floor(layoutHeight * detectRatio) - 1;
  return Math.max(0, Math.min(Math.round(requested), cap));
}

// Legacy review's default detection cap (the P2 contract has no adopter
// threshold override). Both endpoints use this one catalogue rule.
export const KEYBOARD_DETECTION_RATIO = 0.55;
export function keyboardPlan(
  id: DeviceId,
  orientation: Orientation,
  shell: Shell,
  layout: KeyboardLayout,
  heightOverride: number | null,
) {
  const geometry = geometryFor(id, orientation, shell);
  if (
    !KEYBOARD_LAYOUTS.includes(layout) ||
    (heightOverride !== null &&
      (!Number.isFinite(heightOverride) || heightOverride < 0 || heightOverride > geometry.viewport.height))
  )
    throw new InvalidDevice('Invalid keyboard layout or viewport height');
  if ((layout === 'none' || layout === 'ipad-floating') && heightOverride !== null && heightOverride !== 0)
    throw new InvalidDevice('This layout has no docked keyboard height');
  const requested =
    layout === 'none' || layout === 'ipad-floating'
      ? 0
      : Math.round(heightOverride ?? requestedKeyboardHeight(layout, geometry.keyboardHeight));
  const accessory = requested > 0 && layout !== 'hardware' ? ACCESSORY_HEIGHT : 0;
  const height = Math.min(geometry.viewport.height - 1, requested + accessory);
  const native = shell === 'native' ? height : 0;
  return {
    layout,
    height,
    accessory: Math.min(accessory, height),
    overlap: keyboardOverlap(height, shell, geometry.viewport.height, KEYBOARD_DETECTION_RATIO),
    viewport: { width: geometry.viewport.width, height: geometry.viewport.height - native },
  };
}
export type KeyboardPlan = ReturnType<typeof keyboardPlan>;
