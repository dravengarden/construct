#!/usr/bin/env bun
/**
 * construct CLI. Agents drive the tool: write a review file (JSONC),
 * `check` it, `register` it, hand the URL to the reviewer (feedback comes
 * back in the chat), and `unregister` when done. `serve` runs the service. Every command takes `--json` for machine-readable output.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { configuredHawkRouteOptions, HawkRouteClient, HawkRouteReader, hawkDevOrigin } from '../service/hawk-routes';
import type { ServeOptions } from '../service/main';
import type { TelemetrySummary } from '../service/telemetry';
import { canvasRemoveSchema } from '../shared/canvasNavigation';
import {
  type ConfigError,
  formatErrors,
  type ReviewConfig,
  readReviewConfig,
  resolveBoards,
} from '../shared/reviewConfig';
import { fetchSite } from '../shared/site';
import { type BarResult, barCatalog } from '../shared/storyBar';
import { FetchError, fetchStorybookJson } from '../shared/storybookFetch';
import type { Board, ReviewDetail, ReviewSummary } from '../shared/types';
import type { OwnerDevAdapters } from './canvas/dev';

type TelemetryReport = TelemetrySummary & { dir: string };

export const DEFAULT_SOCKET = '/run/construct/agent.sock';
const DEFAULT_ORIGIN = 'https://construct.columbus.stormbird.xyz';
const DEFAULT_LEGACY_ORIGINS = [
  'https://storybook-canvas.columbus.stormbird.xyz',
  'https://storybook-review.columbus.stormbird.xyz',
].join(',');

const USAGE = `construct — review Stories on real device frames.

Review files are JSONC; see \`construct example\`.

Usage:
  construct dev                           start owner-run worktree renderer (X1 route contract)
  construct example                       print an annotated review file
  construct bar-catalog                   print the Story Bar authoring schema
  construct check <file> [--offline]      validate a review file (and its boards/stories
                                          against the site unless --offline)
  construct check <canvas.ts|canvas.cs> [--offline]
                                          static Canvas checks; runtime validity requires renderer receipts
  construct layout <canvas.ts|canvas.cs> [--json]
                                          read Canvas layout and revision
  construct layout <canvas.ts|canvas.cs> --edit --json | --repair --confirm --json
                                          submit an edit/repair to the serving dev
  construct promote <variant> [--canvas ID-or-path]
                                          plan explicit source promotion (JSON)
  construct promote <variant> --apply --plan-digest SHA256
                                          apply an exact reviewed promotion plan
  construct register <file>               register (or re-register) a review file by path
  construct unregister <review-id>        stop showing a review
  construct list [--all]                  registered reviews and their state
  construct canvas remove <id> --dry-run [--json]
  construct canvas remove <id> --confirm --revision <digest> [--json]
  construct list --canvas                 registered Canvas sources
  construct show --canvas <id-or-path>    one registered Canvas
  construct open --canvas <id-or-path> [--frame ID] [--device ID] [--landscape]
                                          fixed-Host Canvas URL and deep link
  construct show <review-id>              one review: state, errors, boards, variants
  construct open <review-id> [--board TITLE|FILE] [--story ID] [--device ID]
                        [--landscape] [--shell browser|pwa|native] [--no-navigate]
                                          print the Host URL and switch an open Host to it
  construct telemetry [--from 24h|7d]    errors, warnings, and performance percentiles the
                                          Host and service recorded (for AI analysis)
  construct serve [--port N] [--listen ADDR] [--host-origin URL] [--state-dir DIR]
                         [--runtime-dir DIR] [--host-dir DIR] [--agent-uids UID,...]
                         [--legacy-origins URL,...]   (redirected to the Host)
                         [--cdp-url URL]   (canvas snapshots; empty disables)

Global: --json for machine-readable output. Agent commands use the agent
socket (${DEFAULT_SOCKET}; override with CONSTRUCT_SOCKET, or the legacy
STORYBOOK_CANVAS_SOCKET fallback).
Exit codes: 0 ok, 1 error, 2 usage or invalid review file.`;

export const EXAMPLE = `// construct review file (JSONC: comments and trailing commas are fine).
// Keep it next to the work it reviews, then:
//   construct check ./construct.jsonc
//   construct register ./construct.jsonc
{
  // Editor completion (optional): the schema ships with the CLI.
  "$schema": "/run/current-system/sw/share/construct/review.schema.json",
  // Permanent id. Lowercase letters, digits, dashes.
  "id": "matrix-prompt-composer",
  "title": "Prompt composer directions",
  // Origin that serves the output of construct-build.
  "site": "https://matrix-boards.columbus.stormbird.xyz",
  "description": "Three directions for how Plan, Draft and Queue relate.",
  // Omit "boards" to show every board (drafts first).
  "boards": [
    {
      "title": "Drafts/Prompt Composer",          // or "file": "src/stories/Drafts/PromptComposer.stories.tsx"
      "question": "How should Plan, Draft and Queue relate?",
      // Devices for variants that do not declare their own (the
      // devices that a Canvas document declares for a story win).
      "devices": ["desktop-1512", "iphone18Pro"],
      // Omit "variants" to show every story of the board in file order.
      "variants": [
        { "story": "drafts-prompt-composer--a-unified", "note": "One frameless editor; tabs above." },
        { "story": "drafts-prompt-composer--b-split", "devices": ["ipadPro13"] },  // override one variant
        "drafts-prompt-composer--c-stacked",
      ],
    },
  ],
}
`;

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
    readonly errors: unknown[] = [],
    readonly serviceError?: { code: string; message: string },
  ) {
    super(message);
  }
}

export function parseArgs(argv: string[]): { positional: string[]; flags: Map<string, string | true> } {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const booleans = new Set([
    'json',
    'all',
    'offline',
    'landscape',
    'no-navigate',
    'help',
    'edit',
    'repair',
    'confirm',
    'apply',
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq > 0 ? a.slice(2, eq) : a.slice(2);
      if (eq > 0) flags.set(name, a.slice(eq + 1));
      else if (!booleans.has(name) && i + 1 < argv.length && !argv[i + 1]!.startsWith('--'))
        flags.set(name, argv[++i]!);
      else flags.set(name, true);
    } else positional.push(a);
  }
  return { positional, flags };
}

function flag(flags: Map<string, string | true>, name: string): string | undefined {
  const v = flags.get(name);
  return typeof v === 'string' ? v : undefined;
}

export function agentRequest(socketPath: string, req: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const sock = new net.Socket();
    let buf = '';
    const canvasCheck = typeof req === 'object' && req !== null && Reflect.get(req, 'op') === 'canvas-check';
    sock.setTimeout(canvasCheck ? 90_000 : 30_000, () => {
      sock.destroy();
      reject(new CliError('agent socket timed out'));
    });
    sock.on('connect', () => sock.write(`${JSON.stringify(req)}\n`));
    sock.on('data', (c) => {
      buf += c.toString('utf8');
    });
    sock.on('error', (e) => reject(new CliError(`cannot reach the construct service at ${socketPath}: ${e.message}`)));
    sock.on('end', () => {
      try {
        const r = JSON.parse(buf) as {
          ok: boolean;
          result?: unknown;
          error?: { code: string; message: string; errors?: unknown[] };
        };
        if (r.ok) resolve(r.result);
        else {
          const code = r.error?.code === 'invalid' ? 2 : 1;
          reject(new CliError(`${r.error?.code}: ${r.error?.message}`, code, r.error?.errors ?? [], r.error));
        }
      } catch {
        reject(new CliError('invalid response from the agent socket'));
      }
    });
    // Install the error handler before a missing local socket can fail.
    sock.connect(socketPath);
  });
}

export interface CheckResult {
  file: string;
  ok: boolean;
  config: ReviewConfig | null;
  errors: ConfigError[];
  boards: Board[];
  buildId?: string;
  warnings: string[];
  /** The origin is a site of `construct-build`. */
  site?: true;
}

