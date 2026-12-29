import { describe, expect, test } from 'bun:test';
import {
  formatErrors,
  parseJsonc,
  readReviewConfig,
  resolveBoards,
  stripJsonc,
  validateReviewConfig,
} from '../shared/reviewConfig';
import { INDEX, REVIEW_FILE, SB } from './fixtures';

describe('JSONC', () => {
  test('strips comments and trailing commas while keeping offsets', () => {
    const src = '{ "a": "x // not a comment", /* c */ "b": [1, 2,], // tail\n}';
    const out = stripJsonc(src);
    expect(out.length).toBe(src.length);
    expect(JSON.parse(out)).toEqual({ a: 'x // not a comment', b: [1, 2] });
  });

  test('reports syntax errors with line and column', () => {
    const r = parseJsonc('{\n  "id": "x",\n  "title": oops\n}');
    expect('error' in r).toBe(true);
    if ('error' in r) {
      expect(r.error.path).toBe('(syntax)');
      expect(r.error.line).toBe(3);
    }
  });
});

describe('review config validation', () => {
  test('accepts the documented shape, including string variants', () => {
    const r = readReviewConfig(REVIEW_FILE);
    expect('config' in r).toBe(true);
    if ('config' in r) {
      expect(r.config.storybook).toBe(SB);
      expect(r.config.boards?.[0]?.variants?.[1]).toEqual({ story: 'drafts-prompt-composer--b-split' });
    }
  });

  test('gives AI-repairable errors: paths, unknown keys with suggestions, and hints', () => {
    const r = validateReviewConfig({
      id: 'Bad Id',
      titel: 'x',
      storybook: 'http://example.com/path',
      boards: [{ title: 'A', file: 'b.tsx', variants: [{ story: 'ok--1', nots: 'x' }] }, { question: 'q' }],
    });
    expect('errors' in r).toBe(true);
    if (!('errors' in r)) return;
    const byPath = Object.fromEntries(r.errors.map((e) => [e.path, e]));
    expect(byPath.id?.hint).toContain('lowercase');
    expect(byPath.id?.hint).toContain('matrix-prompt-composer');
    expect(byPath.titel?.hint).toBe('did you mean "title"?');
    expect(byPath.title?.message).toBe('is required');
    expect(byPath.storybook?.message).toBe('must be an https URL');
    expect(byPath['boards[0]']?.message).toContain('exactly one of');
    expect(byPath['boards[0].variants[0].nots']?.hint).toBe('did you mean "note"?');
    expect(byPath['boards[1]']?.message).toContain('exactly one of');
    expect(formatErrors(r.errors, 'f.jsonc')).toContain('f.jsonc titel: unknown key "titel"');
  });

  test('requires the bare origin under its new or former name, while accepting legacy cowboy-* publications', () => {
    const r = validateReviewConfig({ id: 'a', title: 'b', storybook: `${SB}/?path=/story/x` });
    expect('errors' in r && r.errors[0]?.hint).toBe(`use "${SB}"`);
    expect(validateReviewConfig({ id: 'a', title: 'b', site: SB })).toEqual({
      config: { id: 'a', title: 'b', storybook: SB },
    });
    const both = validateReviewConfig({ id: 'a', title: 'b', site: SB, storybook: SB });
    expect('errors' in both && both.errors[0]?.path).toBe('storybook');
    const badUrl = validateReviewConfig({ id: 'a', title: 'b', storybook: 'not-a-url' });
    expect('errors' in badUrl && badUrl.errors[0]?.hint).toContain('matrix-boards');
    const legacy = validateReviewConfig({
      id: 'cowboy-composer',
      title: 'Legacy Cowboy review',
      storybook: 'https://storybook-cowboy-12-ab12cd34ef.columbus.stormbird.xyz',
      boards: [{ file: 'src/stories/App/CowboyLiveApp.stories.tsx' }],
    });
    expect('config' in legacy).toBe(true);
  });
});

describe('board resolution', () => {
  test('resolves titles, files, variant order, and notes; drafts first when omitted', () => {
    const r = readReviewConfig(REVIEW_FILE);
    if (!('config' in r)) throw new Error('fixture invalid');
    const { boards, errors } = resolveBoards(r.config, INDEX);
    expect(errors).toEqual([]);
    expect(boards.map((b) => b.title)).toEqual(['Drafts/Prompt Composer', 'App/Matrix Live']);
    expect(boards[0]?.stories).toEqual([
      { id: 'drafts-prompt-composer--a-unified', name: 'A · Unified', note: 'One editor' },
      { id: 'drafts-prompt-composer--b-split', name: 'B · Split' },
    ]);
    expect(boards[0]?.question).toBe('How should tabs relate?');
    const all = resolveBoards({ id: 'x', title: 'x', storybook: SB }, INDEX).boards;
    expect(all.map((b) => [b.title, b.draft])).toEqual([
      ['Drafts/Prompt Composer', true],
      ['App/Matrix Live', false],
    ]);
  });

  test('missing boards and stories come with suggestions', () => {
    const { errors } = resolveBoards(
      {
        id: 'x',
        title: 'x',
        storybook: SB,
        boards: [
          { title: 'Drafts/Prompt Composr' },
          { title: 'Drafts/Prompt Composer', variants: [{ story: 'drafts-prompt-composer--a-unifed' }] },
        ],
      },
      INDEX,
    );
    expect(errors.map((e) => [e.path, e.hint])).toEqual([
      ['boards[0].title', 'did you mean "Drafts/Prompt Composer"?'],
      ['boards[1].variants[0].story', 'did you mean "drafts-prompt-composer--a-unified"?'],
    ]);
  });
});

describe('per-variant devices', () => {
  test('a variant can name its own devices; bad values are repairable errors', () => {
    const cfg = {
      id: 'x',
      title: 'x',
      storybook: SB,
      boards: [
        {
          title: 'Drafts/Prompt Composer',
          variants: [{ story: 'drafts-prompt-composer--a-unified', devices: ['ipadPro13'] }],
        },
      ],
    };
    const v = validateReviewConfig(cfg);
    if (!('config' in v)) throw new Error(JSON.stringify(v.errors));
    const { boards } = resolveBoards(v.config, INDEX);
    expect(boards[0]?.stories[0]?.devices).toEqual(['ipadPro13']);
    const bad = validateReviewConfig({
      ...cfg,
      boards: [
        { title: 'Drafts/Prompt Composer', variants: [{ story: 'drafts-prompt-composer--a-unified', devices: [] }] },
      ],
    });
    expect('errors' in bad ? bad.errors.map((e) => e.path) : []).toContain('boards[0].variants[0].devices');
  });
});
