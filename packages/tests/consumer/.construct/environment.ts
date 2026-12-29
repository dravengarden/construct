import { installEnvironment, pageTheme } from '@construct/core/environment';

// First import of the preview, before any adopter module.
export const environment = installEnvironment({
  mode: 'canvas',
  locale: 'en-GB',
  timeZone: 'UTC',
  theme: pageTheme(),
});
