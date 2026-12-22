# Pinned .NET 10 SDK + wasm-tools workload for Construct Avalonia WebAssembly.
# Two layers:
# 1. Fixed-output derivation (`workload`) materializes the exact pinned
#    wasm-tools workload set (`10.0.405.2`) using nixpkgs' pinned .NET 10 SDK,
#    stripping install history/sentinels and normalizing absolute paths.
# 2. Ordinary offline derivation (`dotnet-wasm`) combines the pinned SDK with
#    the workload, patches ELF interpreters/RPATHs via autoPatchelfHook and
#    Emscripten Python entry points, and verifies tool execution in the pure
#    Nix sandbox without relying on host nix-ld.
{
  lib,
  stdenv,
  stdenvNoCC,
  dotnetCorePackages,
  cacert,
  makeWrapper,
  autoPatchelfHook,
  patchelf,
  python3,
  zlib,
}:
let
  sdk = dotnetCorePackages.sdk_10_0;
  sdkRoot = "${sdk}/share/dotnet";
  sdkBand = "10.0.400";
  workloadVersion = "10.0.405.2";

  workload = stdenvNoCC.mkDerivation {
    pname = "dotnet-wasm-workload";
    version = workloadVersion;
    dontUnpack = true;
    dontConfigure = true;
    nativeBuildInputs = [
      sdk
      cacert
      python3
    ];
    buildPhase = ''
      export HOME="$TMPDIR/home"
      export DOTNET_CLI_HOME="$TMPDIR/cli-home"
      export DOTNET_ROOT="$TMPDIR/dotnet-work"
      export DOTNET_CLI_TELEMETRY_OPTOUT=1
      export DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1
      export DOTNET_NOLOGO=1
      export SSL_CERT_FILE="${cacert}/etc/ssl/certs/ca-bundle.crt"
      mkdir -p "$HOME" "$DOTNET_CLI_HOME" "$TMPDIR/wt"

      # Copy the read-only SDK tree into a writable scratch root so
      # `dotnet workload install` installs into the system root rather than
      # userlocal ~/.dotnet.
      cp -rL --no-preserve=mode "${sdkRoot}" "$DOTNET_ROOT"
      chmod -R u+w "$DOTNET_ROOT"
      chmod u+x "$DOTNET_ROOT/dotnet"
      rm -f "$DOTNET_ROOT/metadata/workloads/${sdkBand}/userlocal"

      "$DOTNET_ROOT/dotnet" workload install wasm-tools \
        --version "${workloadVersion}" \
        --skip-sign-check \
        --temp-dir "$TMPDIR/wt" \
        --source https://api.nuget.org/v3/index.json

      mkdir -p "$out/packs" "$out/sdk-manifests" "$out/metadata"
      # Copy only newly added workload packs (preserve base SDK packs separately).
      for pack in "$DOTNET_ROOT"/packs/*; do
        name="$(basename "$pack")"
        if [ ! -e "${sdkRoot}/packs/$name" ]; then
          cp -r "$pack" "$out/packs/$name"
        fi
      done
      if [ -d "$DOTNET_ROOT/library-packs" ]; then
        cp -r "$DOTNET_ROOT/library-packs" "$out/library-packs"
      fi
      cp -r "$DOTNET_ROOT/sdk-manifests/." "$out/sdk-manifests/"
      cp -r "$DOTNET_ROOT/metadata/workloads" "$out/metadata/workloads"

      # Remove non-deterministic install timestamps/history and normalize
      # installed pack JSON paths so the FOD output is bit-for-bit reproducible.
      rm -rf "$out/metadata/workloads/X64" "$out/metadata/workloads/x64"
      find "$out" -name '*Sentinel*' -o -name '*.sentinel' | xargs -r rm -rf
      python3 - "$out/metadata/workloads/InstalledPacks" "$DOTNET_ROOT" <<'PY'
import os, sys
root, prefix = sys.argv[1], sys.argv[2]
for dp, _, fns in os.walk(root):
    for fn in fns:
        p = os.path.join(dp, fn)
        with open(p, "r", encoding="utf-8") as f:
            s = f.read()
        s2 = s.replace(prefix, "@DOTNET_ROOT@")
        if s2 != s:
            with open(p, "w", encoding="utf-8") as f:
                f.write(s2)
PY
    '';
    dontInstall = true;
    dontFixup = true;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-oh56/P8HRmeorO4ZMVJhEir6hCBE5bfZqNCyMdIqrVg=";
  };
in
stdenv.mkDerivation {
  pname = "construct-dotnet-wasm";
  version = "${sdk.version}-${workloadVersion}";
  dontUnpack = true;
  dontConfigure = true;

  nativeBuildInputs = [
    makeWrapper
    autoPatchelfHook
    patchelf
    python3
  ];
  buildInputs = [
    stdenv.cc.cc.lib
    zlib
  ];

  # We invoke autoPatchelf manually on the copied workload packs so we never
  # touch already-patched base SDK symlinks or .NET managed assemblies.
  dontAutoPatchelf = true;
  dontStrip = true;

  installPhase = ''
    runHook preInstall
    root="$out/share/dotnet"
    mkdir -p "$out/bin" "$root/packs" "$root/metadata"

    # Link immutable base SDK components, copying the dotnet host binary
    # (following nixpkgs combine-packages.nix so symlink resolution finds DOTNET_ROOT).
    cp -L "${sdkRoot}/dotnet" "$root/dotnet"
    chmod u+w "$root/dotnet"
    for item in host shared templates LICENSE.txt ThirdPartyNotices.txt; do
      if [ -e "${sdkRoot}/$item" ]; then
        ln -s "${sdkRoot}/$item" "$root/$item"
      fi
    done

    # Copy sdk/ as real files (not symlinks) so hostfxr/MSBuild realpath resolution
    # keeps Base Path strictly inside $out/share/dotnet (seeing sdk-manifests/, packs/,
    # and metadata/workloads/) rather than dereferencing into the unwrapped SDK store path.
    cp -r "${sdkRoot}/sdk" "$root/sdk"
    chmod -R u+w "$root/sdk"

    # Link base SDK packs and copy pinned wasm-tools workload packs so we can
    # patch ELF interpreters, RPATHs, and script shebangs.
    for pack in "${sdkRoot}"/packs/*; do
      ln -s "$pack" "$root/packs/$(basename "$pack")"
    done
    for pack in "${workload}"/packs/*; do
      cp -r "$pack" "$root/packs/$(basename "$pack")"
    done
    chmod -R u+w "$root/packs"

    if [ -d "${workload}/library-packs" ]; then
      cp -r "${workload}/library-packs" "$root/library-packs"
    fi
    cp -r "${workload}/sdk-manifests" "$root/sdk-manifests"
    cp -r "${workload}/metadata/workloads" "$root/metadata/workloads"
    chmod -R u+w "$root/metadata/workloads"

    # Bind InstalledPacks JSON to this exact Nix store $out/share/dotnet path.
    python3 - "$root/metadata/workloads/InstalledPacks" "$root" <<'PY'
import os, sys
base, dotnet_root = sys.argv[1], sys.argv[2]
for dp, _, fns in os.walk(base):
    for fn in fns:
        p = os.path.join(dp, fn)
        with open(p, "r", encoding="utf-8") as f:
            s = f.read()
        s2 = s.replace("@DOTNET_ROOT@", dotnet_root)
        if s2 != s:
            with open(p, "w", encoding="utf-8") as f:
                f.write(s2)
PY

    # Restore Unix executable permissions declared in NuGet packs and patch
    # bundled ELF binaries + Emscripten scripts for pure Nix sandbox execution.
    for dir in \
      "$root"/packs/Microsoft.NET.Runtime.Emscripten.*.Node.linux-x64/*/tools/bin \
      "$root"/packs/Microsoft.NET.Runtime.Emscripten.*.Sdk.linux-x64/*/tools/bin \
      "$root"/packs/Microsoft.NET.Runtime.Emscripten.*.Sdk.linux-x64/*/tools/lib \
      "$root"/packs/Microsoft.NETCore.App.Runtime.AOT.linux-x64.Cross.browser-wasm/*/tools; do
      if [ -d "$dir" ]; then
        addAutoPatchelfSearchPath "$dir"
      fi
    done
    for pack in "${workload}"/packs/*; do
      target="$root/packs/$(basename "$pack")"
      autoPatchelf "$target"
      patchShebangs "$target"
    done

    # Wrap dotnet inside $root so symlinking $out/bin/dotnet resolves DOTNET_ROOT cleanly.
    makeWrapper "$root/dotnet" "$root/.dotnet-wrapper" \
      --set DOTNET_ROOT "$root" \
      --set DOTNET_HOST_PATH "$root/dotnet" \
      --set-default DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK 1 \
      --set-default DOTNET_CLI_TELEMETRY_OPTOUT 1 \
      --set-default AVALONIA_TELEMETRY_OPTOUT 1 \
      --set-default EMSDK_PYTHON "${python3}/bin/python3" \
      --prefix PATH : "${lib.makeBinPath [ python3 ]}"
    ln -s "$root/.dotnet-wrapper" "$out/bin/dotnet"

    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    export HOME="$TMPDIR/check-home"
    export DOTNET_CLI_HOME="$TMPDIR/check-cli-home"
    mkdir -p "$HOME" "$DOTNET_CLI_HOME" "$TMPDIR/em-cache"

    "$out/bin/dotnet" --info | grep -F "${sdk.version}"
    "$out/bin/dotnet" --info | grep -F "Base Path:   $out/share/dotnet/sdk/${sdk.version}/"
    "$out/bin/dotnet" workload list | grep -E '\bwasm-tools\b'

    # Verify every patched ELF executable in workload packs uses a /nix/store interpreter.
    python3 - "$out/share/dotnet/packs" "${patchelf}/bin/patchelf" <<'PY'
import os, subprocess, sys
packs, patchelf = sys.argv[1], sys.argv[2]
checked = 0
for entry in sorted(os.listdir(packs)):
    pdir = os.path.join(packs, entry)
    if os.path.islink(pdir):
        continue
    for dp, _, fns in os.walk(pdir):
        for fn in fns:
            p = os.path.join(dp, fn)
            if os.path.islink(p):
                continue
            with open(p, "rb") as f:
                if f.read(4) != b"\x7fELF":
                    continue
            res = subprocess.run([patchelf, "--print-interpreter", p], capture_output=True, text=True)
            if res.returncode == 0:
                interp = res.stdout.strip()
                assert interp.startswith("/nix/store/"), f"Unpatched ELF interpreter in {p}: {interp}"
                checked += 1
assert checked >= 20, f"Expected >=20 patched ELF executables, got {checked}"
print(f"Verified {checked} patched /nix/store ELF interpreters")
PY

    # Direct packaged-tool smoke tests inside the pure sandbox (zero host nix-ld).
    em_node="$(echo "$out"/share/dotnet/packs/Microsoft.NET.Runtime.Emscripten.*.Node.linux-x64/*/tools/bin/node)"
    em_bin="$(echo "$out"/share/dotnet/packs/Microsoft.NET.Runtime.Emscripten.*.Sdk.linux-x64/*/tools/bin)"
    em_dir="$(echo "$out"/share/dotnet/packs/Microsoft.NET.Runtime.Emscripten.*.Sdk.linux-x64/*/tools/emscripten)"
    mono_aot="$(echo "$out"/share/dotnet/packs/Microsoft.NETCore.App.Runtime.AOT.linux-x64.Cross.browser-wasm/*/tools/mono-aot-cross)"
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
    EM_CACHE="$TMPDIR/em-cache" EMSDK_PYTHON="${python3}/bin/python3" \
      EM_CONFIG="$TMPDIR/em-config" \
      "$em_dir/emcc" --version | head -1

    runHook postInstallCheck
  '';

  passthru = {
    inherit workload sdk sdkBand workloadVersion;
  };

  meta = {
    description = "Pinned .NET 10 SDK with wasm-tools workload for Construct Avalonia WebAssembly";
    mainProgram = "dotnet";
    platforms = [ "x86_64-linux" ];
  };
}
