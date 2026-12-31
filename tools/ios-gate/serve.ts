// The built Host with one invented review, on 127.0.0.1 only.
import fs from 'node:fs';
import path from 'node:path';
import { createFetchHandler, EventHub } from '../../service/http';
import { ReviewRegistry } from '../../service/reviews';
import { SnapshotService } from '../../service/snapshots';
import { ReviewStore } from '../../service/store';
import { Telemetry } from '../../service/telemetry';

const [port, dir] = [Number(process.argv[2]), process.argv[3]!];
const events = new EventHub();
const stories = Array.from({ length: 60 }, (_, i) => ({
  ...{ id: `board-${Math.floor(i / 6)}--story-${i}`, title: `Board ${Math.floor(i / 6)}`, name: `Story ${i}` },
  ...{ exported: `Story${i}`, file: `src/b${Math.floor(i / 6)}.stories.tsx`, tags: [], devices: [] },
}));
const registry = new ReviewRegistry(
  new ReviewStore(path.join(dir, 'reviews.sqlite')),
  (e) => events.emit(e),
  async () => ({ version: 1, buildId: '1'.repeat(64), stories }),
);
// What the Host measured, for a look with `construct perf --dir`.
const telemetry = new Telemetry(path.join(dir, 'telemetry'));
telemetry.start();
const handler = createFetchHandler({
  telemetry,
  registry,
  snapshots: new SnapshotService(path.join(dir, 'snapshots'), null, () => undefined),
  hostDir: path.resolve(import.meta.dir, '../../host/dist'),
  hostOrigin: `http://127.0.0.1:${port}`,
  csrfToken: 'ios-gate-token',
  events,
});
const file = path.join(dir, 'construct.jsonc');
fs.writeFileSync(file, JSON.stringify({ id: 'demo', title: 'Demo', site: 'https://plain.example.test' }));
await registry.register(file, 'agent:1000');
Bun.serve({
  port,
  hostname: '127.0.0.1',
  idleTimeout: 0,
  fetch: handler,
});