/** Validate a review file; unless offline, resolve boards/stories against the Storybook. */
export async function checkFile(file: string, offline: boolean): Promise<CheckResult> {
  const abs = path.resolve(file);
  let text: string;
  try {
    text = fs.readFileSync(abs, 'utf8');
  } catch (e) {
    return {
      file: abs,
      ok: false,
      config: null,
      errors: [{ path: '(file)', message: `cannot read: ${(e as Error).message}` }],
      boards: [],
      warnings: [],
    };
  }
  const parsed = readReviewConfig(text);
  if ('errors' in parsed)
    return { file: abs, ok: false, config: null, errors: parsed.errors, boards: [], warnings: [] };
  const config = parsed.config;
  if (offline)
    return {
      file: abs,
      ok: true,
      config,
      errors: [],
      boards: [],
      warnings: ['boards and stories not checked (--offline)'],
    };
  const warnings: string[] = [];
  try {
    const site = await fetchSite(config.storybook);
    if (site) {
      const { boards, errors } = resolveBoards(config, site.index);
      return { file: abs, ok: errors.length === 0, config, errors, boards, warnings, site: true };
    }
    const [index, manifest] = await Promise.all([
      fetchStorybookJson(config.storybook, '/index.json'),
      fetchStorybookJson(config.storybook, '/sbr-build.json'),
    ]);
    if (index === null) {
      return {
        file: abs,
        ok: false,
        config,
        errors: [
          {
            path: 'storybook',
            message: `${config.storybook}/construct.json not found`,
            hint: 'point "site" at a published output of construct-build',
          },
        ],
        boards: [],
        warnings,
      };
    }
    if (manifest === null) {
      warnings.push(
        'this Storybook has no /sbr-build.json: it was not built with the current @columbus/storybook-addon-apple-device, so Construct runs in plain mode (no device shims, controls, or pins)',
      );
    }
    const { boards, errors } = resolveBoards(config, index);
    const buildId = (manifest as { buildId?: unknown } | null)?.buildId;
    return {
      file: abs,
      ok: errors.length === 0,
      config,
      errors,
      boards,
      warnings,
      ...(typeof buildId === 'string' ? { buildId } : {}),
    };
  } catch (e) {
    const msg = e instanceof FetchError ? e.message : String(e);
    return {
      file: abs,
      ok: false,
      config,
      errors: [
        {
          path: 'storybook',
          message: `unreachable: ${msg}`,
          hint: 'publish the site first, or use --offline to check syntax only',
        },
      ],
      boards: [],
      warnings,
    };
  }
}

