import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/*.node.case.ts'], testTimeout: 10000 },
});
