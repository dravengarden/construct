/** `construct perf`: the questions in observability/vela/sql, asked of the local telemetry with `vela sql`. */
import { execFileSync } from 'node:child_process';
import builds from '../observability/vela/sql/builds.sql' with { type: 'text' };
import interactions from '../observability/vela/sql/interactions.sql' with { type: 'text' };
import loads from '../observability/vela/sql/loads.sql' with { type: 'text' };
import smoothness from '../observability/vela/sql/smoothness.sql' with { type: 'text' };
import stalls from '../observability/vela/sql/stalls.sql' with { type: 'text' };
import { defaultVelaBin } from '../service/telemetry';

const QUERIES: Record<string, string> = { smoothness, stalls, interactions, loads, builds };

type Cell = string | number | null;
export interface PerfSection {
  name: string;
  about: string;
  columns: string[];
  rows: Cell[][];
  /** False when Vela could not read everything: do not conclude from the numbers. */
  complete: boolean;
  reasons: string[];
}

export function perfReport(dir: string, from: string, bin = defaultVelaBin()): PerfSection[] {
  const env = { ...process.env };
  delete env.VELA_SOURCES;
  return Object.entries(QUERIES).map(([name, sql]) => {
    let out: string;
    try {
      out = execFileSync(bin, ['sql', '--dir', dir, '--from', from, '--json', sql], {
        encoding: 'utf8',
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      // Exit 3 is a partial answer and still JSON.
      const failed = e as { status?: number; stdout?: string; stderr?: string; message: string };
      if (failed.status !== 3 || !failed.stdout) throw new Error(`vela sql: ${failed.stderr || failed.message}`);
      out = failed.stdout;
    }
    const r = JSON.parse(out) as {
      cols: string[];
      rows: Cell[][];
      coverage: string;
      truncated: boolean;
      reasons: string[];
    };
    return {
      name,
      about: sql.split('\n', 1)[0]!.replace(/^-- /, ''),
      columns: r.cols,
      rows: r.rows,
      complete: r.coverage === 'complete' && !r.truncated,
      reasons: r.reasons,
    };
  });
}

export function formatPerf(sections: PerfSection[]): string {
  return sections
    .map((s) => {
      const cells = [s.columns, ...s.rows.map((r) => r.map((c) => (c === null ? '-' : String(c))))];
      const width = s.columns.map((_, i) => Math.max(...cells.map((r) => r[i]!.length)));
      const table = s.rows.length
        ? cells.map((r) => `  ${r.map((c, i) => c.padEnd(width[i]!)).join('  ')}`.trimEnd())
        : ['  no records'];
      const partial = s.complete ? [] : [`  PARTIAL: ${s.reasons.join(', ') || 'incomplete coverage'}`];
      return [`${s.name}: ${s.about}`, ...partial, ...table].join('\n');
    })
    .join('\n\n');
}
