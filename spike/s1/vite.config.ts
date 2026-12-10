import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { variantModules } from './scripts/variant-modules.ts';

export default defineConfig({
  plugins: [variantModules(), react()],
  resolve: { dedupe: ['react', 'react-dom', 'effect', '@effect/atom-react'] },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react/jsx-runtime',
      'react/jsx-dev-runtime',
      'effect',
      'effect/reactivity',
      '@effect/atom-react',
      '@mui/material',
      '@mui/icons-material',
      '@storybook/react',
      '@storybook/react-vite',
      'storybook/preview-api',
      'storybook/internal/csf',
      '@sinonjs/fake-timers',
    ],
  },
  server: { host: '127.0.0.1', hmr: false },
  build: {
    rollupOptions: {
      input: { index: resolve(import.meta.dirname, 'index.html'), frame: resolve(import.meta.dirname, 'frame.html') },
    },
  },
});
