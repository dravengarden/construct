# Evaluate the service options and exercise the installed artifacts.
{
  lib,
  runCommand,
  runtimeShell,
  git,
  construct,
  serviceConfig,
}:
let
  cfg = serviceConfig.services.construct;
  unit = serviceConfig.systemd.services.construct;
in
assert construct.pname == "construct";
assert construct.meta.mainProgram == "construct";
assert builtins.attrNames cfg == [
  "agentUids"
  "cdpUrl"
  "enable"
  "hostOrigin"
  "package"
  "port"
  "routerSuffixes"
  "routerUrl"
  "user"
  "velaPackage"
];
assert cfg.hostOrigin == "https://construct.columbus.stormbird.xyz";
assert cfg.port == 47621;
assert cfg.package == construct;
assert unit.environment.CONSTRUCT_HOST_ORIGIN == cfg.hostOrigin;
assert unit.environment.CONSTRUCT_HOST_DIR == "${construct}/share/construct/host";
assert unit.serviceConfig.ExecStart == "${lib.getExe construct} serve";
assert unit.serviceConfig.StateDirectory == "construct";
assert unit.serviceConfig.RuntimeDirectory == "construct";
runCommand "construct-installed" { nativeBuildInputs = [ git ]; } ''
  set -eu
  bin=${construct}/bin
  share=${construct}/share/construct
  test -x "$bin/construct"
  grep -F '<title>Construct</title>' "$share/host/index.html"
  grep -F '"name": "Construct"' "$share/host/manifest.webmanifest"
  grep -F '"short_name": "Construct"' "$share/host/manifest.webmanifest"
  grep -F '"$id": "construct/review.schema.json"' "$share/review.schema.json"
  grep -Fx 'name: construct' "$share/skills/construct/SKILL.md"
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
  test -s "$format/dist/site/iframe.html"
  test -x "$format/dist/index-canvas"
  "$format/dist/index-canvas" "$format/conformance/example/overview.canvas.ts" >index.json
  grep -F '"module": "./task.stories"' index.json
  echo "Locked P1 format, knowledge, skills and executable indexer installed"

  "$bin/construct" example >"$TMPDIR/construct example.jsonc"
  "$bin/construct" --help >/dev/null
  "$bin/construct" check "$TMPDIR/construct example.jsonc" --offline --json
  if "$bin/construct" check --json; then exit 1; fi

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

  touch "$out"
''
