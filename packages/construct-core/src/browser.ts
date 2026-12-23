// A minimal Chrome DevTools Protocol client over --remote-debugging-pipe.
// Commands use inherited file descriptors, so nothing is parsed from the
// browser's output, no port is opened, and the browser exits by itself when
// this process dies. Every call has a deadline and fails when the browser goes.
import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';

export class BrowserError extends Error {}
export class CallTimeout extends Error {}

export type ProtocolEvent = { readonly method: string; readonly params: Record<string, unknown> };
interface Pending {
  readonly resolve: (value: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
}
const STDERR_TAIL = 4096;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// The browser binds <TMPDIR>/org.chromium.Chromium.XXXXXX/SingletonSocket, and
// a Unix socket path has a small fixed limit.
const SOCKET_SUFFIX = '/org.chromium.Chromium.XXXXXX/SingletonSocket'.length;
const SOCKET_LIMIT = process.platform === 'darwin' ? 103 : 107;

// One directory holds everything the browser writes, its profile and its
// temporary files, so cleanup never has to guess what else belongs to it.
async function ownedRoot(): Promise<string> {
  const prefix = join(tmpdir(), 'cs-');
  if (process.platform !== 'win32' && Buffer.byteLength(prefix) + 6 + SOCKET_SUFFIX > SOCKET_LIMIT)
    throw new BrowserError(
      `the temporary directory path is too long for the browser's socket; set TMPDIR to a shorter one: ${tmpdir()}`,
    );
  return mkdtemp(prefix);
}

const launchArgs = [
  '--headless',
  '--remote-debugging-pipe',
  '--no-startup-window',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-background-networking',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-breakpad',
  '--disable-component-update',
  '--disable-default-apps',
  '--disable-dev-shm-usage',
  '--disable-extensions',
  '--disable-gpu',
  '--disable-renderer-backgrounding',
  '--disable-sync',
  '--mute-audio',
  '--password-store=basic',
  '--use-mock-keychain',
];

export interface LaunchOptions {
  readonly args?: readonly string[];
  // For a launch handshake and for each later call.
  readonly callTimeoutMs?: number;
}

export class Browser {
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, (event: ProtocolEvent) => void>();
  private next = 1;
  private chunks: Buffer[] = [];
  private stderr = '';
  private gone: BrowserError | undefined;
  private closing: Promise<void> | undefined;
  private readonly exited: Promise<void>;
  private readonly input: Writable;
  private readonly output: Readable;

