# Offline Nix sandbox check (`checks.x86_64-linux.avalonia-wasm`) proving:
# 1. Packaged emcc, clang, wasm-ld, node, and mono-aot-cross have /nix/store ELF
#    interpreters and execute cleanly with zero host nix-ld.
# 2. Construct.Avalonia Roslyn analyzers, source generator, and MSBuild targets
#    pass offline tests and pack cleanly.
# 3. Real C# Avalonia conformance app (`net10.0-browser`) relinks native
#    `dotnet.native.*.wasm` with `libSkiaSharp.a` and `libHarfBuzzSharp.a`.
# 4. Headless Skia render produces non-blank multi-color pixels of ConnectView.
{
  lib,
  stdenvNoCC,
  dotnet-wasm,
  cacert,
  patchelf,
  python3,
  fontconfig,
  freetype,
  zlib,
  stdenv,
  src,
}:
let
  source = lib.cleanSourceWith {
    inherit src;
    filter =
      p: _type:
      !(builtins.elem (baseNameOf (toString p)) [
        "node_modules"
        "dist"
        "result"
        "desktop"
        "bin"
        "obj"
        "nupkg"
        ".git"
      ]);
  };

  # Layer 1 (FOD): collect immutable signed *.nupkg archives needed to build
  # Construct.Avalonia, its analyzer tests, ConstructConformance (Avalonia.Browser + SkiaSharp),
  # and HeadlessCheck offline.
  nugetDeps = stdenvNoCC.mkDerivation {
    pname = "construct-avalonia-conformance-nuget";
    version = "0.1.0";
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        ../packages/construct-avalonia/src/Construct.Avalonia/Construct.Avalonia.csproj
        ../packages/construct-avalonia/src/Construct.Avalonia.Analyzers/Construct.Avalonia.Analyzers.csproj
        ../packages/construct-avalonia/tests/Construct.Avalonia.Tests.csproj
        ../packages/conformance/avalonia/ConstructConformance.csproj
        ../packages/conformance/avalonia-headless-check/HeadlessCheck.csproj
      ];
    };
    nativeBuildInputs = [ dotnet-wasm ];
    dontConfigure = true;
    buildPhase = ''
      export HOME="$TMPDIR/home"
      export DOTNET_CLI_HOME="$TMPDIR/dotnet-home"
      export NUGET_PACKAGES="$TMPDIR/nuget"
      export NUGET_HTTP_CACHE_PATH="$TMPDIR/http-cache"
      export NUGET_PLUGINS_CACHE_PATH="$TMPDIR/plugins-cache"
      export SSL_CERT_FILE="${cacert}/etc/ssl/certs/ca-bundle.crt"
      export DOTNET_CLI_TELEMETRY_OPTOUT=1
      export AVALONIA_TELEMETRY_OPTOUT=1
      export DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK=1
      export DOTNET_NOLOGO=1
      mkdir -p "$HOME" "$DOTNET_CLI_HOME" "$NUGET_PACKAGES" "$NUGET_HTTP_CACHE_PATH" "$NUGET_PLUGINS_CACHE_PATH" "$TMPDIR/dummy-local"

      # Restore Construct.Avalonia + Analyzers + Tests.
      dotnet restore packages/construct-avalonia/tests/Construct.Avalonia.Tests.csproj \
        --source https://api.nuget.org/v3/index.json

      # Restore ConstructConformance and HeadlessCheck external NuGet deps using the exact
      # Microsoft.NET.Sdk.WebAssembly / Microsoft.NET.Sdk SDKs (stripping the local Construct.Avalonia ref).
      grep -v 'Construct\.Avalonia' packages/conformance/avalonia/ConstructConformance.csproj > "$TMPDIR/ConformanceExt.csproj"
      dotnet restore "$TMPDIR/ConformanceExt.csproj" --source https://api.nuget.org/v3/index.json
      grep -v 'Construct\.Avalonia' packages/conformance/avalonia-headless-check/HeadlessCheck.csproj \
        | grep -v 'ProjectReference' > "$TMPDIR/HeadlessExt.csproj"
      dotnet restore "$TMPDIR/HeadlessExt.csproj" --source https://api.nuget.org/v3/index.json

      mkdir -p "$out"
      find "$NUGET_PACKAGES" -type f -name '*.nupkg' | sort | while IFS= read -r pkg; do
        cp "$pkg" "$out/$(basename "$pkg")"
      done
      chmod 0644 "$out"/*.nupkg
      dotnet build-server shutdown || true
    '';
    dontInstall = true;
    dontFixup = true;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-DsEjyxneQw0Jcawm8snocPvPMAuiwt1Q/OKIXkGKsyA=";
  };
in
stdenvNoCC.mkDerivation {
  pname = "construct-avalonia-wasm-check";
  version = "0.1.0";
  src = source;
  nativeBuildInputs = [
    dotnet-wasm
    patchelf
    python3
  ];
  dontConfigure = true;
  buildPhase = ''
    set -euo pipefail
    export HOME="$TMPDIR/home"
    export DOTNET_CLI_HOME="$TMPDIR/dotnet-home"
    export NUGET_PACKAGES="$TMPDIR/nuget"
    export NUGET_HTTP_CACHE_PATH="$TMPDIR/http-cache"
    export NUGET_PLUGINS_CACHE_PATH="$TMPDIR/plugins-cache"
    export DOTNET_CLI_TELEMETRY_OPTOUT=1
    export AVALONIA_TELEMETRY_OPTOUT=1
    export DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK=1
    export DOTNET_NOLOGO=1
    export LD_LIBRARY_PATH="${
      lib.makeLibraryPath [
        fontconfig.lib
        freetype
        zlib
        stdenv.cc.cc.lib
      ]
    }"
    mkdir -p "$HOME" "$DOTNET_CLI_HOME" "$NUGET_PACKAGES" "$TMPDIR/local-nuget" "$TMPDIR/em-cache"

    # 1. Verify /nix/store ELF interpreters + direct execution smoke tests (zero host nix-ld).
    em_node="$(echo "${dotnet-wasm}"/share/dotnet/packs/Microsoft.NET.Runtime.Emscripten.*.Node.linux-x64/*/tools/bin/node)"
    em_bin="$(echo "${dotnet-wasm}"/share/dotnet/packs/Microsoft.NET.Runtime.Emscripten.*.Sdk.linux-x64/*/tools/bin)"
    em_dir="$(echo "${dotnet-wasm}"/share/dotnet/packs/Microsoft.NET.Runtime.Emscripten.*.Sdk.linux-x64/*/tools/emscripten)"
    mono_aot="$(echo "${dotnet-wasm}"/share/dotnet/packs/Microsoft.NETCore.App.Runtime.AOT.linux-x64.Cross.browser-wasm/*/tools/mono-aot-cross)"
    for bin in "$em_node" "$em_bin/clang-19" "$em_bin/wasm-ld" "$mono_aot"; do
      interp="$(patchelf --print-interpreter "$bin")"
      case "$interp" in
        /nix/store/*) ;;
        *) echo "Unpatched ELF interpreter in $bin: $interp" >&2; exit 1 ;;
      esac
    done
    "$em_node" --version
    "$em_bin/clang-19" --version | head -1
    "$em_bin/wasm-ld" --version | head -1
    "$mono_aot" --version | head -1
    cat > "$TMPDIR/em-config" <<EOF
LLVM_ROOT = '$em_bin'
BINARYEN_ROOT = '$(dirname "$em_bin")'
NODE_JS = '$em_node'
CACHE = '$TMPDIR/em-cache'
EOF
    EM_CACHE="$TMPDIR/em-cache" EMSDK_PYTHON="${python3}/bin/python3" EM_CONFIG="$TMPDIR/em-config" \
      "$em_dir/emcc" --version | head -1

    # 2. Pack Construct.Avalonia offline and run analyzer/generator/MSBuild tests offline.
    dotnet restore packages/construct-avalonia/tests/Construct.Avalonia.Tests.csproj --source "${nugetDeps}" --no-cache
    dotnet run --project packages/construct-avalonia/tests/Construct.Avalonia.Tests.csproj -c Debug --no-restore

    dotnet pack packages/construct-avalonia/src/Construct.Avalonia/Construct.Avalonia.csproj \
      -c Release --no-restore -o "$TMPDIR/local-nuget"

    # Combine pinned external *.nupkg and locally packed Construct.Avalonia into one offline feed.
    mkdir -p "$TMPDIR/offline-feed"
    cp "${nugetDeps}"/*.nupkg "$TMPDIR/offline-feed/"
    cp "$TMPDIR"/local-nuget/Construct.Avalonia.*.nupkg "$TMPDIR/offline-feed/"

    # 3. Build ConstructConformance (net10.0-browser) offline and verify native SkiaSharp + HarfBuzzSharp relinking.
    dotnet restore packages/conformance/avalonia/ConstructConformance.csproj --source "$TMPDIR/offline-feed" --no-cache
    dotnet build packages/conformance/avalonia/ConstructConformance.csproj -c Debug --no-restore -v:normal \
      -p:ConstructWorktreeRoot="$PWD" \
      -p:ConstructProjectRelativePath="packages/conformance/avalonia/ConstructConformance.csproj" \
      | tee "$TMPDIR/wasm-build.log"

    # Verify native link inputs include libSkiaSharp.a and libHarfBuzzSharp.a and produce dotnet.native.*.wasm.
    grep -F "libSkiaSharp.a" "$TMPDIR/wasm-build.log" || \
      find packages/conformance/avalonia/obj -name '*.rsp' -exec grep -F "libSkiaSharp.a" {} +
    grep -F "libHarfBuzzSharp.a" "$TMPDIR/wasm-build.log" || \
      find packages/conformance/avalonia/obj -name '*.rsp' -exec grep -F "libHarfBuzzSharp.a" {} +
    test -f packages/conformance/avalonia/bin/Debug/net10.0-browser/wwwroot/_construct/manifest.json
    ls -lh packages/conformance/avalonia/bin/Debug/net10.0-browser/wwwroot/_framework/dotnet.native*.wasm

    # 4. Run headless Skia render check offline and verify non-blank multi-color render.
    dotnet restore packages/conformance/avalonia-headless-check/HeadlessCheck.csproj --source "$TMPDIR/offline-feed" --no-cache
    dotnet run --project packages/conformance/avalonia-headless-check/HeadlessCheck.csproj -c Debug --no-restore

    dotnet build-server shutdown || true
  '';
  installPhase = ''
    mkdir -p "$out"
    cp packages/conformance/avalonia/bin/Debug/net10.0-browser/wwwroot/_construct/manifest.json "$out/manifest.json"
    echo "ok" > "$out/status"
  '';
  passthru = { inherit nugetDeps; };
}
