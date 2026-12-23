# Construct recipes. Run inside `nix develop`.
default:
    @just --list

format-deps:
    cd packages && bun install --frozen-lockfile --registry=https://registry.npmjs.org

typecheck: format-deps
    npx tsc --noEmit -p tsconfig.json

lint:
    npx biome check .

# Pins shared/protocol.ts to the addon copy when the Columbus addon is present.
test:
    SBR_ADDON_PROTOCOL="${SBR_ADDON_PROTOCOL:-$(test -f /home/draven/columbus/projects/storybook-addon-apple-device/src/review/protocol.ts \
        && echo /home/draven/columbus/projects/storybook-addon-apple-device/src/review/protocol.ts)}" bun test

build-host:
    npx vite build --config host/vite.config.ts

build-cli:
    bun build --compile --no-compile-autoload-bunfig --no-compile-autoload-dotenv --no-compile-autoload-tsconfig --compile-autoload-package-json --target=bun-linux-x64 cli/main.ts --outfile dist/construct

build: build-host build-cli

# Local service against the live (read-only) route registry, for development.
dev-serve port="47622":
    bun cli/main.ts serve --port {{port}} --state-dir "${TMPDIR:?}/sbr-dev/state" --runtime-dir "${TMPDIR:?}/sbr-dev/run" --host-dir host/dist

# Vasco validates the full spec and documentation graphs, not just changed files.
spec-check:
    vasco check --require-specs

# Format conformance grows with the approved P1 tasks.
verify-format:
    bash packages/verify.sh

# Installable adopter tarballs plus SHA256SUMS; relative paths are below packages/. Publishes nothing.
pack out="dist/packages": format-deps
    cd packages && bun scripts/pack.ts "{{out}}"

# Local Canvas contracts and integration; real route/device acceptance is separate.
verify-canvas:
    bash packages/verify-canvas.sh

# Avalonia WASM SDK, analyzers, knowledge snippets, and unit contracts.
verify-avalonia:
    bash packages/verify-avalonia.sh

verify-vela:
    bash observability/vela/check.sh

# Gate: required before every commit.
verify: spec-check typecheck lint test verify-vela build verify-format verify-canvas verify-avalonia
    nix build .#default --no-link
    nix flake check

acceptance *args:
    bun tools/acceptance.ts {{args}}
