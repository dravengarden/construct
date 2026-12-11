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
