import { createHash } from 'node:crypto';
import {
  ACCESSORY_HEIGHT,
  DEVICE_IDS,
  DEVICES,
  defaultKeyboardLayout,
  deviceFor,
  frameGeometry,
  geometryFor,
  InvalidDevice,
  isDeviceId,
  keyboardOverlap,
  ORIENTATIONS,
  requestedKeyboardHeight,
  SHELLS,
} from '@construct/device-catalogue';
import { expect, it } from 'vitest';
import { constructFrameGeometry } from '../../host/src/constructGeometry';

it('ports all 84 current addon geometries; renderer and Host-facing calculations share one catalogue', () => {
  expect(DEVICES).toHaveLength(14);
  expect(new Set(DEVICE_IDS).size).toBe(14);
  const receipt = DEVICES.map((d) => ({
    id: d.id,
    name: d.name,
    kind: d.kind,
    platform: d.platform,
    width: d.width,
    height: d.height,
    cornerRadius: d.cornerRadius,
    topCutout: d.topCutout,
    hasHomeIndicator: d.hasHomeIndicator,
    geometry: Object.fromEntries(
      ORIENTATIONS.flatMap((o) => SHELLS.map((s) => [`${o}:${s}`, geometryFor(d.id, o, s)])),
    ),
  }));
  // Canonical JSON generated from the read-only addon, commit 48d1887d;
  // compare its hash, not a second runtime device table.
  const hash = createHash('sha256')
    .update(`${JSON.stringify(receipt)}\n`)
    .digest('hex');
  expect(hash).toBe('c4329ac0ce7150947eccb30983fa42991ba30f5c6a22e9bc4c0804238a661c41');
  for (const d of DEVICES)
    for (const o of ORIENTATIONS)
      for (const s of SHELLS) {
        const renderer = frameGeometry(d.id, o, s);
        expect(constructFrameGeometry(d.id, o, s)).toEqual(renderer);
        expect(renderer.viewport.width).toBe(renderer.geometry.viewport.width);
        expect(renderer.viewport.height).toBeGreaterThan(0);
      }
  expect(isDeviceId('iphone18Pro')).toBe(true);
  expect(isDeviceId('custom:402x874:phone')).toBe(false);
  expect(() => deviceFor('not-a-device')).toThrow(InvalidDevice);
  expect(() => frameGeometry('iphone18Pro', 'up' as 'portrait', 'browser')).toThrow(InvalidDevice);
});

it('knows the pixel ratio of each device without changing the geometry of a Canvas Frame', () => {
  const ratios = Object.fromEntries(DEVICES.map((d) => [d.id, d.pixelRatio]));
  expect(ratios).toMatchObject({ iphoneSE: 2, iphone18Pro: 3, ipadPro11: 2, 'android-medium': 2.625 });
  expect(ratios).toMatchObject({ 'desktop-1280': 1, 'desktop-1512': 2, 'desktop-2560': 1 });
  expect(frameGeometry('iphone18Pro', 'portrait', 'browser').viewport.dpr).toBe(1);
});

it('preserves keyboard data and calculates layout heights/overlap without a wire command', () => {
  expect(defaultKeyboardLayout('iphone18Pro')).toBe('ios-en');
  expect(defaultKeyboardLayout('ipadPro11')).toBe('ipad-docked');
  expect(defaultKeyboardLayout('desktop-1512')).toBe('none');
  const phone = geometryFor('iphone18Pro', 'portrait', 'browser');
  expect(phone.viewport).toEqual({ width: 402, height: 728 });
  expect(phone.keyboardHeight).toBe(301);
  expect(requestedKeyboardHeight('ios-en', phone.keyboardHeight)).toBe(301);
  expect(requestedKeyboardHeight('ios-zh', phone.keyboardHeight)).toBe(343);
  expect(requestedKeyboardHeight('ios-en', phone.keyboardHeight, 200)).toBe(200);
  expect(requestedKeyboardHeight('ipad-floating', 313)).toBe(0);
  expect(requestedKeyboardHeight('hardware', 0)).toBe(55);
  expect(ACCESSORY_HEIGHT).toBe(44);
  expect(keyboardOverlap(500, 'browser', 728, 0.5)).toBe(363);
  expect(keyboardOverlap(300, 'pwa', 728, 0.5)).toBe(300);
  expect(keyboardOverlap(500, 'native', 728, 0.5)).toBe(0);
  expect(() => keyboardOverlap(1, 'browser', 100, 2)).toThrow(InvalidDevice);
});
