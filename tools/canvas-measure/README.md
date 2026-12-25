# Local overview fluency

Run on Hawk in the pinned development shell. Set `ADOPTER` to the absolute
path of the adopter worktree. Keep the output directory outside the repository.
The harness uses the built Host, a temporary service registry and agent socket,
the actual dev CLI with a loopback route double, and separate Chromium processes
for the Host and capture lanes. It makes no deployed service or route changes.

```bash
export RECEIPT="$(mktemp -d "$TMPDIR/fluency.XXXXXX")"
nix develop
bun install --frozen-lockfile
just format-deps
(cd packages && bun run build:index)
just build-host
export CONSTRUCT_INDEX_BIN="$PWD/packages/dist/index-canvas"
export CONSTRUCT_CHROMIUM="$(nix build --no-link --print-out-paths --impure --expr \
  "(builtins.getFlake \"git+file://$PWD\").inputs.nixpkgs.legacyPackages.x86_64-linux.chromium")/bin/chromium"
bun tools/canvas-measure/run.ts fluency "$RECEIPT/synthetic"
bun tools/canvas-measure/run.ts fluency "$RECEIPT/adopter" "$ADOPTER"
```

Each command runs three independent trials. The generated workload contains
80 Frames. For the adopter workload the harness locates the 78-Frame Canvas,
copies its project including installed dependencies into a disposable Git
tree and removes unrelated Canvas declarations there. All edits and owner
processes use that copy. The harness fills the store, restarts dev and opens
a fresh Host context at 1920 × 1080, DPR 1. It records Linux load averages,
Chromium version, navigation through visible image decode, state batch sizes,
overview iframe count and capture starts. The two successive warm selections
report script resource timing bytes including transfer overhead. Enter to a
visible ready iframe measures warm promotion.

The gesture trace contains 120 pan and 120 zoom wheel updates driven by rAF.
Each interval includes the overlap of Chromium main-thread RunTask spans
with consecutive user timing marks. Pan intervals use the rAF timestamps.
The edit clock starts before the first Story file write and ends when the
first Frame displays a different decoded image URL after a visible decorator edit. Keep all `run-N.json`
files and `summary.json`. Percentiles are nearest rank over pooled samples.
Timing limits are manual acceptance criteria only.

## Hawk receipt for the static overview

Chromium 158.0.8127.88 on Linux x86-64. Commit `5f414ad` ran interleaved with
its parent change `ee6e8c9` as a control: four runs per commit for the adopter
and three for the generated Canvas. Each run started once the one-minute load
was at most 24 on 24 cores. Durations are in milliseconds, pooled p95, with p99
for work and the maximum for intervals in parentheses.

| Metric | 80 Frames | Adopter Canvas | Adopter control | Limit |
| --- | --- | --- | --- | --- |
| Stored open | 376 | 578 | 490 | 1,000 |
| Pan and zoom work | 3.00 (3.43) | 3.91 (5.03) | 4.10 (5.45) | 4 (8.3 p99) |
| Pan interval | 16.7 (16.8) | 16.8 (33.4) | 16.8 (33.4) | 17.5 (50 max) |
| Warm open | 42 | 68 | 44 | 300 |
| Story edit | 1227 | 2220 | 2533 | 3,000 |
| Restart captures | 0 | 0 | 0 | 0 |
| Unselected overview iframes | 0 | 0 | 0 | 0 |

One-minute load at navigation was 16 to 21 for the generated Canvas, 16 to 30
for the adopter and 9 to 23 for the control. Adopter work has little headroom:
zoom alone pools to 4.11 ms, and two of the four adopter runs exceed 4 ms for
zoom.

An earlier set of three runs per workload on `5f414ad` missed limits under
contention. With load between 56 and 69 the adopter reached 1209.7 ms for
stored open, 8.36 ms for zoom work and 3998.5 ms for a Story edit, while its
one run at load 14 met every limit. The generated Canvas missed the work limit
(5.034 ms) and the interval maximum (66.6 ms). The trace counts wall time inside
main-thread tasks, including preemption, so timing rows are only comparable at
similar load. One fill in that set stopped at 81 captures instead of 78. It did
not recur in the seven later runs of the commit and its cause is unknown.

The first batch contained all members in each run. The gate separately
checks gesture commits, per-key completion refresh and edit capture scope.

| Adopter run | Cold script decoded (B) | Cold transfer (B) | Second transfer (B) |
| --- | --- | --- | --- |
| 1 | 5874145 | 2543223 | 31722 |
| 2 | 5874157 | 2543242 | 31722 |
| 3 | 5874187 | 2543553 | 31722 |
| 4 | 5874145 | 2543191 | 31722 |

