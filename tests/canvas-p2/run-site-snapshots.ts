// Pictures of a real built site, taken by the service's own capture lanes.
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildSite } from '../../packages/construct-react/src/build';
import { SnapshotService } from '../../service/snapshots';
import { canvasCells, SCHEMES } from '../../shared/canvas';
import { REVIEW_DEVICES } from '../../shared/devices';
import { resolveBoards } from '../../shared/reviewConfig';
import { fetchSite } from '../../shared/site';
import type { ReviewDetail } from '../../shared/types';
import { tmpdir } from '../fixtures';
import { startBrowser } from './local-render';

const dir = tmpdir('site-snapshots-');
const out = path.join(dir, 'site');
const conformance = path.resolve(import.meta.dir, '../../packages/conformance');
await buildSite({ root: conformance, stories: ['example'], out });
const server = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const file = Bun.file(path.join(out, path.normalize(new URL(request.url).pathname)));
    return (await file.exists()) ? new Response(file) : new Response('Not found', { status: 404 });
  },
});
const browser = await startBrowser();
const origin = `http://127.0.0.1:${server.port}`;
let settled = () => {};
let last = 0;
const snapshots = new SnapshotService(path.join(dir, 'snapshots'), browser.cdpUrl, (event) => {
  if (event.type === 'snapshot-ready') last = performance.now();
  settled();
});
try {
  const site = (await fetchSite(origin))!;
  const { boards } = resolveBoards({ id: 'site', title: 'Site', site: origin }, site.stories);
  assert(
    boards.some((b) => b.stories.some((s) => s.devices)),
    'no declared device',
  );
  const detail = { id: 'site', state: 'ok', site: origin, buildId: site.buildId, boards } as unknown as ReviewDetail;
  const started = performance.now();
  const total = canvasCells(detail.boards, REVIEW_DEVICES).length;
  for (;;) {
    const states = SCHEMES.map((scheme) => snapshots.request(detail, scheme, []));
    const ready = states.flatMap((s) => s.ready);
    const failed = states.flatMap((s) => s.failed);
    // The only story without a picture is the one whose loader never ends.
    const stuck = failed.filter((name) => !name.startsWith('construct-task--uncooperative@'));
    assert.deepEqual(stuck, []);
    if (ready.length + failed.length === total * SCHEMES.length) {
      assert.equal(failed.length, SCHEMES.length);
      console.log(`Site snapshots: ${ready.length} taken in ${((last - started) / 1000).toFixed(1)} s`);
      break;
    }
    assert(performance.now() - started < 120_000, `still open: ${ready.length} ready`);
    await Promise.race([new Promise<void>((done) => (settled = done)), Bun.sleep(1000)]);
  }
} finally {
  snapshots.close();
  await browser.stop();
  server.stop(true);
}
