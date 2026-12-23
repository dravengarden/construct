import { installEnvironment } from '@construct/core/environment';

// First import of the preview, before any adopter module.
export const environment = installEnvironment({
  mode: 'canvas',
  locale: 'en-GB',
  timeZone: 'UTC',
  // The theme that a Canvas Frame declares, or the system's.
  theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
});
