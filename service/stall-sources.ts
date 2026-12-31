/**
 * Names the source line behind a browser stall. Chromium reports a position in
 * the minified script; the source map of the build that is served right now
 * turns it into a file and line, which stay readable after the next release.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { TelemetryEvent } from './telemetry';

const ASSET_RE = /^\/assets\/([\w-][\w.-]*\.js)$/;
const MAX_CACHED = 500;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The original position of a zero-based line and column, or null. */
export function originalPosition(map: { mappings: string; sources: string[] }, line: number, column: number) {
  let source = 0;
  let sourceLine = 0;
  let hit: { source: string; line: number } | null = null;
  const lines = map.mappings.split(';');
  for (let l = 0; l <= line && l < lines.length; l++) {
    let col = 0;
    for (const segment of lines[l]!.split(',')) {
      const fields: number[] = [];
      let value = 0;
      let shift = 0;
      for (const c of segment) {
        const digit = B64.indexOf(c);
        value += (digit & 31) << shift;
        if (digit & 32) shift += 5;
        else {
          fields.push(value & 1 ? -(value >> 1) : value >> 1);
          value = shift = 0;
        }
      }
      if (!fields.length) continue;
      col += fields[0]!;
      if (fields.length < 4) continue;
      source += fields[1]!;
      sourceLine += fields[2]!;
      if (l !== line) continue;
      if (col > column) return hit;
      hit = { source: map.sources[source] ?? '', line: sourceLine + 1 };
    }
  }
  return hit;
}

export class StallSources {
  private cache = new Map<string, string | null>();
  constructor(private readonly hostDir: string | null | undefined) {}

  /** Adds `script_at`, e.g. `host/src/Canvas.tsx:512`, when the position is known. */
  name(e: TelemetryEvent): TelemetryEvent {
    const { script_src: src, script_pos: pos } = e.attrs ?? {};
    // A caller cannot supply the name itself.
    const attrs = { ...e.attrs };
    delete attrs.script_at;
    const file = typeof src === 'string' ? ASSET_RE.exec(src)?.[1] : undefined;
    if (!this.hostDir || !file || typeof pos !== 'number' || !Number.isInteger(pos) || pos < 0) return { ...e, attrs };
    const key = `${file}:${pos}`;
    let at = this.cache.get(key);
    if (at === undefined) {
      at = this.resolve(file, pos);
      if (this.cache.size >= MAX_CACHED) this.cache.clear();
      this.cache.set(key, at);
    }
    return { ...e, attrs: at ? { ...attrs, script_at: at } : attrs };
  }

  private resolve(file: string, pos: number): string | null {
    try {
      const script = path.join(this.hostDir!, 'assets', file);
      const before = fs.readFileSync(script, 'utf8').slice(0, pos).split('\n');
      const map = JSON.parse(fs.readFileSync(`${script}.map`, 'utf8')) as { mappings: string; sources: string[] };
      const hit = originalPosition(map, before.length - 1, before.at(-1)!.length);
      if (!hit) return null;
      const source = /(?:.*\/)?node_modules\/(.*)$/.exec(hit.source)?.[1] ?? hit.source.replace(/^(?:\.\.\/)+/, '');
      return `${source}:${hit.line}`;
    } catch {
      return null; // another build, or no maps
    }
  }
}
