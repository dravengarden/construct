---
description: Read-only Construct LogFs diagnostics, bounded compute plans and offline replay.
---

# Clio telemetry

Use `construct telemetry --from 24h --json` for a local summary. It keeps
diagnostics from orphaned records and flags affected summaries as partial.
For coverage and grouped measurements, run these read-only commands on Hawk
from the repository root. Clio exits 3 for partial results. Inspect
`coverage` and `reasons` before interpreting any value.

```bash
dir=/var/lib/construct/telemetry
plans=observability/clio
clio schema --dir "$dir" --json
for name in http performance failures; do
  clio plan check --file "$plans/$name.toml" --json
  clio plan run --dir "$dir" --file "$plans/$name.toml" --json
done
```

Add `--from 24h` or explicit `--from` and `--to` epoch milliseconds to
limit the scan. The cel-v1 plans default to retained history.

- **http** groups `perf.http` by route template (32 groups), with a latency
  histogram, maximum, 4xx and 5xx counts and their combined request share.
  This covers instrumented API calls. Snapshot downloads are excluded.
- **performance** groups six events by structural name. Compare duration
  maxima within each event. Navigation also reports DOM time, Host boot
  reports board count, and Canvas pan reports summed frames and peak
  per-gesture p95 frame gap. Frame load, bridge readiness and successful
  snapshot capture use elapsed time. Inapplicable measures are null.
- **failures** measures error-level rows over all records, recoveries with
  `had_toast` over frame recoveries, and `server.snapshot_failed` over failed
  plus successful snapshot captures. This last measure covers the whole CDP
  capture path and cannot isolate transport failures. Story errors are
  counted separately. Check denominators before using rates, which default
  to zero for empty populations.

## Offline checks

On Hawk the dev shell inherits Clio and jq from PATH. Run
`nix develop -c just verify-clio` or `bash observability/clio/check.sh`
with TMPDIR set. The full verification gate includes this check. The script
creates an isolated native LogFs stream, verifies complete schema and plan
coverage, checks exact measurements and replays all three RuleV1 rules.
Each rule fires on two or more failures in a minute and clears on a
subsequent populated minute with zero failures. The fixture checks both
transitions. The configuration has no actions and is for offline use only.

```bash
clio rule check --config observability/clio/replay.toml --json
# Set stream, since_ms and until_ms for a local offline sample.
for rule in http-5xx snapshot-errors story-errors; do
  clio replay --config observability/clio/replay.toml --dir "$stream" \
    --rule "$rule" --since "$since_ms" --until "$until_ms" --mode recompute --json
done
```

## Hawk audit on 2026-12-14

Clio 0.3.0 (4f73a9e) returned `partial` with the sole reason
`89 unreadable or damaged files` for schema and all three plans above.

| Scan | Observed partial results |
| --- | --- |
| schema | 15,522 records, including 9,541 with unknown service |
| http | 2,333 requests across seven routes, 11 client errors, zero server errors |
| performance | Six groups, 4,567 ms peak DOM, 4,806 pan frames, eight boards at peak, 589 captures |
| failures | 111 errors, 18 story errors, zero of four recoveries with toast, zero failed captures |

**Generation conflicts.** Read-only inspection found 47 raw active files,
all lacking resource definitions and sharing a generation with a sealed
segment of different raw length. Their last receipt was December 11 at
22:32 UTC, before 96f48f0 on December 13. Clio's LogFs listing counts each
conflict once. The 42 longer active files are also decoded and count again
for unresolved resources. The five shorter ones (57 rows) are skipped.
Thus 47 + 42 explains the reported 89. All 194 compressed payloads decoded
with both definitions and valid references. In scratch copies, schema over
the sealed pairs alone was complete (5,981 records), as was generation 194
alone (six records after the December 13 15:04:32 UTC service start).
Even a live scan bounded to that start reported the historical conflicts.
No new handoff failure was observed in this small sample. The unit suite
also exercises repeated real seals. Leave the live stream to its owner.

**Event names.** No raw record contained `attributes.event_name`. Clio's
`clio-core/src/record.rs` projects the native top-level event into query
fields. Even the isolated healthy generation therefore suggests
`event_name` for `attributes.event_name` and `event_name_2` for `event_name`.
The writer now strips caller-supplied `event_name` and `legacy.code`
attributes to prevent shadowing. Plans and rules bind `attr = "event_name"`
directly. The two generated schema aliases remain a Clio presentation
detail. Never depend on their order.
