/**
 * Local error and performance telemetry, stored as a Clio LogFs stream so an
 * AI can analyse it later with `clio query/agg/stats` or
 * `construct telemetry`. Nothing leaves the host.
 *
 * Layout (Clio storage format): `policy.json`, `active-<n>.jsonl` written
 * here, `seg-<n>.jsonl.zst` + `seg-<n>.idx.json` produced by `clio maintain`.
 * Each active file starts with resource definitions (`clio_def`) followed by
 * record lines. The writer retires its current file before handing the stream
 * to Clio. Without Clio it prunes the oldest files itself.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export type Level = 'debug' | 'info' | 'warning' | 'error';
export type Source = 'server' | 'host';
export type Attr = string | number | boolean;

export interface TelemetryEvent {
  /** Unix milliseconds (defaults to now). */
  ts?: number;
  level: Level;
  source: Source;
  /** Closed event name, e.g. `server.snapshot_failed`, `perf.frame_load`. */
  event: string;
  msg?: string;
  attrs?: Record<string, Attr>;
}

const SEVERITY: Record<Level, [number, string]> = {
  debug: [5, 'DEBUG'],
  info: [9, 'INFO'],
  warning: [13, 'WARN'],
  error: [17, 'ERROR'],
};

/** Resource definition ids written at the top of every active file. */
const RESOURCES: Record<Source, { id: number; service: string }> = {
  server: { id: 1, service: 'construct' },
  host: { id: 2, service: 'construct-host' },
};

export const POLICY = {
  retain_seconds: 14 * 86_400,
  rotate_seconds: 3600,
  segment_bytes: 4 * 1024 * 1024,
  max_bytes: 64 * 1024 * 1024,
  zstd_level: 3,
} as const;

/** This writer rotates at half the policy limits. */
const ROTATE_MS = (POLICY.rotate_seconds * 1000) / 2;
const ROTATE_BYTES = POLICY.segment_bytes / 2;
const FLUSH_MS = 1000;
const MAX_BUFFER = 2000;

export interface TelemetryOptions {
  /** `clio` binary for compression and retention; null prunes raw files here. */
  clioBin?: string | null;
  now?: () => number;
}

export class Telemetry {
  private buffer: string[] = [];
  private file: string | null = null;
  private generation = 0n;
  private maintenance: Promise<void> | null = null;
  private fileOpened = 0;
  private fileBytes = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private maintainTimer: ReturnType<typeof setInterval> | null = null;
  dropped = 0;

