#!/usr/bin/env node
// Authoring gate for adopters. It reads source files only: no Construct
// service, renderer, network access or evaluation of the checked project.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { type AuthoringDiagnostic, checkAuthoring } from './authoring';
import { baselineOf, compareBaseline, formatBaseline, parseBaseline } from './authoring-baseline';

const USAGE = `Usage: construct-authoring --root <dir> --tsconfig <file>
                           [--baseline <file> [--update [--allow-growth]]] [--json]

Checks Construct's authoring layers over every source file below --root.

  --root <dir>       source root to check
  --tsconfig <file>  TypeScript config that defines the project's path aliases
  --baseline <file>  committed JSON of known diagnostics: new ones fail, and
                     removed ones fail until the file is shrunk
  --update           rewrite the baseline; refuses to add diagnostics
  --allow-growth     with --update, also create the baseline or add diagnostics
  --json             print one JSON result instead of text

Exit codes: 0 pass, 1 diagnostics or stale baseline, 2 usage or input error.`;

class UsageError extends Error {}
const line = (d: AuthoringDiagnostic) => `${d.path}:${d.line}:${d.column}: ${d.message}`;
const total = (entries: readonly { count: number }[]) => entries.reduce((sum, entry) => sum + entry.count, 0);

function options(args: string[]) {
  let values: ReturnType<typeof parse>['values'];
  function parse() {
    return parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        root: { type: 'string' },
        tsconfig: { type: 'string' },
        baseline: { type: 'string' },
        update: { type: 'boolean', default: false },
        'allow-growth': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  }
  try {
    values = parse().values;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (values.help) return undefined;
  if (!values.root || !values.tsconfig) throw new UsageError('--root and --tsconfig are required');
  if (values.update && !values.baseline) throw new UsageError('--update requires --baseline');
  if (values['allow-growth'] && !values.update) throw new UsageError('--allow-growth requires --update');
  if (!statSync(values.root, { throwIfNoEntry: false })?.isDirectory())
    throw new UsageError(`Not a directory: ${values.root}`);
  if (!statSync(values.tsconfig, { throwIfNoEntry: false })?.isFile())
    throw new UsageError(`Not a file: ${values.tsconfig}`);
  return {
    root: resolve(values.root),
    tsconfig: resolve(values.tsconfig),
    baseline: values.baseline,
    update: values.update,
    allowGrowth: values['allow-growth'],
    json: values.json,
  };
}

function main(args: string[]): number {
  const input = options(args);
  if (!input) {
    console.log(USAGE);
    return 0;
  }
  const { baseline: file } = input;
  const exists = file !== undefined && existsSync(file);
  if (file !== undefined && !exists && !input.allowGrowth)
    throw new UsageError(`Baseline not found: ${file} (create it with --update --allow-growth)`);
  const known = parseBaseline(
    file !== undefined && exists ? readFileSync(file, 'utf8') : formatBaseline(baselineOf([])),
  );
  const diagnostics = checkAuthoring({ root: input.root, tsconfig: input.tsconfig });
  const { added, removed } = compareBaseline(known, diagnostics);
  const growth = added.length > 0 && !input.allowGrowth;
  const updated = file !== undefined && input.update && !growth;
  if (updated) {
    const next = formatBaseline(baselineOf(diagnostics));
    if (!exists || readFileSync(file, 'utf8') !== next) writeFileSync(file, next);
  }
  const ok = updated || (!added.length && !removed.length);
  if (input.json) {
    console.log(JSON.stringify({ ok, updated, total: diagnostics.length, added, removed }, null, 2));
    return ok ? 0 : 1;
  }
  if (updated) {
    console.log(`Authoring baseline: ${diagnostics.length} known (+${total(added)}, -${total(removed)}).`);
    return 0;
  }
  if (file === undefined) for (const d of diagnostics) console.error(line(d));
  else
    for (const entry of added) {
      const recorded = entry.locations.length - entry.count;
      console.error(
        `New (${entry.count}${recorded ? `; ${recorded} more in the baseline` : ''}): ${entry.path}: ${entry.message}`,
      );
      for (const at of entry.locations) console.error(`  ${at.path}:${at.line}:${at.column}`);
    }
  if (added.length && input.update)
    console.error('Baseline unchanged: --update only shrinks it without --allow-growth.');
  for (const entry of removed) console.error(`Fixed (${entry.count}): ${entry.path}: ${entry.message}`);
  if (removed.length && !added.length) console.error('Shrink the baseline: rerun with --update.');
  if (ok)
    console.log(`Construct authoring: pass${diagnostics.length ? `, ${diagnostics.length} in the baseline` : ''}.`);
  return ok ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (error instanceof UsageError) console.error(`\n${USAGE}`);
  process.exitCode = 2;
}
