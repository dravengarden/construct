import { describe, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { acceptHostBatch, defaultVelaBin, POLICY, summarize, Telemetry } from '../service/telemetry';
import { tmpdir } from './fixtures';

const VELA = defaultVelaBin();

// Ensure VELA_SOURCES does not shadow `--dir` during tests.
function velaEnv() {
  const env = { ...process.env };
  delete env.VELA_SOURCES;
  return env;
}

describe('telemetry', () => {
  test('host batches are validated: closed event names, no secret keys, bounded text', () => {
    const now = Date.now();
    const { events, rejected } = acceptHostBatch(
      {
        events: [
          null,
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
    expect(rejected).toBe(3);
    expect(events).toHaveLength(2);
    expect(events[0]!.msg).toHaveLength(1000);
    expect(events[0]!.attrs).toEqual({ file: '/a.js', line: 3 });
    expect(events.every((e) => e.source === 'host')).toBe(true);
  });

  test('records land in a Vela format-2 stream and summarise into error groups and percentiles', () => {
    const dir = path.join(tmpdir('construct-tel-'), 'stream');
    const t = new Telemetry(dir, { velaBin: null });
    for (const ms of [100, 200, 300, 400, 1000])
      t.record({ level: 'info', source: 'host', event: 'perf.frame_load', attrs: { duration_ms: ms, kind: 'phone' } });
    t.record({ level: 'error', source: 'server', event: 'server.snapshot_failed', msg: 'story did not render' });
    t.record({ level: 'error', source: 'server', event: 'server.snapshot_failed', msg: 'story did not render' });
    t.flush();
    const policy = JSON.parse(fs.readFileSync(path.join(dir, 'policy.json'), 'utf8'));
    expect(policy.format).toBe(2);
    expect(policy.max_bytes).toBe(256 * 1024 * 1024);
    expect(policy.retain_seconds).toBe(90 * 86_400);
    const definitions = fs
      .readFileSync(path.join(dir, 'active-00000000000000000001.jsonl'), 'utf8')
      .split('\n')
      .slice(0, 2)
      .map((line) => JSON.parse(line));
    expect(definitions).toEqual([
      { vela_def: 'res', id: 1, resource: { attributes: { 'service.name': 'construct' } } },
      { vela_def: 'res', id: 2, resource: { attributes: { 'service.name': 'construct-host' } } },
    ]);
    const s = summarize(dir, 0);
    expect(s.errors[0]).toMatchObject({ event: 'server.snapshot_failed', count: 2 });
    expect(s.perf).toEqual([
      { event: 'perf.frame_load', key: 'phone', n: 5, p50: 300, p90: 1000, p95: 1000, max: 1000 },
    ]);
  });

  test('only the structural event determines the Vela event and query code', () => {
    const dir = tmpdir('construct-event-');
    const t = new Telemetry(dir);
    const attrs = { event_name: 'shadow', 'legacy.code': 'shadow', frames: 3 };
    t.record({ source: 'host', level: 'info', event: 'perf.pan_frame', attrs });
    t.flush();
    const file = path.join(dir, 'active-00000000000000000001.jsonl');
    const row = fs.readFileSync(file, 'utf8').trim().split('\n')[2]!;
    expect(JSON.parse(row)).toMatchObject({ event_name: 'perf.pan_frame' });
    expect(JSON.parse(row).attributes).toEqual({ frames: 3 });
    expect(attrs.event_name).toBe('shadow');
    const query = JSON.parse(
      execFileSync(VELA, ['query', '--dir', dir, '--json'], { encoding: 'utf8', env: velaEnv() }),
    );
    expect(query.records[0].code).toBe('perf.pan_frame');
  });

  test('summaries flag orphaned records while preserving their diagnostics', () => {
    const dir = tmpdir('construct-orphan-');
    const row = { time_unix_nano: 1000000, res: 1, severity_number: 17, event_name: 'server.error', body: 'failed' };
    fs.writeFileSync(path.join(dir, 'active-00000000000000000001.jsonl'), JSON.stringify(row));
    expect(summarize(dir, 0)).toMatchObject({ partial: true, records: 1, errors: [{ event: 'server.error' }] });
    expect(summarize(dir, 2).partial).toBe(false);
  });

  test('real Vela maintenance preserves every event and service across generations', async () => {
    const dir = tmpdir('construct-vela-');
    const t = new Telemetry(dir, { velaBin: VELA });
    // Force a real VLC1 seal on each pass without waiting an hour.
    fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ ...POLICY, segment_bytes: 4096 }), {
      mode: 0o600,
    });
    const inspect = (command: string) =>
      JSON.parse(execFileSync(VELA, [command, '--dir', dir, '--json'], { encoding: 'utf8', env: velaEnv() }));
    const expected: string[] = [];
    for (let i = 1; i <= 3; i++) {
      t.record({ level: 'info', source: 'server', event: `server.batch${i}`, msg: 'x'.repeat(4200) });
      expected.push(`construct/server.batch${i}`);
      t.flush();
      const pending = t.maintain();
      expect(t.maintain()).toBe(pending);
      t.record({ level: 'info', source: 'host', event: `host.pending${i}` });
      expected.push(`construct-host/host.pending${i}`);
      t.flush();
      const next = path.join(dir, `active-${String(i + 1).padStart(20, '0')}.jsonl`);
      expect(fs.existsSync(next)).toBe(false);
      await pending;
      expect(fs.existsSync(path.join(dir, `seg-${String(i).padStart(20, '0')}.col`))).toBe(true);
      expect(fs.readFileSync(next, 'utf8').trim().split('\n')).toHaveLength(3);
      t.record({ level: 'info', source: 'host', event: `host.after${i}` });
      expected.push(`construct-host/host.after${i}`);
      t.flush();

      expect(inspect('stats')).toMatchObject({
        health: { dropped_records: 0, store_errors: 0, segment_count: i + 1 },
        total_records_in_cold: expected.length - 2,
      });
      const query = inspect('query');
      expect(query).toMatchObject({ coverage: 'complete', truncated: false, sources_tried: [{ status: 'ok' }] });
      expect(query.records.map((r: { service: string; code: string }) => `${r.service}/${r.code}`).sort()).toEqual(
        [...expected].sort(),
      );
      expect(summarize(dir, 0, Date.now(), VELA)).toMatchObject({ partial: false, records: expected.length });
    }
    expect(t.dropped).toBe(0);
  });

  test('a missing active file advances past the last exact 64-bit generation', () => {
    const dir = tmpdir('construct-generation-');
    const t = new Telemetry(dir);
    fs.writeFileSync(path.join(dir, 'seg-00009007199254740993.idx.json'), '{}');
    const event = { level: 'info', source: 'host', event: 'host.test' } as const;
    t.record(event);
    t.flush();
    const first = path.join(dir, 'active-00009007199254740994.jsonl');
    fs.unlinkSync(first);
    t.record(event);
    t.flush();
    expect(fs.existsSync(first)).toBe(false);
    expect(fs.readFileSync(path.join(dir, 'active-00009007199254740995.jsonl'), 'utf8')).toStartWith('{"vela_def"');
    expect(t.dropped).toBe(0);
  });

  test('stop during maintenance drains the bounded buffer and counts overflow', async () => {
    const dir = tmpdir('construct-buffer-');
    const t = new Telemetry(dir, { velaBin: VELA });
    const pending = t.maintain();
    for (let i = 0; i < 2003; i++) t.record({ source: 'server', level: 'info', event: 'server.batch' });
    t.stop();
    expect(t.dropped).toBe(3);
    await pending;
    expect(summarize(dir, 0, Date.now(), VELA).records).toBe(2000);
  });

  test('sealed Vela segments with other service names are read too', async () => {
    const dir = path.join(tmpdir('construct-tel-'), 'stream');
    const t = new Telemetry(dir, { velaBin: VELA });
    fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ ...POLICY, segment_bytes: 4096 }), {
      mode: 0o600,
    });
    t.record({
      level: 'warning',
      source: 'host',
      event: 'host.sse_short',
      msg: 'x'.repeat(4200),
      attrs: { kind: 'phone' },
    });
    t.flush();
    const active = path.join(dir, 'active-00000000000000000001.jsonl');
    const legacy = fs
      .readFileSync(active, 'utf8')
      .replace('"service.name":"construct"', '"service.name":"other"')
      .replace('"service.name":"construct-host"', '"service.name":"other-host"');
    fs.writeFileSync(active, legacy, { mode: 0o600 });
    await t.maintain();
    expect(fs.existsSync(path.join(dir, 'seg-00000000000000000001.col'))).toBe(true);
    const s = summarize(dir, 0, Date.now(), VELA);
    expect(s.partial).toBe(false);
    expect(s.warnings[0]).toMatchObject({ event: 'host.sse_short', count: 1, sample: { kind: 'phone' } });
    // Without velaBin, sealed .col segments cannot be decoded and must report partial.
    expect(summarize(dir, 0, Date.now(), null).partial).toBe(true);
  });
});
