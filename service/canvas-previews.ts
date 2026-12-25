import type { Database } from 'bun:sqlite';

// The disposable v1/v2 cache shared the file with the render store during rollout.
export function discardLegacyPreviews(db: Database) {
  db.exec('DROP TABLE IF EXISTS requests; DROP TABLE IF EXISTS previews;');
}
