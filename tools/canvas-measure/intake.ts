import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const telemetryDir = '/var/lib/construct/telemetry';

// Receipts use the deployed Host's same-origin telemetry intake. Export
// complete uploads for this batch without copying unrelated telemetry.
export function collectSamples(batch: string, destination: string, since: number) {
  const runs = new Map<
    string,
    { total: number; encoding: 'json' | 'gzip'; parts: Map<number, string>; invalid: boolean }
  >();
  for (const file of fs.readdirSync(telemetryDir)) {
    if (!/^(?:active-\d+\.jsonl|seg-\d+\.jsonl\.zst)$/.test(file)) continue;
    const full = path.join(telemetryDir, file);
    let body: string;
    try {
      if (fs.statSync(full).mtimeMs < since - 10_000) continue;
      const bytes = fs.readFileSync(full);
      body = file.endsWith('.zst') ? new TextDecoder().decode(Bun.zstdDecompressSync(bytes)) : bytes.toString('utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; // concurrent rotation
      throw error;
    }
    for (const line of body.split('\n')) {
      if (!line.includes(batch) || !line.includes('"host.t12_sample"')) continue;
      let event: { event_name: string; attributes?: Record<string, unknown> };
      try {
        event = JSON.parse(line);
      } catch {
        continue; // a partial append is checked on the next poll
      }
      const values = event.attributes;
      if (event.event_name !== 'host.t12_sample' || values?.batch !== batch) continue;
      const { run, part, total, data, encoding } = values;
      if (
        typeof run !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(run) ||
        typeof part !== 'number' ||
        typeof total !== 'number' ||
        !Number.isInteger(part) ||
        !Number.isInteger(total) ||
        total < 1 ||
        total > 1200 ||
        part < 0 ||
        part >= total ||
        (encoding !== 'json' && encoding !== 'gzip') ||
        typeof data !== 'string' ||
        data.length > 250
      )
        continue;
      let row = runs.get(run);
      if (!row) {
        row = { total, encoding, parts: new Map(), invalid: false };
        runs.set(run, row);
      }
      const before = row.parts.get(part);
      if (row.total !== total || row.encoding !== encoding || (before !== undefined && before !== data))
        row.invalid = true;
      row.parts.set(part, data);
    }
  }
  let complete = 0;
  const pending: { run: string; received: number; total: number; invalid: boolean }[] = [];
  for (const [run, { total, parts, invalid, encoding }] of runs) {
    if (invalid || parts.size !== total) {
      pending.push({ run, received: parts.size, total, invalid });
      continue;
    }
    let decoded: { run?: string; label?: string; timeOrigin?: number };
    try {
      const combined = Array.from({ length: total }, (_, i) => parts.get(i)).join('');
      const json =
        encoding === 'gzip'
          ? gunzipSync(Buffer.from(combined, 'base64'), { maxOutputLength: 2_000_000 }).toString('utf8')
          : combined;
      decoded = JSON.parse(json);
    } catch {
      pending.push({ run, received: parts.size, total, invalid: true });
      continue;
    }
    if (
      decoded.run !== run ||
      !/^[a-zA-Z0-9-]{1,48}$/.test(decoded.label ?? '') ||
      !Number.isFinite(decoded.timeOrigin)
    ) {
      pending.push({ run, received: parts.size, total, invalid: true });
      continue;
    }
    const target = path.join(destination, `sample-${decoded.label}-${run}.json`);
    if (!fs.existsSync(target)) fs.writeFileSync(target, `${JSON.stringify(decoded)}\n`, { mode: 0o600, flag: 'wx' });
    complete++;
  }
  fs.writeFileSync(
    path.join(destination, 'intake.json'),
    `${JSON.stringify({ batch, complete, pending }, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  return { complete, pending };
}
