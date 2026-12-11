// Pinned serve-only renderer plugin, loaded by the owning Construct CLI.
// The service never imports this module or starts Vite.
import { createHash } from 'node:crypto';
import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { INDEX_BYTES, MUTATION_BYTES } from '@construct/core/layout-contract';
import react from '@vitejs/plugin-react';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import type { DevFrameConfig } from '../construct-react/src/dev-frame';

export interface DevFrameModule {
  config: DevFrameConfig;
  previewPath: string;
  storyPath: string;
}
export interface DevViteOptions {
  root: string;
  formatRoot: string;
  cacheDir: string;
  hostOrigin: string;
  identity(): unknown;
  index(): unknown;
  frame(url: URL): Promise<DevFrameModule | undefined>;
  layout(request: Request): Promise<Response>;
}
const PREFIX = 'virtual:construct-frame/';
const pinned = [
  '@construct/core',
  '@construct/react',
  '@construct/device-catalogue',
  'react',
  'react-dom',
  'effect',
  '@effect/atom-react',
  '@storybook/react',
  '@storybook/react-vite',
  'storybook',
  '@sinonjs/fake-timers',
  'zod',
];
function json(res: ServerResponse, value: unknown, status = 200, max = INDEX_BYTES) {
  const data = JSON.stringify(value);
  if (Buffer.byteLength(data) > max) {
    res.statusCode = 413;
    res.end('Response exceeds bound');
    return;
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(data);
}
async function body(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > MUTATION_BYTES) throw new Error('Layout request exceeds 64 KiB');
    chunks.push(bytes);
  }
  return Buffer.concat(chunks);
}
async function layoutRequest(req: IncomingMessage, res: ServerResponse, options: DevViteOptions, url: URL) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers))
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  const method = req.method ?? 'GET';
  let bytes: Buffer | undefined;
  if (method === 'POST') {
    if (Number(req.headers['content-length'] ?? 0) > MUTATION_BYTES) {
      json(res, { error: { code: 'too_large' } }, 413);
      return;
    }
    try {
      bytes = await body(req);
    } catch {
      json(res, { error: { code: 'too_large' } }, 413);
      return;
    }
  }
  const response = await options.layout(
    new Request(url, { method, headers, ...(bytes ? { body: new Uint8Array(bytes) } : {}) }),
  );
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}
function constructPlugin(options: DevViteOptions): Plugin {
  const entries = new Map<string, { code: string; created: number }>();
  let server: ViteDevServer | undefined;
  function addEntry(frame: DevFrameModule) {
    const { config, previewPath, storyPath } = frame;
    const code = `import {startDevFrame} from '@construct/react/dev-frame';
startDevFrame(${JSON.stringify(config)},()=>import(${JSON.stringify(path.join(options.root, previewPath))}),()=>import(${JSON.stringify(path.join(options.root, storyPath))}))
.catch(error=>{document.getElementById('root').textContent=String(error);});`;
    const key = createHash('sha256').update(code).digest('hex');
    entries.delete(key);
    entries.set(key, { code, created: Date.now() });
    for (const [id, value] of entries) {
      if (entries.size <= 256 && Date.now() - value.created < 120000) break;
      entries.delete(id);
      const module = server?.environments.client.moduleGraph.getModuleById(`\0${PREFIX}${id}`);
      if (module) server?.environments.client.moduleGraph.invalidateModule(module);
    }
    return `/@id/__x00__${PREFIX}${key}`;
  }
  return {
    name: 'construct-p2-renderer',
    apply: 'serve',
    enforce: 'pre',
    async resolveId(source) {
      if (source.startsWith(PREFIX)) return `\0${source}`;
      if (pinned.some((name) => source === name || source.startsWith(`${name}/`)))
        return this.resolve(source, path.join(options.formatRoot, 'scripts/dev-vite.ts'), { skipSelf: true });
    },
    load(id) {
      if (id.startsWith(`\0${PREFIX}`)) {
        const entry = entries.get(id.slice(PREFIX.length + 1));
        if (!entry) throw new Error('Retired renderer document entry');
        return entry.code;
      }
    },
    configureServer(vite) {
      server = vite;
      vite.middlewares.use((req, res, next) => {
        void (async () => {
          const url = new URL(req.url ?? '/', 'http://127.0.0.1');
          const pathname = url.pathname;
          if (pathname === '/__construct/v2/layout') {
            await layoutRequest(req, res, options, url);
            return;
          }
          if (pathname === '/__construct/v2/identity' || pathname === '/__construct/v2/index') {
            if (req.method !== 'GET' || url.search) {
              json(res, { error: { code: 'invalid' } }, 400);
              return;
            }
            json(res, pathname.endsWith('/identity') ? options.identity() : options.index());
            return;
          }
          if (pathname.startsWith('/__construct/v2/frame/')) {
            if (req.method !== 'GET' || (req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'iframe')) {
              json(res, { error: { code: 'invalid_frame_destination' } }, 403);
              return;
            }
            const frame = await options.frame(url);
            if (!frame) {
              json(res, { error: { code: 'stale_frame' } }, 409);
              return;
            }
            const entry = addEntry(frame);
            res.writeHead(200, {
              'content-type': 'text/html; charset=utf-8',
              'cache-control': 'no-store',
              'content-security-policy': `frame-ancestors ${options.hostOrigin}; base-uri 'none'; form-action 'none'`,
              'referrer-policy': 'no-referrer',
              'x-content-type-options': 'nosniff',
            });
            res.end(
              `<!doctype html><html><head><meta charset="utf-8"><title>Construct Frame</title><style>html,body,#root{margin:0;min-height:100%;}</style></head><body><div id="root"></div><script type="module" src="${entry}"></script></body></html>`,
            );
            return;
          }
          if (
            pathname.startsWith('/__construct/') ||
            req.headers['sec-fetch-dest'] === 'document' ||
            (req.method !== 'GET' && req.method !== 'HEAD')
          ) {
            json(res, { error: { code: 'not_found' } }, 404);
            return;
          }
          next();
        })().catch((error) => {
          if (!res.headersSent) json(res, { error: { code: 'invalid', message: String(error).slice(0, 512) } }, 422);
          else res.end();
        });
      });
    },
  };
}
export async function startDevVite(options: DevViteOptions) {
  const server = await createServer({
    root: options.root,
    configFile: false,
    appType: 'custom',
    envFile: false,
    publicDir: false,
    cacheDir: options.cacheDir,
    plugins: [constructPlugin(options), react()],
    server: {
      middlewareMode: true,
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
      hmr: false,
      cors: false,
      fs: {
        strict: true,
        allow: [options.root, options.formatRoot],
        deny: ['**/.git/**', '**/.env*', '**/*.{pem,key,crt}'],
      },
    },
    // One prebundle, before any admitted graph runs. Dynamic optimizer
    // generations can otherwise give ReactDOM and an atom hook different
    // React module instances in the same iframe.
    resolve: {
      tsconfigPaths: true,
      dedupe: [
        'react',
        'react-dom',
        'effect',
        '@effect/atom-react',
        'storybook',
        '@storybook/react',
        '@storybook/react-vite',
      ],
    },
    optimizeDeps: {
      noDiscovery: true,
      entries: [],
      include: [
        'react',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-dom',
        'react-dom/client',
        'effect',
        'effect/reactivity',
        '@effect/atom-react',
        '@sinonjs/fake-timers',
        '@storybook/react',
        '@storybook/react-vite',
        'storybook/preview-api',
        'storybook/internal/core-events',
      ],
    },
  });
  // Middleware mode keeps process signals and shutdown in the owning CLI,
  // rather than Vite's standalone SIGTERM handler exiting before unregister.
  const listener = httpServer((req, res) =>
    server.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end('Not found');
    }),
  );
  const closeListener = async () => {
    listener.closeAllConnections();
    if (listener.listening) await new Promise<void>((resolve) => listener.close(() => resolve()));
  };
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', () => {
        listener.off('error', reject);
        resolve();
      });
    });
    const address = listener.address() as AddressInfo | undefined;
    if (address?.address !== '127.0.0.1') throw new Error('Expected loopback Vite listener');
    return {
      endpoint: { host: '127.0.0.1' as const, port: address.port },
      allowOrigin(origin: string) {
        const hosts = server.config.server.allowedHosts;
        const hostname = new URL(origin).hostname;
        if (Array.isArray(hosts) && !hosts.includes(hostname)) hosts.push(hostname);
      },
      async close() {
        try {
          await server.close();
        } finally {
          await closeListener();
        }
      },
    };
  } catch (error) {
    await server.close();
    await closeListener();
    throw error;
  }
}
