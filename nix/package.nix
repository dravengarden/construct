# Two layers, like Matrix's Bun + Vite builder: a fixed-output derivation
# holds only installed dependency bytes (keyed by bun.lock; refresh the
# corresponding outputHash when a lockfile changes: set lib.fakeHash,
# build, copy "got"). The ordinary derivation builds everything offline.
# Keep the independent P1 workspace lock separate from legacy review deps.
{
  lib,
  stdenvNoCC,
  bun,
  nodejs_24,
  cacert,
  makeWrapper,
  chromium,
  src,
}:
let
  pname = "construct";
  version = "0.1.0";
  source = lib.cleanSourceWith {
    inherit src;
    filter =
      path: _type:
      !(builtins.elem (baseNameOf (toString path)) [
        "node_modules"
        "dist"
        "result"
        "desktop"
        ".git"
      ]);
  };
  deps = stdenvNoCC.mkDerivation {
    pname = "${pname}-deps";
    inherit version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        ../package.json
        ../bun.lock
      ];
    };
    nativeBuildInputs = [ bun ];
    dontConfigure = true;
    buildPhase = ''
      export HOME=$TMPDIR
      export BUN_INSTALL_CACHE_DIR=$TMPDIR/bun-cache
      export SSL_CERT_FILE=${cacert}/etc/ssl/certs/ca-bundle.crt
      bun install --frozen-lockfile --ignore-scripts --backend=copyfile --no-progress
      mkdir -p $out
      cp -R node_modules $out/node_modules
    '';
    dontInstall = true;
    dontFixup = true;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-96idViHdTo5YrZmUNZF15wIM0OC3Gsrz9Nplp6K+jTs=";
  };
  formatDeps = stdenvNoCC.mkDerivation {
    pname = "${pname}-format-deps";
    inherit version;
    src = lib.fileset.toSource {
      root = ../.;
      fileset = lib.fileset.unions [
        ../packages/package.json
        ../packages/bun.lock
        ../packages/construct-core/package.json
        ../packages/construct-react/package.json
        ../packages/device-catalogue/package.json
      ];
    };
    nativeBuildInputs = [ bun ];
    dontConfigure = true;
    buildPhase = ''
      export HOME=$TMPDIR
      export BUN_INSTALL_CACHE_DIR=$TMPDIR/bun-cache
      export SSL_CERT_FILE=${cacert}/etc/ssl/certs/ca-bundle.crt
      cd packages
      bun install --frozen-lockfile --ignore-scripts --backend=copyfile --no-progress --registry=https://registry.npmjs.org
      mkdir -p "$out"
      cp -R node_modules "$out/node_modules"
      # Bun's isolated workspace layout links these to the root store.
      for package in construct-core construct-react device-catalogue; do
        if [ -d "$package/node_modules" ]; then
          mkdir -p "$out/$package"
          cp -R "$package/node_modules" "$out/$package/node_modules"
        fi
      done
    '';
    dontInstall = true;
    dontFixup = true;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-qVaH7yJ6aG2TclMSAaipnLflKynnCda2uMgRAg8NIf0=";
  };
in
stdenvNoCC.mkDerivation {
  inherit pname version;
  src = source;
  nativeBuildInputs = [ bun makeWrapper nodejs_24 ];
  dontConfigure = true;
  buildPhase = ''
    export HOME=$TMPDIR
    cp -R ${deps}/node_modules node_modules
    chmod -R u+w node_modules
    # Package bins use `#!/usr/bin/env node`; the sandbox has neither.
    mkdir -p $TMPDIR/bin
    ln -s ${bun}/bin/bun $TMPDIR/bin/node
    export PATH=$TMPDIR/bin:$PATH
    # The compiled Canvas CLI consumes the same frozen format modules
    # as the renderer. Materialize their dependency tree before bundling.
    (
      cd packages
      cp -R ${formatDeps}/node_modules node_modules
      chmod -R u+w node_modules
      for package in construct-core construct-react device-catalogue; do
        if [ -d "${formatDeps}/$package/node_modules" ]; then
          cp -R "${formatDeps}/$package/node_modules" "$package/node_modules"
          chmod -R u+w "$package/node_modules"
        fi
      done
    )
    bun node_modules/vite/bin/vite.js build --config host/vite.config.ts
    bun build --compile --no-compile-autoload-bunfig --no-compile-autoload-dotenv --no-compile-autoload-tsconfig --compile-autoload-package-json --target=bun-linux-x64 cli/main.ts --outfile dist/construct

    (
      cd packages
      export PATH=${nodejs_24}/bin:$PATH
      export CI=1 STORYBOOK_DISABLE_TELEMETRY=1 STORYBOOK_DISABLE_UPDATE_CHECK=1
      # Unlike the legacy direct Bun invocations, the workspace scripts use
      # npm-style CLI bins. Resolve their env shebangs inside the sandbox.
      patchShebangs --build node_modules
      # No installs or downloads in the ordinary sandboxed build.
      bun run typecheck
      bun run build:index
      bun run build:renderer
      bun run build:storybook
    )
  '';
  installPhase = ''
    mkdir -p $out/bin $out/share/construct
    cp dist/construct $out/bin/construct
    # Promotion preflight has its own owner-private locked browser. It
    # never borrows the service's production CDP endpoint.
    wrapProgram "$out/bin/construct" --set-default CONSTRUCT_CHROMIUM "${chromium}/bin/chromium"
    # P0 compatibility only; stdout and exit status still belong to Construct.
    makeWrapper "$out/bin/construct" "$out/bin/storybook-canvas" \
      --run 'echo "storybook-canvas is deprecated; use construct instead." >&2'
    cp -R host/dist $out/share/construct/host
    cp schema/review.schema.json $out/share/construct/review.schema.json
    cp -R skills $out/share/construct/skills
    cp -R knowledge $out/share/construct/knowledge

    format="$out/share/construct/packages"
    mkdir -p "$format"
    cp packages/{README.md,package.json,bun.lock,tsconfig.json,biome.authoring.json,vite.config.ts} "$format/"
    for package in construct-core construct-react device-catalogue; do
      mkdir -p "$format/$package"
      cp -R "packages/$package/package.json" "packages/$package/src" "$format/$package/"
    done
    cp -R packages/conformance packages/scripts packages/dist "$format/"
    # Owner-run Vite loads these locked workspace modules at runtime.
    # Keep workspace-relative symlinks inside the delivered format tree.
    cp -R packages/node_modules "$format/node_modules"
    for package in construct-core construct-react device-catalogue; do
      if [ -d "packages/$package/node_modules" ]; then
        cp -R "packages/$package/node_modules" "$format/$package/node_modules"
      fi
    done
  '';
  # The CLI runs inside arbitrary repositories: never autoload their
  # bunfig.toml / .env / tsconfig (flags above). package.json stays readable
  # because `dev` and `promote` import the installed format workspace, whose
  # packages resolve only through their own `exports`; every such import
  # starts from an absolute path in this output, never from the caller.
  # `bun build --compile` appends the bundle to the executable; stripping or
  # patching would corrupt it.
  dontStrip = true;
  dontPatchELF = true;
  passthru = { inherit deps formatDeps; };
  meta = {
    description = "Construct: device review Host, feedback service, and agent CLI";
    homepage = "https://github.com/dravengarden/construct";
    mainProgram = "construct";
    platforms = [ "x86_64-linux" ];
  };
}
