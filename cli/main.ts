#!/usr/bin/env bun
/**
 * storybook-review CLI: `serve` (the service) and agent commands that talk to
 * the agent Unix socket: `open`, `boards`, `feedback`, `resolve`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { feedbackMarkdown } from '../shared/feedback';
import {
  type Board,
  type FeedbackView,
  hostUrl,
  type Publication,
  type PublicationDetail,
  type Shell,
} from '../shared/types';

export const DEFAULT_SOCKET = '/run/storybook-review/agent.sock';
const DEFAULT_ORIGIN = 'https://sb-review.columbus.stormbird.xyz';

const USAGE = `Usage:
  storybook-review open [--pub LABEL] [--board FILE|KEY] [--variant STORY] [--device D] [--json]
  storybook-review boards [--pub LABEL] [--json]
  storybook-review feedback [--pub LABEL | --worktree PATH] [--board FILE|KEY] [--all] [--json]
  storybook-review resolve <comment-id> --note TEXT
  storybook-review serve [--port N] [--listen ADDR] [--host-origin URL] [--state-dir DIR]
                         [--runtime-dir DIR] [--routes-dir DIR] [--host-dir DIR]
                         [--agent-uids UID,...]

Agent commands use the agent socket (${DEFAULT_SOCKET}; override with
STORYBOOK_REVIEW_SOCKET). Without --pub, the publication is inferred from the
current worktree only when exactly one active publication matches.`;

export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
  }
}

export function parseArgs(argv: string[]): { positional: string[]; flags: Map<string, string | true> } {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) flags.set(a.slice(2, eq), a.slice(eq + 1));
      else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) flags.set(a.slice(2), argv[++i]!);
      else flags.set(a.slice(2), true);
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
    const sock = net.connect(socketPath);
    let buf = '';
    sock.setTimeout(15_000, () => {
      sock.destroy();
      reject(new CliError('agent socket timed out'));
    });
    sock.on('connect', () => sock.write(`${JSON.stringify(req)}\n`));
    sock.on('data', (c) => (buf += c.toString('utf8')));
    sock.on('error', (e) => reject(new CliError(`cannot reach ${socketPath}: ${e.message}`)));
    sock.on('end', () => {
      try {
        const r = JSON.parse(buf) as { ok: boolean; result?: unknown; error?: { code: string; message: string } };
        if (r.ok) resolve(r.result);
        else reject(new CliError(`${r.error?.code}: ${r.error?.message}`));
      } catch {
        reject(new CliError('invalid response from agent socket'));
      }
    });
  });
}

function gitRoot(cwd: string): string | null {
  try {
    return fs.realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim());
  } catch {
    return null;
  }
}

/** Candidates for the current worktree, keyed like the publisher (realpath of git root or cwd). */
export function matchPublications(pubs: Publication[], cwd: string, root: string | null): Publication[] {
  let real = cwd;
  try {
    real = fs.realpathSync(cwd);
  } catch {
    /* keep */
  }
  return pubs.filter((p) => p.worktreeKey === root || p.worktreeKey === real);
}

export function resolveBoard(boards: Board[], arg: string, cwd: string): Board | null {
  const byKey = boards.find((b) => b.key === arg || b.importPath === arg);
  if (byKey) return byKey;
  const abs = path.resolve(cwd, arg);
  return boards.find((b) => abs.endsWith(`/${b.importPath}`)) ?? null;
}

function guessProject(root: string | null): string {
  const m = root ? /\/worktrees\/([^/]+)\//.exec(`${root}/`) : null;
  return m?.[1] ?? '<project>';
}

async function pickPublication(
  sockPath: string,
  flags: Map<string, string | true>,
  cwd: string,
): Promise<PublicationDetail> {
  const label = flag(flags, 'pub');
  if (label) return (await agentRequest(sockPath, { op: 'publication', label })) as PublicationDetail;
  const pubs = (await agentRequest(sockPath, { op: 'publications' })) as Publication[];
  const root = gitRoot(cwd);
  const matches = matchPublications(pubs, cwd, root);
  if (matches.length === 1) {
    return (await agentRequest(sockPath, { op: 'publication', label: matches[0]!.label })) as PublicationDetail;
  }
  if (matches.length === 0) {
    const where = root ?? cwd;
    throw new CliError(
      `No active publication for ${where}.\nPublish one first:\n  storybook-preview publish --project ${guessProject(root)} --cwd ${where}`,
      2,
    );
  }
  const lines = matches.map((p) => `  ${p.label}  ${p.project} · ${p.branch} · built ${p.builtAt}`);
  throw new CliError(`Several publications match this worktree; pass --pub:\n${lines.join('\n')}`, 2);
}

function deepLink(url: string): string {
  const u = new URL(url);
  return `storybook-review://open${u.search}`;
}

