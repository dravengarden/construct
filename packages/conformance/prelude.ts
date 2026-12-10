// This module is the first import of each consumer, before the adopter graph.
import { installEnvironment } from '@construct/core/environment';
import { frameGeometry, InvalidDevice, isDeviceId, type Orientation, type Shell } from '@construct/device-catalogue';

const query = new URLSearchParams(location.search);
const device = query.get('device');
if (device !== null && !isDeviceId(device)) throw new InvalidDevice('Unknown Frame device');
export const catalogueGeometry =
  device === null
    ? undefined
    : frameGeometry(
        device,
        (query.get('orientation') ?? 'portrait') as Orientation,
        (query.get('shell') ?? 'browser') as Shell,
        devicePixelRatio,
      );
export const environment = installEnvironment({
  mode: query.get('mode') === 'capture' ? 'capture' : 'canvas',
  locale: query.get('locale') ?? 'en-GB',
  timeZone: query.get('tz') ?? 'UTC',
  theme: query.get('theme') === 'light' ? 'light' : 'dark',
  viewport: catalogueGeometry?.viewport ?? { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
});
if (catalogueGeometry) {
  for (const [side, value] of Object.entries(catalogueGeometry.geometry.safe))
    document.documentElement.style.setProperty(`--construct-safe-area-${side}`, `${value}px`);
}
export const preludeTime = environment.time();
