# P0 compatibility: evaluate both option names and exercise installed artifacts.
{
  lib,
  runCommand,
  runtimeShell,
  git,
  construct,
  canonicalConfig,
  legacyConfig,
}:
let
  cfg = canonicalConfig.services.construct;
  legacyCfg = legacyConfig.services.construct;
  unit = canonicalConfig.systemd.services.construct;
  legacyUnit = legacyConfig.systemd.services.construct;
  migrationCommand = unit.serviceConfig.ExecStartPre;
  migrationScript = lib.removePrefix "+" (lib.removeSuffix " /var/lib" migrationCommand);
in
assert construct.pname == "construct";
assert construct.meta.mainProgram == "construct";
assert builtins.attrNames cfg == [
  "agentUids"
  "cdpUrl"
  "enable"
  "hostOrigin"
  "legacyOrigins"
  "package"
  "port"
  "routerSuffixes"
  "routerUrl"
  "user"
  "velaPackage"
];
assert cfg.hostOrigin == "https://construct.columbus.stormbird.xyz";
assert cfg.legacyOrigins == [
  "https://storybook-canvas.columbus.stormbird.xyz"
  "https://storybook-review.columbus.stormbird.xyz"
];
assert cfg.port == 47621;
assert cfg.package == construct;
# The old subtree must forward its explicit settings as well as default fields.
assert legacyCfg == (cfg // { port = 47622; });
assert legacyConfig.services.storybook-canvas.port == legacyCfg.port;
assert !(canonicalConfig.systemd.services ? storybook-canvas);
assert !(legacyConfig.systemd.services ? storybook-canvas);
assert unit.environment.SBR_HOST_ORIGIN == cfg.hostOrigin;
assert unit.environment.SBR_HOST_DIR == "${construct}/share/construct/host";
assert unit.environment.SBR_LEGACY_ORIGINS == lib.concatStringsSep "," cfg.legacyOrigins;
assert legacyUnit.environment.SBR_PORT == "47622";
assert unit.serviceConfig.ExecStart == "${lib.getExe construct} serve";
assert legacyUnit.serviceConfig.ExecStart == unit.serviceConfig.ExecStart;
assert unit.serviceConfig.StateDirectory == "construct";
assert unit.serviceConfig.RuntimeDirectory == "construct";
assert legacyUnit.serviceConfig.StateDirectory == "construct";
assert legacyUnit.serviceConfig.RuntimeDirectory == "construct";
assert lib.hasPrefix "+" migrationCommand && lib.hasSuffix " /var/lib" migrationCommand;
runCommand "construct-rename-compat" { nativeBuildInputs = [ git ]; } ''
  set -eu
  bin=${construct}/bin
  share=${construct}/share/construct
  test -x "$bin/construct"
  test -x "$bin/storybook-canvas"
  grep -F '<title>Construct</title>' "$share/host/index.html"
  grep -F '"name": "Construct"' "$share/host/manifest.webmanifest"
  grep -F '"short_name": "Construct"' "$share/host/manifest.webmanifest"
  grep -F '"$id": "construct/review.schema.json"' "$share/review.schema.json"
  grep -Fx 'name: construct' "$share/skills/construct/SKILL.md"
  test ! -e "$share/skills/storybook-canvas"
  grep -Fx 'name: construct-author' "$share/skills/construct-author/SKILL.md"
  for area in avalonia effect csf4 practice; do
    test -s "$share/knowledge/$area/README.md"
  done
  test -s "$share/knowledge/README.md"
  test -s "$share/avalonia/frame-bootstrap.js"
  test -s "$share/dotnet/nuget/Construct.Avalonia.0.1.0.nupkg"
  format="$share/packages"
  test -s "$format/bun.lock"
  for package in construct-runtime construct-core construct-react device-catalogue; do
    test -s "$format/$package/package.json"
    test -s "$format/$package/src/index.ts"
  done
  test -s "$format/dist/renderer/conformance/frame.html"
  test -s "$format/dist/storybook/iframe.html"
  test -x "$format/dist/index-canvas"
  "$format/dist/index-canvas" "$format/conformance/example/overview.canvas.ts" >index.json
  grep -F '"module": "./task.stories"' index.json
  echo "Locked P1 format, knowledge, skills and executable indexer installed"

  compare_cli() {
    local expected=$1
    shift
    local canonicalStatus=0 legacyStatus=0
    "$bin/construct" "$@" >canonical.out 2>canonical.err || canonicalStatus=$?
    "$bin/storybook-canvas" "$@" >legacy.out 2>legacy.err || legacyStatus=$?
    test "$canonicalStatus" -eq "$expected"
    test "$legacyStatus" -eq "$expected"
    cmp canonical.out legacy.out
    test ! -s canonical.err
    printf '%s\n' 'storybook-canvas is deprecated; use construct instead.' >warning
    cmp warning legacy.err
  }

  compare_cli 0 --help
  # Forward arguments with spaces and preserve machine-readable output.
  "$bin/construct" example >"$TMPDIR/construct example.jsonc"
  compare_cli 0 check "$TMPDIR/construct example.jsonc" --offline --json
  compare_cli 2 check --json

  # The installed CLI must work in a repository that installed nothing: shared
  # packages come from the format workspace beside the binary. The route command
  # refuses, so reaching it proves the renderer loaded and bound its listener.
  repo="$TMPDIR/adopter"
  mkdir -p "$TMPDIR/home"
  export HOME="$TMPDIR/home"
  cp -R "$format/conformance" "$repo"
  chmod -R u+w "$repo"
  rm -rf "$repo/example/measurement" "$repo/avalonia" "$repo/avalonia-headless-check"
  echo '{"name":"adopter","private":true,"type":"module"}' >"$repo/package.json"
  git init -q "$repo"
  (cd "$repo" && "$bin/construct" check example/overview.canvas.ts --offline --json) >check.json || {
    cat check.json
    exit 1
  }
  cat >"$TMPDIR/hawk" <<EOF
  #!${runtimeShell}
  echo "\$*" >>$TMPDIR/hawk.calls
  echo refused >&2
  exit 1
  EOF
  chmod 0755 "$TMPDIR/hawk"
  echo '{}' >"$TMPDIR/routes.json"
  devStatus=0
  (cd "$repo" && CONSTRUCT_G_ROUTE=1 CONSTRUCT_HAWK_ROUTE_BIN="$TMPDIR/hawk" \
    CONSTRUCT_HAWK_ROUTE_CONFIG="$TMPDIR/routes.json" "$bin/construct" dev) >dev.out 2>dev.err || devStatus=$?
  cat dev.out dev.err
  test "$devStatus" -ne 0
  grep -F ' claim ' "$TMPDIR/hawk.calls"
  echo "Installed check and dev resolve their own format workspace"

  # Invoke the actual ExecStartPre migration script against isolated state
  # parents. Never touch the machine's /var/lib.
  migrate_state() {
    ${lib.escapeShellArg migrationScript} "$1"
  }

  root="$TMPDIR/from-canvas"
  mkdir -p "$root"/{construct,storybook-canvas/telemetry,storybook-review}
  printf newer >"$root/storybook-canvas/registry.sqlite"
  chmod 0600 "$root/storybook-canvas/registry.sqlite"
  printf old-log >"$root/storybook-canvas/telemetry/active.jsonl"
  printf secret >"$root/storybook-canvas/.secret"
  printf older >"$root/storybook-review/registry.sqlite"
  migrate_state "$root"
  cmp "$root/storybook-canvas/registry.sqlite" "$root/construct/registry.sqlite"
  cmp "$root/storybook-canvas/telemetry/active.jsonl" "$root/construct/telemetry/active.jsonl"
  cmp "$root/storybook-canvas/.secret" "$root/construct/.secret"
  test "$(stat -c %a "$root/construct/registry.sqlite")" = 600
  test "$(cat "$root/storybook-review/registry.sqlite")" = older

  # A restart must not overwrite or merge into the live directory.
  printf live >"$root/construct/registry.sqlite"
  printf stale >"$root/storybook-canvas/another-file"
  migrate_state "$root"
  test "$(cat "$root/construct/registry.sqlite")" = live
  test ! -e "$root/construct/another-file"

  root="$TMPDIR/from-review"
  mkdir -p "$root"/{construct,storybook-review}
  printf older >"$root/storybook-review/feedback.sqlite"
  migrate_state "$root"
  cmp "$root/storybook-review/feedback.sqlite" "$root/construct/feedback.sqlite"

  root="$TMPDIR/from-review-with-empty-canvas"
  mkdir -p "$root"/{construct,storybook-canvas,storybook-review}
  printf older >"$root/storybook-review/feedback.sqlite"
  migrate_state "$root"
  cmp "$root/storybook-review/feedback.sqlite" "$root/construct/feedback.sqlite"

  mkdir -p "$TMPDIR/fresh/construct"
  migrate_state "$TMPDIR/fresh"
  test -z "$(ls -A "$TMPDIR/fresh/construct")"

  echo "Construct rename compatibility checks passed"
  touch "$out"
''