function stateLine(r: ReviewSummary): string {
  const badge = {
    ok: 'ok',
    invalid: 'INVALID',
    missing: 'FILE MISSING',
    unreachable: 'UNREACHABLE',
    loading: 'loading',
  }[r.state];
  return `${r.id}  [${badge}]  ${r.title}  · ${r.path}`;
}

function resolveBoardArg(boards: Board[], arg: string): Board | undefined {
  const clean = arg.replace(/^\.\//, '');
  return (
    boards.find((b) => b.key === clean || b.importPath === clean || b.title === arg) ??
    boards.find((b) => path.resolve(arg).endsWith(`/${b.importPath}`))
  );
}

/** Resolve the service flags and environment once, including rename defaults. */
export function parseServeOptions(
  flags: Map<string, string | true>,
  env: NodeJS.ProcessEnv = process.env,
): ServeOptions {
  const hostOrigin = flag(flags, 'host-origin') ?? env.SBR_HOST_ORIGIN ?? DEFAULT_ORIGIN;
  const routeOptions = configuredHawkRouteOptions(env);
  return {
    port: Number(flag(flags, 'port') ?? env.SBR_PORT ?? 47621),
    listen: flag(flags, 'listen') ?? env.SBR_LISTEN ?? '127.0.0.1',
    hostOrigin,
    ...(routeOptions ? { canvasRoutes: new HawkRouteReader(routeOptions) } : {}),
    stateDir: flag(flags, 'state-dir') ?? env.STATE_DIRECTORY ?? '/var/lib/construct',
    runtimeDir: flag(flags, 'runtime-dir') ?? env.RUNTIME_DIRECTORY ?? '/run/construct',
    hostDir: flag(flags, 'host-dir') ?? env.SBR_HOST_DIR ?? null,
    cdpUrl: (flag(flags, 'cdp-url') ?? env.SBR_CDP_URL ?? 'http://127.0.0.1:9222') || null,
    velaBin: flag(flags, 'vela-bin') ?? env.SBR_VELA_BIN ?? null,
    legacyOrigins: (flag(flags, 'legacy-origins') ?? env.SBR_LEGACY_ORIGINS ?? DEFAULT_LEGACY_ORIGINS)
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x !== hostOrigin && /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(x)),
    agentUids: (flag(flags, 'agent-uids') ?? env.SBR_AGENT_UIDS ?? '')
      .split(',')
      .map((x) => Number(x.trim()))
      .filter(isUid),
  };
}

