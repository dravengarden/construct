#!/usr/bin/env node
// Story render gate for adopters: a built Storybook and a Chromium executable
// are the only inputs. No Construct service and no browser download.
import { accessSync, constants, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { BrowserError } from './browser';
import { checkStories, StoryCheckInputError, type StoryResult } from './story-check';

const USAGE = `Usage: construct-stories --storybook <dir> --chromium <file> [--story <id>]...
                         [--jobs <n>] [--timeout <s>] [--settle <s>] [--total-timeout <s>]
                         [--chromium-arg <arg>]... [--json]

Renders every story of a built Storybook and fails on a render error, an
uncaught error, a console error, a failed play function, a missing Service, or
a story that shows nothing without the tag 'renders-nothing'. An endless CSS
animation is accepted and listed; a finite one is waited for.

  --storybook <dir>    output directory of "storybook build"
  --chromium <file>    Chromium or Chrome executable
  --story <id>         check only this story; repeatable
  --jobs <n>           stories rendered at the same time (default: half the CPUs, 1 to 8)
  --timeout <s>        limit for one story (default 30)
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
        jobs: { type: 'string' },
        timeout: { type: 'string' },
        settle: { type: 'string' },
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
function report({ id, title, name, status, problems }: StoryResult) {
  if (status === 'pass') return;
  console.error(`${status === 'fail' ? 'FAIL' : 'NOT RUN'} ${id} (${title} / ${name})`);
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
    const result = await checkStories({
      storybook,
      chromium,
      chromiumArgs: values['chromium-arg'],
      ...(values.story ? { stories: values.story } : {}),
      jobs: number('jobs', values.jobs, Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2))), true),
      storyTimeoutMs: number('timeout', values.timeout, 30) * 1000,
      settleMs: number('settle', values.settle, 2) * 1000,
      totalTimeoutMs: number('total-timeout', values['total-timeout'], 600) * 1000,
      signal: abort.signal,
      ...(values.json ? {} : { onResult: report }),
    });
    if (values.json) {
      console.log(JSON.stringify(result, null, 2));
      return result.ok ? 0 : 1;
    }
    const count = (status: StoryResult['status']) => result.results.filter((r) => r.status === status).length;
    const pending = result.results.filter((r) => r.status === 'pass' && r.pending.length);
    for (const { id, pending: work } of pending) console.log(`Still pending when judged: ${id}: ${work.join(', ')}`);
    for (const { id, status, endless } of result.results)
      if (status === 'pass' && endless.length)
        console.log(`Endless animation, not waited for: ${id}: ${endless.join(', ')}`);
    const scope = result.results.length < result.total ? ` (selected from ${result.total})` : '';
    const notRun = count('not-run');
    console.log(
      `Construct stories: ${result.ok ? 'pass' : 'FAIL'}, ${count('pass')} of ${result.results.length} stories${scope} passed` +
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
