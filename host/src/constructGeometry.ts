import { type DeviceId, frameGeometry, type Orientation, type Shell } from '../../packages/device-catalogue/src';

// Device geometry of a Canvas frame.
export function constructFrameGeometry(device: DeviceId, orientation: Orientation, shell: Shell, dpr = 1) {
  return frameGeometry(device, orientation, shell, dpr);
}
