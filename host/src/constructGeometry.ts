import { type DeviceId, frameGeometry, type Orientation, type Shell } from '../../packages/device-catalogue/src';

// New-format device preparation only. Legacy geometryFor/manifest and UI
// remain unchanged until the P2 Host consumer is introduced.
export function constructFrameGeometry(device: DeviceId, orientation: Orientation, shell: Shell, dpr = 1) {
  return frameGeometry(device, orientation, shell, dpr);
}
