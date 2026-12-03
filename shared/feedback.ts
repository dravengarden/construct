/** Request validation and feedback formatting shared by the service and CLI. */
import { isJson } from './protocol';
import type {
  Board,
  CommentContext,
  CommentTarget,
  FeedbackComment,
  FeedbackView,
  NewCommentRequest,
  VerdictRequest,
} from './types';

function rec(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function str(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length <= max;
}

function num(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

const LABEL_RE = /^storybook-[a-z0-9-]{1,63}$/;
const ORIENT = new Set(['portrait', 'landscape']);
const SHELLS = new Set(['browser', 'pwa', 'native']);
const KB_MODES = new Set(['auto', 'pinned', 'off']);
const KB_LAYOUTS = new Set(['ios-en', 'ios-zh', 'ipad-docked', 'ipad-floating', 'hardware', 'none']);

/** Storybook story ids are lowercase kebab segments joined by `--`. */
export function isStoryId(v: unknown): v is string {
  return typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,511}$/.test(v);
}

export function isPublicationLabel(v: unknown): v is string {
  return typeof v === 'string' && LABEL_RE.test(v);
}

export function validateContext(v: unknown): CommentContext | null {
  if (!rec(v)) return null;
  const kb = v.keyboard;
  if (
    !isPublicationLabel(v.publication) ||
    !(v.buildId === null || str(v.buildId, 64)) ||
    !str(v.boardKey, 1024) ||
    !str(v.storyId, 512) ||
    !(v.variantName === null || str(v.variantName, 512)) ||
    !str(v.device, 64) ||
    !ORIENT.has(v.orientation as string) ||
    !SHELLS.has(v.shell as string) ||
    !rec(kb) ||
    !KB_MODES.has(kb.mode as string) ||
    !KB_LAYOUTS.has(kb.layout as string) ||
    !num(kb.height) ||
    typeof kb.open !== 'boolean' ||
    !rec(v.args) ||
    !isJson(v.args) ||
    !rec(v.settings) ||
    !isJson(v.settings)
  ) {
    return null;
  }
  return v as unknown as CommentContext;
}

export function validateTarget(v: unknown): CommentTarget | null {
  if (!rec(v) || !rec(v.rect)) return null;
  const r = v.rect;
  if (
    !str(v.selector, 1024) ||
    !(v.component === null || str(v.component, 512)) ||
    !str(v.text, 512) ||
    !num(r.top) ||
    !num(r.left) ||
    !num(r.width) ||
    !num(r.height)
  ) {
    return null;
  }
  return v as unknown as CommentTarget;
}

export function validateNewComment(v: unknown): NewCommentRequest | string {
  if (!rec(v)) return 'body must be an object';
  if (!isPublicationLabel(v.publication)) return 'invalid publication';
  if (!isStoryId(v.storyId)) return 'invalid storyId';
  if (!(v.buildId === null || (str(v.buildId, 64) && /^[a-z0-9-]+$/.test(v.buildId)))) return 'invalid buildId';
  if (!str(v.body, 16384) || !v.body.trim()) return 'invalid body';
  const context = validateContext(v.context);
  if (!context) return 'invalid context';
  if (context.publication !== v.publication || context.storyId !== v.storyId) return 'context does not match';
  let target: CommentTarget | null = null;
  if (v.target !== null && v.target !== undefined) {
    target = validateTarget(v.target);
    if (!target) return 'invalid target';
  }
  return { publication: v.publication, storyId: v.storyId, buildId: v.buildId, body: v.body, context, target };
}

export function validateVerdict(v: unknown): VerdictRequest | string {
  if (!rec(v)) return 'body must be an object';
  if (!isPublicationLabel(v.publication)) return 'invalid publication';
  if (!isStoryId(v.storyId)) return 'invalid storyId';
  if (!(v.value === null || v.value === 'up' || v.value === 'down')) return 'invalid value';
  return { publication: v.publication, storyId: v.storyId, value: v.value };
}

function contextLine(c: FeedbackComment): string {
  const ctx = c.context;
  if (!ctx) return '';
  const parts = [`${ctx.device} ${ctx.orientation}`, ctx.shell];
  if (ctx.keyboard.open) parts.push(`keyboard ${ctx.keyboard.layout} ${ctx.keyboard.height}px`);
  const args = Object.entries(ctx.args);
  if (args.length) parts.push(`args ${args.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}`);
  const settings = Object.entries(ctx.settings);
  if (settings.length) parts.push(`settings ${settings.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' ')}`);
  return parts.join(' · ');
}

/**
 * Markdown export: per board, the question, then for each variant its verdict
 * and comments with context. Open comments first within each variant.
 */
export function feedbackMarkdown(
  view: FeedbackView,
  boards: Board[],
  opts: { questions?: Record<string, string>; boardKey?: string } = {},
): string {
  const lines: string[] = [];
  const byBoard = new Map<string, FeedbackComment[]>();
  for (const c of view.comments) {
    if (opts.boardKey && c.boardKey !== opts.boardKey) continue;
    const list = byBoard.get(c.boardKey) ?? [];
    list.push(c);
    byBoard.set(c.boardKey, list);
  }
  const verdictBoards = new Set(view.verdicts.map((v) => v.boardKey));
  const keys = [...new Set([...byBoard.keys(), ...verdictBoards])].filter((k) => !opts.boardKey || k === opts.boardKey);
  for (const key of keys) {
    const board = boards.find((b) => b.key === key);
    lines.push(`## ${board?.title ?? key}`);
    lines.push(`Board \`${key}\``);
    const q = opts.questions?.[key];
    if (q) lines.push('', `> ${q}`);
    const comments = byBoard.get(key) ?? [];
    const storyIds = [
      ...new Set([
        ...(board?.stories.map((s) => s.id) ?? []),
        ...comments.map((c) => c.storyId),
        ...view.verdicts.filter((v) => v.boardKey === key).map((v) => v.storyId),
      ]),
    ];
    for (const storyId of storyIds) {
      const vs = comments.filter((c) => c.storyId === storyId);
      const verdict = view.verdicts.find((v) => v.boardKey === key && v.storyId === storyId);
      if (!vs.length && !verdict) continue;
      const name = board?.stories.find((s) => s.id === storyId)?.name ?? storyId;
      const mark = verdict ? (verdict.value === 'up' ? ' 👍' : ' 👎') : '';
      lines.push('', `### ${name}${mark}`, `Story \`${storyId}\``);
      for (const c of [...vs].sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open'))) {
        const head = `- [${c.status === 'open' ? ' ' : 'x'}] \`${c.id}\` ${c.body.replace(/\n/g, '\n  ')}`;
        lines.push(head);
        const ctx = contextLine(c);
        if (ctx) lines.push(`  - context: ${ctx}`);
        if (c.target)
          lines.push(`  - target: \`${c.target.selector}\`${c.target.component ? ` (${c.target.component})` : ''}`);
        lines.push(`  - build ${c.buildId ?? 'unknown'} · ${c.createdAt}`);
        if (c.status === 'resolved') lines.push(`  - resolved by ${c.statusActor}: ${c.statusNote ?? ''}`);
      }
    }
    lines.push('');
  }
  return `${lines.join('\n').trim()}\n`;
}
