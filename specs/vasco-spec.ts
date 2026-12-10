import { defineSpecConfig } from 'vasco/dsl';

export default defineSpecConfig({
  version: 1,
  visibility: 'private',
  areas: {
    host: {
      paths: ['host/**', 'brand/**'],
      specs: [],
      requireSpec: false,
    },
    service: {
      paths: ['service/**'],
      specs: [],
      requireSpec: false,
    },
    cli: {
      paths: ['cli/**', 'skills/**'],
      specs: [],
      requireSpec: false,
    },
    desktop: {
      paths: ['desktop/**'],
      specs: [],
      requireSpec: false,
    },
    shared: {
      paths: ['shared/**', 'schema/**'],
      specs: [],
      requireSpec: false,
    },
    tooling: {
      paths: ['tools/**', 'tests/**', 'justfile', 'package.json', 'bun.lock', 'biome.json', 'tsconfig.json'],
      specs: [],
      requireSpec: false,
    },
    packaging: {
      paths: ['nix/**', 'flake.nix', 'flake.lock'],
      specs: [],
      requireSpec: false,
    },
  },
  bloatLimits: {
    maxLines: 300,
    maxReqs: 25,
  },
});
