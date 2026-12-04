# Two layers, like Cowboy's Bun + Vite builder: a fixed-output derivation
# holds only installed dependency bytes (keyed by bun.lock; refresh depsHash
# when the lockfile changes: set lib.fakeHash, build, copy "got"), and the
# ordinary derivation compiles the service/CLI and builds the Host offline.
{
  lib,
  stdenvNoCC,
  bun,
  cacert,
  src,
}:
let
  pname = "storybook-review";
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
    outputHash = "sha256-Jo1r/vGWgF6QccpoI94sVC9vmzHcQja6Pv8URIkCAGo=";
  };
in
stdenvNoCC.mkDerivation {
  inherit pname version;
  src = source;
  nativeBuildInputs = [ bun ];
  dontConfigure = true;
  buildPhase = ''
    export HOME=$TMPDIR
    cp -R ${deps}/node_modules node_modules
    chmod -R u+w node_modules
    # Package bins use `#!/usr/bin/env node`; the sandbox has neither.
    mkdir -p $TMPDIR/bin
    ln -s ${bun}/bin/bun $TMPDIR/bin/node
    export PATH=$TMPDIR/bin:$PATH
    bun node_modules/vite/bin/vite.js build --config host/vite.config.ts
    bun build --compile --no-compile-autoload-bunfig --no-compile-autoload-dotenv --no-compile-autoload-tsconfig --no-compile-autoload-package-json --target=bun-linux-x64 cli/main.ts --outfile dist/storybook-review
  '';
  installPhase = ''
    mkdir -p $out/bin $out/share/storybook-review
    cp dist/storybook-review $out/bin/storybook-review
    cp -R host/dist $out/share/storybook-review/host
    cp schema/review.schema.json $out/share/storybook-review/review.schema.json
    cp -R skills $out/share/storybook-review/skills
  '';
  # The CLI runs inside arbitrary repositories: never autoload their
  # bunfig.toml / .env / tsconfig / package.json (flags above).
  # `bun build --compile` appends the bundle to the executable; stripping or
  # patching would corrupt it.
  dontStrip = true;
  dontPatchELF = true;
  passthru = { inherit deps; };
  meta = {
    description = "Storybook Review: device review Host, feedback service, and agent CLI";
    homepage = "https://github.com/dravengarden/storybook-review";
    mainProgram = "storybook-review";
    platforms = [ "x86_64-linux" ];
  };
}
