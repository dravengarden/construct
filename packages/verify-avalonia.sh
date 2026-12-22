#!/usr/bin/env bash
# Avalonia WebAssembly verification gate (invoked by `just verify-avalonia` and `just verify`).
set -euo pipefail
cd "$(dirname "$0")/.."

repo="$(git rev-parse --show-toplevel)"

# Resolve pinned dotnet-wasm from this flake if dotnet+wasm-tools is not already on PATH.
if ! command -v dotnet >/dev/null 2>&1 || ! dotnet workload list 2>/dev/null | grep -qE '\bwasm-tools\b'; then
  dotnet_wasm="$(nix build --no-link --print-out-paths --impure --expr \
    "(builtins.getFlake \"git+file://$repo\").packages.x86_64-linux.dotnet-wasm")"
  export PATH="$dotnet_wasm/bin:$PATH"
fi

# Ensure native SkiaSharp headless check libraries are resolvable on NixOS.
if [ -z "${LD_LIBRARY_PATH:-}" ]; then
  skia_libs="$(nix build --no-link --print-out-paths --impure --expr \
    "let pkgs = (builtins.getFlake \"git+file://$repo\").inputs.nixpkgs.legacyPackages.x86_64-linux; in pkgs.symlinkJoin { name = \"skia-libs\"; paths = [ pkgs.fontconfig.lib pkgs.freetype pkgs.zlib pkgs.stdenv.cc.cc.lib ]; }")"
  export LD_LIBRARY_PATH="$skia_libs/lib"
fi

export NUGET_PACKAGES="${NUGET_PACKAGES:-${XDG_CACHE_HOME:-$HOME/.cache}/construct/nuget}"
mkdir -p "$NUGET_PACKAGES" packages/construct-avalonia/nupkg

# 1. Roslyn incremental source generator, CONSTRUCT001..CONSTRUCT013 analyzers, and MSBuild incremental manifest tests.
dotnet run --project packages/construct-avalonia/tests/Construct.Avalonia.Tests.csproj -c Debug

# 2. Pack fresh Construct.Avalonia .nupkg locally for conformance & E2E checks.
rm -rf "$NUGET_PACKAGES/construct.avalonia" packages/construct-avalonia/nupkg/*.nupkg
dotnet pack packages/construct-avalonia/src/Construct.Avalonia/Construct.Avalonia.csproj -c Release -o packages/construct-avalonia/nupkg
export CONSTRUCT_AVALONIA_NUGET="$PWD/packages/construct-avalonia/nupkg"

# 3. Verify compiled conformance app builds cleanly under WarningsAsErrors=CS8509;CS8524 and headless Skia renders pixels.
dotnet build packages/conformance/avalonia/ConstructConformance.csproj -c Debug \
  -p:ConstructWorktreeRoot="$PWD" \
  -p:ConstructProjectRelativePath="packages/conformance/avalonia/ConstructConformance.csproj" \
  -p:RestoreAdditionalProjectSources="$CONSTRUCT_AVALONIA_NUGET"
dotnet run --project packages/conformance/avalonia-headless-check/HeadlessCheck.csproj -c Debug \
  -p:RestoreAdditionalProjectSources="$CONSTRUCT_AVALONIA_NUGET"

# 4. Verify knowledge/avalonia/README.md source-extracted snippets and local links.
bun packages/scripts/check-avalonia-knowledge.ts

# 5. Unit tests covering contracts, service projection, rollback compatibility, Host view/previews, and HTTP asset rules.
bun test tests/canvas-p2/avalonia.test.ts

# 6. Full end-to-end real-Chromium + real-dotnet Avalonia WASM conformance suite.
chromium="$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"git+file://$repo\").inputs.nixpkgs.legacyPackages.x86_64-linux.chromium")"
export CONSTRUCT_CHROMIUM="$chromium/bin/chromium"
just build-host
bun tests/canvas-p2/run-avalonia.ts

dotnet build-server shutdown >/dev/null 2>&1 || true
