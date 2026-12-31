#!/usr/bin/env bash
# Local P2 conformance only: no external route activation or device receipts.
set -euo pipefail
cd "$(dirname "$0")/.."
node_modules/.bin/biome check --error-on-warnings --max-diagnostics=none packages tests/canvas-p2 cli/canvas shared/canvasPaths.ts shared/canvasSource.ts shared/canvasNavigation.ts shared/canvasCapabilities.ts service/canvas-routes.ts service/hawk-routes.ts service/canvas-index.ts service/canvas-registry.ts service/canvas-verifier.ts service/canvas-previews.ts host/src/canvas
(
  cd packages
  bun install --frozen-lockfile --registry=https://registry.npmjs.org
  bun run typecheck
  bun run build:index
)
CONSTRUCT_INDEX_BIN="$PWD/packages/dist/index-canvas" bun test tests/canvas-p2

# The internal parent is the built Host asset, with a real separate owner
# Vite process and locked Chromium. No external CDP or route activation.
repo="$(git rev-parse --show-toplevel)"
chromium="$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"git+file://$repo\").inputs.nixpkgs.legacyPackages.x86_64-linux.chromium")"
export CONSTRUCT_CHROMIUM="$chromium/bin/chromium"
"$CONSTRUCT_CHROMIUM" --version
just build-host
bun tests/canvas-p2/run-verifier.ts
bun tests/canvas-p2/run-variants.ts
bun tests/canvas-p2/run-promotion.ts
bun tests/canvas-p2/run-nested-project.ts
bun tests/canvas-p2/run-packages.ts
bun tests/canvas-p2/run-canvas.ts
bun tests/canvas-p2/run-overview.ts
bun tests/canvas-p2/run-review-overview.ts
bun tests/perf/run.ts
bun tests/canvas-p2/run-site-snapshots.ts
bun tests/canvas-p2/run-pool.ts
bun tests/canvas-p2/run-controls.ts
bun tests/canvas-p2/run-keyboard.ts
bun tests/canvas-p2/run-comparison.ts
bun tests/canvas-p2/run-flow.ts
bun tests/canvas-p2/run-design-skill.ts
