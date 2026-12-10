import { createServer, type Plugin } from 'vite';

// The test runner's document never evaluates the adopter/Frame graph.
export function serveRenderer(): Plugin {
  return {
    name: 'construct-format-renderer',
    async configureServer(server) {
      const renderer = await createServer({
        root: server.config.root,
        configFile: `${server.config.root}/vite.config.ts`,
        base: '/format/',
        cacheDir: 'node_modules/.vite-format-renderer',
        server: { middlewareMode: true, hmr: false },
        appType: 'mpa',
      });
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/format/')) return renderer.middlewares(req, res, next);
        next();
      });
      server.httpServer?.once('close', () => {
        void renderer.close();
      });
    },
  };
}
