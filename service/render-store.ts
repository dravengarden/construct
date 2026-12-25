import { Database } from 'bun:sqlite';
import type { RuntimeReceipt } from '../packages/construct-core/src/canvas-bridge';
import type { RenderRequest, RenderTier } from '../packages/construct-core/src/preview-contract';
import { hashData } from '../shared/canvasPaths';
import { discardLegacyPreviews } from './canvas-previews';
import type { CanvasRegistry } from './canvas-registry';
import type { Pixels } from './render-images';

type Row = { key: string; tiers: string; message: string };
export class RenderStore {
  private db: Database;
  environment: string;
  constructor(
    file: string,
    private registry: CanvasRegistry,
  ) {
    this.db = new Database(file, { create: true, strict: true });
    discardLegacyPreviews(this.db);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS render_environment(id INTEGER PRIMARY KEY,digest TEXT);
 CREATE TABLE IF NOT EXISTS renders(key TEXT PRIMARY KEY,canvas_id TEXT,member_id TEXT,environment TEXT,receipt TEXT,tiers TEXT,message TEXT,touched INTEGER);
 CREATE INDEX IF NOT EXISTS render_member ON renders(canvas_id,member_id);
 CREATE TABLE IF NOT EXISTS render_images(sha TEXT PRIMARY KEY,mime TEXT,data BLOB);
 CREATE TABLE IF NOT EXISTS render_refs(key TEXT REFERENCES renders ON DELETE CASCADE,sha TEXT REFERENCES render_images,PRIMARY KEY(key,sha));
 CREATE INDEX IF NOT EXISTS render_sha ON render_refs(sha);
 CREATE TRIGGER IF NOT EXISTS render_orphans AFTER DELETE ON render_refs BEGIN
 DELETE FROM render_images WHERE sha=OLD.sha AND NOT EXISTS(SELECT 1 FROM render_refs WHERE sha=OLD.sha); END;
 CREATE TABLE IF NOT EXISTS render_requests(canvas_id TEXT,member_id TEXT,request TEXT,requested_key TEXT,error_key TEXT,error TEXT,PRIMARY KEY(canvas_id,member_id));`);
    this.environment =
      this.db.query<{ digest: string }, []>('SELECT digest FROM render_environment').get()?.digest ??
      hashData(['unprobed']);
  }
  transaction<T>(fn: () => T) {
    return this.db.transaction(fn)();
  }
  requestedKeys(id: string) {
    // The last request alone misses other open Hosts showing different themes.
    return this.db
      .query<{ key: string }, [string, string, string]>(
        'SELECT requested_key AS key FROM render_requests WHERE canvas_id=? UNION SELECT key FROM renders WHERE canvas_id=? AND environment=?',
      )
      .all(id, id, this.environment);
  }
  setEnvironment(digest: string) {
    this.db.query('INSERT OR REPLACE INTO render_environment VALUES(1,?)').run(digest);
    this.environment = digest;
  }
  last(id: string, member: string) {
    return this.db
      .query<
        { request: string; requested_key: string; error_key: string | null; error: string | null },
        [string, string]
      >('SELECT * FROM render_requests WHERE canvas_id=? AND member_id=?')
      .get(id, member);
  }
  remember(id: string, r: RenderRequest, key: string) {
    this.db
      .query('INSERT OR REPLACE INTO render_requests VALUES(?,?,?,?,NULL,NULL)')
      .run(id, r.memberId, JSON.stringify(r), key);
  }
  fail(id: string, member: string, key: string, error: string) {
    this.db
      .query('UPDATE render_requests SET error_key=?,error=? WHERE canvas_id=? AND member_id=?')
      .run(key, error.slice(0, 1024), id, member);
  }
  read(id: string, member: string, key: string) {
    const row =
      this.db.query<Row, [string]>('SELECT key,tiers,message FROM renders WHERE key=?').get(key) ??
      this.db
        .query<Row, [string, string]>(
          'SELECT key,tiers,message FROM renders WHERE canvas_id=? AND member_id=? ORDER BY rowid DESC LIMIT 1',
        )
        .get(id, member);
    if (!row) return;
    this.db.query('UPDATE renders SET touched=? WHERE key=?').run(Date.now(), row.key);
    return {
      imageKey: row.key,
      tiers: JSON.parse(row.tiers) as RenderTier[],
      ...(row.message ? { message: row.message } : {}),
    };
  }
  image(sha: string) {
    const refs = this.db
      .query<{ canvas_id: string }, [string]>('SELECT canvas_id FROM renders JOIN render_refs USING(key) WHERE sha=?')
      .all(sha);
    if (refs.some((r) => this.registry.renderFence(r.canvas_id) !== undefined))
      return this.db
        .query<{ data: Uint8Array; mime: string }, [string]>('SELECT data,mime FROM render_images WHERE sha=?')
        .get(sha);
  }
  put(id: string, member: string, key: string, receipt: RuntimeReceipt, output: { images: Pixels[]; message: string }) {
    this.db.transaction(() => {
      this.db
        .query('INSERT OR REPLACE INTO renders VALUES(?,?,?,?,?,?,?,?)')
        .run(
          key,
          id,
          member,
          this.environment,
          JSON.stringify(receipt),
          JSON.stringify(output.images.map((i) => i.info)),
          output.message,
          Date.now(),
        );
      for (const { info, data } of output.images) {
        this.db
          .query('INSERT OR IGNORE INTO render_images VALUES(?,?,?)')
          .run(info.sha256, info.tier === 'l' ? 'image/png' : 'image/webp', data);
        this.db.query('INSERT OR IGNORE INTO render_refs VALUES(?,?)').run(key, info.sha256);
      }
      this.prune();
    })();
  }
  private prune() {
    const size = () =>
      this.db
        .query<{ bytes: number }, []>(`SELECT
 coalesce((SELECT sum(length(data)) FROM render_images),0) +
 coalesce((SELECT sum(length(CAST(receipt AS BLOB))+length(tiers)+length(message)) FROM renders),0) bytes`)
        .get()!.bytes;
    let count = this.db.query<{ n: number }, []>('SELECT count(*) n FROM renders').get()!.n;
    if (count <= 4096 && size() <= 512 * 1024 * 1024) return;
    const live = new Set(
      this.registry
        .list()
        .filter((c) => c.status === 'live')
        .map((c) => c.id),
    );
    const rows = this.db
      .query<{ key: string; canvas_id: string; latest: number }, []>(
        `SELECT key,canvas_id,row_number() OVER (PARTITION BY canvas_id,member_id ORDER BY rowid DESC) latest FROM renders ORDER BY touched,rowid`,
      )
      .all();
    const protect = (r: (typeof rows)[number]) => Number(r.latest === 1 && live.has(r.canvas_id));
    for (const row of rows.sort((a, b) => protect(a) - protect(b))) {
      this.db.query('DELETE FROM renders WHERE key=?').run(row.key);
      if (--count <= 4096 && size() <= 512 * 1024 * 1024) break;
    }
  }
  purge(id: string) {
    this.db.transaction(() => {
      this.db.query('DELETE FROM renders WHERE canvas_id=?').run(id);
      this.db.query('DELETE FROM render_requests WHERE canvas_id=?').run(id);
    })();
  }
  close() {
    this.db.close();
  }
}
