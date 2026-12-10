import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { acceptHostBatch, summarize, Telemetry } from '../service/telemetry';
import { tmpdir } from './fixtures';

describe('telemetry', () => {
  test('host batches are validated: closed event names, no secret keys, bounded text', () => {
    const now = Date.now();
    const { events, rejected } = acceptHostBatch(
      {
        events: [
          {
            t: now,
            level: 'error',
            event: 'host.window_error',
            msg: 'x'.repeat(5000),
            attrs: { file: '/a.js', token: 'nope', line: 3 },
          },
          { t: now, level: 'info', event: 'perf.frame_load', attrs: { duration_ms: 400, kind: 'phone' } },
          { t: now, level: 'error', event: 'server.fake', msg: 'spoofed server event' },
          { t: now, level: 'fatal', event: 'host.x' },
        ],
      },
      now,
    );
    expect(rejected).toBe(2);
    expect(events).toHaveLength(2);
    expect(events[0]!.msg).toHaveLength(1000);
    expect(events[0]!.attrs).toEqual({ file: '/a.js', line: 3 });
    expect(events.every((e) => e.source === 'host')).toBe(true);
  });

  test('records land in a Clio stream and summarise into error groups and percentiles', () => {
    const dir = path.join(tmpdir('sbr-tel-'), 'stream');
    const t = new Telemetry(dir, { clioBin: null });
    for (const ms of [100, 200, 300, 400, 1000])
      t.record({ level: 'info', source: 'host', event: 'perf.frame_load', attrs: { duration_ms: ms, kind: 'phone' } });
    t.record({ level: 'error', source: 'server', event: 'server.snapshot_failed', msg: 'story did not render' });
    t.record({ level: 'error', source: 'server', event: 'server.snapshot_failed', msg: 'story did not render' });
    t.flush();
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'policy.json'), 'utf8')).max_bytes).toBe(64 * 1024 * 1024);
    const definitions = fs
      .readFileSync(path.join(dir, 'active-00000000000000000001.jsonl'), 'utf8')
      .split('\n')
      .slice(0, 2)
      .map((line) => JSON.parse(line));
    expect(definitions).toEqual([
      { clio_def: 'res', id: 1, resource: { attributes: { 'service.name': 'construct' } } },
      { clio_def: 'res', id: 2, resource: { attributes: { 'service.name': 'construct-host' } } },
    ]);
    const s = summarize(dir, 0);
    expect(s.errors[0]).toMatchObject({ event: 'server.snapshot_failed', count: 2 });
    expect(s.perf).toEqual([
      { event: 'perf.frame_load', key: 'phone', n: 5, p50: 300, p90: 1000, p95: 1000, max: 1000 },
    ]);
  });

  test('compressed Clio segments from before the rename are read too', () => {
    const dir = path.join(tmpdir('sbr-tel-'), 'stream');
    const t = new Telemetry(dir, { clioBin: null });
    t.record({ level: 'warning', source: 'host', event: 'host.bridge_missing', attrs: { kind: 'phone' } });
    t.flush();
    const active = path.join(dir, 'active-00000000000000000001.jsonl');
    const legacy = fs
      .readFileSync(active, 'utf8')
      .replace('"service.name":"construct"', '"service.name":"storybook-canvas"')
      .replace('"service.name":"construct-host"', '"service.name":"storybook-canvas-host"');
    fs.writeFileSync(path.join(dir, 'seg-00000000000000000001.jsonl.zst'), Bun.zstdCompressSync(Buffer.from(legacy)));
    fs.rmSync(active);
    expect(summarize(dir, 0).warnings[0]).toMatchObject({ event: 'host.bridge_missing', count: 1 });
  });
});
