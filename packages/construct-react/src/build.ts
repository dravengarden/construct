// Builds or serves the Stories of a repository as a site, with the adopter's
// own Vite. Every Story is a page of its own: iframe.html?id=<story id>.
import { createHash } from 'node:crypto';
import {
  cpSync,
  createReadStream,
  existsSync,
  globSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { indexSiteStories, SourceSyntaxError } from '@construct/core/indexer';
import { SITE_MANIFEST, SITE_VERSION, type Site, type SiteStory } from '@construct/core/site';
import { declaredWindows, StoryCheckInputError } from '@construct/core/story-devices';
import { build, createServer, type InlineConfig, type Plugin } from 'vite';

export class BuildInputError extends Error {}
export interface BuildOptions {
  readonly root: string;
  // Directories with *.stories.tsx files and Canvas documents.
  readonly stories: readonly string[];
  readonly out: string;
  // Files that the Stories fetch, copied below `at`.
  readonly public?: readonly { readonly from: string; readonly at: string }[];
}
export interface ServeOptions extends Omit<BuildOptions, 'out'> {
  readonly port: number;
}
const FRAME = 'iframe.html';
const ENTRY = 'virtual:construct-site';
const NOTHING = 'construct:nothing';
const html = (title: string, body: string) =>
  `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<title>${title}</title>\n<link rel="icon" href="data:,">\n${body}\n</html>\n`;
const framePage = (entry: string) =>
  html(
    'Construct',
    `<style>html,body{margin:0;height:100%}#root{min-height:100%}</style>\n</head>\n<body>\n<div id="root"></div>\n<script type="module" src="${entry}"></script>\n</body>`,
  );
// Files that --public names; Vite serves the sources itself.
const MIME: Readonly<Record<string, string>> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const posix = (path: string) => path.split(sep).join('/');

function findPreview(root: string) {
  const found = ['tsx', 'ts', 'jsx', 'js'].map((end) => join(root, `.construct/preview.${end}`)).find(existsSync);
  if (!found) throw new BuildInputError(`No .construct/preview.tsx or .construct/preview.ts below ${root}`);
  return found;
}
export function siteStories(root: string, directories: readonly string[]): SiteStory[] {
  const files = new Set<string>();
  for (const directory of directories) {
    const base = resolve(root, directory);
    if (!statSync(base, { throwIfNoEntry: false })?.isDirectory())
      throw new BuildInputError(`Not a directory: ${directory}`);
    for (const file of globSync('**/*.stories.{ts,tsx,js,jsx}', {
      cwd: base,
      exclude: (name) => name === 'node_modules',
    }))
      files.add(posix(relative(root, join(base, file))));
  }
  const stories = [...files].sort().flatMap((file) => {
    try {
      return indexSiteStories(file, readFileSync(join(root, file), 'utf8')).map((story) => ({
        ...story,
        file,
        devices: [] as string[],
      }));
    } catch (error) {
      throw error instanceof SourceSyntaxError ? new BuildInputError(error.message) : error;
    }
  });
  if (!stories.length) throw new BuildInputError(`No stories below ${directories.join(', ')}`);
  const seen = new Map<string, SiteStory>();
  for (const story of stories) {
    const other = seen.get(story.id);
    if (other) throw new BuildInputError(`${story.file} and ${other.file} both declare the Story ${story.id}`);
    seen.set(story.id, story);
  }
  const canvases = directories.filter(
    (directory) =>
      globSync('**/*.canvas.ts', { cwd: resolve(root, directory), exclude: (name) => name === 'node_modules' }).length,
  );
  if (canvases.length)
    try {
      for (const [id, windows] of declaredWindows(stories, canvases, root))
        seen.get(id)!.devices = [...new Set(windows.flatMap(({ device }) => device ?? []))];
    } catch (error) {
      throw error instanceof StoryCheckInputError ? new BuildInputError(error.message) : error;
    }
  return stories;
}

function sitePlugin(root: string, preview: string, stories: () => readonly SiteStory[]): Plugin {
  const page = join(root, FRAME);
  return {
    name: 'construct-site',
    enforce: 'pre',
    resolveId(source) {
      if (source === ENTRY) return `\0${ENTRY}`;
      if (source === FRAME || source === page) return page;
      // The fake clock looks for Node's util, and does without it in a page.
      return source === 'util' ? `\0${NOTHING}` : undefined;
    },
    load(id) {
      if (id === `\0${NOTHING}`) return 'export default {}';
      if (id === page) return framePage(ENTRY);
      if (id !== `\0${ENTRY}`) return undefined;
      const entries = stories().map(
        ({ id: story, file, exported }) =>
          `${JSON.stringify(story)}:[${JSON.stringify(exported)},()=>import(${JSON.stringify(join(root, file))})]`,
      );
      return `import {startSiteFrame} from '@construct/react/site-frame';
void startSiteFrame({preview:()=>import(${JSON.stringify(preview)}),stories:{${entries.join(',')}}});`;
    },
  };
}
function digest(directory: string) {
  const hash = createHash('sha256');
  for (const file of readdirSync(directory, { recursive: true, encoding: 'utf8' }).sort()) {
    const path = join(directory, file);
    if (statSync(path).isFile())
      hash
        .update(`${posix(file)}\0`)
        .update(readFileSync(path))
        .update('\0');
  }
  return hash.digest('hex');
}

function siteConfig(root: string, preview: string, stories: () => readonly SiteStory[]): InlineConfig {
  const config = ['ts', 'mts', 'js', 'mjs'].map((end) => join(root, `.construct/vite.config.${end}`)).find(existsSync);
  return {
    root,
    // Only a configuration that is meant for the site; the application's own
    // often writes a manifest, a service worker or a splash screen.
    configFile: config ?? false,
    publicDir: false,
    logLevel: 'warn',
    plugins: [sitePlugin(root, preview, stories)],
    oxc: { jsx: { runtime: 'automatic' } },
    resolve: {
      tsconfigPaths: true,
      dedupe: ['react', 'react-dom', 'effect', '@effect/atom-react', '@construct/runtime', '@construct/core'],
    },
  };
}
function listPage(stories: readonly SiteStory[]) {
  const links = stories.map(
    ({ id, title, name }) =>
      `<li><a href="./${FRAME}?id=${encodeURIComponent(id)}">${escapeHtml(`${title} / ${name}`)}</a></li>`,
  );
  return html('Stories', `</head>\n<body>\n<ul>\n${links.join('\n')}\n</ul>\n</body>`);
}

export async function buildSite(options: BuildOptions): Promise<Site> {
  const root = resolve(options.root);
  const out = resolve(root, options.out);
  // The output directory is emptied, so it must not hold any source.
  if (root === out || root.startsWith(out + sep)) throw new BuildInputError(`--out contains the project: ${out}`);
  const preview = findPreview(root);
  const stories = siteStories(root, options.stories);
  if (stories.some(({ file }) => resolve(root, file).startsWith(out + sep)))
    throw new BuildInputError(`--out contains stories: ${out}`);
  const copies = (options.public ?? []).map(({ from, at }) => {
    const source = resolve(root, from);
    const target = resolve(out, `./${at}`);
    if (!existsSync(source)) throw new BuildInputError(`--public does not exist: ${from}`);
    if (target !== out && !target.startsWith(out + sep)) throw new BuildInputError(`--public leaves the site: ${at}`);
    return { source, target };
  });
  await build({
    ...siteConfig(root, preview, () => stories),
    base: './',
    build: {
      outDir: out,
      emptyOutDir: true,
      // A page loads its Story, not a library of them; the size of a shared
      // chunk is not an application's budget.
      chunkSizeWarningLimit: 4096,
      rollupOptions: {
        input: FRAME,
        // 'use client' of a library says nothing about a page without a server.
        onwarn: (warning, warn) => {
          if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
        },
      },
    },
  });
  for (const { source, target } of copies) cpSync(source, target, { recursive: true });
  writeFileSync(join(out, 'index.html'), listPage(stories));
  const site: Site = { version: SITE_VERSION, buildId: digest(out), stories };
  writeFileSync(join(out, SITE_MANIFEST), `${JSON.stringify(site, null, 1)}\n`);
  return site;
}

/** The same site from its sources on loopback; a change reloads the page. */
export async function serveSite(options: ServeOptions): Promise<{ url: string; close(): Promise<void> }> {
  const root = resolve(options.root);
  const preview = findPreview(root);
  // Read again for every document, so that a new Story needs no restart.
  const stories = () => siteStories(root, options.stories);
  const initial = stories();
  const copies = (options.public ?? []).map(({ from, at }) => ({
    source: resolve(root, from),
    at: posix(join('/', at)).replace(/\/$/, ''),
  }));
  const server = await createServer({
    ...siteConfig(root, preview, stories),
    appType: 'custom',
    server: { host: '127.0.0.1', port: options.port, strictPort: options.port !== 0 },
    optimizeDeps: { entries: [preview, ...initial.map(({ file }) => join(root, file))] },
  });
  server.middlewares.use((request, response, next) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    const document = async () => {
      if (path === '/') return listPage(stories());
      if (path !== `/${FRAME}`) return undefined;
      const entry = server.moduleGraph.getModuleById(`\0${ENTRY}`);
      if (entry) server.moduleGraph.invalidateModule(entry);
      return server.transformIndexHtml(request.url ?? path, framePage(`/@id/__x00__${ENTRY}`));
    };
    document().then((text) => {
      if (text !== undefined) return void response.setHeader('Content-Type', 'text/html').end(text);
      for (const { source, at } of copies) {
        if (path !== at && !path.startsWith(`${at}/`)) continue;
        const file = join(source, path.slice(at.length));
        if ((file !== source && !file.startsWith(source + sep)) || !statSync(file, { throwIfNoEntry: false })?.isFile())
          continue;
        response.setHeader('Content-Type', MIME[extname(file)] ?? 'application/octet-stream');
        return void createReadStream(file).pipe(response);
      }
      next();
    }, next);
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('The server has no TCP address');
  return { url: `http://127.0.0.1:${address.port}/`, close: () => server.close() };
}
