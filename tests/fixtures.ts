import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SB = 'https://storybook-cowboy-12-ab12cd34ef.columbus.stormbird.xyz';
export const REVIEW = 'cowboy-composer';

export function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), prefix));
}

export const INDEX = {
  v: 5,
  entries: {
    'drafts-prompt-composer--a-unified': {
      id: 'drafts-prompt-composer--a-unified',
      title: 'Drafts/Prompt Composer',
      name: 'A · Unified',
      importPath: './src/stories/Drafts/PromptComposer.stories.tsx',
      type: 'story',
    },
    'drafts-prompt-composer--b-split': {
      id: 'drafts-prompt-composer--b-split',
      title: 'Drafts/Prompt Composer',
      name: 'B · Split',
      importPath: './src/stories/Drafts/PromptComposer.stories.tsx',
      type: 'story',
    },
    'drafts-prompt-composer--docs': {
      id: 'drafts-prompt-composer--docs',
      title: 'Drafts/Prompt Composer',
      name: 'Docs',
      importPath: './src/stories/Drafts/PromptComposer.stories.tsx',
      type: 'docs',
    },
    'app-cowboy-live--live': {
      id: 'app-cowboy-live--live',
      title: 'App/Cowboy Live',
      name: 'Live',
      importPath: './src/stories/App/CowboyLiveApp.stories.tsx',
      type: 'story',
    },
  },
};

export function manifest(buildId = 'b1-aaaa') {
  return {
    schema: 1,
    buildId,
    builtAt: '2026-12-04T00:00:00Z',
    addonVersion: '0.1.0+abc',
    bridgeProtocol: 1,
    devices: [
      {
        id: 'iphone18Pro',
        name: 'iPhone 18 Pro',
        kind: 'phone',
        platform: 'ios',
        width: 402,
        height: 874,
        cornerRadius: 55,
        topCutout: 'dynamic-island-compact',
        hasHomeIndicator: true,
        geometry: {},
      },
    ],
  };
}

/** A fake Storybook: mutable build id and reachability. */
export function fakeStorybook() {
  const state = { buildId: 'b1-aaaa', up: true, bridge: true };
  const fetcher = async (_origin: string, pathname: string): Promise<unknown | null> => {
    if (!state.up) throw new Error('connection refused');
    if (pathname === '/index.json') return INDEX;
    if (pathname === '/sbr-build.json') return state.bridge ? manifest(state.buildId) : null;
    return null;
  };
  return { state, fetcher };
}

export const REVIEW_FILE = `// review
{
  "id": "${REVIEW}",
  "title": "Prompt composer",
  "storybook": "${SB}",
  "boards": [
    {
      "title": "Drafts/Prompt Composer",
      "question": "How should tabs relate?",
      "devices": ["desktop-1512", "iphone18Pro"],
      "variants": [
        { "story": "drafts-prompt-composer--a-unified", "note": "One editor" },
        "drafts-prompt-composer--b-split",
      ],
    },
    { "file": "src/stories/App/CowboyLiveApp.stories.tsx" },
  ],
}
`;

export function writeReview(dir: string, text = REVIEW_FILE, name = 'storybook-review.jsonc'): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, text);
  return p;
}

export const BOARD_KEY = 'src/stories/Drafts/PromptComposer.stories.tsx';

export function context(storyId = 'drafts-prompt-composer--a-unified') {
  return {
    review: REVIEW,
    buildId: 'b1-aaaa',
    boardKey: BOARD_KEY,
    storyId,
    variantName: 'A · Unified',
    device: 'iphone18Pro',
    orientation: 'portrait' as const,
    shell: 'browser' as const,
    keyboard: { mode: 'auto' as const, layout: 'ios-en' as const, height: 301, open: false },
    args: { density: 'compact' },
    settings: { runState: 'running' },
  };
}
