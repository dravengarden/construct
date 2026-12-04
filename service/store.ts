/**
 * Review registry store (SQLite, WAL, synchronous=FULL). A write is
 * acknowledged only after its transaction commits.
 */
import { Database } from 'bun:sqlite';

const SCHEMA = `
-- Verdicts (2026-12-04) and comments (2026-12-04) were removed by owner
-- decision; feedback happens in the agent chat.
DROP TABLE IF EXISTS verdicts;
DROP TRIGGER IF EXISTS comment_status_append_only;
DROP TRIGGER IF EXISTS comments_immutable;
DROP TABLE IF EXISTS comment_status;
DROP TABLE IF EXISTS comments;

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,
  registered_at INTEGER NOT NULL,
  registered_by TEXT NOT NULL,
  unregistered_at INTEGER,
  hidden INTEGER NOT NULL DEFAULT 0,
  last_good_json TEXT,
  last_read_at INTEGER,
  missing_since INTEGER
);
`;

export interface ReviewRow {
  id: string;
  path: string;
  registered_at: number;
  registered_by: string;
  unregistered_at: number | null;
  hidden: number;
  last_good_json: string | null;
  last_read_at: number | null;
  missing_since: number | null;
}

export class ReviewStore {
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

  // ---- Review registry rows -------------------------------------------

  upsertReview(id: string, path: string, by: string): void {
    this.db
      .prepare(
        `INSERT INTO reviews(id, path, registered_at, registered_by) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET path = excluded.path, registered_by = excluded.registered_by,
           unregistered_at = NULL, hidden = 0, missing_since = NULL`,
      )
      .run(id, path, this.now(), by);
  }

  unregisterReview(id: string): boolean {
    return (
      this.db
        .prepare('UPDATE reviews SET unregistered_at = ? WHERE id = ? AND unregistered_at IS NULL')
        .run(this.now(), id).changes > 0
    );
  }

  setHidden(id: string, hidden: boolean): boolean {
    return this.db.prepare('UPDATE reviews SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id).changes > 0;
  }

  saveLastGood(id: string, json: string): void {
    this.db
      .prepare('UPDATE reviews SET last_good_json = ?, last_read_at = ?, missing_since = NULL WHERE id = ?')
      .run(json, this.now(), id);
  }

  markRead(id: string): void {
    this.db.prepare('UPDATE reviews SET last_read_at = ?, missing_since = NULL WHERE id = ?').run(this.now(), id);
  }

  markMissing(id: string): void {
    this.db.prepare('UPDATE reviews SET missing_since = COALESCE(missing_since, ?) WHERE id = ?').run(this.now(), id);
  }

  reviewRows(includeUnregistered = false): ReviewRow[] {
    return this.db
      .query<ReviewRow, []>(
        `SELECT * FROM reviews ${includeUnregistered ? '' : 'WHERE unregistered_at IS NULL'} ORDER BY registered_at DESC`,
      )
      .all();
  }

  reviewRow(id: string): ReviewRow | null {
    return this.db.query<ReviewRow, [string]>('SELECT * FROM reviews WHERE id = ?').get(id) ?? null;
  }
}