export async function runCli(argv: string[], io = { out: console.log, cwd: process.cwd() }): Promise<number> {
  const [cmd, ...rest] = argv;
  const { positional, flags } = parseArgs(rest);
  const sockPath = process.env.STORYBOOK_REVIEW_SOCKET || DEFAULT_SOCKET;
  const asJson = flags.has('json');
  switch (cmd) {
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      io.out(USAGE);
      return 0;
    case 'serve': {
      const { serve } = await import('../service/main');
      const env = process.env;
      serve({
        port: Number(flag(flags, 'port') ?? env.SBR_PORT ?? 47621),
        listen: flag(flags, 'listen') ?? env.SBR_LISTEN ?? '127.0.0.1',
        hostOrigin: flag(flags, 'host-origin') ?? env.SBR_HOST_ORIGIN ?? DEFAULT_ORIGIN,
        stateDir: flag(flags, 'state-dir') ?? env.STATE_DIRECTORY ?? '/var/lib/storybook-review',
        runtimeDir: flag(flags, 'runtime-dir') ?? env.RUNTIME_DIRECTORY ?? '/run/storybook-review',
        routesDir: flag(flags, 'routes-dir') ?? env.SBR_ROUTES_DIR ?? '/var/lib/hawk-routes',
        hostDir: flag(flags, 'host-dir') ?? env.SBR_HOST_DIR ?? null,
        agentUids: (flag(flags, 'agent-uids') ?? env.SBR_AGENT_UIDS ?? '')
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((n) => Number.isInteger(n) && n >= 0),
      });
      await new Promise(() => undefined);
      return 0;
    }
    case 'open': {
      const pub = await pickPublication(sockPath, flags, io.cwd);
      const info = (await agentRequest(sockPath, { op: 'info' })) as { hostOrigin: string };
      const boardArg = flag(flags, 'board');
      const board = boardArg ? resolveBoard(pub.boards, boardArg, io.cwd) : null;
      if (boardArg && !board) throw new CliError(`board ${boardArg} not found in ${pub.label}`, 2);
      const variant = flag(flags, 'variant');
      if (variant && board && !board.stories.some((s) => s.id === variant)) {
        throw new CliError(`variant ${variant} is not a story of ${board.key}`, 2);
      }
      const url = hostUrl(info.hostOrigin, {
        pub: pub.label,
        board: board?.key,
        story: variant ?? board?.stories[0]?.id,
        device: flag(flags, 'device'),
        shell: flag(flags, 'shell') as Shell | undefined,
      });
      if (asJson) io.out(JSON.stringify({ url, deepLink: deepLink(url), publication: pub.label, bridge: pub.bridge }));
      else {
        io.out(url);
        io.out(deepLink(url));
        if (!pub.bridge)
          io.out('note: this publication has no review bridge (plain mode); republish with the current addon.');
      }
      return 0;
    }
    case 'boards': {
      const pub = await pickPublication(sockPath, flags, io.cwd);
      if (asJson) {
        io.out(JSON.stringify(pub.boards, null, 2));
        return 0;
      }
      io.out(`${pub.label} · ${pub.project} · ${pub.branch} @ ${pub.head.slice(0, 10)}${pub.dirty ? ' (dirty)' : ''}`);
      for (const b of pub.boards) {
        io.out(`${b.draft ? '◆' : '·'} ${b.title}  [${b.key}]`);
        for (const s of b.stories) io.out(`    ${s.id}  ${s.name}`);
      }
      return 0;
    }
    case 'feedback': {
      let req: Record<string, unknown>;
      const worktree = flag(flags, 'worktree');
      if (worktree) req = { op: 'feedback', worktree: fs.realpathSync(worktree) };
      else if (flag(flags, 'pub')) req = { op: 'feedback', label: flag(flags, 'pub') };
      else {
        const pubs = (await agentRequest(sockPath, { op: 'publications' })) as Publication[];
        const root = gitRoot(io.cwd);
        const matches = matchPublications(pubs, io.cwd, root);
        if (matches.length === 1) req = { op: 'feedback', label: matches[0]!.label };
        else if (matches.length === 0) req = { op: 'feedback', worktree: root ?? fs.realpathSync(io.cwd) };
        else
          throw new CliError(
            `Several publications match this worktree; pass --pub:\n${matches.map((m) => `  ${m.label}`).join('\n')}`,
            2,
          );
      }
      req.all = flags.has('all');
      const res = (await agentRequest(sockPath, req)) as { view: FeedbackView; boards: Board[] };
      const boardArg = flag(flags, 'board');
      let boardKey: string | undefined;
      if (boardArg) {
        boardKey = resolveBoard(res.boards, boardArg, io.cwd)?.key ?? boardArg;
        res.view.comments = res.view.comments.filter((c) => c.boardKey === boardKey);
        res.view.verdicts = res.view.verdicts.filter((v) => v.boardKey === boardKey);
      }
      if (asJson) io.out(JSON.stringify(res.view, null, 2));
      else if (!res.view.comments.length && !res.view.verdicts.length) io.out('No feedback yet.');
      else io.out(feedbackMarkdown(res.view, res.boards, { boardKey }));
      return 0;
    }
    case 'resolve': {
      const id = positional[0];
      const note = flag(flags, 'note');
      if (!id || !note) throw new CliError('usage: storybook-review resolve <comment-id> --note TEXT', 2);
      const c = (await agentRequest(sockPath, { op: 'resolve', id, note })) as { id: string; statusActor: string };
      io.out(asJson ? JSON.stringify(c) : `resolved ${c.id} as ${c.statusActor}`);
      return 0;
    }
    default:
      throw new CliError(`unknown command ${cmd}\n\n${USAGE}`, 2);
  }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(e instanceof CliError ? e.exitCode : 1);
    },
  );
}