Script limits are 12 MB decoded, 3 MB transferred and under 200 kB on the second Frame.

# T12 preliminary measurement

Run this harness from the Construct task worktree with a deployed P2 Host and
the recorded G-route authorization. The owner CLI starts the worktree Vite
renderer and uses the real Hawk claim adapter. The harness uses the fixed
Construct HTTPS Host, its real agent socket and the regular Canvas document.
The manual harness is outside the local verification gates.

The queue Canvas presents two banks of six real CSF Scenes, each with a typed
Script and a real Effect Fixture. The largest provider generates 96 tasks and
loads them after 150 ms. Two comparison Variants replace the input View in
separate scoped graphs. A dedicated Canvas exercises a nonsettling loader.
The owner worktree provides the source, exact layout and write fence for each
run. The harness temporarily links the already installed locked format
dependencies into the root lookup location used by the Vite optimizer.

## Hawk desktop

Resolve `CONSTRUCT_CHROMIUM` to the pinned binary using the Chromium build
expression in `packages/verify-canvas.sh`. Set `ACCEPTANCE_ROOT` to the Construct
acceptance receipt directory on Hawk. Run in a foreground shell.

```bash
(
  t12_tmp="$(mktemp -d -p "$TMPDIR" t12.XXXXXX)"
  trap 'rm -r -- "$t12_tmp"' EXIT
  TMPDIR="$t12_tmp" nix develop -c env TMPDIR="$t12_tmp" CONSTRUCT_G_ROUTE=1 \
    "CONSTRUCT_CHROMIUM=$CONSTRUCT_CHROMIUM" bun tools/canvas-measure/run.ts desktop \
    "$ACCEPTANCE_ROOT/t12-desktop-${t12_tmp##*.}"
)
```

Each run uses a fresh Chrome profile, owner incarnation and Vite cache. Chrome
uses its native desktop viewport with a 1920 by 1080 window request. The
recorder logs the actual CSS viewport, DPR and browser build. It derives cold
timings from navigation time origin and ready states, and warm timings from
gesture end to the requested ready set. It keeps individual rAF intervals,
pool states, renderer lifecycle observations and failures. A document reload
during settle invalidates that interval because the clock origin changed.
Linux memory
checkpoints use CDP process ids, `/proc/<pid>/smaps_rollup` and the Host JS heap.
PSS, RSS and JS heap stay separate. Two pans with explicit injected main-thread
load exercise tier changes in their own marked interval.

The desktop harness uses trusted pointer input for the drag and wheel pans.
During a held drag it activates the regular Fixture and device controls from
the browser console context so that the actual pointer stays captured.
The sidecar operation goes through the Host's layout request and the serving
owner writer. The receipt includes the committed byte hash and CLI restore.

## Physical-device window

Start this command when the planner and owner have a window ready. It prints
the exact URLs for the selected worktree to stdout and `urls.json`.
Use the `device-bootstrap.js` created for that window, which embeds the
verified current dev origin and receipt batch. The CLI renews the 30-second
claim while the window is running. Ctrl-C ends the foreground process and
releases the exact claim. A new window generates a fresh claim and bootstrap.
The Canvas links are stable within the same worktree.

```bash
(
  t12_tmp="$(mktemp -d -p "$TMPDIR" t12.XXXXXX)"
  trap 'rm -r -- "$t12_tmp"' EXIT
  TMPDIR="$t12_tmp" nix develop -c env TMPDIR="$t12_tmp" CONSTRUCT_G_ROUTE=1 \
    bun tools/canvas-measure/run.ts devices "$ACCEPTANCE_ROOT/t12-devices-${t12_tmp##*.}" 15
)
```

Repeat each target in three independent tabs or app lifetimes. Relaunch the
owner window before a cold Vite graph attempt and install the new bootstrap.
Record cache state in each attempt. When several attempts share an owner
window, record the later Vite graph as warm. Budget 10–15 minutes per target
once Web Inspector and the devices are ready.

