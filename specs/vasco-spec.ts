import { defineSpecConfig } from 'vasco/dsl';

export default defineSpecConfig({
  version: 1,
  visibility: 'public',
  areas: {
    host: {
      // Covers host/src/canvas/** and the Canvas/preview parent documents.
      paths: ['host/**', 'brand/**', 'packages/construct-react/**'],
      specs: [
        'specs/architecture/review-system.md',
        'specs/architecture/construct-format.md',
        'specs/ui/host-experience.md',
        'specs/domains/story-bar.md',
        'specs/domains/construct-canvas.md',
        'specs/domains/canvas-rendering.md',
        'specs/domains/avalonia-wasm.md',
      ],
      requireSpec: true,
    },
    service: {
      // Includes the Canvas registry, route reader, verifier and previews.
      paths: ['service/**'],
      specs: [
        'specs/domains/reviews.md',
        'specs/domains/story-bar.md',
        'specs/architecture/review-system.md',
        'specs/domains/construct-canvas.md',
        'specs/domains/canvas-rendering.md',
        'specs/domains/avalonia-wasm.md',
      ],
      requireSpec: true,
    },
    cli: {
      // cli/** covers the owner-side Canvas commands and worktree writer.
      paths: ['cli/**', 'skills/**', 'knowledge/**', 'packages/scripts/dev-vite.ts'],
      specs: [
        'specs/domains/reviews.md',
        'specs/domains/story-bar.md',
        'specs/architecture/construct-format.md',
        'specs/domains/construct-canvas.md',
        'specs/domains/canvas-rendering.md',
        'specs/domains/avalonia-wasm.md',
      ],
      requireSpec: true,
    },
    desktop: {
      paths: ['desktop/**'],
      specs: ['specs/architecture/review-system.md', 'specs/domains/construct-canvas.md'],
      requireSpec: false,
    },
    shared: {
      // Includes shared/canvas*.ts and the core Canvas/bridge contracts.
      paths: [
        'shared/**',
        'schema/**',
        'packages/construct-runtime/**',
        'packages/construct-core/**',
        'packages/device-catalogue/**',
      ],
      specs: [
        'specs/architecture/review-system.md',
        'specs/architecture/construct-format.md',
        'specs/domains/reviews.md',
        'specs/domains/story-bar.md',
        'specs/domains/construct-canvas.md',
        'specs/domains/canvas-rendering.md',
        'specs/domains/avalonia-wasm.md',
      ],
      requireSpec: true,
    },
    tooling: {
      // Covers tests/canvas-p2/**, the dev/index scripts and verify-canvas.
      paths: [
        'tools/**',
        'tests/**',
        'justfile',
        'package.json',
        'bun.lock',
        'biome.json',
        'tsconfig.json',
        'packages/**',
      ],
      specs: [
        'specs/architecture/review-system.md',
        'specs/architecture/construct-format.md',
        'specs/domains/reviews.md',
        'specs/domains/construct-canvas.md',
        'specs/domains/canvas-rendering.md',
        'specs/domains/avalonia-wasm.md',
      ],
      requireSpec: false,
    },
    packaging: {
      paths: ['nix/**', 'flake.nix', 'flake.lock'],
      specs: ['specs/architecture/review-system.md', 'specs/domains/avalonia-wasm.md'],
      requireSpec: false,
    },
  },
  bloatLimits: {
    maxLines: 300,
    maxReqs: 25,
  },
});
