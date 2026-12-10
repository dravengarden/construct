import { defineSpecConfig } from 'vasco/dsl';

export default defineSpecConfig({
  version: 1,
  visibility: 'private',
  areas: {
    host: {
      paths: ['host/**', 'brand/**'],
      specs: ['specs/architecture/review-system.md', 'specs/ui/host-experience.md', 'specs/domains/story-bar.md'],
      requireSpec: true,
    },
    service: {
      paths: ['service/**'],
      specs: ['specs/domains/reviews.md', 'specs/domains/story-bar.md', 'specs/architecture/review-system.md'],
      requireSpec: true,
    },
    cli: {
      paths: ['cli/**', 'skills/**'],
      specs: ['specs/domains/reviews.md', 'specs/domains/story-bar.md'],
      requireSpec: true,
    },
    desktop: {
      paths: ['desktop/**'],
      specs: ['specs/architecture/review-system.md'],
      requireSpec: false,
    },
    shared: {
      paths: ['shared/**', 'schema/**'],
      specs: ['specs/architecture/review-system.md', 'specs/domains/reviews.md', 'specs/domains/story-bar.md'],
      requireSpec: true,
    },
    tooling: {
      paths: ['tools/**', 'tests/**', 'justfile', 'package.json', 'bun.lock', 'biome.json', 'tsconfig.json'],
      specs: ['specs/architecture/review-system.md', 'specs/domains/reviews.md'],
      requireSpec: false,
    },
    packaging: {
      paths: ['nix/**', 'flake.nix', 'flake.lock'],
      specs: ['specs/architecture/review-system.md'],
      requireSpec: false,
    },
  },
  bloatLimits: {
    maxLines: 300,
    maxReqs: 25,
  },
});
