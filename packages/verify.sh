#!/usr/bin/env bash
# Invoked by just verify-format inside the pinned repository shell.
set -euo pipefail
cd "$(dirname "$0")"
bun install --frozen-lockfile --registry=https://registry.npmjs.org
bun run typecheck
bun run build:index
bun run test:unit
bun scripts/check-authoring.ts
../node_modules/.bin/biome lint --config-path biome.authoring.json conformance/example

repo="$(git rev-parse --show-toplevel)"
chromium="$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"git+file://$repo\").inputs.nixpkgs.legacyPackages.x86_64-linux.chromium")"
export CONSTRUCT_CHROMIUM="$chromium/bin/chromium"
"$CONSTRUCT_CHROMIUM" --version
bun run test:browser

bun run build:renderer
bun run build:storybook
node --experimental-transform-types scripts/native-parity.ts
node --experimental-transform-types scripts/ast-parity.ts
