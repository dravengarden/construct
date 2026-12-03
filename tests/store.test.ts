import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { FeedbackStore, StoreError } from '../service/store';
import { context, tmpdir, WT } from './fixtures';

function store(now = () => Date.UTC(2026, 11, 3)) {
  return new FeedbackStore(path.join(tmpdir('sbr-store-'), 'f.sqlite'), now);
}

const base = {
  project: 'cowboy',
  worktreeKey: WT,
  boardKey: 'cowboy:src/stories/Drafts/PromptComposer.stories.tsx',
  storyId: 'drafts-prompt-composer--a-unified',
  buildId: 'b1-aaaa',
  context: context(),
  target: null,
  author: 'reviewer',
};

describe('FeedbackStore', () => {
  test('comments are immutable and status is an append-only history', () => {
    const s = store();
    const c = s.addComment({ ...base, body: 'Tabs feel heavy' });
    expect(c.status).toBe('open');
    expect(() => s.db.run('UPDATE comments SET body = ? WHERE id = ?', ['x', c.id])).toThrow(/immutable/);
    const r = s.setStatus(c.id, 'resolved', 'Lightened tabs in B', 'agent:1000');
    expect(r.status).toBe('resolved');
    expect(r.statusActor).toBe('agent:1000');
    expect(r.body).toBe('Tabs feel heavy');
    const history = s.db.query('SELECT status, actor FROM comment_status WHERE comment_id = ? ORDER BY seq').all(c.id);
    expect(history).toEqual([
      { status: 'open', actor: 'reviewer' },
      { status: 'resolved', actor: 'agent:1000' },
    ]);
    expect(() => s.db.run('UPDATE comment_status SET note = ?', ['x'])).toThrow(/append-only/);
    expect(s.feedback('cowboy', WT).comments).toHaveLength(0);
    expect(s.feedback('cowboy', WT, { includeResolved: true }).comments).toHaveLength(1);
    expect(() => s.setStatus('c_missing', 'resolved', 'x', 'agent:1')).toThrow(StoreError);
  });

  test('enforces body, context, and per-worktree limits', () => {
    const s = store();
    expect(() => s.addComment({ ...base, body: 'x'.repeat(8 * 1024 + 1) })).toThrow(/8 KiB/);
    expect(() => s.addComment({ ...base, body: '   ' })).toThrow(/empty/);
    const big = { ...context(), args: { blob: 'y'.repeat(17 * 1024) } };
    expect(() => s.addComment({ ...base, body: 'ok', context: big })).toThrow(/16 KiB/);
    s.db.transaction(() => {
      const ins = s.db.prepare(
        "INSERT INTO comments(id, project, worktree_key, board_key, story_id, build_id, body, created_at, author) VALUES (?, 'cowboy', ?, 'b', 's', NULL, 'x', 0, 'reviewer')",
      );
      for (let i = 0; i < 5000; i++) ins.run(`c_fill${i}`, WT);
    })();
    expect(() => s.addComment({ ...base, body: 'one too many' })).toThrow(/5000/);
  });

  test('verdicts set and clear', () => {
    const s = store();
    s.setVerdict({ ...base, value: 'up', actor: 'reviewer' });
    expect(s.feedback('cowboy', WT).verdicts.map((v) => v.value)).toEqual(['up']);
    s.setVerdict({ ...base, value: 'down', actor: 'reviewer' });
    expect(s.feedback('cowboy', WT).verdicts.map((v) => v.value)).toEqual(['down']);
    s.setVerdict({ ...base, value: null, actor: 'reviewer' });
    expect(s.feedback('cowboy', WT).verdicts).toHaveLength(0);
  });

  test('retention removes resolved comments and verdicts of long-gone worktrees but keeps open comments', () => {
    let now = Date.UTC(2026, 0, 1);
    const s = store(() => now);
    s.touchPublications([{ label: 'storybook-cowboy-12-ab12cd34ef', project: 'cowboy', worktreeKey: WT }]);
    const open = s.addComment({ ...base, body: 'still open' });
    const done = s.addComment({ ...base, body: 'done' });
    s.setStatus(done.id, 'resolved', 'fixed', 'agent:1000');
    s.setVerdict({ ...base, value: 'up', actor: 'reviewer' });
    now += 179 * 86_400_000;
    expect(s.applyRetention([])).toEqual({ comments: 0, verdicts: 0 });
    now += 2 * 86_400_000;
    // Still active publication: nothing removed.
    expect(s.applyRetention([{ project: 'cowboy', worktreeKey: WT }])).toEqual({ comments: 0, verdicts: 0 });
    expect(s.applyRetention([])).toEqual({ comments: 1, verdicts: 1 });
    expect(s.getComment(open.id)?.status).toBe('open');
    expect(s.getComment(done.id)).toBeNull();
    expect(s.openCount('cowboy', WT)).toBe(1);
  });
});
