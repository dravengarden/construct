#!/usr/bin/env bash
# Invoked by just verify-format inside the pinned repository shell.
set -euo pipefail
cd "$(dirname "$0")"
bun install --frozen-lockfile --registry=https://registry.npmjs.org
# Keep the warning-as-error policy within the P1 workspace; the root
# lint recipe continues to cover legacy files with its existing policy.
(
  cd ..
  node_modules/.bin/biome check --error-on-warnings --max-diagnostics=none packages
)
# The external adopter case below also renders its stories in this browser.
repo="$(git rev-parse --show-toplevel)"
chromium="$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"git+file://$repo\").inputs.nixpkgs.legacyPackages.x86_64-linux.chromium")"
export CONSTRUCT_CHROMIUM="$chromium/bin/chromium"
"$CONSTRUCT_CHROMIUM" --version
bun run typecheck
bun run build:index
bun run test:unit
bun scripts/check-authoring.ts
../node_modules/.bin/biome lint --config-path biome.authoring.json \
  --error-on-warnings --max-diagnostics=none conformance/example

unset CONSTRUCT_RECORD_BASELINES
export UPDATE_SNAPSHOT=none
sha256sum -c evidence/snapshot-hashes.txt
bun run test:browser
sha256sum -c evidence/snapshot-hashes.txt
# The complete run above and two independent browser processes must all
# match the same references, exactly. No writes to references in the gate.
for run in 2 3; do
  echo "Strict browser reference run $run of 3"
  bun run test:browser -- -t 'strict screenshot'
  sha256sum -c evidence/snapshot-hashes.txt
done

bun run build:renderer
bun run build:site
node --experimental-transform-types scripts/lifecycle-reference.ts
node --experimental-transform-types scripts/ast-parity.ts
bun scripts/check-knowledge.ts
sha256sum -c evidence/trace-hashes.txt
