#!/usr/bin/env bash
# Local P2 conformance only: no external route activation or device receipts.
set -euo pipefail
cd "$(dirname "$0")/.."
node_modules/.bin/biome check --error-on-warnings --max-diagnostics=none packages tests/canvas-p2 cli/canvas shared/canvasPaths.ts shared/canvasSource.ts shared/canvasNavigation.ts shared/canvasCapabilities.ts service/canvas-routes.ts service/canvas-index.ts service/canvas-registry.ts
(
  cd packages
  bun install --frozen-lockfile --registry=https://registry.npmjs.org
  bun run typecheck
  bun run build:index
)
CONSTRUCT_INDEX_BIN="$PWD/packages/dist/index-canvas" bun test tests/canvas-p2