export async function runCli(
  argv: string[],
  io = { out: console.log, cwd: process.cwd() },
  adapters?: { dev?: OwnerDevAdapters },
): Promise<number> {
  const [cmd, ...rest] = argv;
  const { positional, flags } = parseArgs(rest);
  const sockPath = process.env.CONSTRUCT_SOCKET || process.env.STORYBOOK_CANVAS_SOCKET || DEFAULT_SOCKET;
  const asJson = flags.has('json');
  const out = (human: string, data: unknown) => io.out(asJson ? JSON.stringify(data, null, 2) : human);
  switch (cmd) {
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      io.out(USAGE);
      return 0;
    case 'canvas': {
      // parseArgs collapses duplicates. Compare the raw arguments before allowing a destructive operation.
      const [action, id, ...options] = rest;
      const json = options.at(-1) === '--json';
      if (json) options.pop();
      const [mode, flagName, revision] = options;
      const request = canvasRemoveSchema.safeParse({
        op: 'canvas-remove',
        id,
        ...(mode === '--dry-run' && options.length === 1
          ? { dryRun: true }
          : mode === '--confirm' && flagName === '--revision' && options.length === 3
            ? { confirm: true, revision }
            : {}),
      });
      if (action !== 'remove' || !request.success) {
        const message = 'usage: construct canvas remove <id> (--dry-run | --confirm --revision <digest>) [--json]';
        if (!asJson) throw new CliError(message, 2);
        io.out(JSON.stringify({ error: { code: 'invalid', message } }));
        return 2;
      }
      try {
        const result = await agentRequest(sockPath, request.data);
        io.out(JSON.stringify(result, null, json ? undefined : 2));
        return 0;
      } catch (error) {
        if (!json) throw new CliError(error instanceof Error ? error.message : String(error));
        io.out(
          JSON.stringify({
            error:
              error instanceof CliError && error.serviceError
                ? error.serviceError
                : { code: 'unavailable', message: String(error) },
          }),
        );
        return 1;
      }
    }
    case 'example':
      io.out(EXAMPLE);
      return 0;
    case 'dev': {
      const routeOptions = adapters?.dev ? undefined : configuredHawkRouteOptions(process.env);
      if (!adapters?.dev && !routeOptions)
        throw new CliError(
          'GRoutePending: owner-authorized route configuration required; no hostname-only fallback',
          1,
        );
      const { startOwnerDev } = await import('./canvas/dev');
      const abort = new AbortController();
      let dev: Awaited<ReturnType<typeof startOwnerDev>> | undefined;
      const stop = () => {
        abort.abort();
        void dev?.stop().catch(() => undefined);
      };
      // Install signal handlers before startOwnerDev runs any initial Avalonia build.
      process.on('SIGTERM', stop);
      process.on('SIGINT', stop);
      try {
        dev = await startOwnerDev(
          io.cwd,
          adapters?.dev
            ? { ...adapters.dev, signal: adapters.dev.signal ?? abort.signal }
            : {
                routes: new HawkRouteClient(routeOptions!),
                origin: (_endpoint, incarnation) => hawkDevOrigin(process.getuid!(), incarnation),
                agent: (request) => agentRequest(sockPath, request),
                hostOrigin: DEFAULT_ORIGIN,
                signal: abort.signal,
              },
        );
        io.out(
          JSON.stringify({
            status: 'ready',
            origin: dev.origin,
            incarnation: dev.incarnation,
            sessionId: dev.sessionId,
            writeFence: dev.writeFence,
            endpoint: dev.endpoint,
            controlSocket: dev.controlSocket,
          }),
        );
        await dev.done;
      } finally {
        process.off('SIGTERM', stop);
        process.off('SIGINT', stop);
      }
      return 0;
    }
    case 'serve': {
      const { serve } = await import('../service/main');
      serve(parseServeOptions(flags));
      await new Promise(() => undefined);
      return 0;
    }
    case 'bar-catalog':
      io.out(barCatalog());
      return 0;
    case 'check': {
      const file = positional[0];
      if (!file) throw new CliError('usage: construct check <file> [--offline]', 2);
      if (file.endsWith('.canvas.ts') || file.endsWith('.canvas.cs')) {
        const { checkCanvas } = await import('./canvas/commands');
        return checkCanvas(file, flags.has('offline'), asJson, io, (req) => agentRequest(sockPath, req));
      }
      const r = await checkFile(path.resolve(io.cwd, file), flags.has('offline'));
      let barsChecked = false;
      if (r.ok && r.config && r.buildId) {
        try {
          const result = (await agentRequest(sockPath, { op: 'bars', storybook: r.config.storybook })) as {
            checked: boolean;
            buildId?: string;
            bars?: Record<string, BarResult>;
            truncated?: boolean;
          };
          barsChecked = result.checked && result.buildId === r.buildId;
          if (barsChecked) {
            if (result.truncated)
              r.errors.push({ path: 'storybook', message: 'Story Bar build payload exceeds 512 KiB' });
            for (const [story, bar] of Object.entries(result.bars ?? {}))
              if (bar.state === 'invalid') for (const message of bar.warnings) r.errors.push({ path: story, message });
            r.ok = r.errors.length === 0;
          }
        } catch {
          // The file/index check still succeeded when extraction is unavailable.
        }
      }
      if (!barsChecked && !r.site) r.warnings.push('bars not checked');
      if (asJson) io.out(JSON.stringify({ ...r, barsChecked }, null, 2));
      else if (r.ok) {
        io.out(`ok: ${r.file} — review "${r.config?.id}"${r.boards.length ? `, ${r.boards.length} board(s)` : ''}`);
        for (const b of r.boards)
          io.out(`  ${b.draft ? '◆' : '·'} ${b.title}: ${b.stories.map((s) => s.id).join(', ')}`);
        for (const w of r.warnings) io.out(`warning: ${w}`);
      } else {
        io.out(`invalid: ${r.file}\n${formatErrors(r.errors, r.file)}`);
        for (const w of r.warnings) io.out(`warning: ${w}`);
      }
      return r.ok ? 0 : 2;
    }
    case 'layout': {
      const file = positional[0];
      if (!file) throw new CliError('usage: construct layout <canvas.ts> [--json]', 2);
      const { layoutCanvas } = await import('./canvas/commands');
      return layoutCanvas(file, flags, asJson, io);
    }
    case 'promote': {
      const selector = positional[0];
      if (!selector || positional.length !== 1)
        throw new CliError(
          'usage: construct promote <variant> [--canvas <canvas>] [--apply --plan-digest <digest>]',
          2,
        );
      const { promoteCanvas } = await import('./canvas/promotion');
      return promoteCanvas(selector, flags, io, (request) => agentRequest(sockPath, request));
    }
    case 'register': {
      const file = positional[0];
      if (!file) throw new CliError('usage: construct register <file>', 2);
      const abs = path.resolve(io.cwd, file);
      let real = abs;
      try {
        real = fs.realpathSync(abs);
      } catch {
        throw new CliError(`no such file: ${abs}`, 2);
      }
      const d = (await agentRequest(sockPath, { op: 'register', path: real })) as ReviewDetail;
      if (asJson) io.out(JSON.stringify(d, null, 2));
      else {
        io.out(`registered ${d.id} (${d.state}) from ${d.path}`);
        if (d.state !== 'ok')
          io.out(`${d.message ?? ''}${d.errors.length ? `\n${formatErrors(d.errors, d.path)}` : ''}`);
        io.out(`next: construct open ${d.id}`);
      }
      return d.state === 'invalid' ? 2 : 0;
    }
    case 'unregister': {
      const id = positional[0];
      if (!id) throw new CliError('usage: construct unregister <review-id>', 2);
      const r = await agentRequest(sockPath, { op: 'unregister', id });
      out(`unregistered ${id}`, r);
      return 0;
    }
    case 'list': {
      if (flags.has('canvas')) {
        const list = (await agentRequest(sockPath, { op: 'canvas-list' })) as {
          id: string;
          title: string;
          status: string;
          path: string;
        }[];
        out(
          list.map((c) => `${c.id} [${c.status}] ${c.title} · ${c.path}`).join('\n') || 'No Canvases registered.',
          list,
        );
        return 0;
      }
      const list = (await agentRequest(sockPath, { op: 'list', all: flags.has('all') })) as ReviewSummary[];
      out(
        list.length
          ? list.map(stateLine).join('\n')
          : 'No reviews registered. Write one (construct example) and register it.',
        list,
      );
      return 0;
    }
    case 'show': {
      if (flags.has('canvas')) {
        const selector = flag(flags, 'canvas') ?? positional[0];
        if (!selector) throw new CliError('usage: construct show --canvas <id-or-path>', 2);
        const { lookupCanvasId } = await import('./canvas/commands');
        let id: string;
        try {
          id = lookupCanvasId(selector, io.cwd);
        } catch (error) {
          throw new CliError(String(error), 2);
        }
        const detail = await agentRequest(sockPath, { op: 'canvas-show', id });
        out(JSON.stringify(detail, null, 2), detail);
        return 0;
      }
      const id = positional[0];
      if (!id) throw new CliError('usage: construct show <review-id>', 2);
      const d = (await agentRequest(sockPath, { op: 'show', id })) as ReviewDetail;
      const lines = [
        stateLine(d),
        `site: ${d.storybook ?? '—'}  build: ${d.buildId?.slice(0, 12) ?? '—'}${d.site ? '' : `  Storybook, bridge: ${d.bridge ? 'yes' : 'no (plain mode)'}`}`,
      ];
      if (d.message) lines.push(d.message);
      if (d.errors.length) lines.push(formatErrors(d.errors, d.path));
      for (const b of d.boards) {
        lines.push(`${b.draft ? '◆' : '·'} ${b.title}  [${b.importPath}]${b.question ? `\n    ? ${b.question}` : ''}`);
        for (const s of b.stories) lines.push(`    ${s.id}  ${s.name}${s.note ? ` — ${s.note}` : ''}`);
      }
      out(lines.join('\n'), d);
      return 0;
    }
    case 'open': {
      if (flags.has('canvas')) {
        const selector = flag(flags, 'canvas') ?? positional[0];
        if (!selector) throw new CliError('usage: construct open --canvas <id-or-path>', 2);
        const { lookupCanvasId } = await import('./canvas/commands');
        let id: string;
        try {
          id = lookupCanvasId(selector, io.cwd);
        } catch (error) {
          throw new CliError(String(error), 2);
        }
        const req: Record<string, unknown> = { op: 'canvas-open', id, navigate: !flags.has('no-navigate') };
        if (flag(flags, 'frame')) req.frame = flag(flags, 'frame');
        if (flag(flags, 'device')) req.device = flag(flags, 'device');
        if (flag(flags, 'shell')) req.shell = flag(flags, 'shell');
        if (flags.has('landscape')) req.o = 'l';
        const opened = (await agentRequest(sockPath, req)) as { url: string; deepLink: string; state: string };
        out(`${opened.url}\n${opened.deepLink}`, opened);
        return 0;
      }
      const id = positional[0];
      if (!id) throw new CliError('usage: construct open <review-id> [--board …] [--story …] [--device …]', 2);
      const req: Record<string, unknown> = { op: 'open', id, navigate: !flags.has('no-navigate') };
      const boardArg = flag(flags, 'board');
      if (boardArg) {
        const d = (await agentRequest(sockPath, { op: 'show', id })) as ReviewDetail;
        const b = resolveBoardArg(d.boards, boardArg);
        if (!b)
          throw new CliError(
            `board "${boardArg}" is not in review ${id}; boards: ${d.boards.map((x) => x.title).join(', ')}`,
            2,
          );
        req.board = b.key;
      }
      if (flag(flags, 'story')) req.story = flag(flags, 'story');
      if (flag(flags, 'device')) req.device = flag(flags, 'device');
      if (flags.has('landscape')) req.orientation = 'landscape';
      if (flag(flags, 'shell')) req.shell = flag(flags, 'shell');
      const r = (await agentRequest(sockPath, req)) as {
        url: string;
        deepLink: string;
        state: string;
        bridge: boolean;
      };
      const human = [r.url, r.deepLink];
      if (r.state !== 'ok') human.push(`note: the review is ${r.state}; run \`construct show ${id}\``);
      if (!r.bridge)
        human.push('note: no review bridge in this Storybook (plain mode); rebuild it with the current addon');
      out(human.join('\n'), r);
      return 0;
    }
    case 'telemetry': {
      const from = flag(flags, 'from') ?? '24h';
      const m = /^(\d+)([hd])$/.exec(from);
      if (!m) throw new CliError('usage: construct telemetry [--from 24h|7d] [--json]', 2);
      const hours = Number(m[1]) * (m[2] === 'd' ? 24 : 1);
      const t = (await agentRequest(sockPath, { op: 'telemetry', hours })) as TelemetryReport;
      if (asJson) {
        io.out(JSON.stringify(t, null, 2));
        return 0;
      }
      const lines = [`Telemetry ${t.from} → ${t.to}: ${t.records} records${t.partial ? ' (partial)' : ''} in ${t.dir}`];
      const group = (title: string, gs: TelemetryReport['errors']) => {
        lines.push('', `${title} (${gs.length} groups)`);
        for (const g of gs.slice(0, 20))
          lines.push(`  ${String(g.count).padStart(5)}  ${g.event}  ${g.msg}  (last ${g.last})`);
      };
      group('Errors', t.errors);
      group('Warnings', t.warnings);
      lines.push('', 'Performance (ms)', '      n     p50     p95     max  event [kind]');
      for (const p of t.perf)
        lines.push(
          `  ${String(p.n).padStart(5)} ${String(p.p50).padStart(7)} ${String(p.p95).padStart(7)} ${String(p.max).padStart(7)}  ${p.event}${p.key ? ` [${p.key}]` : ''}`,
        );
      lines.push('', `Raw records: vela query --dir ${t.dir} --from ${from} --json`);
      io.out(lines.join('\n'));
      return 0;
    }
    default:
      throw new CliError(`unknown command ${cmd}\n\n${USAGE}`, 2);
  }
}

function isUid(n: number): boolean {
  return Number.isInteger(n) && n >= 0;
}

if (import.meta.main) {
  const json = process.argv.includes('--json');
  runCli(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (e) => {
      if (json) {
        console.log(
          JSON.stringify({
            error: e instanceof Error ? e.message : String(e),
            errors: e instanceof CliError ? e.errors : [],
          }),
        );
      } else {
        console.error(e instanceof Error ? e.message : String(e));
        if (e instanceof CliError && e.errors.length) {
          console.error(
            e.errors.every((x) => typeof x === 'object' && x !== null && 'path' in x)
              ? formatErrors(e.errors as ConfigError[])
              : e.errors.join(', '),
          );
        }
      }
      process.exit(e instanceof CliError ? e.exitCode : 1);
    },
  );
}
