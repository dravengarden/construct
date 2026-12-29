import type { BarSummary } from './storyBar';
/**
 * Review config files (JSONC). An agent writes one file per review anywhere it
 * likes and registers it by path; the file stays the single source of truth.
 *
 * Errors are written for AI repair: a JSON path, what is wrong, and how to fix
 * it. Unknown keys are rejected with a "did you mean" hint.
 */

export const REVIEW_ID_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function isReviewId(v: unknown): v is string {
  return typeof v === 'string' && REVIEW_ID_RE.test(v);
}
export const STORY_ID_RE = /^[a-z0-9][a-z0-9-]{0,511}$/;
export const MAX_CONFIG_BYTES = 256 * 1024;

export interface ReviewVariantConfig {
  story: string;
  note?: string;
  /** Devices this variant is shown on; overrides the story's declared device. */
  devices?: string[];
}

export interface ReviewBoardConfig {
  /** Title of a story file's meta, e.g. "Drafts/Prompt Composer". Exactly one of title/file. */
  title?: string;
  /** Path of the story file in the site's manifest, e.g. "src/stories/Drafts/Composer.stories.tsx". */
  file?: string;
  question?: string;
  devices?: string[];
  /** Ordered subset of the board's stories; omitted = all stories in index order. */
  variants?: ReviewVariantConfig[];
}

export interface ReviewConfig {
  id: string;
  title: string;
  /** The https origin; `site` in the file. */
  storybook: string;
  description?: string;
  /** Omitted = every board of the site, drafts first. */
  boards?: ReviewBoardConfig[];
}

export interface ConfigError {
  /** JSON path such as `boards[0].variants[1].story`, or `(syntax)`. */
  path: string;
  message: string;
  hint?: string;
  line?: number;
  column?: number;
}

// ---------------------------------------------------------------------------
// JSONC

/**
 * Strip `//` and `/* *\/` comments and trailing commas, preserving every
 * character offset (removed text becomes spaces) so JSON.parse positions map
 * back to the original file.
 */
export function stripJsonc(text: string): string {
  const out = text.split('');
  let i = 0;
  let inString = false;
  while (i < text.length) {
    const c = text[i]!;
    if (inString) {
      if (c === '\\') i += 2;
      else {
        if (c === '"') inString = false;
        i++;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      i++;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') out[i++] = ' ';
    } else if (c === '/' && text[i + 1] === '*') {
      out[i++] = ' ';
      out[i++] = ' ';
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] !== '\n') out[i] = ' ';
        i++;
      }
      if (i < text.length) {
        out[i++] = ' ';
        out[i++] = ' ';
      }
    } else if (c === ',') {
      // Trailing comma: next significant char (after whitespace/comments) is } or ].
      let j = i + 1;
      for (;;) {
        while (j < text.length && /\s/.test(text[j]!)) j++;
        if (text[j] === '/' && text[j + 1] === '/') {
          while (j < text.length && text[j] !== '\n') j++;
        } else if (text[j] === '/' && text[j + 1] === '*') {
          j += 2;
          while (j < text.length && !(text[j] === '*' && text[j + 1] === '/')) j++;
          j += 2;
        } else break;
      }
      if (text[j] === '}' || text[j] === ']') out[i] = ' ';
      i++;
    } else i++;
  }
  return out.join('');
}

function lineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let col = 1;
  for (let k = 0; k < Math.min(offset, text.length); k++) {
    if (text[k] === '\n') {
      line++;
      col = 1;
    } else col++;
  }
  return { line, column: col };
}

/**
 * Offset of the first JSON syntax error (engines do not all report one).
 * A small recursive-descent scanner over already-stripped JSONC.
 */
