import { existsSync } from 'node:fs';

export function chromiumPath() {
  const path = process.env.CONSTRUCT_CHROMIUM;
  if (!path || !existsSync(path))
    throw new Error('Set CONSTRUCT_CHROMIUM to the locked Nix chromium executable (see README)');
  return path;
}
export const chromiumArgs = [
  '--force-color-profile=srgb',
  '--font-render-hinting=none',
  '--disable-gpu',
  '--disable-lcd-text',
  '--disable-font-subpixel-positioning',
  '--disable-dev-shm-usage',
  '--disable-background-timer-throttling',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];
export const browserContext = {
  deviceScaleFactor: 1,
  locale: 'en-GB',
  timezoneId: 'UTC',
  reducedMotion: 'reduce' as const,
};
