// Pinned serve-only renderer plugin, loaded by the owning Construct CLI.
// The service never imports this module or starts Vite.

import { createHash } from 'node:crypto';
import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
import { INDEX_BYTES, MUTATION_BYTES } from '@construct/core/layout-contract';
import react from '@vitejs/plugin-react';
import { createIdResolver, createServer, type Plugin, type ViteDevServer } from 'vite';
import type { GraphNode, PackageEdge, ScopedGraph } from '../construct-core/src/scoped-graph-types';
import type { DevFrameConfig } from '../construct-react/src/dev-frame';
import { barrelEntry, extend, type Roots, type RuntimeExports, runtimeNames, sideEffectFree } from './barrel-entry';

export interface DevFrameModule {
  config: DevFrameConfig;
  previewPath: string;
  storyPath: string;
  scope: string;
  glob: { canvasPath: string; patterns: string[]; keys: string[] };
}
export interface DevViteOptions {
  root: string;
  formatRoot: string;
  cacheDir: string;
  hostOrigin: string;
  origin?(endpoint: { host: '127.0.0.1'; port: number }): string | Promise<string>;
  identity(): unknown;
  index(): unknown | Promise<unknown>;
  frame(url: URL): Promise<DevFrameModule | undefined>;
  layout(request: Request): Promise<Response>;
  graph(scope: string): ScopedGraph | undefined;
  packages(): PackageEdge[];
  changed(): void;
  avaloniaAsset?(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void>;
  avaloniaFrameHtml?(url: URL): Promise<string | undefined>;
}
const PREFIX = 'virtual:construct-frame/';
const SCOPE = 'constructScope';
function splitScope(id: string) {
  const i = id.indexOf('?');
  if (i < 0) return { file: id, scope: undefined, query: '' };
  const pieces = id.slice(i + 1).split('&');
  const scoped = pieces.find((p) => p.startsWith(`${SCOPE}=`));
  return {
    file: id.slice(0, i),
    scope: scoped ? decodeURIComponent(scoped.slice(SCOPE.length + 1)) : undefined,
    query: pieces.filter((p) => !p.startsWith(`${SCOPE}=`)).join('&'),
  };
}
function scopedId(file: string, scope: string, query = '') {
  return `${file}?${SCOPE}=${encodeURIComponent(scope)}${query ? `&${query}` : ''}`;
}
function assetUri(node: GraphNode) {
  if (node.kind !== 'asset') throw new Error('Unsupported scoped asset edge');
  const extension = path.extname(node.path).slice(1).toLowerCase();
  const mime = (
    {
      svg: 'image/svg+xml',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      avif: 'image/avif',
      ico: 'image/x-icon',
      woff: 'font/woff',
      woff2: 'font/woff2',
      ttf: 'font/ttf',
    } as Record<string, string>
  )[extension];
  if (!mime) throw new Error('Unsupported scoped asset MIME');
  return `data:${mime};base64,${Buffer.from(node.bytes).toString('base64')}`;
}
function scopedText(node: GraphNode, graph: ScopedGraph, seen = new Set<string>()): string {
  if (seen.has(node.path)) throw new Error('Scoped CSS import cycle');
  seen.add(node.path);
  let text = node.text ?? '';
  const edits = node.edges
    .filter((e) => e.target !== null && e.start !== undefined && e.end !== undefined)
    .sort((a, b) => b.start! - a.start!);
  for (const edge of edits) {
    const target = graph.nodes.get(edge.target!)!;
    let replacement: string;
    if (edge.kind === 'css-import') {
      if (target.kind !== 'css') throw new Error('Expected scoped CSS import');
      replacement = scopedText(target, graph, seen);
    } else if (edge.kind === 'css-url') replacement = `url("${assetUri(target)}")`;
    else replacement = JSON.stringify(assetUri(target));
    text = text.slice(0, edge.start!) + replacement + text.slice(edge.end!);
  }
  seen.delete(node.path);
  return text;
}

const CLIENT_CONNECT = 'transport.connect(createHMRHandler(handleMessage));';
const pinned = [
  '@construct/runtime',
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
// Renderer documents outlive the Vite server that first served them.
function rendererState() {
  return {
    entries: new Map<string, { code: string; created: number }>(),
    globs: new Map<string, { code: string; canvasDir: string; patterns: string[] }>(),
  };
}
const isPinned = (specifier: string) => pinned.some((name) => specifier === name || specifier.startsWith(`${name}/`));
const isConstruct = (specifier: string) => specifier.startsWith('@construct/');
async function extendRoots(vite: ViteDevServer, options: DevViteOptions, roots: Roots, exports: RuntimeExports) {
  const resolve = createIdResolver(vite.config, { asSrc: false, scan: true });
  const client = vite.environments.client;
  let changed = false;
  const seen = new Map<string, string | undefined>();
  for (const { importer, module, names } of options.packages()) {
    if (module.includes('?') || isConstruct(module)) continue;
    if (isPinned(module)) {
      changed = extend(roots, module, 'full') || changed;
      continue;
    }
    const key = `${path.dirname(importer)}\0${module}`;
    if (!seen.has(key))
      seen.set(key, (await resolve(client, module, path.join(options.root, importer)))?.split('?')[0]);
    const file = seen.get(key);
    if (!file || !path.isAbsolute(file) || !file.includes('/node_modules/') || !/\.[cm]?js$/.test(file)) continue;
    const root = module.split('/').length === (module.startsWith('@') ? 2 : 1);
    changed = extend(roots, file, root ? runtimeNames(names, exports.get(file)) : 'full') || changed;
  }
  return changed;
}

function acceptsBrotli(header = '') {
  let wildcard = false;
  for (const value of header.toLowerCase().split(',')) {
    const [coding, quality] = value.trim().split(/\s*;\s*q\s*=\s*/);
    const accepted = quality === undefined || Number(quality) > 0;
    if (coding === 'br') return accepted;
    if (coding === '*') wildcard = accepted;
  }
  return wildcard;
}

// Keep Vite's import rewriting but bypass send(), which appends a fallback
// inline map even when the optimizer produced none. Only canonical versioned
// URLs may populate this generation's compression cache.
function serveBundle(vite: ViteDevServer) {
  const client = vite.environments.client;
  const compressed = new Map<string, Buffer>();
  vite.middlewares.use((req, res, next) => {
    const optimizer = client.depsOptimizer;
    const url = req.url ?? '';
    if (!optimizer?.isOptimizedDepUrl(url) || req.method !== 'GET') return next();
    const info = optimizer.metadata.depInfoList.find((dep) => {
      const file = dep.file.startsWith(`${vite.config.root}/`)
        ? dep.file.slice(vite.config.root.length)
        : `/@fs${dep.file}`;
      return url === `${file}?v=${dep.browserHash}`;
    });
    if (!info) return next();
    void client
      .transformRequest(url)
      .then((result) => {
        if (!result) return next();
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        if (!acceptsBrotli(req.headers['accept-encoding'])) return res.end(result.code);
        let bytes = compressed.get(info.file);
        if (!bytes) {
          bytes = brotliCompressSync(result.code, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
          compressed.set(info.file, bytes);
        }
        res.setHeader('Content-Encoding', 'br');
        res.end(bytes);
      })
      .catch(next);
  });
}

function constructPlugin(
  options: DevViteOptions,
  { entries, globs }: ReturnType<typeof rendererState>,
  roots: Roots,
  large: Set<string>,
  exports: RuntimeExports,
  entriesByFile: Map<string, string>,
  current: () => Promise<void>,
): Plugin {
  let server: ViteDevServer | undefined;
  function addEntry(frame: DevFrameModule) {
    const { config, previewPath, storyPath, scope, glob } = frame;
    let globImport = 'undefined';
    if (glob.patterns.length) {
      const fingerprint = createHash('sha256').update(JSON.stringify(glob)).digest('hex');
      const id = path.join(options.root, path.dirname(glob.canvasPath), `.construct-glob-${fingerprint}.ts`);
      const code = `const lazy=Object.assign({},${glob.patterns.map((pattern) => `import.meta.glob(${JSON.stringify(pattern)})`).join(',')});export const keys=Object.keys(lazy).sort();`;
      globs.set(id, { code, canvasDir: path.dirname(glob.canvasPath), patterns: glob.patterns });
      while (globs.size > 256) globs.delete(globs.keys().next().value!);
      globImport = `()=>import(${JSON.stringify(id)})`;
    }
    const code = `import {startDevFrame} from '@construct/react/dev-frame';
startDevFrame(${JSON.stringify({ ...config, variantKeys: glob.keys })},()=>import(${JSON.stringify(scopedId(path.join(options.root, previewPath), scope))}),()=>import(${JSON.stringify(scopedId(path.join(options.root, storyPath), scope))}),${globImport})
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
    async resolveId(source, importer, settings) {
      if (source.startsWith(PREFIX)) return `\0${source}`;
      if (globs.has(source)) return source;
      const request = splitScope(source),
        parent = importer ? splitScope(importer) : undefined;
      if (isPinned(request.file))
        return this.resolve(request.file, path.join(options.formatRoot, 'scripts/dev-vite.ts'), {
          ...settings,
          skipSelf: true,
        });
      const scope = request.scope ?? parent?.scope;
      if (!scope) return;
      const graph = options.graph(scope);
      if (!graph) throw new Error('Retired scoped graph revision');
      if (request.scope) {
        const file = request.file.startsWith('/@fs/') ? request.file.slice(4) : request.file;
        const relative = path.relative(options.root, file);
        if (!graph.nodes.has(relative)) throw new Error('Unverified scoped entry');
        return scopedId(path.join(options.root, relative), scope, request.query);
      }
      const importerPath = parent ? path.relative(options.root, parent.file) : '';
      const node = graph.nodes.get(importerPath);
      const edge = node?.edges.find((e) => e.kind === 'import' && e.module === source);
      if (edge?.target) return scopedId(path.join(options.root, edge.target), scope, edge.query);
      if (edge && edge.target === null) {
        const resolved = await this.resolve(source, parent?.file, { ...settings, skipSelf: true });
        if (resolved && !resolved.external) {
          const local = splitScope(resolved.id).file;
          if (local.startsWith(`${options.root}/`) && !local.includes('/node_modules/'))
            throw new Error('Package edge unexpectedly resolves to unverified local source');
          const optimizer = this.environment.mode === 'dev' ? this.environment.depsOptimizer : undefined;
          const entry = entriesByFile.get(local);
          const bundled = entry ? optimizer?.metadata.optimized[entry] : undefined;
          if (bundled && !source.includes('?')) return optimizer!.getOptimizedDepId(bundled);
        }
        return resolved;
      }
      // JSX and Vite's own generated client imports are not adopter edges.
      if (source === '/@vite/client' || source.startsWith('vite/'))
        return this.resolve(source, parent?.file, { ...settings, skipSelf: true });
      throw new Error(`Unverified effective import: ${source} from ${importerPath}`);
    },
    load(id) {
      if (id.startsWith(`\0${PREFIX}`)) {
        const entry = entries.get(id.slice(PREFIX.length + 1));
        if (!entry) throw new Error('Retired renderer document entry');
        return entry.code;
      }
      const glob = globs.get(id);
      if (glob) return glob.code;
      const parsed = splitScope(id);
      if (!parsed.scope) return;
      const graph = options.graph(parsed.scope);
      const node = graph?.nodes.get(path.relative(options.root, parsed.file));
      if (!graph || !node) throw new Error('Retired or unverified scoped module');
      if (node.kind === 'asset') {
        if (parsed.query.split('&').includes('raw'))
          return `export default ${JSON.stringify(new TextDecoder('utf-8', { fatal: true }).decode(node.bytes))}`;
        return `export default ${JSON.stringify(assetUri(node))}`;
      }
      return scopedText(node, graph);
    },
    transform(code, id) {
      // The pinned client always dials the socket disabled below, and rejects.
      if (!splitScope(id).file.endsWith('/vite/dist/client/client.mjs')) return;
      if (code.split(CLIENT_CONNECT).length !== 2) throw new Error('Unexpected pinned Vite client');
      return { code: code.replace(CLIENT_CONNECT, ''), map: null };
    },
    async configureServer(vite) {
      server = vite;
      await extendRoots(vite, options, roots, exports);
      const config = vite.environments.client.config.optimizeDeps;
      const include = new Set(config.include);
      for (const [file, names] of roots) {
        const entry = names !== 'full' && large.has(file) ? barrelEntry(vite.config.cacheDir, file, names) : file;
        entriesByFile.set(file, entry);
        include.add(entry);
      }
      config.include = [...include];
      serveBundle(vite);
      vite.watcher.add(options.root);
      vite.watcher.on('all', (event, file) => {
        if (file.startsWith(`${options.root}/`) && !file.includes('/node_modules/') && !file.includes('/.git/')) {
          options.changed();
          for (const [id, glob] of globs) {
            const relative = `./${path.relative(path.join(options.root, glob.canvasDir), file)}`;
            if (
              !['add', 'unlink'].includes(event) ||
              !relative.endsWith('.variant.tsx') ||
              !glob.patterns.some((pattern) => path.dirname(pattern) === path.dirname(relative))
            )
              continue;
            const module = vite.environments.client.moduleGraph.getModuleById(id);
            if (module) vite.environments.client.moduleGraph.invalidateModule(module);
          }
        }
      });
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
            json(res, pathname.endsWith('/identity') ? options.identity() : await options.index());
            return;
          }
          if (pathname.startsWith('/__construct/v2/avalonia/')) {
            if (options.avaloniaAsset) {
              await options.avaloniaAsset(req, res, url);
              return;
            }
            json(res, { error: { code: 'not_found' } }, 404);
            return;
          }
          if (pathname.startsWith('/__construct/v2/frame/')) {
            if (req.method !== 'GET' || (req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'iframe')) {
              json(res, { error: { code: 'invalid_frame_destination' } }, 403);
              return;
            }
            if (options.avaloniaFrameHtml) {
              const avaloniaHtml = await options.avaloniaFrameHtml(url);
              if (avaloniaHtml !== undefined) {
                res.writeHead(200, {
                  'content-type': 'text/html; charset=utf-8',
                  'cache-control': 'no-store',
                  'content-security-policy': `frame-ancestors ${options.hostOrigin}; base-uri 'none'; form-action 'none'`,
                  'origin-agent-cluster': '?1',
                  'referrer-policy': 'no-referrer',
                  'x-content-type-options': 'nosniff',
                });
                res.end(avaloniaHtml);
                return;
              }
            }
            const frame = await options.frame(url);
            if (!frame) {
              json(res, { error: { code: 'stale_frame' } }, 409);
              return;
            }
            await current();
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
async function createDevServer(
  options: DevViteOptions,
  hostname: string,
  cacheDir: string,
  state: ReturnType<typeof rendererState>,
  roots: Roots,
  large: Set<string>,
  exports: RuntimeExports,
  current: () => Promise<void>,
) {
  const entriesByFile = new Map<string, string>();
  const measured = new Set<string>();
  const vite = await createServer({
    // Shared packages (`pinned`) come from the installed format workspace. Vite
    // resolves dedupe and prebundle entries from its root, so rooting it in the
    // adopter worktree would demand a second installation there.
    root: options.formatRoot,
    configFile: false,
    appType: 'custom',
    envDir: false,
    publicDir: false,
    cacheDir,
    // Vite's info channel writes to stdout, which the owner CLI reserves for responses.
    logLevel: 'warn',
    plugins: [constructPlugin(options, state, roots, large, exports, entriesByFile, current), react()],
    server: {
      middlewareMode: true,
      host: '127.0.0.1',
      port: 0,
      strictPort: true,
      allowedHosts: [hostname],
      hmr: false,
      // Otherwise middleware mode listens on every interface at a fixed port,
      // even without HMR, and a second dev process cannot bind it.
      ws: false,
      cors: false,
      fs: {
        strict: true,
        allow: [options.root, options.formatRoot],
        deny: [
          '**/.git/**',
          '**/.env*',
          '**/*.{pem,key,crt}',
          '**/bin/**',
          '**/obj/**',
          '**/_framework/**',
          '**/*.canvas.cs',
        ],
      },
    },
    // One prebundle, before any admitted graph runs. Dynamic optimizer
    // generations can otherwise give ReactDOM and an atom hook different
    // React module instances in the same iframe. Packages of the worktree join
    // it: unbundled, one import of a component library is about 1,000 requests
    // per iframe, which exceeds the Host's ready deadline.
    resolve: {
      tsconfigPaths: true,
      dedupe: [
        '@construct/runtime',
        '@construct/core',
        '@construct/react',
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
      rolldownOptions: {
        output: { minify: true },
        plugins: [
          {
            name: 'construct-bundle-size',
            // Vite overrides output.sourcemap with hidden maps before this hook.
            outputOptions(output) {
              return { ...output, sourcemap: false };
            },
            // A second entry can move the root into a shared chunk. Measure
            // its actual output there, even if the entry facade is tiny.
            generateBundle(_, bundle) {
              for (const [file, names] of roots) {
                if (names === 'full' || exports.has(file)) continue;
                const info = this.getModuleInfo(file);
                const runtime =
                  info?.inputFormat === 'es' && info.exports.length && !info.exports.includes('*')
                    ? new Set(info.exports)
                    : 'full';
                exports.set(file, runtime);
                roots.set(file, runtimeNames(names, runtime));
              }
              for (const chunk of Object.values(bundle)) {
                if (chunk.type !== 'chunk' || Buffer.byteLength(chunk.code) <= 1024 * 1024) continue;
                for (const file of chunk.moduleIds) {
                  if (roots.has(file) && roots.get(file) !== 'full' && !large.has(file) && sideEffectFree(file))
                    measured.add(file);
                }
              }
            },
          },
        ],
      },
      entries: [],
      // Construct's own modules are served as source, so a bundled package
      // must import that instance and not carry a second one.
      exclude: pinned.filter(isConstruct),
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
        'zod',
      ],
    },
  });
  // The ready deadline of a frame must not pay for the bundle.
  await Promise.all(vite.environments.client.depsOptimizer?.metadata.depInfoList.map((info) => info.processing) ?? []);
  return { vite, measured };
}

export async function startDevVite(options: DevViteOptions) {
  // Middleware mode keeps process signals and shutdown in the owning CLI,
  // rather than Vite's standalone SIGTERM handler exiting before unregister.
  let server: ViteDevServer | undefined;
  let closing = false;
  const listener = httpServer((req, res) => {
    if (!server) {
      res.statusCode = 503;
      res.end('Renderer starting');
      return;
    }
    server.middlewares(req, res, () => {
      res.statusCode = 404;
      res.end('Not found');
    });
  });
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
    const endpoint = { host: '127.0.0.1' as const, port: address.port };
    const origin = (await options.origin?.(endpoint)) ?? `http://127.0.0.1:${endpoint.port}`;
    const url = new URL(origin);
    if (url.origin !== origin || url.hostname.startsWith('.')) throw new Error('Expected an exact renderer origin');
    // Vite snapshots its allowed hosts when it installs middleware. Resolve
    // the single renderer origin before that, while still bound to loopback.
    const state = rendererState();
    let bundled: Roots = new Map();
    const large = new Set<string>();
    const exports: RuntimeExports = new Map();
    const retired: Promise<void>[] = [];
    let generation = 0;
    let replacing: Promise<void> = Promise.resolve();
    // An edit can import a package that is not in the bundle. Served beside it,
    // that package would bring second instances of what they share, such as a
    // theme context. Replace the whole server before the next document loads.
    const current = () => {
      const next = replacing.then(async () => {
        const roots = new Map(bundled);
        if (closing || (server && !(await extendRoots(server, options, roots, exports)))) return;
        const create = () =>
          createDevServer(
            options,
            url.hostname,
            path.join(options.cacheDir, `vite-${generation++}`),
            state,
            roots,
            large,
            exports,
            current,
          );
        let started = await create();
        while (started.measured.size) {
          for (const file of started.measured) large.add(file);
          await started.vite.close();
          started = await create();
        }
        // Requests in flight still answer from the replaced server.
        if (server) retired.push(server.close().catch(() => undefined));
        server = started.vite;
        bundled = roots;
      });
      replacing = next.catch(() => undefined);
      return next;
    };
    await current();
    return {
      endpoint,
      origin,
      async close() {
        closing = true;
        await replacing;
        await Promise.all(retired);
        try {
          await server?.close();
        } finally {
          await closeListener();
        }
      },
    };
  } catch (error) {
    try {
      await server?.close();
    } finally {
      await closeListener();
    }
    throw error;
  }
}
