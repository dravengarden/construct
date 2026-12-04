---
name: storybook-canvas
description: Put UI design directions in front of the user on real device frames with Storybook Canvas — write and register a review file (JSONC), hand over the link, iterate on the user's chat feedback, and clean up. Use when the user should look at Storybook stories (draft variants or the live app) on desktop/iPhone/iPad/Android.
---

# Storybook Canvas

Storybook Canvas renders any Storybook built with
`@columbus/storybook-addon-apple-device` on device frames (desktop, iPhone,
iPad, Android, custom; browser / home-screen / native shells; software
keyboard) on a canvas, with full-screen and standalone-page views and a
Story Bar for app runtime state and story args. **You drive it with
the `storybook-canvas` CLI.** It does not know about worktrees, branches, or
publishing; that is your job.

Feedback and design decisions happen in chat; the tool has no comments or
votes. It only shows what you registered.

## Loop

1. **Make the stories.** One board (one CSF file) per design question with
   3–5 genuinely different variants; use args for tweaks inside a direction;
   add a `Live` variant when production already has the surface. In Columbus
   projects follow the `storybook-ui-review` skill (drafts under `draftRoots`,
   CSF 4). Optional `parameters.review = { question, summary, devices }` on
   the meta/story is shown in the Host.
   **Devices:** each variant appears on the devices its story declares
   (`parameters.review.devices`, else `parameters.appleDevice.defaults.device`,
   e.g. an iPad story only on an iPad frame); a variant's `"devices"` in the
   review file overrides that, and the board's `"devices"` covers variants
   that declare nothing (default: desktop + iPhone).
2. **Serve it.** Any https Storybook origin works: usually
   `storybook-preview publish --project <id> [--pre-plan --base origin/main]`
   (prints the URL), or a dev server exposed with `hawk route`. It must be
   built with the current addon, otherwise Review runs in plain mode.
   Phone and tablet frames take touch input (tap, drag-scroll with momentum,
   long press, Option-drag pinch, edge back swipe): stories should handle
   touch/pointer events like on a phone, and `@media (hover|pointer)` in CSS
   now answers for the device. Do not add mouse-only affordances to mobile
   variants.
3. **Write the review file** next to your work, e.g.
   `<worktree>/storybook-canvas.jsonc`. `storybook-canvas example` prints an
   annotated template. Keep `id` stable: open Hosts and links use it.
4. **Check, then register.**

   ```bash
   storybook-canvas check ./storybook-canvas.jsonc      # validates file + boards/stories against the Storybook
   storybook-canvas register ./storybook-canvas.jsonc
   ```

   Errors name the JSON path and suggest the fix (`did you mean …`). Fix and
   re-run `check` until it passes; `--json` gives structured errors.
5. **Sweep interactions before handoff.** From the Storybook Canvas checkout
   on Hawk, run `bun tools/explore.ts --storybook <url> --title <board>` using
   the published origin and Storybook board title prefix. Fix findings,
   republish, and rerun the sweep before sharing the review.
6. **Hand off.** `storybook-canvas open <id> [--board "Drafts/…"] [--device iphone18Pro]`
   prints the HTTPS URL (and a `storybook-canvas://` deep link) and switches
   the user's open Review window to it. Send the URL with one line of
   rationale per variant.
7. **Iterate.** The user answers in chat, naming boards and variants as the
   Host shows them. Change the stories and republish; edit the review file if
   boards/variants changed (the service reloads it within seconds, and the
   Host reloads in place on a new build). `open` again to point the user at
   what changed.
8. **Finish.** After the user decides, implement in production code, verify
   via the `Live` variant, then `storybook-canvas unregister <id>` and delete
   the review file.

## Authoring a Story Bar

- Run `storybook-canvas bar-catalog` for the schema. Write a static array
  under `parameters.review.bar`. Start with a `Bar` root and list each
  child by ID. A story's array replaces the meta array. Use `bar: false`
  to disable the bar for one story.
- Bind controls to `args.<name>` or `settings.<key>` and actions to keys
  exposed by the review runtime. Keep the most reviewed state switches first
  and aim for 3–6 inline items. Put destructive actions in the menu with
  `tone: "danger"` and a concrete confirmation prompt.
- Publish, then run `storybook-canvas check <review-file>`. Fix diagnostics
  for the named story and JSON path. “Bars not checked” indicates that
  extraction was unavailable or skipped. Recheck with the service and its
  browser available before handing off a declared bar.

## States and recovery

`storybook-canvas list` / `show <id>` report each review's state; the Host
shows the same with a copyable note for you.

| State | Meaning | Do |
|---|---|---|
| `ok` | rendering | — |
| `invalid` | the file or its boards/stories have errors; the last good version still renders | `storybook-canvas check <file>`, fix, save |
| `missing` | the registered file is gone (e.g. worktree cleaned) | recreate it and `register`, or `unregister <id>` if finished |
| `unreachable` | the Storybook does not answer (preview expired) | republish; update `storybook` if the URL changed |

- `register` refuses an invalid file and an `id` already registered from
  another existing file. Changing `id` in a registered file is an error —
  register a new file instead.
- Plain mode (no `/sbr-build.json`): rebuild the Storybook with the current
  addon; device shims and the Story Bar need the bridge.
- The CLI talks to `/run/storybook-canvas/agent.sock`; if it cannot connect,
  the service is down — report that instead of retrying blindly.

## Analysing errors and performance

The Host and the service continuously record errors and performance locally
(a Clio stream at `/var/lib/storybook-canvas/telemetry`, 14 days, 64 MiB;
nothing leaves Hawk). When asked to analyse or improve Storybook Canvas:

```bash
storybook-canvas telemetry --from 7d          # error/warning groups + perf percentiles
storybook-canvas telemetry --from 7d --json   # same, structured
clio query --dir /var/lib/storybook-canvas/telemetry --from 7d --level error --json   # raw records
clio agg --dir /var/lib/storybook-canvas/telemetry --from 7d --group-by service,code
```

- Services: `storybook-canvas` (server) and `storybook-canvas-host` (browser).
- Errors: `server.snapshot_failed`, `server.declared_devices_failed`,
  `server.request_failed`, `server.http_5xx`, `server.uncaught_exception`,
  `host.window_error`, `host.unhandled_rejection`, `host.render_error`,
  `host.story_error`, `host.api_error`. Warnings: `server.review_state`,
  `server.http_slow`, `host.bridge_missing`, `host.sse_reconnect`, `host.sse_short`,
  `host.api_unreachable`.
- Performance (`duration_ms`, grouped by `kind`/`op`): `perf.host_boot`,
  `perf.navigation`, `perf.lcp`, `perf.inp`, `perf.cls` (score),
  `perf.long_task`, `perf.frame_load`, `perf.bridge_ready`, `perf.pan_frame`
  (p95 frame time while dragging), `perf.http`, `perf.snapshot_capture`,
  `perf.declared_devices`.
- Fix errors by count and recency; treat percentiles with fewer than ~20
  samples as anecdotes. Verify a fix in the candidate stack (repository
  `tools/acceptance.ts --host-loopback`) and compare the same queries after
  deploying.
