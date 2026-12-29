import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '../../packages/node_modules/.bun/node_modules/playwright-core';
import { chromiumArgs, chromiumPath } from '../../packages/scripts/chromium';
import { devHarness, untilFile } from './dev-harness';

// A browser of its own that the service reaches like the one it is configured with.
export async function startBrowser() {
  const profile = fs.mkdtempSync(path.join(tmpdir(), 'render-chrome-'));
  const chrome = Bun.spawn(
    [
      chromiumPath(),
      '--headless',
      '--remote-debugging-port=0',
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profile}`,
      ...chromiumArgs,
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' },
  );
  async function stop() {
    chrome.kill();
    await chrome.exited;
    fs.rmSync(profile, { force: true, recursive: true });
  }
  try {
    const file = path.join(profile, 'DevToolsActivePort');
    await untilFile(file);
    return { cdpUrl: `http://127.0.0.1:${fs.readFileSync(file, 'utf8').split('\n')[0]}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

export async function localRender() {
  const { cdpUrl, stop } = await startBrowser();
  try {
    const f = await devHarness({ browserHost: true, cdpUrl, prerender: true });
    const browser = await chromium.launch({ executablePath: chromiumPath(), args: chromiumArgs, headless: true });
    let busy = false;
    const poll = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await f.registry.poll();
      } finally {
        busy = false;
      }
    }, 2000);
    const captures: string[] = [];
    const execute = f.verifier.execute.bind(f.verifier);
    f.verifier.execute = async (...args) => {
      captures.push(args[2]);
      const result = await execute(...args);
      if (result.check.runtime !== 'pass') console.error(result.check.diagnostics);
      return result;
    };
    return {
      f,
      browser,
      captures,
      async close() {
        clearInterval(poll);
        await browser.close();
        await f.dispose();
        await stop();
      },
    };
  } catch (e) {
    await stop();
    throw e;
  }
}
