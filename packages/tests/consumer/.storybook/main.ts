import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  // The application's own Vite config leaves React out of the bundle.
  framework: { name: '@storybook/react-vite', options: { builder: { viteConfigPath: '.storybook/vite.config.ts' } } },
  stories: ['../stories/**/*.stories.tsx'],
  addons: [],
  core: { disableTelemetry: true },
};
export default config;
