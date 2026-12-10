import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { browserContext, chromiumArgs, chromiumPath } from './scripts/chromium.ts';
import { serveRenderer } from './scripts/vitest-renderer.ts';

export default defineConfig({
  plugins: [serveRenderer()],
  cacheDir: 'node_modules/.vite-format-tests',
  test: {
    include: ['tests/*.browser.case.ts'],
    testTimeout: 45000,
    hookTimeout: 45000,
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { executablePath: chromiumPath(), args: chromiumArgs },
        contextOptions: browserContext,
      }),
      instances: [{ browser: 'chromium', viewport: { width: 1280, height: 1000 } }],
    },
  },
});
