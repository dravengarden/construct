import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Not linked from the scripts: the service names the source behind a stall with them.
    sourcemap: 'hidden',
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      input: {
        host: resolve(import.meta.dirname, 'index.html'),
        canvas: resolve(import.meta.dirname, 'canvas.html'),
        canvasJob: resolve(import.meta.dirname, 'canvas-job.html'),
      },
    },
  },
  server: {
    allowedHosts: ['.columbus.stormbird.xyz'],
    proxy: { '/api': { target: process.env.CONSTRUCT_API ?? 'http://127.0.0.1:47621', changeOrigin: false } },
  },
});
