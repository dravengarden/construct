/**
 * Feedback store (SQLite, WAL, synchronous=FULL). A write is acknowledged
 * only after its transaction commits. Comments are immutable after insert;
 * status is an append-only history whose latest row wins.
 */
import { Database } from 'bun:sqlite';
import { randomBytes } from 'node:crypto';
import { LIMITS } from '../shared/limits';
import type {
  CommentContext,
  CommentStatus,
  CommentTarget,
  FeedbackComment,
  FeedbackView,
  Verdict,
  VerdictValue,
} from '../shared/types';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  worktree_key TEXT NOT NULL,
  board_key TEXT NOT NULL,
  story_id TEXT NOT NULL,
  build_id TEXT,
  body TEXT NOT NULL,
  context_json TEXT,
  target_json TEXT,
  created_at INTEGER NOT NULL,
  author TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS comments_worktree ON comments(project, worktree_key, board_key);
CREATE TRIGGER IF NOT EXISTS comments_immutable BEFORE UPDATE ON comments
BEGIN SELECT RAISE(ABORT, 'comments are immutable'); END;

CREATE TABLE IF NOT EXISTS comment_status (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id TEXT NOT NULL REFERENCES comments(id),
  status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
  note TEXT,
  actor TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS comment_status_comment ON comment_status(comment_id, seq);
CREATE TRIGGER IF NOT EXISTS comment_status_append_only BEFORE UPDATE ON comment_status
BEGIN SELECT RAISE(ABORT, 'status history is append-only'); END;

CREATE TABLE IF NOT EXISTS verdicts (
  project TEXT NOT NULL,
  worktree_key TEXT NOT NULL,
  board_key TEXT NOT NULL,
  story_id TEXT NOT NULL,
  value TEXT NOT NULL CHECK (value IN ('up', 'down')),
  actor TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project, worktree_key, board_key, story_id)
);

