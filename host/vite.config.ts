import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, target: 'es2022', chunkSizeWarningLimit: 2000 },
  server: {
    allowedHosts: ['.columbus.stormbird.xyz'],
    proxy: { '/api': { target: process.env.SBR_API ?? 'http://127.0.0.1:47621', changeOrigin: false } },
  },
});
