#!/usr/bin/env bash
# Run via nix develop -c bash spike/s1/scripts/verify.sh, from any repo subdir.
set -euo pipefail
repo="$(git rev-parse --show-toplevel)"
cd "$repo/spike/s1"

# Resolve from the root's locked nixpkgs, not system Chrome or a Playwright
# download. Use the Git flake URL so ignored node_modules are not copied.
chromium="$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"git+file://$repo\").inputs.nixpkgs.legacyPackages.x86_64-linux.chromium")"
export S1_CHROMIUM="$chromium/bin/chromium"
"$S1_CHROMIUM" --version

# Exact new upstream releases were unavailable in the host's cached npm
# mirror during S1; the checked lockfile was produced from the public registry.
bun install --frozen-lockfile --registry=https://registry.npmjs.org
bun run typecheck
bun run typecheck:variants
bun run lint
bun run test:unit
bun run build
bun run build:storybook

mkdir -p artifacts
bun build --compile --no-compile-autoload-bunfig --no-compile-autoload-dotenv \
  --no-compile-autoload-tsconfig --no-compile-autoload-package-json \
  --target=bun-linux-x64 scripts/index-cli.ts --outfile dist/index-canvas
dist/index-canvas review.canvas.ts > artifacts/canvas-index.json

# Do not create or update references in the verification recipe.
sha256sum -c evidence/snapshot-hashes.txt
bun run test:browser
for run in 1 2; do
  echo "Independent strict screenshot run $run"
  bun run test:browser -- -t screenshot
  sha256sum -c evidence/snapshot-hashes.txt
done
node --experimental-transform-types scripts/compare-storybook.ts
node --experimental-transform-types scripts/measure.ts
