import { writeFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  build: {
    // Measure what Construct adds to an application that already ships React.
    rollupOptions: { external: /^(?:react|react-dom|scheduler)(?:\/|$)/ },
  },
  plugins: [
    {
      name: 'record-modules',
      generateBundle() {
        writeFileSync('modules.json', JSON.stringify([...this.getModuleIds()]));
      },
    },
  ],
});
