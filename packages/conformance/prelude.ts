// This module is the first import of each consumer, before the adopter graph.
import { installEnvironment } from '@construct/core/environment';

const query = new URLSearchParams(location.search);
export const environment = installEnvironment({
  mode: query.get('mode') === 'capture' ? 'capture' : 'canvas',
  locale: query.get('locale') ?? 'en-GB',
  timeZone: query.get('tz') ?? 'UTC',
  theme: query.get('theme') === 'light' ? 'light' : 'dark',
  viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
});
export const preludeTime = environment.time();
