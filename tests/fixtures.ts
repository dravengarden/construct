import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOST = 'storybook-cowboy-12-ab12cd34ef.columbus.stormbird.xyz';
export const LABEL = 'storybook-cowboy-12-ab12cd34ef';
export const WT = '/srv/storage/fast0/agent/worktrees/cowboy/12';

export function tmpdir(prefix: string): string {
  return fs.mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), prefix));
}

export const BOARDS = [
  {
    key: 'cowboy:src/stories/Drafts/PromptComposer.stories.tsx',
    importPath: 'src/stories/Drafts/PromptComposer.stories.tsx',
    title: 'Drafts/Prompt Composer',
    draft: true,
    stories: [
      { id: 'drafts-prompt-composer--a-unified', name: 'A · Unified' },
      { id: 'drafts-prompt-composer--b-split', name: 'B · Split' },
    ],
  },
  {
    key: 'cowboy:src/stories/App/CowboyLiveApp.stories.tsx',
    importPath: 'src/stories/App/CowboyLiveApp.stories.tsx',
    title: 'App/Cowboy Live',
    draft: false,
    stories: [{ id: 'app-cowboy-live--live', name: 'Live' }],
  },
];

export function writeRoutes(
  dir: string,
  opts: { gen?: string; manifest?: boolean; expiresAt?: string; buildId?: string } = {},
): void {
  const gen = opts.gen ?? 'gen-1-aaaa';
  const siteDir = path.join(dir, 'sites', HOST, gen);
  fs.mkdirSync(siteDir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'sites.json'),
    JSON.stringify({
      version: 1,
      sites: [
        {
          host: HOST,
          activeGen: gen,
          ownerProject: 'cowboy',
          ownerWorktreeKey: WT,
          meta: {
            kind: 'storybook',
            project: 'cowboy',
            worktreeKey: WT,
            branch: 'feat/x',
            commit: 'abc123',
            builtAt: '2026-12-03T10:00:00Z',
          },
          expiresAt: opts.expiresAt ?? '2099-01-01T00:00:00Z',
        },
        { host: 'other.columbus.stormbird.xyz', activeGen: 'gen-2-x', meta: { kind: 'static' } },
      ],
    }),
  );
  if (opts.manifest !== false) {
    fs.writeFileSync(
      path.join(siteDir, 'sbr-build.json'),
      JSON.stringify({
        buildId: opts.buildId ?? 'b1-aaaa',
        project: 'cowboy',
        worktreeKey: WT,
        branch: 'feat/x',
        head: 'abc123',
        dirty: true,
        publishedAt: '2026-12-03T10:00:01Z',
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
        boards: BOARDS,
      }),
    );
  } else {
    fs.writeFileSync(
      path.join(siteDir, 'index.json'),
      JSON.stringify({
        v: 5,
        entries: {
          'drafts-x--a': {
            id: 'drafts-x--a',
            title: 'Drafts/X',
            name: 'A',
            importPath: './src/stories/Drafts/X.stories.tsx',
            type: 'story',
          },
          'drafts-x--docs': {
            id: 'drafts-x--docs',
            title: 'Drafts/X',
            name: 'Docs',
            importPath: './src/stories/Drafts/X.stories.tsx',
            type: 'docs',
          },
        },
      }),
    );
  }
}

export function context(storyId = 'drafts-prompt-composer--a-unified') {
  return {
    publication: LABEL,
    buildId: 'b1-aaaa',
    boardKey: BOARDS[0]!.key,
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
