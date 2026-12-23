#!/usr/bin/env node
// Story render gate for adopters: a built Storybook and a Chromium executable
// are the only inputs. No Construct service and no browser download.
import { accessSync, constants, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { BrowserError } from './browser';
import { checkStories, StoryCheckInputError, type StoryResult, windowName } from './story-check';

const USAGE = `Usage: construct-stories --storybook <dir> --chromium <file> [--story <id>]...
                         [--canvas <path>]... [--pictures <dir>] [--jobs <n>] [--timeout <s>] [--settle <s>] [--total-timeout <s>]
                         [--idle-timeout <s>]
                         [--chromium-arg <arg>]... [--json]

Renders every story of a built Storybook and fails on a render error, an
uncaught error, a console error, a failed play function, a missing Service, or
a story that shows nothing without the tag 'renders-nothing'. An endless CSS
animation is accepted and listed; a finite one is waited for.

  --storybook <dir>    output directory of "storybook build"
  --chromium <file>    Chromium or Chrome executable
  --story <id>         check only this story; repeatable
  --canvas <path>      Canvas document (*.canvas.ts), or a directory to search for
                       them; repeatable. A story is rendered on every device that
                       its Canvas Frames declare, instead of the default window of
                       1280x800, and must pass on each. Run it in the directory
                       where the Storybook was built. The orientation, shell,
                       theme, textScale and reducedMotion of a Frame are applied
  --pictures <dir>     write one PNG per rendering into this directory, which is
                       created if needed: <story>@<device>[@<setting>]....png
  --jobs <n>           stories rendered at the same time (default: half the CPUs, 1 to 8)
  --timeout <s>        limit for one story on one device (default 30)
  --idle-timeout <s>   real time that a page may take to become idle (default 6), for a
                       story that starts many pages; must be less than --timeout
  --settle <s>         wait for pending work after a story finished (default 2)
  --total-timeout <s>  limit for the whole run (default 600)
  --chromium-arg <arg> extra browser argument, e.g. --chromium-arg=--no-sandbox in a
                       container that does not support the browser sandbox; repeatable
  --json               print one JSON result instead of text

Exit codes: 0 pass, 1 failing or unchecked stories, 2 usage, input or browser error.`;

class UsageError extends Error {}
function number(name: string, text: string | undefined, fallback: number, integer = false): number {
  if (text === undefined) return fallback;
  const value = Number(text);
  if (!(value > 0 && value <= 86_400) || (integer && !Number.isInteger(value)))
    throw new UsageError(`--${name} requires a positive ${integer ? 'integer' : 'number'}: ${text}`);
  return value;
}
function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      strict: true,
      allowPositionals: false,
      options: {
        storybook: { type: 'string' },
        chromium: { type: 'string' },
        story: { type: 'string', multiple: true },
        canvas: { type: 'string', multiple: true },
        pictures: { type: 'string' },
        jobs: { type: 'string' },
        timeout: { type: 'string' },
        settle: { type: 'string' },
        'idle-timeout': { type: 'string' },
        'total-timeout': { type: 'string' },
        'chromium-arg': { type: 'string', multiple: true, default: [] },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}
const where = (result: StoryResult) => (result.device ? `${result.id} on ${windowName(result)}` : result.id);
function report(result: StoryResult) {
  const { title, name, status, problems } = result;
  if (status === 'pass') return;
  console.error(`${status === 'fail' ? 'FAIL' : 'NOT RUN'} ${where(result)} (${title} / ${name})`);
  for (const { kind, message } of problems) console.error(`  ${kind}: ${message}`);
}

async function main(args: string[]): Promise<number> {
  const values = parse(args);
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const { storybook, chromium } = values;
  if (!storybook || !chromium) throw new UsageError('--storybook and --chromium are required');
  if (!statSync(storybook, { throwIfNoEntry: false })?.isDirectory())
    throw new UsageError(`Not a directory: ${storybook}`);
  try {
    if (!statSync(chromium).isFile()) throw new Error('not a file');
    accessSync(chromium, constants.X_OK);
  } catch {
    throw new UsageError(`Not an executable file: ${chromium}`);
  }
  if (values.pictures === '') throw new UsageError('--pictures requires a directory');
  const storyTimeout = number('timeout', values.timeout, 30);
  const idleText = values['idle-timeout'];
  const idleTimeout = idleText === undefined ? undefined : number('idle-timeout', idleText, 0);
  // Otherwise the story's own limit hides what the page was waiting for.
  if (idleTimeout !== undefined && idleTimeout >= storyTimeout)
    throw new UsageError(`--idle-timeout must be less than --timeout (${storyTimeout}): ${idleText}`);
  const abort = new AbortController();
  let interrupted: NodeJS.Signals | undefined;
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
  const interrupt = (signal: NodeJS.Signals) => {
    interrupted = signal;
    abort.abort(new Error(`Interrupted by ${signal}`));
  };
  for (const signal of signals) process.on(signal, interrupt);
  const started = performance.now();
  try {
    const windows = values.canvas
      ? await (await import('./story-devices')).declaredWindows(storybook, values.canvas)
      : undefined;
    const result = await checkStories({
      storybook,
      chromium,
      ...(windows ? { windows } : {}),
      ...(values.pictures ? { pictures: values.pictures } : {}),
      chromiumArgs: values['chromium-arg'],
      ...(values.story ? { stories: values.story } : {}),
      jobs: number('jobs', values.jobs, Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2))), true),
      storyTimeoutMs: storyTimeout * 1000,
      ...(idleTimeout === undefined ? {} : { idleTimeoutMs: idleTimeout * 1000 }),
      settleMs: number('settle', values.settle, 2) * 1000,
      totalTimeoutMs: number('total-timeout', values['total-timeout'], 600) * 1000,
      signal: abort.signal,
      ...(values.json ? {} : { onResult: report }),
    });
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
      return result.ok ? 0 : 1;
    }
    const { results } = result;
    const passed = results.filter((r) => r.status === 'pass');
    for (const r of passed)
      if (r.pending.length) console.log(`Still pending when judged: ${where(r)}: ${r.pending.join(', ')}`);
    for (const r of passed)
      if (r.endless.length) console.log(`Endless animation, not waited for: ${where(r)}: ${r.endless.join(', ')}`);
    const shown = new Set(passed.filter((r) => !r.showsNothing).map((r) => r.id));
    for (const r of passed)
      if (r.showsNothing && shown.has(r.id)) console.log(`Shows nothing here, but on another device: ${where(r)}`);
    // A story passes on all of its devices or not at all.
    const ids = new Set(results.map((r) => r.id));
    const failed = new Set(results.filter((r) => r.status !== 'pass').map((r) => r.id));
    if (windows) {
      const devices = new Map<string, number>();
      for (const result of results) {
        const name = windowName(result);
        devices.set(name, (devices.get(name) ?? 0) + 1);
      }
      console.log(`Rendered on: ${[...devices].map(([name, times]) => `${name} (${times})`).join(', ')}`);
    }
    if (values.pictures) {
      const written = results.filter((r) => r.picture);
      for (const r of written)
        if (!r.picture!.stable) console.log(`Picture still changing when it was taken: ${r.picture!.file}`);
      console.log(`Pictures: ${written.length} of ${results.length} written to ${values.pictures}`);
    }
    const scope = ids.size < result.total ? ` (selected from ${result.total})` : '';
    const notRun = new Set(results.filter((r) => r.status === 'not-run').map((r) => r.id)).size;
    console.log(
      `Construct stories: ${result.ok ? 'pass' : 'FAIL'}, ${ids.size - failed.size} of ${ids.size} stories${scope} passed` +
        `${notRun ? `, ${notRun} not run` : ''}, ${((performance.now() - started) / 1000).toFixed(1)} s.`,
    );
    return result.ok ? 0 : 1;
  } catch (error) {
    if (interrupted) {
      console.error((error as Error).message);
      return interrupted === 'SIGINT' ? 130 : interrupted === 'SIGTERM' ? 143 : 129;
    }
    throw error;
  } finally {
    for (const signal of signals) process.off(signal, interrupt);
  }
}

main(process.argv.slice(2)).then(
  (status) => {
    process.exitCode = status;
  },
  (error: unknown) => {
    const expected =
      error instanceof UsageError || error instanceof StoryCheckInputError || error instanceof BrowserError;
    console.error(expected ? error.message : error);
    if (error instanceof UsageError) console.error(`\n${USAGE}`);
    process.exitCode = 2;
  },
);
