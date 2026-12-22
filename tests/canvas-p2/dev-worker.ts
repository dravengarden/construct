// Separate owner process running the actual CLI entry with an explicitly
// injected local X1 double. No production command selects this transport.
import fs from 'node:fs';
import path from 'node:path';
import { agentRequest, runCli } from '../../cli/main';
import type { RouteReceipt } from '../../packages/construct-core/src/registry-contract';
import type { ConditionalRouteClient } from '../../service/canvas-routes';
import { HawkRouteError } from '../../service/hawk-routes';
import { monotonicMs } from '../../shared/canvasCapabilities';

const [root, socket, routeUrl, hostOrigin, signals, formatRoot] = process.argv.slice(2);
if (!root || !socket || !routeUrl || !hostOrigin || !signals || !formatRoot) throw new Error('Missing dev worker args');
// The parent reads immediately on file creation, including during lease renewal.
const write = (name: string, value: unknown) => {
  const file = path.join(signals, name);
  fs.writeFileSync(`${file}.tmp`, typeof value === 'string' ? value : JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
};
write('pid', String(process.pid));
async function call<T>(endpoint: string, value: unknown): Promise<T> {
  const response = await fetch(`${routeUrl}/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  });
  const result = (await response.json()) as { ok: boolean; result: T; error?: string };
  if (result.error?.includes('Injected route timeout')) throw new HawkRouteError('transport');
  if (!response.ok || !result.ok) throw new Error(result.error ?? 'Fake route refused');
  return result.result;
}
const routes: ConditionalRouteClient = {
  create: (claim) => call<RouteReceipt>('create', claim),
  renew: (receipt) => call<RouteReceipt>('renew', receipt),
  async read(origin) {
    return (await call<RouteReceipt | null>('read', origin)) ?? undefined;
  },
  remove: (retire) => call<boolean>('remove', retire),
};
try {
  const code = await runCli(
    ['dev', '--json'],
    {
      cwd: root,
      out: (text) => {
        write('ready', text);
        console.log(text);
      },
    },
    {
      dev: {
        routes,
        origin: (endpoint) => `http://127.0.0.1:${endpoint.port}`,
        hostOrigin,
        formatRoot,
        async agent(request) {
          const result = await agentRequest(socket, request);
          const operation = Reflect.get(request as object, 'op');
          if (operation === 'dev-register' || operation === 'dev-renew') write('lease-private', result);
          if (operation === 'dev-authorize-layout-commit') {
            write('grant-private', result);
            write('grant-clock', String(monotonicMs()));
            if (fs.existsSync(path.join(signals, 'delay-grant')))
              await Bun.sleep(Number(Reflect.get(result as object, 'validForMs')) + 150);
          }
          return result;
        },
        writerHooks: {
          async prepared() {
            if (!fs.existsSync(path.join(signals, 'pause'))) return;
            write('prepared', 'yes');
            const deadline = performance.now() + 15000;
            while (!fs.existsSync(path.join(signals, 'release'))) {
              if (performance.now() > deadline) throw new Error('Test preparation timeout');
              await Bun.sleep(10);
            }
          },
          renamed() {
            write('actual-rename', String(monotonicMs()));
            if (fs.existsSync(path.join(signals, 'rollback'))) throw new Error('Injected post-rename failure');
          },
        },
      },
    },
  );
  process.exitCode = code;
} catch (error) {
  // Bun may omit the message from a stack; the real CLI prints the message.
  console.error(error instanceof Error ? `${error.message}\n${error.stack}` : String(error));
  process.exitCode = 1;
}
