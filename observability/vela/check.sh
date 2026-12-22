#!/usr/bin/env bash
set -euo pipefail
plans=$(dirname "$0")
stream=$(mktemp -d -p "${TMPDIR:?}")
chmod 700 "$stream"
trap 'rm -rf "$stream"' EXIT

unset VELA_SOURCES
VELA="${VELA_BIN:-$([ -x /run/current-system/sw/bin/vela ] && echo /run/current-system/sw/bin/vela || command -v vela)}"

printf '{"format":2,"retain_seconds":1209600,"rotate_seconds":3600,"segment_bytes":4194304,"max_bytes":67108864,"zstd_level":3}\n' > "$stream/policy.json"
chmod 600 "$stream/policy.json"

file="$stream/active-00000000000000000001.jsonl"

# Native Vela format-2 definitions and records, with a bad minute followed by recovery.
jq -nc '
  def resource($id; $name):
    {vela_def:"res", id:$id, resource:{attributes:{"service.name":$name}}};
  def row($s; $res; $event; $attrs; $error):
    ((1797156000 + $s) * 1000000000) as $ns |
    {time_unix_nano:$ns, received_unix_nano:$ns, res:$res, event_name:$event,
     attributes:$attrs, body:"fixture", severity_number:(if $error then 17 else 9 end),
     severity_text:(if $error then "ERROR" else "INFO" end)};
  def http($s; $status; $ms):
    row($s; 1; "perf.http"; {op:"/api/reviews",status:$status,duration_ms:$ms}; false);
  resource(1; "construct"), resource(2; "construct-host"),
  http(61; 404; 100),
  row(62; 2; "perf.navigation"; {duration_ms:500,dom_ms:320}; false),
  row(63; 2; "perf.host_boot"; {duration_ms:700,boards:8}; false),
  row(64; 2; "perf.pan_frame"; {duration_ms:22,frames:30}; false),
  row(65; 2; "perf.pan_frame"; {duration_ms:33,frames:20}; false),
  row(66; 2; "perf.frame_load"; {duration_ms:400}; false),
  row(67; 2; "perf.bridge_ready"; {duration_ms:100}; false),
  http(121; 502; 1200), http(122; 503; 800),
  row(123,124; 1; "server.snapshot_failed"; {}; true),
  row(125,126; 2; "host.story_error"; {}; true),
  http(181; 200; 200),
  row(182,183; 1; "perf.snapshot_capture"; {duration_ms:650}; false),
  row(184; 2; "host.frame_recovered"; {had_toast:true}; false),
  row(185; 2; "host.frame_recovered"; {had_toast:false}; false)
' > "$file"
chmod 600 "$file"

"$VELA" schema --dir "$stream" --json |
  jq -e '.coverage == "complete" and .paths.event_name.present == 18'
check_plan() {
  local plan="$plans/$1.toml"
  "$VELA" plan check --file "$plan" --json | jq -e '.ok'
  "$VELA" plan run --dir "$stream" --file "$plan" --to 1797156360000 --json |
    jq -e "def group(\$k): [.results[] | select(.key == \$k) | .values | map_values(.value)][0];
           .coverage == \"complete\" and ($2)"
}
check_plan http 'group(["/api/reviews"]) | .requests == 4 and .client_errors == 1 and
  .server_errors == 2 and .error_rate == 0.75 and .peak_ms == 1200 and .latency.counts == [1,1,0,1,1,0]'
check_plan performance 'group(["perf.navigation"]).peak_dom_ms == 320 and
  group(["perf.host_boot"]).peak_boards == 8 and group(["perf.pan_frame"]).total_frames == 50 and
  group(["perf.frame_load"]).peak_ms == 400 and group(["perf.bridge_ready"]).peak_ms == 100 and
  group(["perf.snapshot_capture"]).peak_ms == 650'
check_plan failures 'group([]) | .errors == 4 and .error_rate == (4/18) and
  .story_errors == 2 and .toast_rate == 0.5 and .cdp_failure_rate == 0.5'

"$VELA" rule check --config "$plans/replay.toml" --json | jq -e '.ok'
for rule in http-5xx snapshot-errors story-errors; do
  "$VELA" replay --config "$plans/replay.toml" --dir "$stream" --rule "$rule" \
    --since 1797156000000 --until 1797156360000 --mode recompute --json |
    jq -e '.coverage == "complete" and [.transitions[].firing] == [true,false]'
done