CREATE TABLE IF NOT EXISTS publications_seen (
  label TEXT PRIMARY KEY,
  project TEXT NOT NULL,
  worktree_key TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS worktrees (
  project TEXT NOT NULL,
  worktree_key TEXT NOT NULL,
  last_active INTEGER NOT NULL,
  PRIMARY KEY (project, worktree_key)
);
`;

export class StoreError extends Error {
  constructor(
    readonly code: 'not_found' | 'limit' | 'invalid',
    message: string,
  ) {
    super(message);
  }
}

interface CommentRow {
  id: string;
  project: string;
  worktree_key: string;
  board_key: string;
  story_id: string;
  build_id: string | null;
  body: string;
  context_json: string | null;
  target_json: string | null;
  created_at: number;
  author: string;
  status: CommentStatus | null;
  note: string | null;
  actor: string | null;
  updated_at: number | null;
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

function newId(): string {
  return `c_${randomBytes(9).toString('base64url')}`;
}

const LATEST_STATUS = `
  LEFT JOIN comment_status s ON s.seq = (
    SELECT MAX(seq) FROM comment_status WHERE comment_id = c.id
  )`;

export class FeedbackStore {
  readonly db: Database;

  constructor(
    file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.db = new Database(file, { create: true, strict: true });
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = FULL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  /** Record active publications and refresh their worktree's last-active time. */
  touchPublications(pubs: Array<{ label: string; project: string; worktreeKey: string }>): void {
    const t = this.now();
    const seen = this.db.prepare(
      `INSERT INTO publications_seen(label, project, worktree_key, last_seen) VALUES (?, ?, ?, ?)
       ON CONFLICT(label) DO UPDATE SET project = excluded.project, worktree_key = excluded.worktree_key, last_seen = excluded.last_seen`,
    );
    const wt = this.db.prepare(
      `INSERT INTO worktrees(project, worktree_key, last_active) VALUES (?, ?, ?)
       ON CONFLICT(project, worktree_key) DO UPDATE SET last_active = excluded.last_active`,
    );
    this.db.transaction(() => {
      for (const p of pubs) {
        seen.run(p.label, p.project, p.worktreeKey, t);
        wt.run(p.project, p.worktreeKey, t);
      }
    })();
  }

  lookupPublication(label: string): { project: string; worktreeKey: string } | null {
    const row = this.db
      .query<{ project: string; worktree_key: string }, [string]>(
        'SELECT project, worktree_key FROM publications_seen WHERE label = ?',
      )
      .get(label);
    return row ? { project: row.project, worktreeKey: row.worktree_key } : null;
  }

  /** Worktrees known for a project/path, for `feedback --worktree`. */
  worktreesForPath(worktreeKey: string): Array<{ project: string; worktreeKey: string }> {
    return this.db
      .query<{ project: string; worktree_key: string }, [string]>(
        'SELECT project, worktree_key FROM worktrees WHERE worktree_key = ? ORDER BY last_active DESC',
      )
      .all(worktreeKey)
      .map((r) => ({ project: r.project, worktreeKey: r.worktree_key }));
  }

  openCount(project: string, worktreeKey: string): number {
    const row = this.db
      .query<{ n: number }, [string, string]>(
        `SELECT COUNT(*) AS n FROM comments c ${LATEST_STATUS}
         WHERE c.project = ? AND c.worktree_key = ? AND COALESCE(s.status, 'open') = 'open'`,
      )
      .get(project, worktreeKey);
    return row?.n ?? 0;
  }

  addComment(input: {
    project: string;
    worktreeKey: string;
    boardKey: string;
    storyId: string;
    buildId: string | null;
    body: string;
    context: CommentContext | null;
    target: CommentTarget | null;
    author: string;
  }): FeedbackComment {
    const body = input.body.trim();
    if (!body) throw new StoreError('invalid', 'comment body is empty');
    if (Buffer.byteLength(body) > LIMITS.commentBodyBytes) throw new StoreError('limit', 'comment body exceeds 8 KiB');
    const ctx = input.context ? JSON.stringify(input.context) : null;
    const tgt = input.target ? JSON.stringify(input.target) : null;
    if (ctx && Buffer.byteLength(ctx) > LIMITS.contextBytes) throw new StoreError('limit', 'context exceeds 16 KiB');
    if (tgt && Buffer.byteLength(tgt) > LIMITS.targetBytes) throw new StoreError('limit', 'target exceeds 16 KiB');
    const id = newId();
    const t = this.now();
    this.db.transaction(() => {
      const n =
        this.db
          .query<{ n: number }, [string, string]>(
            'SELECT COUNT(*) AS n FROM comments WHERE project = ? AND worktree_key = ?',
          )
          .get(input.project, input.worktreeKey)?.n ?? 0;
      if (n >= LIMITS.commentsPerWorktree) throw new StoreError('limit', 'worktree comment limit (5000) reached');
      this.db
        .prepare(
          `INSERT INTO comments(id, project, worktree_key, board_key, story_id, build_id, body, context_json, target_json, created_at, author)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.project,
          input.worktreeKey,
          input.boardKey,
          input.storyId,
          input.buildId,
          body,
          ctx,
          tgt,
          t,
          input.author,
        );
      this.db
        .prepare(
          `INSERT INTO comment_status(comment_id, status, note, actor, updated_at) VALUES (?, 'open', NULL, ?, ?)`,
        )
        .run(id, input.author, t);
    })();
    return this.getComment(id)!;
  }

  getComment(id: string): FeedbackComment | null {
    const row = this.db
      .query<CommentRow, [string]>(
        `SELECT c.*, s.status, s.note, s.actor, s.updated_at FROM comments c ${LATEST_STATUS} WHERE c.id = ?`,
      )
      .get(id);
    return row ? this.toComment(row) : null;
  }

  /** Append a status row. Only the agent socket calls this. */
  setStatus(id: string, status: CommentStatus, note: string | null, actor: string): FeedbackComment {
    if (note && Buffer.byteLength(note) > LIMITS.noteBytes) throw new StoreError('limit', 'note exceeds 4 KiB');
    this.db.transaction(() => {
      const exists = this.db.query<{ id: string }, [string]>('SELECT id FROM comments WHERE id = ?').get(id);
      if (!exists) throw new StoreError('not_found', `comment ${id} not found`);
      this.db
        .prepare('INSERT INTO comment_status(comment_id, status, note, actor, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, status, note, actor, this.now());
    })();
    return this.getComment(id)!;
  }

  setVerdict(input: {
    project: string;
    worktreeKey: string;
    boardKey: string;
    storyId: string;
    value: VerdictValue | null;
    actor: string;
  }): void {
    this.db.transaction(() => {
      if (input.value === null) {
        this.db
          .prepare('DELETE FROM verdicts WHERE project = ? AND worktree_key = ? AND board_key = ? AND story_id = ?')
          .run(input.project, input.worktreeKey, input.boardKey, input.storyId);
        return;
      }
      this.db
        .prepare(
          `INSERT INTO verdicts(project, worktree_key, board_key, story_id, value, actor, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project, worktree_key, board_key, story_id) DO UPDATE SET value = excluded.value, actor = excluded.actor, updated_at = excluded.updated_at`,
        )
        .run(input.project, input.worktreeKey, input.boardKey, input.storyId, input.value, input.actor, this.now());
    })();
  }

  feedback(
    project: string,
    worktreeKey: string,
    opts: { boardKey?: string; includeResolved?: boolean } = {},
  ): FeedbackView {
    const params: string[] = [project, worktreeKey];
    let where = 'c.project = ? AND c.worktree_key = ?';
    if (opts.boardKey) {
      where += ' AND c.board_key = ?';
      params.push(opts.boardKey);
    }
    if (!opts.includeResolved) where += " AND COALESCE(s.status, 'open') = 'open'";
    const rows = this.db
      .query<CommentRow, string[]>(
        `SELECT c.*, s.status, s.note, s.actor, s.updated_at FROM comments c ${LATEST_STATUS}
         WHERE ${where}
         ORDER BY CASE COALESCE(s.status, 'open') WHEN 'open' THEN 0 ELSE 1 END, c.board_key, c.created_at`,
      )
      .all(...params);
    const vParams: string[] = [project, worktreeKey];
    let vWhere = 'project = ? AND worktree_key = ?';
    if (opts.boardKey) {
      vWhere += ' AND board_key = ?';
      vParams.push(opts.boardKey);
    }
    const verdicts = this.db
      .query<{ board_key: string; story_id: string; value: VerdictValue; actor: string; updated_at: number }, string[]>(
        `SELECT board_key, story_id, value, actor, updated_at FROM verdicts WHERE ${vWhere} ORDER BY board_key, story_id`,
      )
      .all(...vParams)
      .map(
        (v): Verdict => ({
          boardKey: v.board_key,
          storyId: v.story_id,
          value: v.value,
          actor: v.actor,
          updatedAt: new Date(v.updated_at).toISOString(),
        }),
      );
    return { project, worktreeKey, comments: rows.map((r) => this.toComment(r)), verdicts };
  }

  /**
   * Retention: for worktrees with no active publication for 180 days, delete
   * resolved comments (and their history) and verdicts. Open comments never
   * expire. `activeWorktrees` are worktrees with a live publication now.
   */
  applyRetention(activeWorktrees: Array<{ project: string; worktreeKey: string }>): {
    comments: number;
    verdicts: number;
  } {
    const cutoff = this.now() - LIMITS.retentionDays * 86_400_000;
    const active = new Set(activeWorktrees.map((w) => `${w.project}\0${w.worktreeKey}`));
    const stale = this.db
      .query<{ project: string; worktree_key: string }, [number]>(
        'SELECT project, worktree_key FROM worktrees WHERE last_active < ?',
      )
      .all(cutoff)
      .filter((w) => !active.has(`${w.project}\0${w.worktree_key}`));
    let comments = 0;
    let verdicts = 0;
    this.db.transaction(() => {
      for (const w of stale) {
        const ids = this.db
          .query<{ id: string }, [string, string]>(
            `SELECT c.id FROM comments c ${LATEST_STATUS}
             WHERE c.project = ? AND c.worktree_key = ? AND s.status = 'resolved'`,
          )
          .all(w.project, w.worktree_key)
          .map((r) => r.id);
        for (const id of ids) {
          this.db.prepare('DELETE FROM comment_status WHERE comment_id = ?').run(id);
          this.db.prepare('DELETE FROM comments WHERE id = ?').run(id);
        }
        comments += ids.length;
        verdicts += this.db
          .prepare('DELETE FROM verdicts WHERE project = ? AND worktree_key = ?')
          .run(w.project, w.worktree_key).changes;
      }
    })();
    return { comments, verdicts };
  }

  private toComment(r: CommentRow): FeedbackComment {
    return {
      id: r.id,
      project: r.project,
      worktreeKey: r.worktree_key,
      boardKey: r.board_key,
      storyId: r.story_id,
      buildId: r.build_id,
      body: r.body,
      context: parseJson<CommentContext>(r.context_json),
      target: parseJson<CommentTarget>(r.target_json),
      createdAt: new Date(r.created_at).toISOString(),
      author: r.author,
      status: r.status ?? 'open',
      statusNote: r.note,
      statusActor: r.actor,
      statusAt: iso(r.updated_at),
    };
  }
}
