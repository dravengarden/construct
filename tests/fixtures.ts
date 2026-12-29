import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SiteStory } from '../packages/construct-core/src/site';

export const SITE = 'https://matrix-boards.columbus.stormbird.xyz';
export const REVIEW = 'matrix-composer';

export function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), prefix));
}

const story = (id: string, title: string, name: string, file: string): SiteStory => ({
  ...{ id, title, name, file, exported: name.replace(/\W/g, ''), tags: [], devices: [] },
});
const composer = ['Drafts/Prompt Composer', 'src/stories/Drafts/PromptComposer.stories.tsx'] as const;
export const STORIES: SiteStory[] = [
  story('drafts-prompt-composer--a-unified', composer[0], 'A · Unified', composer[1]),
  story('drafts-prompt-composer--b-split', composer[0], 'B · Split', composer[1]),
  story('app-matrix-live--live', 'App/Matrix Live', 'Live', 'src/stories/App/MatrixLiveApp.stories.tsx'),
];

/** A published site: mutable build and reachability. */
export function fakeSite() {
  const state = { buildId: 'a'.repeat(64), up: true, stories: STORIES, asked: [] as string[] };
  const fetcher = async (_origin: string, pathname: string): Promise<unknown | null> => {
    if (!state.up) throw new Error('connection refused');
    state.asked.push(pathname);
    return pathname === '/construct.json' ? { version: 1, buildId: state.buildId, stories: state.stories } : null;
  };
  return { state, fetcher };
}

export const REVIEW_FILE = `// review
{
  "id": "${REVIEW}",
  "title": "Prompt composer",
  "site": "${SITE}",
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
    { "file": "src/stories/App/MatrixLiveApp.stories.tsx" },
  ],
}
`;

export function writeReview(dir: string, text = REVIEW_FILE, name = 'construct.jsonc'): string {
  const p = path.join(dir, name);
  fs.writeFileSync(p, text);
  return p;
}

export const BOARD_KEY = 'src/stories/Drafts/PromptComposer.stories.tsx';
