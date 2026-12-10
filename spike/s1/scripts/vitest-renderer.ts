import { createServer, type Plugin } from 'vite';

// Browser mode instruments dynamic imports for its test runtime. A real frame
// document must not inherit that test runtime or evaluate adopter code in
// the test page. Route the same origin /s1/ to an independent Vite pipeline.
export function serveRenderer(): Plugin {
  return {
    name: 'construct-s1-vitest-renderer',
    async configureServer(server) {
      const renderer = await createServer({
        root: server.config.root,
        configFile: `${server.config.root}/vite.config.ts`,
        base: '/s1/',
        cacheDir: 'node_modules/.vite-s1-renderer',
        server: { middlewareMode: true, hmr: false },
        appType: 'mpa',
      });
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/s1/')) return renderer.middlewares(req, res, next);
        next();
      });
      server.httpServer?.once('close', () => {
        void renderer.close();
      });
    },
  };
}
