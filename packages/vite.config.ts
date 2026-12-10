import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom', 'effect', '@effect/atom-react'] },
  optimizeDeps: {
    include: ['react', 'react-dom', 'effect', 'effect/reactivity', '@effect/atom-react', '@sinonjs/fake-timers'],
  },
  server: { host: '127.0.0.1', hmr: false },
});
