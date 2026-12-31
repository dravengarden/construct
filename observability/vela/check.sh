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
  jq -e '.coverage == "complete" and .paths.event_name.present == 17'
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
  group(["perf.frame_load"]).peak_ms == 400 and
  group(["perf.snapshot_capture"]).peak_ms == 650'
check_plan failures 'group([]) | .errors == 4 and .error_rate == (4/17) and
  .story_errors == 2 and .toast_rate == 0.5 and .cdp_failure_rate == 0.5'

# Every question of `construct perf` against known records.
sql=$(mktemp -d -p "${TMPDIR:?}")
chmod 700 "$sql"
trap 'rm -rf "$stream" "$sql"' EXIT
cp "$stream/policy.json" "$sql/"
jq -nc '
  def row($s; $res; $event; $attrs):
    ((1797156000 + $s) * 1000000000) as $ns |
    {time_unix_nano:$ns, received_unix_nano:$ns, res:$res, event_name:$event, attributes:$attrs,
     body:"fixture", severity_number:9, severity_text:"INFO"};
  def host($s; $event; $attrs): row($s; 2; $event; {form:"phone",engine:"webkit",view:"overview",build:"host-b",
    automated:false} + $attrs);
  {vela_def:"res", id:1, resource:{attributes:{"service.name":"construct"}}},
  {vela_def:"res", id:2, resource:{attributes:{"service.name":"construct-host"}}},
  host(1; "perf.pan_frame"; {gesture:"pan",duration_ms:40,p50_ms:17,max_ms:90,hitch_ms:100,total_ms:1000}),
  host(2; "perf.pan_frame"; {gesture:"pan",duration_ms:17,p50_ms:17,max_ms:17,hitch_ms:0,total_ms:1000}),
  host(3; "perf.stall"; {kind:"gesture",phase:"active",detector:"timer",duration_ms:300}),
  host(4; "perf.stall"; {engine:"blink",kind:"gesture",phase:"active",detector:"frame",script_type:"user-callback",
    script_at:"host/src/Canvas.tsx:9",script_ms:80,duration_ms:100}),
  host(5; "perf.interaction"; {kind:"pointer",part:"frame",duration_ms:240,input_ms:10,handler_ms:200,present_ms:30}),
  host(6; "perf.frame_load"; {kind:"phone",mode:"page",outcome:"completed",duration_ms:400}),
  host(7; "perf.frame_load"; {kind:"phone",mode:"page",outcome:"abandoned",duration_ms:9000}),
  host(8; "perf.page"; {duration_ms:120000,stall_ms:300,interactions:4,slow_interactions:1}),
  host(9; "perf.page"; {build:"host-a",automated:true,duration_ms:60000,stall_ms:60000}),
  row(10; 1; "perf.canvas_render"; {kind:"web",duration_ms:900,wait_ms:5000})
' > "$sql/active-00000000000000000001.jsonl"
chmod 600 "$sql/active-00000000000000000001.jsonl"
check_sql() {
  "$VELA" sql --dir "$sql" --objects --json "$(cat "$plans/sql/$1.sql")" |
    jq -e ".coverage == \"complete\" and (.rows | $2)"
}
check_sql smoothness 'length == 1 and .[0].n == 2 and .[0].hitch_pct == 5 and .[0].worst_ms == 90'
check_sql stalls 'map(.source) == ["timer", "host/src/Canvas.tsx:9"] and .[0].total_ms == 300'
check_sql interactions 'length == 1 and .[0].handler_ms == 200 and .[0].part == "frame"'
check_sql loads 'length == 2 and .[0].p95_wait_ms == 5000 and .[1].n == 1 and .[1].p50_ms == 400'
check_sql builds 'map(.build) | unique == ["host-b"]'
check_sql builds 'map(select(.engine == "webkit"))[0] | .stall_ms_per_min == 150 and .hitch_pct == 5 and .slow_interactions == 1'

"$VELA" rule check --config "$plans/replay.toml" --json | jq -e '.ok'
for rule in http-5xx snapshot-errors story-errors; do
  "$VELA" replay --config "$plans/replay.toml" --dir "$stream" --rule "$rule" \
    --since 1797156000000 --until 1797156360000 --mode recompute --json |
    jq -e '.coverage == "complete" and [.transitions[].firing] == [true,false]'
done
