import { execFileSync } from 'node:child_process';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { browserContext, chromiumArgs, chromiumPath } from './scripts/chromium.ts';
import { serveRenderer } from './scripts/vitest-renderer.ts';

const executablePath = chromiumPath();
// Only an explicit recording operation on the pinned browser may create
// missing references. Normal verification never changes a reference.
const record = process.env.CONSTRUCT_RECORD_BASELINES === '1';
if (
  record &&
  (process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    !executablePath.startsWith('/nix/store/') ||
    execFileSync(executablePath, ['--version'], { encoding: 'utf8' }).trim() !== 'Chromium 158.0.8127.88')
) {
  throw new Error('Record references only on the pinned Hawk Chromium');
}
if (process.argv.some((arg) => arg === '-u' || arg === '--update' || arg.startsWith('--update='))) {
  throw new Error('Use the explicit pinned-browser baseline recording operation, not --update');
}

export default defineConfig({
  plugins: [serveRenderer()],
  cacheDir: 'node_modules/.vite-format-tests',
  test: {
    update: record ? 'new' : 'none',
    include: ['tests/*.browser.case.ts'],
    testTimeout: 45000,
    hookTimeout: 45000,
    fileParallelism: false,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { executablePath, args: chromiumArgs },
        contextOptions: browserContext,
      }),
      instances: [{ browser: 'chromium', viewport: { width: 1280, height: 1000 } }],
    },
  },
});