  private constructor(
    private readonly child: ChildProcess,
    private readonly root: string,
    private readonly callTimeoutMs: number,
  ) {
    this.input = child.stdio[3] as Writable;
    this.output = child.stdio[4] as Readable;
    // 'close' waits for every holder of stderr, including grandchildren; only
    // 'exit' (or a failed spawn) says that the browser itself is gone.
    this.exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => {
        this.fail(`the browser exited (${signal ?? `status ${code}`})`);
        resolve();
      });
      child.once('error', (error) => {
        this.fail(`the browser did not start: ${error.message}`);
        resolve();
      });
    });
    // Diagnostic text only. The browser may close stderr at any time.
    child.stderr?.on('data', (data: Buffer) => {
      this.stderr = (this.stderr + data.toString('utf8')).slice(-STDERR_TAIL);
    });
    child.stderr?.on('error', () => {});
    this.input.on('error', (error) => this.fail(`the DevTools pipe failed: ${error.message}`));
    this.output.on('error', (error) => this.fail(`the DevTools pipe failed: ${error.message}`));
    this.output.on('end', () => {
      // Usually the first sign of an exit, whose status says more.
      setTimeout(() => this.fail('the browser closed the DevTools pipe'), 500).unref();
    });
    this.output.on('data', (data: Buffer) => this.receive(data));
  }

  static async launch(executable: string, options: LaunchOptions = {}): Promise<Browser> {
    const root = await ownedRoot();
    let browser: Browser;
    try {
      const profile = join(root, 'profile');
      await mkdir(profile);
      const child = spawn(executable, [...launchArgs, `--user-data-dir=${profile}`, ...(options.args ?? [])], {
        stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
        env: { ...process.env, TMPDIR: root },
        // Its own process group, so that close() reaches every helper process.
        detached: process.platform !== 'win32',
      });
      browser = new Browser(child, root, options.callTimeoutMs ?? 15_000);
    } catch (error) {
      await rm(root, { recursive: true, force: true });
      throw new BrowserError(`the browser did not start: ${error instanceof Error ? error.message : String(error)}`);
    }
    try {
      await browser.send('Browser.getVersion');
      return browser;
    } catch (error) {
      await browser.close();
      const reason = error instanceof Error ? error.message : String(error);
      const output = browser.stderr.trim();
      throw new BrowserError(`Cannot drive ${executable}: ${reason}${output ? `\n${output}` : ''}`);
    }
  }

  get failure(): BrowserError | undefined {
    return this.gone;
  }

  private fail(reason: string) {
    if (this.gone) return;
    this.gone = new BrowserError(reason);
    for (const call of this.pending.values()) call.reject(this.gone);
    this.pending.clear();
  }

  private receive(data: Buffer) {
    let rest = data;
    for (let end = rest.indexOf(0); end !== -1; end = rest.indexOf(0)) {
      const text = Buffer.concat([...this.chunks, rest.subarray(0, end)]).toString('utf8');
      this.chunks = [];
      rest = rest.subarray(end + 1);
      this.dispatch(text);
    }
    if (rest.length) this.chunks.push(rest);
  }

  private dispatch(text: string) {
    let message: {
      id?: number;
      sessionId?: string;
      method?: string;
      params?: Record<string, unknown>;
      result?: Record<string, unknown>;
      error?: { message?: string };
    };
    try {
      message = JSON.parse(text);
    } catch {
      this.fail('the browser sent an invalid DevTools message');
      return;
    }
    if (message.id !== undefined) {
      const call = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message ?? 'DevTools call failed'));
      else call?.resolve(message.result ?? {});
    } else if (message.method && message.sessionId) {
      this.listeners.get(message.sessionId)?.({ method: message.method, params: message.params ?? {} });
    }
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
    options: { sessionId?: string; timeoutMs?: number } = {},
  ): Promise<Record<string, unknown>> {
    if (this.gone) return Promise.reject(this.gone);
    const id = this.next++;
    const timeoutMs = Math.ceil(Math.max(1, Math.min(options.timeoutMs ?? this.callTimeoutMs, this.callTimeoutMs)));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CallTimeout(`no answer to ${method} within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      const message = { id, method, params, ...(options.sessionId ? { sessionId: options.sessionId } : {}) };
      this.input.write(`${JSON.stringify(message)}\0`);
    });
  }

  listen(sessionId: string, listener: (event: ProtocolEvent) => void): () => void {
    this.listeners.set(sessionId, listener);
    return () => this.listeners.delete(sessionId);
  }

  private kill() {
    const { pid } = this.child;
    if (pid === undefined) return;
    try {
      // The whole group, also after a normal exit: helpers may outlive it.
      if (process.platform === 'win32') this.child.kill('SIGKILL');
      else process.kill(-pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }

  // Bounded and idempotent. Resolves with no process and no files left.
  close(): Promise<void> {
    this.closing ??= (async () => {
      if (!this.gone) {
        await this.send('Browser.close', {}, { timeoutMs: 2000 }).catch(() => {});
        await Promise.race([this.exited, delay(3000)]);
      }
      this.kill();
      await Promise.race([this.exited, delay(3000)]);
      this.fail('the browser is closed');
      // Anything that still holds the pipes must not keep this process alive.
      for (const stream of [this.input, this.output, this.child.stderr]) stream?.destroy();
      this.child.unref();
      // Only the directory this client created. rm does not follow links, so
      // whatever the browser linked to from here stays.
      await rm(this.root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    })();
    return this.closing;
  }
}
