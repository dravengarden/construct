---
description: Read-only Construct Vela LogFs diagnostics, bounded compute plans and offline replay.
---

# Vela telemetry

## Find what is slow

`construct perf --from 7d` asks the questions in
[observability/vela/sql](../observability/vela/sql/) with `vela sql`. Use `--json` for
analysis and `--dir` for another stream. Pages under automation are left out.

| Section | Question | Read it as |
| --- | --- | --- |
| smoothness | Do pan and zoom keep up? | `hitch_pct` is the share of gesture time in which a frame was late. It compares 60 and 120 Hz displays. |
| stalls | What blocks the main thread? | Sorted by total time. `source` is a file and line in Chromium. `layout_ms` is style and layout, `forced_ms` a layout that a script forced. |
| interactions | Where does the latency of a tap go? | `input_ms` waits for other work, `handler_ms` is our handler, `present_ms` is render and paint. |
| loads | What does the reviewer wait for? | `p95_wait_ms` is time in the capture queue. |
| builds | Did a release help? | `stall_ms_per_min` and `hitch_pct` for each build, newest first. |

WebKit reports no scripts. A timer that fires late shows a stall there, and its
`source` is `timer`: take the cause from the same activity in Chromium. A stall
with the source `same-origin-descendant` or `cross-origin-descendant` is the work of a story, not of the Host.
React runs renders from its scheduler, so `scheduler.production.js` means a slow render: `during` says which
action caused it, and a trace in Chrome says which component.
Do not compare engines with each other, and treat fewer than 20 samples as anecdotes.

Work on one row at a time: note the build, change the code, deploy, use the
Host as before, then compare the two rows in `builds`.

## Summaries and plans

Use `construct telemetry --from 24h --json` for a local summary. It reads
unsealed `active-*.jsonl` generations directly, decodes sealed Vela `VLC1`
segments (`seg-*.col`) via `vela query`, keeps diagnostics from orphaned
records, and flags affected summaries as partial. For coverage and grouped
measurements, run these read-only commands on Hawk from the repository root.
Vela exits 3 for partial results. Inspect `coverage` and `reasons` before
interpreting any value.

```bash
dir=/var/lib/construct/telemetry
plans=observability/vela
vela schema --dir "$dir" --json
for name in http performance failures; do
  vela plan check --file "$plans/$name.toml" --json
  vela plan run --dir "$dir" --file "$plans/$name.toml" --json
done
```

Add `--from 24h` or explicit `--from` and `--to` epoch milliseconds to
limit the scan. The cel-v1 plans default to retained history.

- **http** groups `perf.http` by route template (32 groups), with a latency
  histogram, maximum, 4xx and 5xx counts and their combined request share.
  This covers instrumented API calls. Snapshot downloads are excluded.
- **performance** groups five events by structural name. Compare duration
  maxima within each event. Navigation also reports DOM time, Host boot
  reports board count, and Canvas pan reports summed frames and peak
  per-gesture p95 frame gap. Frame load and successful
  snapshot capture use elapsed time. Inapplicable measures are null.
- **failures** measures error-level rows over all records, recoveries with
  `had_toast` over frame recoveries, and `server.snapshot_failed` over failed
  plus successful snapshot captures. This last measure covers the whole CDP
  capture path and cannot isolate transport failures. Story errors are
  counted separately. Check denominators before using rates, which default
  to zero for empty populations.

## Offline checks

On Hawk the dev shell inherits Vela and jq from PATH (preferring
`/run/current-system/sw/bin/vela` when present). Run
`nix develop -c just verify-vela` or `bash observability/vela/check.sh`
with TMPDIR set. The full verification gate includes this check. The script
creates an isolated format-2 LogFs stream (`policy.json` with `"format": 2`
and `vela_def` definitions), verifies complete schema and plan coverage,
checks exact measurements and replays all three RuleV1 rules.
Each rule fires on two or more failures in a minute and clears on a
subsequent populated minute with zero failures. The fixture checks both
transitions. The configuration has no actions and is for offline use only.

```bash
vela rule check --config observability/vela/replay.toml --json
# Set stream, since_ms and until_ms for a local offline sample.
for rule in http-5xx snapshot-errors story-errors; do
  vela replay --config observability/vela/replay.toml --dir "$stream" \
    --rule "$rule" --since "$since_ms" --until "$until_ms" --mode recompute --json
done
```

## Format-2 migration note

Construct migrated from legacy Clio storage (`seg-*.jsonl.zst`, `clio_def`) to
Vela format 2 (`policy.json` `"format": 2`, `vela_def`, `VLC1` `seg-*.col` +
`seg-*.idx.json`) on 2026-12-22. The writer strips caller-supplied `event_name`
and `legacy.code` attributes to prevent shadowing; plans and rules bind
`attr = "event_name"` directly.
