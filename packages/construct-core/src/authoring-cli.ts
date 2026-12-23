#!/usr/bin/env node
// Authoring gate for adopters. It reads source files only: no Construct
// service, renderer, network access or evaluation of the checked project.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { type AuthoringDiagnostic, inspectAuthoring } from './authoring';
import { baselineOf, compareBaseline, formatBaseline, parseBaseline } from './authoring-baseline';
import { compareUnlayered, formatUnlayered, parseUnlayered } from './authoring-unlayered';

const USAGE = `Usage: construct-authoring --root <dir> --tsconfig <file> [--exclude <path>]...
                           [--unlayered <file>] [--baseline <file>]
                           [--update [--allow-growth]] [--json]

Checks Construct's authoring layers over every source file below --root.

  --root <dir>        source root to check
  --tsconfig <file>   TypeScript config that defines the project's path aliases
  --exclude <path>    file or directory below --root that is not checked, such as
                      generated or vendored code; repeatable, always reported,
                      and an error when it matches no source file
  --unlayered <file>  committed JSON of components without a layer suffix, each
                      with a reason: unrecorded ones fail, and entries whose
                      file is gone or has a layer fail until removed
  --baseline <file>   committed JSON of known diagnostics: new ones fail, and
                      removed ones fail until the file is shrunk
  --update            shrink the --baseline and --unlayered files; never adds
  --allow-growth      with --update, also create the baseline or add diagnostics;
                      an unlayered component is only ever added by hand
  --json              print one JSON result instead of text

Exit codes: 0 pass, 1 diagnostics or a stale record, 2 usage or input error.`;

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
        exclude: { type: 'string', multiple: true, default: [] },
        unlayered: { type: 'string' },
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
  if (values.update && !values.baseline && !values.unlayered)
    throw new UsageError('--update requires --baseline or --unlayered');
  if (values['allow-growth'] && !(values.update && values.baseline))
    throw new UsageError('--allow-growth requires --update and --baseline');
  if (!statSync(values.root, { throwIfNoEntry: false })?.isDirectory())
    throw new UsageError(`Not a directory: ${values.root}`);
  if (!statSync(values.tsconfig, { throwIfNoEntry: false })?.isFile())
    throw new UsageError(`Not a file: ${values.tsconfig}`);
  const root = resolve(values.root);
  for (const path of values.exclude) {
    const below = relative(root, resolve(root, path));
    if (!below || below.startsWith('..') || isAbsolute(below))
      throw new UsageError(`--exclude must name a path below --root: ${path}`);
  }
  return {
    root,
    tsconfig: resolve(values.tsconfig),
    exclude: values.exclude,
    unlayered: values.unlayered,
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
  const { baseline: file, unlayered: recordFile } = input;
  const exists = file !== undefined && existsSync(file);
  if (file !== undefined && !exists && !input.allowGrowth)
    throw new UsageError(`Baseline not found: ${file} (create it with --update --allow-growth)`);
  if (recordFile !== undefined && !existsSync(recordFile))
    throw new UsageError(
      `Unlayered components file not found: ${recordFile} (start with {"version": 1, "components": []})`,
    );
  const known = parseBaseline(
    file !== undefined && exists ? readFileSync(file, 'utf8') : formatBaseline(baselineOf([])),
  );
  const recorded = recordFile === undefined ? undefined : parseUnlayered(readFileSync(recordFile, 'utf8'));
  const report = inspectAuthoring({ root: input.root, tsconfig: input.tsconfig, exclude: input.exclude });
  const { diagnostics, excluded, computedServiceKeys } = report;
  for (const { path, files } of excluded) if (!files) throw new UsageError(`--exclude matches no source file: ${path}`);

  const { added, removed } = compareBaseline(known, diagnostics);
  const growth = added.length > 0 && !input.allowGrowth;
  const updated = file !== undefined && input.update && !growth;
  if (updated) {
    const next = formatBaseline(baselineOf(diagnostics));
    if (!exists || readFileSync(file, 'utf8') !== next) writeFileSync(file, next);
  }
  const components = recorded && compareUnlayered(recorded, report.unlayered);
  const shrunk = !!components && input.update && components.stale.length > 0;
  if (shrunk) writeFileSync(recordFile!, formatUnlayered({ version: 1, components: components.kept }));
  const stale = shrunk ? [] : (components?.stale ?? []);
  const unrecorded = components?.unrecorded ?? [];

  const ok = (updated || (!added.length && !removed.length)) && !unrecorded.length && !stale.length;
  if (input.json) {
    const unlayered = components
      ? { recorded: components.kept, unrecorded, stale }
      : { recorded: [], unrecorded: report.unlayered, stale: [] };
    console.log(
      JSON.stringify(
        { ok, updated, total: diagnostics.length, added, removed, excluded, unlayered, computedServiceKeys },
        null,
        2,
      ),
    );
    return ok ? 0 : 1;
  }
  for (const { path, line } of computedServiceKeys)
    console.log(`Service key is computed, not compared with others: ${path}:${line}`);
  for (const { path, files } of excluded) console.log(`Not checked (--exclude): ${path}, ${files} source file(s).`);
  if (updated) {
    console.log(`Authoring baseline: ${diagnostics.length} known (+${total(added)}, -${total(removed)}).`);
  } else {
    if (file === undefined)
      for (const d of diagnostics) {
        console.error(line(d));
        if (d.hint) console.error(`  ${d.hint}`);
      }
    else
      for (const entry of added) {
        const before = entry.locations.length - entry.count;
        console.error(
          `New (${entry.count}${before ? `; ${before} more in the baseline` : ''}): ${entry.path}: ${entry.message}`,
        );
        for (const at of entry.locations) console.error(`  ${at.path}:${at.line}:${at.column}`);
        const hint = entry.locations[0]?.hint;
        if (hint) console.error(`  ${hint}`);
      }
    if (added.length && input.update)
      console.error('Baseline unchanged: --update only shrinks it without --allow-growth.');
    for (const entry of removed) console.error(`Fixed (${entry.count}): ${entry.path}: ${entry.message}`);
    if (removed.length && !added.length) console.error('Shrink the baseline: rerun with --update.');
  }
  for (const path of unrecorded) console.error(`Component without a layer suffix: ${path}`);
  if (unrecorded.length)
    console.error(
      `  Name its layer (*.view.tsx, *.frame.tsx, *.connector.tsx), or record it with a reason in ${recordFile}:\n` +
        '  a composition root that fills Connector slots, or an engine host that owns an imperative element.',
    );
  for (const entry of stale) console.error(`Recorded, but no longer an unlayered component: ${entry.path}`);
  if (stale.length) console.error('Remove the entry, or rerun with --update.');
  if (shrunk) console.log(`Unlayered components: ${components.kept.length} recorded (-${components.stale.length}).`);
  if (!components && report.unlayered.length)
    console.log(
      `${report.unlayered.length} component(s) without a layer suffix are not checked; list them with --json, record them with --unlayered.`,
    );
  if (ok && !updated)
    console.log(
      `Construct authoring: pass${diagnostics.length ? `, ${diagnostics.length} in the baseline` : ''}${components?.kept.length ? `, ${components.kept.length} recorded without a layer` : ''}.`,
    );
  return ok ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (error instanceof UsageError) console.error(`\n${USAGE}`);
  process.exitCode = 2;
}