export function jsonErrorOffset(src: string): { offset: number; expected: string } | null {
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  };
  const fail = (expected: string): never => {
    throw { offset: i, expected };
  };
  const lit = (word: string) => {
    if (src.startsWith(word, i)) i += word.length;
    else fail('a value (string, number, object, array, true, false, null)');
  };
  const string = () => {
    if (src[i] !== '"') fail('a double-quoted string');
    i++;
    while (i < src.length && src[i] !== '"') {
      if (src[i] === '\\') i++;
      else if (src[i] === '\n') fail('a closing double quote');
      i++;
    }
    if (src[i] !== '"') fail('a closing double quote');
    i++;
  };
  const value = (): void => {
    ws();
    const c = src[i];
    if (c === '{') {
      i++;
      ws();
      if (src[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        string();
        ws();
        if (src[i] !== ':') fail('":" after the key');
        i++;
        value();
        ws();
        if (src[i] === ',') {
          i++;
          continue;
        }
        if (src[i] === '}') {
          i++;
          return;
        }
        fail('"," or "}"');
      }
    } else if (c === '[') {
      i++;
      ws();
      if (src[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value();
        ws();
        if (src[i] === ',') {
          i++;
          continue;
        }
        if (src[i] === ']') {
          i++;
          return;
        }
        fail('"," or "]"');
      }
    } else if (c === '"') string();
    else if (c === 't') lit('true');
    else if (c === 'f') lit('false');
    else if (c === 'n') lit('null');
    else if (c !== undefined && /[-0-9]/.test(c)) {
      const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
      if (!m) fail('a number');
      i += m![0].length;
    } else fail('a value (string, number, object, array, true, false, null)');
  };
  try {
    value();
    ws();
    if (i < src.length) fail('end of file');
    return null;
  } catch (e) {
    return e as { offset: number; expected: string };
  }
}

export function parseJsonc(text: string): { value: unknown } | { error: ConfigError } {
  if (text.length > MAX_CONFIG_BYTES) {
    return { error: { path: '(file)', message: `file exceeds ${MAX_CONFIG_BYTES / 1024} KiB` } };
  }
  const stripped = stripJsonc(text.replace(/^﻿/, ''));
  try {
    return { value: JSON.parse(stripped) };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const where = jsonErrorOffset(stripped);
    const pos = where ? lineCol(text, where.offset) : undefined;
    return {
      error: {
        path: '(syntax)',
        message: where ? `invalid JSONC: expected ${where.expected}` : `invalid JSONC: ${msg}`,
        hint: 'Comments and trailing commas are allowed; keys and strings need double quotes.',
        ...pos,
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Schema validation

// `storybook` is the former name of `site`.
const TOP_KEYS = ['$schema', 'id', 'title', 'site', 'storybook', 'description', 'boards'] as const;
const BOARD_KEYS = ['title', 'file', 'question', 'devices', 'variants'] as const;
const VARIANT_KEYS = ['story', 'note', 'devices'] as const;

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length]![b.length]!;
}

export function suggest(word: string, options: readonly string[]): string | undefined {
  let best: string | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const o of options) {
    const dist = editDistance(word.toLowerCase(), o.toLowerCase());
    if (dist < bestD) {
      bestD = dist;
      best = o;
    }
  }
  return best !== undefined && bestD <= Math.max(2, Math.floor(word.length / 3)) ? best : undefined;
}

function rec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function checkKeys(obj: Record<string, unknown>, allowed: readonly string[], at: string, errors: ConfigError[]): void {
  for (const k of Object.keys(obj)) {
    if (allowed.includes(k)) continue;
    const s = suggest(k, allowed);
    errors.push({
      path: at ? `${at}.${k}` : k,
      message: `unknown key "${k}"`,
      hint: s ? `did you mean "${s}"?` : `allowed keys: ${allowed.join(', ')}`,
    });
  }
}

function str(
  obj: Record<string, unknown>,
  key: string,
  at: string,
  errors: ConfigError[],
  opts: { required?: boolean; max?: number; re?: RegExp; reHint?: string } = {},
): string | undefined {
  const path = at ? `${at}.${key}` : key;
  const v = obj[key];
  if (v === undefined) {
    if (opts.required) errors.push({ path, message: 'is required', hint: `add "${key}": "<string>"` });
    return undefined;
  }
  if (typeof v !== 'string') {
    errors.push({ path, message: `must be a string, got ${Array.isArray(v) ? 'array' : typeof v}` });
    return undefined;
  }
  if (opts.max && v.length > opts.max) {
    errors.push({ path, message: `is longer than ${opts.max} characters` });
    return undefined;
  }
  if (opts.re && !opts.re.test(v)) {
    errors.push({ path, message: `"${v}" is not valid`, hint: opts.reHint });
    return undefined;
  }
  return v;
}

export function validateReviewConfig(value: unknown): { config: ReviewConfig } | { errors: ConfigError[] } {
  const errors: ConfigError[] = [];
  if (!rec(value)) return { errors: [{ path: '(root)', message: 'must be a JSON object' }] };
  checkKeys(value, TOP_KEYS, '', errors);
  const id = str(value, 'id', '', errors, {
    required: true,
    re: REVIEW_ID_RE,
    reHint: 'use lowercase letters, digits, and dashes (≤ 63), e.g. "matrix-prompt-composer"; it is permanent',
  });
  const title = str(value, 'title', '', errors, { required: true, max: 200 });
  const description = str(value, 'description', '', errors, { max: 4000 });
  const key = value.site === undefined && value.storybook !== undefined ? 'storybook' : 'site';
  if (key === 'site' && value.storybook !== undefined)
    errors.push({ path: 'storybook', message: 'is the former name of "site"', hint: 'keep only "site"' });
  const storybook = str(value, key, '', errors, { required: true, max: 2048 });
  let origin: string | undefined;
  if (storybook !== undefined) {
    try {
      const u = new URL(storybook);
      if (u.protocol !== 'https:') {
        errors.push({
          path: key,
          message: 'must be an https URL',
          hint: 'use the origin at which the output of construct-build is published',
        });
      } else if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) {
        errors.push({ path: key, message: 'must be the origin only', hint: `use "${u.origin}"` });
      } else origin = u.origin;
    } catch {
      errors.push({
        path: key,
        message: `"${storybook}" is not a URL`,
        hint: 'e.g. "https://matrix-boards.columbus.stormbird.xyz"',
      });
    }
  }
  let boards: ReviewBoardConfig[] | undefined;
  if (value.boards !== undefined) {
    if (!Array.isArray(value.boards)) {
      errors.push({ path: 'boards', message: 'must be an array of boards', hint: 'omit it to show every board' });
    } else if (value.boards.length > 64) {
      errors.push({ path: 'boards', message: 'at most 64 boards' });
    } else {
      boards = [];
      value.boards.forEach((b, i) => {
        const at = `boards[${i}]`;
        if (!rec(b)) {
          errors.push({ path: at, message: 'must be an object', hint: '{ "title": "Drafts/…" }' });
          return;
        }
        checkKeys(b, BOARD_KEYS, at, errors);
        const bt = str(b, 'title', at, errors, { max: 1024 });
        const file = str(b, 'file', at, errors, { max: 1024 });
        if (
          (bt === undefined) === (file === undefined) &&
          !errors.some((e) => e.path.startsWith(`${at}.title`) || e.path.startsWith(`${at}.file`))
        ) {
          errors.push({
            path: at,
            message: 'needs exactly one of "title" or "file"',
            hint: 'e.g. "title": "Drafts/Prompt Composer"',
          });
        }
        const board: ReviewBoardConfig = {};
        if (bt !== undefined) board.title = bt;
        if (file !== undefined) board.file = file.replace(/^\.\//, '');
        const q = str(b, 'question', at, errors, { max: 4000 });
        if (q !== undefined) board.question = q;
        if (b.devices !== undefined) {
          if (
            !Array.isArray(b.devices) ||
            b.devices.length > 16 ||
            !b.devices.every((d) => typeof d === 'string' && d.length <= 64)
          ) {
            errors.push({
              path: `${at}.devices`,
              message: 'must be an array of ≤ 16 device ids',
              hint: 'e.g. ["desktop-1512", "iphone18Pro"]',
            });
          } else board.devices = b.devices as string[];
        }
        if (b.variants !== undefined) {
          if (!Array.isArray(b.variants) || b.variants.length === 0 || b.variants.length > 32) {
            errors.push({
              path: `${at}.variants`,
              message: 'must be an array of 1–32 variants',
              hint: 'omit it to show every story of the board',
            });
          } else {
            board.variants = [];
            b.variants.forEach((v, j) => {
              const vat = `${at}.variants[${j}]`;
              if (typeof v === 'string') v = { story: v };
              if (!rec(v)) {
                errors.push({ path: vat, message: 'must be { "story": "<story id>" } or a story id string' });
                return;
              }
              checkKeys(v, VARIANT_KEYS, vat, errors);
              const story = str(v, 'story', vat, errors, {
                required: true,
                re: STORY_ID_RE,
                reHint: 'use the story id, e.g. "drafts-prompt-composer--a-unified"',
              });
              const note = str(v, 'note', vat, errors, { max: 2000 });
              let devices: string[] | undefined;
              if (v.devices !== undefined) {
                if (
                  !Array.isArray(v.devices) ||
                  v.devices.length === 0 ||
                  v.devices.length > 4 ||
                  !v.devices.every((d) => typeof d === 'string' && d.length > 0 && d.length <= 64)
                ) {
                  errors.push({ path: `${vat}.devices`, message: 'must be an array of 1–4 device ids' });
                } else devices = v.devices as string[];
              }
              if (story !== undefined)
                board.variants!.push({
                  story,
                  ...(note !== undefined ? { note } : {}),
                  ...(devices ? { devices } : {}),
                });
            });
          }
        }
        boards!.push(board);
      });
    }
  }
  if (errors.length) return { errors };
  const config: ReviewConfig = { id: id!, title: title!, storybook: origin! };
  if (description !== undefined) config.description = description;
  if (boards) config.boards = boards;
  return { config };
}

/** Parse + validate in one step. */
export function readReviewConfig(text: string): { config: ReviewConfig } | { errors: ConfigError[] } {
  const parsed = parseJsonc(text);
  if ('error' in parsed) return { errors: [parsed.error] };
  return validateReviewConfig(parsed.value);
}

// ---------------------------------------------------------------------------
// Resolution against the Storybook index

export interface IndexEntryLite {
  id: string;
  title: string;
  name: string;
  importPath?: string;
  type: string;
}

export interface ResolvedVariant {
  bar?: BarSummary;
  id: string;
  name: string;
  note?: string;
  /** From the review file, else the story's declared device (resolved by the service). */
  devices?: string[];
}

export interface ResolvedBoard {
  /** Stable within the review: the normalized CSF path. */
  key: string;
  importPath: string;
  title: string;
  draft: boolean;
  question?: string;
  devices?: string[];
  stories: ResolvedVariant[];
}

export function indexEntries(index: unknown): IndexEntryLite[] {
  const entries = rec(index) && rec(index.entries) ? Object.values(index.entries) : [];
  return entries.filter(
    (e): e is IndexEntryLite =>
      rec(e) &&
      e.type === 'story' &&
      typeof e.id === 'string' &&
      typeof e.title === 'string' &&
      typeof e.name === 'string',
  );
}

function allBoards(entries: IndexEntryLite[]): ResolvedBoard[] {
  const map = new Map<string, ResolvedBoard>();
  for (const e of entries) {
    const importPath = (e.importPath ?? e.title).replace(/^\.\//, '');
    let b = map.get(importPath);
    if (!b) {
      b = {
        key: importPath,
        importPath,
        title: e.title,
        draft: e.title.startsWith('Drafts/') || /(^|\/)Drafts\//.test(importPath),
        stories: [],
      };
      map.set(importPath, b);
    }
    b.stories.push({ id: e.id, name: e.name });
  }
  return [...map.values()].sort((a, b) => Number(b.draft) - Number(a.draft) || a.title.localeCompare(b.title));
}

/**
 * Resolve configured boards against the Storybook index. Missing titles,
 * files, and stories are errors with suggestions.
 */
export function resolveBoards(
  config: ReviewConfig,
  index: unknown,
): { boards: ResolvedBoard[]; errors: ConfigError[] } {
  const entries = indexEntries(index);
  const every = allBoards(entries);
  if (!config.boards) return { boards: every, errors: [] };
  const errors: ConfigError[] = [];
  const out: ResolvedBoard[] = [];
  config.boards.forEach((bc, i) => {
    const at = `boards[${i}]`;
    const base =
      bc.file !== undefined ? every.find((b) => b.importPath === bc.file) : every.find((b) => b.title === bc.title);
    if (!base) {
      const field = bc.file !== undefined ? 'file' : 'title';
      const want = (bc.file ?? bc.title)!;
      const s = suggest(
        want,
        every.map((b) => (field === 'file' ? b.importPath : b.title)),
      );
      errors.push({
        path: `${at}.${field}`,
        message: `no board with ${field} "${want}" in this site`,
        hint: s
          ? `did you mean "${s}"?`
          : 'run `construct check <file>` after publishing; titles come from the meta of the stories',
      });
      return;
    }
    let stories = base.stories;
    if (bc.variants) {
      stories = [];
      bc.variants.forEach((v, j) => {
        const found = base.stories.find((s) => s.id === v.story);
        if (!found) {
          const s = suggest(
            v.story,
            base.stories.map((x) => x.id),
          );
          errors.push({
            path: `${at}.variants[${j}].story`,
            message: `story "${v.story}" is not in board "${base.title}"`,
            hint: s ? `did you mean "${s}"?` : `stories: ${base.stories.map((x) => x.id).join(', ')}`,
          });
          return;
        }
        stories.push({
          ...found,
          ...(v.note !== undefined ? { note: v.note } : {}),
          ...(v.devices ? { devices: v.devices } : {}),
        });
      });
    }
    const board: ResolvedBoard = { ...base, stories };
    if (bc.question !== undefined) board.question = bc.question;
    if (bc.devices) board.devices = bc.devices;
    out.push(board);
  });
  return { boards: out, errors };
}

export function formatErrors(errors: ConfigError[], file?: string): string {
  return errors
    .map((e) => {
      const where = e.line ? `${file ?? ''}:${e.line}:${e.column ?? 1}` : (file ?? '');
      return `${where ? `${where} ` : ''}${e.path}: ${e.message}${e.hint ? `\n    hint: ${e.hint}` : ''}`;
    })
    .join('\n');
}