| Target | Open the URL | Device setup and input |
| --- | --- | --- |
| MacBook desktop | `overview`, then `first` for the focus test | Use Safari at its actual desktop viewport. Pan and pinch on the trackpad. |
| iPad Safari | `first`, then Back to Canvas | Inspect Safari from the Mac Develop menu. Hold the iPad in its real orientation, pan with one finger and pinch with two. |
| iPhone Safari | `first`, then Back to Canvas | Inspect the real Safari tab remotely. Run the pan, pinch and native keyboard steps in portrait. Record a landscape attempt separately when exercised. |
| iOS WKWebView | `first` in the operator's inspectable WKWebView app | Select the app's WebView in Safari Develop. Use a real iPhone and record the app/build. The app must expose `WKWebView.isInspectable` for the measurement. |

Keep Web Inspector open. In Sources, create an **Inspector Bootstrap Script**
and paste the whole generated script. Reload or open the exact Canvas URL.
The bootstrap observes the document before the app runs, then follows only
the fixed Host and this window's renderer. Check that
`constructMeasure.snapshot()` returns the current session and pool. If the
observer was installed after the page load, label the attempt as warm or
partial. [Enable Web Inspector](https://webkit.org/web-inspector/enabling-web-inspector/)
[Inspector Bootstrap Script](https://webkit.org/web-inspector/inspector-bootstrap-script/)
[Inspectable WKWebView](https://webkit.org/blog/13936/)

1. Open the chosen URL and wait for the first Scene. In the top-level Console,
   call `constructMeasure.mark("ready", { model: "...", os: "...", browser: "...", cache: "cold-graph" })`
   with the actual values. For an unresolved Frame, mark `wait-failed` with
   elapsed time and the visible status, then upload that attempt.
2. From Canvas overview, locate **Queue A** and **Queue B** using the zoom
   menu's **Zoom to fit** when needed. Use a sustained pan between the banks
   and pinch around one group. On touch, tap a tile and use **Focus selected
   frame** or double-tap to enter the live Stage. Use **Back to Canvas** and
   focus the other bank. Record at least four reassignments per run. During
   one sustained pan, coordinate one edit to the measurement View with the
   planner so the next graph update waits for gesture settle. While the
   pan is active, the planner can append an inert comment in the task
   worktree with the following command. The run restores that file at
   teardown.

   ```bash
   printf '\n// T12 physical HMR %s\n' "$(date -u +%FT%TZ)" >> \
     packages/conformance/example/measurement/input.view.tsx
   ```
3. In a focused Frame, use **Fixture** to choose **huge**, then **Latency:
   slow**. Change the **Device** from iPad mini to **iPad Pro 11"** and return
   to Canvas. Compare the Base, compact and spacious Variants using **Compare**,
   **Clear Fixture override**, and the common device control. Observe mixed
   and pending states as the offscreen members return.
4. In a focused Frame, open **Script**, choose **Control playback**, and use
   **Step Script** and **Run Script** to exercise real user-event steps.
   Touch **Queue filter**, enter a short disposable value and dismiss the
   native keyboard. Capture actual pointer/keyboard behavior with a mark.
   Record the Host tier, live and retiring slots, and any unexpected
   reload or blocked control. Take the post-disposal memory reading after
   returning to the touch overview or moving the unselected desktop pool
   offscreen. Keep memory readings and timings from heavy profiler runs
   labelled as instrumented.
5. Use Safari Web Inspector Memory and JavaScript Allocations timelines
   where available. Use Activity Monitor on the MacBook, or an attached
   device Instruments memory trace with the identified WebContent/app
   process on iOS/iPadOS, for process footprint. Record baseline, live,
   and post-disposal values and units with `constructMeasure.mark`. If the
   platform cannot supply a process counter, mark that counter unavailable
   and retain the observed browser counters. [Web Inspector timelines](https://webkit.org/web-inspector/timelines-tab/)
6. Before closing a tab, invoke an upload from the top-level Console.

   ```js
   await constructMeasure.upload("ipad-safari-01")
   ```

   Use `macbook-safari-01`, `ipad-safari-01`, `iphone-safari-01` or
   `iphone-wkwebview-01`, with suffixes `02` and `03` for repeats. Upload
   failed attempts with a short `-failed` suffix. To exercise the loader
   deadline, open the `timeout` URL in a separate attempt and upload its
   toast/slot observations. Browser payloads POST through the deployed Host's
   same-origin telemetry endpoint. The foreground Hawk collector writes each
   complete, validated payload as `sample-<label>-<run>.json`. Confirm that
   the collector reports the saved count before ending the window. If upload
   cannot finish, export `JSON.stringify(constructMeasure.read())` from the
   Console and preserve that partial sample with its context.

The device list and any missing process counters remain pending until the
operator supplies receipts. T12 data informs the subsequent G-admission
checkpoint.