  constructor(
    readonly dir: string,
    private readonly opts: TelemetryOptions = {},
  ) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const policyFile = path.join(dir, 'policy.json');
    fs.writeFileSync(policyFile, JSON.stringify(POLICY));
  }

  private now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  /** Start background flushing and maintenance (the service calls this; tests flush by hand). */
  start(): void {
    this.timer ??= setInterval(() => this.flush(), FLUSH_MS);
    this.maintainTimer ??= setInterval(() => void this.maintain(), 10 * 60_000);
    void this.maintain();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.maintainTimer) clearInterval(this.maintainTimer);
    this.timer = this.maintainTimer = null;
    this.flush();
  }

  record(e: TelemetryEvent): void {
    if (this.buffer.length >= MAX_BUFFER) {
      this.dropped++;
      return;
    }
    const ts = Math.round(e.ts ?? this.now());
    const [sev, text] = SEVERITY[e.level];
    // Clio projects event_name into query fields and promotes legacy.code to code.
    // Neither attribute may override the structural event, even in a Host batch.
    const attributes = { ...e.attrs };
    delete attributes.event_name;
    delete attributes['legacy.code'];
    const line: Record<string, unknown> = {
      time_unix_nano: ts * 1_000_000,
      received_unix_nano: this.now() * 1_000_000,
      severity_number: sev,
      severity_text: text,
      event_name: e.event,
      body: e.msg ?? e.event,
      attributes,
      res: RESOURCES[e.source].id,
    };
    this.buffer.push(`${JSON.stringify(line)}\n`);
  }

  flush(): void {
    if (this.maintenance || !this.buffer.length) return;
    const count = this.buffer.length;
    const chunk = this.buffer.join('');
    const bytes = Buffer.byteLength(chunk);
    this.buffer = [];
    try {
      const fd = this.openFile(bytes);
      try {
        fs.writeFileSync(fd, chunk);
        this.fileBytes += bytes;
      } finally {
        fs.closeSync(fd);
      }
    } catch (err) {
      this.dropped += count;
      this.file = null;
      console.error('telemetry write failed', err instanceof Error ? err.message : err);
    }
  }

  private openFile(incoming: number): number {
    const now = this.now();
    if (this.file && now - this.fileOpened < ROTATE_MS && this.fileBytes + incoming < ROTATE_BYTES) {
      try {
        // Never recreate a missing file without its definitions.
        return fs.openSync(this.file, fs.constants.O_WRONLY | fs.constants.O_APPEND);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      }
    }
    const defs = Object.values(RESOURCES)
      .map(
        (r) =>
          `${JSON.stringify({ clio_def: 'res', id: r.id, resource: { attributes: { 'service.name': r.service } } })}\n`,
      )
      .join('');
    for (;;) {
      this.generation = this.nextNumber();
      const file = path.join(this.dir, `active-${String(this.generation).padStart(20, '0')}.jsonl`);
      let fd: number;
      try {
        fd = fs.openSync(file, 'wx', 0o600);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw err;
      }
      try {
        fs.writeFileSync(fd, defs);
      } catch (err) {
        fs.closeSync(fd);
        throw err;
      }
      this.file = file;
      this.fileOpened = now;
      this.fileBytes = Buffer.byteLength(defs);
      return fd;
    }
  }

  private nextNumber(): bigint {
    // Retention can remove even the last generation during maintenance.
    let max = this.generation;
    for (const f of fs.readdirSync(this.dir)) {
      const m = /^(?:active|seg)-(\d{1,20})\./.exec(f);
      if (m) {
        const n = BigInt(m[1]!);
        if (n > max) max = n;
      }
    }
    if (max >= 0xffff_ffff_ffff_ffffn) throw new Error('Clio generation exhausted');
    return max + 1n;
  }

  /** Concurrent callers share one handoff, including the final buffer drain. */
  maintain(): Promise<void> {
    if (this.maintenance) return this.maintenance;
    this.flush();
    const bin = this.opts.clioBin;
    if (bin) this.file = null;
    this.maintenance = this.runMaintenance(bin)
      .catch((err) => console.error('telemetry maintenance failed', err))
      .finally(() => {
        this.maintenance = null;
        this.flush();
      });
    return this.maintenance;
  }

  private async runMaintenance(bin?: string | null): Promise<void> {
    if (bin) {
      try {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(bin, ['maintain', '--dir', this.dir], { stdio: ['ignore', 'ignore', 'pipe'] });
          let err = '';
          child.stderr.on('data', (d) => {
            if (err.length < 400) err += String(d).slice(0, 400 - err.length);
          });
          child.once('error', reject);
          child.once('close', (code) => {
            if (code === 0) resolve();
            else reject(new Error(`exit ${code}: ${err}`));
          });
        });
        return;
      } catch (err) {
        console.error('clio maintain failed', err instanceof Error ? err.message : err);
      }
    }
    this.prune();
  }

  /** Fallback retention: drop the oldest finished files by age, then by total size. */
  prune(): void {
    const files = fs
      .readdirSync(this.dir)
      .filter((f) => /^(?:active|seg)-\d{20}\./.test(f))
      .map((f) => {
        const st = fs.statSync(path.join(this.dir, f));
        return { f, size: st.size, mtime: st.mtimeMs };
      })
      .sort((a, b) => a.f.localeCompare(b.f));
    const current = this.file ? path.basename(this.file) : null;
    let total = files.reduce((s, x) => s + x.size, 0);
    const cutoff = this.now() - POLICY.retain_seconds * 1000;
    for (const x of files) {
      if (x.f === current) continue;
      if (x.mtime < cutoff || total > POLICY.max_bytes) {
        fs.rmSync(path.join(this.dir, x.f), { force: true });
        total -= x.size;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Host intake: everything from the browser is untrusted.

const EVENT_RE = /^(?:host|perf)\.[a-z0-9_.]{1,64}$/;
const KEY_RE = /^[a-z0-9_.]{1,48}$/;
const LEVELS = new Set<Level>(['debug', 'info', 'warning', 'error']);
/** Free text that might carry secrets is never kept. */
const SECRET_KEY = /token|secret|password|cookie|csrf|auth|key/i;

export const HOST_LIMITS = { events: 64, msg: 1000, stack: 4000, attr: 300, attrs: 24 } as const;

/** Validate a browser batch; returns accepted events and how many were rejected. */
export function acceptHostBatch(body: unknown, now = Date.now()): { events: TelemetryEvent[]; rejected: number } {
  const list = (body as { events?: unknown })?.events;
  if (!Array.isArray(list)) return { events: [], rejected: 1 };
  const events: TelemetryEvent[] = [];
  let rejected = Math.max(0, list.length - HOST_LIMITS.events);
  for (const raw of list.slice(0, HOST_LIMITS.events)) {
    if (!raw || typeof raw !== 'object') {
      rejected++;
      continue;
    }
    const r = raw as Record<string, unknown>;
    const ts = typeof r.t === 'number' && Math.abs(r.t - now) < 86_400_000 ? r.t : now;
    if (typeof r.event !== 'string' || !EVENT_RE.test(r.event) || !LEVELS.has(r.level as Level)) {
      rejected++;
      continue;
    }
    const attrs: Record<string, Attr> = {};
    if (r.attrs && typeof r.attrs === 'object') {
      for (const [k, v] of Object.entries(r.attrs as Record<string, unknown>).slice(0, HOST_LIMITS.attrs)) {
        if (!KEY_RE.test(k) || SECRET_KEY.test(k)) continue;
        if (typeof v === 'number' && Number.isFinite(v)) attrs[k] = v;
        else if (typeof v === 'boolean') attrs[k] = v;
        else if (typeof v === 'string') attrs[k] = v.slice(0, k === 'stack' ? HOST_LIMITS.stack : HOST_LIMITS.attr);
      }
    }
    events.push({
      ts,
      level: r.level as Level,
      source: 'host',
      event: r.event,
      msg: typeof r.msg === 'string' ? r.msg.slice(0, HOST_LIMITS.msg) : undefined,
      attrs,
    });
  }
  return { events, rejected };
}

// ---------------------------------------------------------------------------
// Summary for AI analysis (agent socket / CLI). Reads raw active files and,
// when present, decompresses Clio segments with Bun's zstd.

interface Row {
  ts: number;
  level: number;
  event: string;
  msg: string;
  service: string;
  attrs: Record<string, Attr>;
}

function readRows(dir: string, fromMs: number): { rows: Row[]; partial: boolean } {
  const rows: Row[] = [];
  let partial = false;
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((f) => /^(?:active|seg)-\d{20}\.jsonl(?:\.zst)?$/.test(f));
  } catch {
    return { rows, partial: true };
  }
  for (const name of names.sort()) {
    let text: string;
    try {
      const buf = fs.readFileSync(path.join(dir, name));
      text = name.endsWith('.zst') ? new TextDecoder().decode(Bun.zstdDecompressSync(buf)) : buf.toString('utf8');
    } catch {
      partial = true;
      continue;
    }
    const services = new Map<number, string>();
    for (const line of text.split('\n')) {
      if (!line) continue;
      let o: Record<string, unknown>;
      try {
        o = JSON.parse(line) as Record<string, unknown>;
      } catch {
        partial = true;
        continue;
      }
      if (o.clio_def === 'res') {
        const attrs = (o.resource as { attributes?: Record<string, string> })?.attributes ?? {};
        services.set(o.id as number, attrs['service.name'] ?? '-');
        continue;
      }
      const ts = Math.floor(Number(o.time_unix_nano) / 1_000_000);
      if (!(ts >= fromMs)) continue;
      if (!services.has(o.res as number)) partial = true;
      rows.push({
        ts,
        level: Number(o.severity_number) || 0,
        event: String(o.event_name ?? ''),
        msg: typeof o.body === 'string' ? o.body : JSON.stringify(o.body),
        service: services.get(o.res as number) ?? '-',
        attrs: (o.attributes as Record<string, Attr>) ?? {},
      });
    }
  }
  return { rows, partial };
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

export interface TelemetrySummary {
  from: string;
  to: string;
  records: number;
  partial: boolean;
  errors: Array<{
    event: string;
    msg: string;
    count: number;
    first: string;
    last: string;
    sample: Record<string, Attr>;
  }>;
  warnings: Array<{
    event: string;
    msg: string;
    count: number;
    first: string;
    last: string;
    sample: Record<string, Attr>;
  }>;
  perf: Array<{ event: string; key: string; n: number; p50: number; p90: number; p95: number; max: number }>;
}

/** Errors and warnings grouped by event and message; perf durations by event and its `kind`/`op` attribute. */
export function summarize(dir: string, fromMs: number, now = Date.now()): TelemetrySummary {
  const { rows, partial } = readRows(dir, fromMs);
  const groups = (min: number, max: number) => {
    const m = new Map<string, TelemetrySummary['errors'][number] & { tsFirst: number; tsLast: number }>();
    for (const r of rows) {
      if (r.level < min || r.level >= max) continue;
      const msg = r.msg.slice(0, 160);
      const k = `${r.event}|${msg}`;
      const g = m.get(k);
      if (g) {
        g.count++;
        g.tsFirst = Math.min(g.tsFirst, r.ts);
        g.tsLast = Math.max(g.tsLast, r.ts);
      } else
        m.set(k, { event: r.event, msg, count: 1, first: '', last: '', sample: r.attrs, tsFirst: r.ts, tsLast: r.ts });
    }
    return [...m.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 50)
      .map(({ tsFirst, tsLast, ...g }) => ({
        ...g,
        first: new Date(tsFirst).toISOString(),
        last: new Date(tsLast).toISOString(),
      }));
  };
  const perfMap = new Map<string, number[]>();
  for (const r of rows) {
    if (!r.event.startsWith('perf.') || typeof r.attrs.duration_ms !== 'number') continue;
    const key = `${r.event}|${String(r.attrs.kind ?? r.attrs.op ?? '')}`;
    const list = perfMap.get(key) ?? [];
    list.push(r.attrs.duration_ms);
    perfMap.set(key, list);
  }
  const perf = [...perfMap.entries()]
    .map(([k, v]) => {
      const [event, key] = k.split('|') as [string, string];
      const s = v.sort((a, b) => a - b);
      return { event, key, n: s.length, p50: pct(s, 50), p90: pct(s, 90), p95: pct(s, 95), max: s[s.length - 1]! };
    })
    .sort((a, b) => a.event.localeCompare(b.event) || a.key.localeCompare(b.key));
  return {
    from: new Date(fromMs).toISOString(),
    to: new Date(now).toISOString(),
    records: rows.length,
    partial,
    errors: groups(17, 99),
    warnings: groups(13, 17),
    perf,
  };
}
