---
name: construct
description: Put UI design directions in front of the user on real device frames with Construct — write and register a review file (JSONC), hand over the link, iterate on the user's chat feedback, and clean up. Use when the user should look at Stories (draft variants or the live app) on desktop/iPhone/iPad/Android.
---

# Construct

Construct shows the Stories of a site built with `construct-build` on device
frames (desktop, iPhone, iPad, Android, custom) on a canvas, with full-screen
and standalone-page views; the
[construct-author skill](../construct-author/SKILL.md) has the format.
**You drive it with
the `construct` CLI.** It does not know about worktrees, branches, or
publishing; that is your job.

Feedback and design decisions happen in chat; the tool has no comments or
votes. It only shows what you registered.

## Loop

1. **Make the stories.** One board (one CSF file) per design question with
   3–5 genuinely different variants; use args for tweaks inside a direction;
   add a `Live` variant when production already has the surface.
   **Devices:** each variant appears on the devices of its Frames in the
   `*.canvas.ts` documents beside the Stories; a variant's `"devices"` in the
   review file overrides that, and the board's `"devices"` covers variants
   that declare nothing (default: desktop + iPhone).
2. **Build and serve it.** `construct-build --stories src --out out/site`, then
   publish that directory at an https origin, on Hawk with
   `hawk route publish --kind static` (see the
   `hawk-routes` skill). Do not add mouse-only affordances to mobile variants.
3. **Write the review file** next to your work, e.g.
   `<worktree>/construct.jsonc`. `construct example` prints an
   annotated template. Keep `id` stable: open Hosts and links use it.
4. **Check, then register.**

   ```bash
   construct check ./construct.jsonc      # validates file + boards/stories against the site
   construct register ./construct.jsonc
   ```

   Errors name the JSON path and suggest the fix (`did you mean …`). Fix and
   re-run `check` until it passes; `--json` gives structured errors.
5. **Sweep interactions before handoff.** From the Construct checkout
   on Hawk, run `bun tools/explore.ts --site <url> --title <board>` using
   the published origin and board title prefix. Fix findings,
   republish, and rerun the sweep before sharing the review.
6. **Hand off.** `construct open <id> [--board "Drafts/…"] [--device iphone18Pro]`
   prints the HTTPS URL on `https://construct.columbus.stormbird.xyz`
   (and a `construct://` deep link) and switches the user's open Construct
   window to it. Send the URL with one line of rationale per variant.
7. **Iterate.** The user answers in chat, naming boards and variants as the
   Host shows them. Change the stories and republish; edit the review file if
   boards/variants changed (the service reloads it within seconds, and the
   Host reloads in place on a new build). `open` again to point the user at
   what changed.
8. **Finish.** After the user decides, implement in production code, verify
   via the `Live` variant, then `construct unregister <id>` and delete
   the review file.

## States and recovery

`construct list` / `show <id>` report each review's state; the Host
shows the same with a copyable note for you.

| State | Meaning | Do |
|---|---|---|
| `ok` | rendering | — |
| `invalid` | the file or its boards/stories have errors; the last good version still renders | `construct check <file>`, fix, save |
| `missing` | the registered file is gone (e.g. worktree cleaned) | recreate it and `register`, or `unregister <id>` if finished |
| `unreachable` | the site does not answer (preview expired) | republish; update `site` if the URL changed |

- `register` refuses an invalid file and an `id` already registered from
  another existing file. Changing `id` in a registered file is an error —
  register a new file instead.
- The CLI talks to `/run/construct/agent.sock` (override with
  `CONSTRUCT_SOCKET`); if it cannot connect, the service is down — report
  that instead of retrying blindly.

## Analysing errors and performance

The Host and the service continuously record errors and performance locally
(a Vela format-2 stream at `/var/lib/construct/telemetry`, 90 days, 256 MiB;
nothing leaves Hawk). When asked to analyse or improve Construct:

```bash
construct perf --from 7d               # what is slow, its source line, and builds compared
construct telemetry --from 7d          # error/warning groups + perf percentiles
construct telemetry --from 7d --json   # same, structured
vela query --dir /var/lib/construct/telemetry --from 7d --level error --json   # raw records
vela agg --dir /var/lib/construct/telemetry --from 7d --group-by service,code
```

- Services: `construct` (server) and `construct-host` (browser).
- Errors: `server.snapshot_failed`,
  `server.request_failed`, `server.http_5xx`, `server.uncaught_exception`,
  `host.window_error`, `host.unhandled_rejection`, `host.render_error`,
  `host.story_error`, `host.api_error`. Warnings: `server.review_state`,
  `server.http_slow`, `host.sse_reconnect`, `host.sse_short`,
  `host.api_unreachable`.
- Performance (`duration_ms`, grouped by `kind`/`op`): `perf.host_boot`,
  `perf.navigation`, `perf.lcp`, `perf.inp`, `perf.cls` (score),
  `perf.stall` (blocked main thread, with `script_at` in Chromium),
  `perf.interaction`, `perf.page` (totals of a visible period),
  `perf.frame_load`, `perf.pan_frame` (p95 frame time while dragging),
  `perf.http`, `perf.snapshot_capture`, `perf.canvas_render`, `perf.service_stall`.
- Start with `construct perf`. For iPhone and iPad, stalls have no script
  (`timer`): find the cause in the Chromium rows of the same activity.
- Fix errors by count and recency; treat percentiles with fewer than ~20
  samples as anecdotes. Verify a fix with `just dev-serve` in the
  repository and compare the same queries after
  deploying.
