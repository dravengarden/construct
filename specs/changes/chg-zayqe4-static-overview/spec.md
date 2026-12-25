# Static overview, shared renders and fluent interaction

Base: `31916c3`. The owner asked for an extremely fluent app and accepted this direction on 2026-12-25.
The companion change `chg-naehqc` builds agent capture, diff, baselines and MCP on the render store defined here.

## Context

Measured on Hawk with headless Chrome and a real 78-Frame adopter Canvas (2026-12-25):

| Problem | Measurement | Cause in source |
| --- | --- | --- |
| One live iframe is heavy | 126 requests, 49.5 MB of dev JavaScript | unminified prebundle; whole `@mui/icons-material` barrel (`packages/scripts/dev-vite.ts`) |
| First fill of the overview | 71 s, 14 Frames never current | new browser context per capture (`runCdpVerification`), "queue busy"/"capacity busy" turned into results |
| Reload with a warm cache | 16.6 s | one POST per Frame, two at a time, base64 PNG in JSON (`useCanvasPreviews`) |
| Restarting `construct dev` | every Frame captured again | `sessionId` and `graphRevision` in the preview key (`effectiveKey`) |
| Pan | about 7.5 ms main thread per frame | camera is React state; every wheel event renders all members (`Surface.tsx`) |
| Zoomed-in overview | blurred | web captures limited to 512 px |

Visible web Frames at least 240 px wide also mount live, up to six at once.

### Non-goals

- Legacy JSONC reviews and `host/src/Canvas.tsx`.
- Agent capture API, diff, baselines, MCP (`chg-naehqc`).
- Safari, WKWebView and physical devices; routes, Caddy, X1 contract and response CSP origins.
- Bridge Protocol v2 wire changes, new dependencies, WebGL/canvas rendering of the overview.

## Options & Trade-offs

| Question | Choice | Reason |
| --- | --- | --- |
| Which Frames are live | Only one the user opened, plus one warm selection | Cost no longer grows with the number of designs |
| Where interaction happens | Existing focus/page stage | No second in-place interactive mode; pool, controls and Esc already work there |
| Compare several live | Explicit "Compare live" on a Variant group | Keeps synchronized scroll and playback without making overview heavy |
| Image key | Content (source, graph, renderer, capture environment, requested assignment, boot) | Survives a dev restart; correct because capture mode is deterministic |
| Image delivery | Batch state, then immutable image URLs | Few requests for state; browser caches and decodes images off the main thread |
| Resolutions | `s` 512, `m` 1280, `l` native, taken from one frozen document | Sharp at every zoom for one capture |
| Camera | Imperative transform, React only on settle | Pan cost independent of Frame count |

## Decision & Invariants

1. A render is a derived artifact with one store. Overview, and later agent capture and baselines, read the same store.
2. Visibility never mounts adopter code in the Host document. Only select, open and Compare live do.
3. A render shown as current always matches current content. Content equality replaces session equality for renders only;
   live admission, `construct check` and promotion receipts still require the current session.
4. During a gesture: no React commit in the Canvas surface, no mount, no image swap, no layout read.
5. Busy is not a result. A queued render stays `pending` until captured, failed or superseded.
6. Timing thresholds are measured by a recorded harness, not asserted in `just verify`. The gate asserts structure:
   counts of iframes, commits, requests and captures.

## Migration / Compatibility

- `canvas-previews.sqlite` keeps its file name (req-cr0002). A1 adds `renders`, `render_images` and `render_requests` beside the
  old tables. A4 drops `previews` and `requests`; an older service recreates them empty. The cache is disposable.
- Until A4 the old path stays unchanged and working: `CanvasPreviewCache`, `POST /api/canvases/:id/preview`, its PNG schema and
  policy versions. A1 implements the new store in new files beside it, sharing the lanes. A4 deletes the old class, route, schemas,
  policy versions and tests together with the old client.
- `rendererDigest` is an optional field of `dev-register`, held with the session and never written to `canvases.sqlite`
  records, so persisted rows stay byte-compatible. Without it the key also includes the session id.

- Host and service ship in one package. No external route, socket path or CLI output changes.

## Task breakdown

Owned paths are disjoint. `just verify` exit 0 is required per task. Executors do not edit `specs/` except where stated.

| Task | Outcome | Owns | Depends on |
| --- | --- | --- | --- |
| A1 render service | req-rs0001, req-rs0002 and the service side of req-rs0003 | `service/**`, `shared/types.ts`, `host/src/canvas/job-entry.ts`, `packages/construct-core/src/{preview-contract,registry-contract,verification-job,avalonia}.ts`, `tests/service.test.ts`, `tests/canvas-p2/{registry,contracts,avalonia}.test.ts`, `tests/canvas-p2/{run-verifier,run-avalonia}.ts`, new `tests/canvas-p2/renders.test.ts` | none |
| A2 fluent surface | req-vw0001, req-vw0002, req-vw0003 | `host/src/canvas/**` except `previews.tsx` and `job-entry.ts`, `host/src/capability.ts`, `tests/host-logic.test.ts`, `tests/canvas-p2/{run-canvas,run-pool,run-comparison,run-controls,run-keyboard,run-flow}.ts`, `tests/canvas-p2/{comparison,controls,flow}.test.ts`, `tests/canvas-p2/pool-browser-entry.ts`, new `tests/canvas-p2/run-overview.ts` and its line in `packages/verify-canvas.sh` | none |
| A3 light renderer | req-rs0004 and a tested function that computes `rendererDigest`, not yet sent | `packages/scripts/dev-vite.ts`, `cli/canvas/{dev,dev-index,scoped-graph}.ts`, `packages/construct-core/src/scoped-graph-types.ts`, `tests/canvas-p2/{dev,scoped-graph}.test.ts`, `tests/canvas-p2/{dev-harness,dev-worker,run-packages,run-variants}.ts`, new `packages/scripts/barrel-entry.ts` | none |
| A4 render client and acceptance | Host side of req-rs0003, req-vw0004 harness and receipt | `host/**`, `service/**`, `cli/canvas/dev.ts`, `packages/construct-core/src/**`, `shared/types.ts`, `tests/**`, `tools/canvas-measure/**`, `docs/**` | A1, A2, A3 integrated |

A1 defines `rendererDigest: digestSchema.optional()` on the dev registration and on `PublicCanvas`. A4 sends A3's value. The new
event is `{ type: 'canvas-renders', id: string, keys: string[] }` with at most 512 keys, in the `ServerEvent` union.

## Delta

### ADDED req-rs0001: Content-keyed render store

A render is the frozen capture-mode image set of one member plus its runtime receipt. There is one key, computable before capture:
SHA-256 of canonical JSON of [policy version `3`, canvas id, member id, sourceRevision, graphDigest, rendererDigest,
environmentDigest, normalized requested assignment, normalized boot]. It contains no session, graph revision, route, port or time.
Defaults resolved by the renderer are a deterministic function of these inputs, so no second effective key exists. Publish only when
the receipt's applied story, Variant, play mode, boot and assignment match the request (`matchesAssignment`).

- `rendererDigest` is computed by the owner's dev process over what the scoped graph digest omits: the bytes of the Construct renderer
  sources and dev server module it serves (or the immutable Nix store path that contains them), the format workspace lockfile
  and the adopter project's lockfile.
- `environmentDigest` is computed by the service over the browser product version, architecture and the pixel hash of one internal
  probe image drawing fixed Latin, CJK and emoji text in the generic font families. Compute it when a browser connection is
  established and persist the last value for use while the browser is unavailable. Each render row stores it.

Take three tiers from one frozen document, in device pixels and never upscaled:

| Tier | Max edge | Format | Byte bound |
| --- | --- | --- | --- |
| `s` | 512 | WebP quality 85 | 128 KiB |
| `m` | 1280 | WebP quality 90 | 512 KiB |
| `l` | native, capped at 4096 | PNG | 4 MiB |

Reject a decoded size above 16 megapixels, a wrong signature or a wrong dimension. Omit `s` or `m` when it would have the size of `l`; `l` is always kept when within its bound. An `l` tier over its byte bound is omitted with a diagnostic, and then the largest lossy tier is kept; at least one tier is required. Store images by SHA-256 of their bytes so
identical images share a row. Bound the store at 4096 renders and 512 MiB with least-recently-used eviction, never evicting the
newest render of a member of a live Canvas before those of offline ones.

A stored render whose key equals the key computed from the current live member is `current`, whichever dev session captured it.
Its receipt keeps the capturing session as provenance. The newest render with another key, or any render of an offline source,
is `stale`. Live Frame admission, `construct check` and promotion never accept a stored receipt in place of a current one.
Retirement and purge rules of req-cr0002 apply to all render tables.

- Verified-by: `check:verify`

### ADDED req-rs0002: Warm capture lanes and prerender

Run captures in at most three lanes. Each lane owns one browser context for one renderer origin and reuses its HTTP cache. Every
job still uses a new target and document, a fresh one-use job id and the full admission, freeze and dispose protocol. Before each
job clear all origin storage except the HTTP cache. Replace the lane context after 50 jobs, a failed, timed-out or undisposed
job, an origin or session change, or 60 s without work. Lane count and context count never exceed three.

One service queue orders work: visible in an open Host, then other Host requests and `construct check`, then prerender. Prerender
uses at most two lanes. One second after an index change settles, the service enqueues each member of that live Canvas whose
current key has no render, using the assignment and boot last requested for it, or its declared defaults in light theme when never
requested. Members whose key did not change are not captured. Deduplicate by key; drop queued work whose key is no longer
current; bound the queue at 2048 entries. Queue pressure never produces an `unavailable` result.

Retry an operational failure (browser unavailable, timeout) twice with backoff of 2 s and 10 s. A render error of the member is
recorded for that key and not retried until the key changes or the user asks. Close and lease loss cancel queued work.

- Verified-by: `check:verify`

### ADDED req-rs0003: Batched render state and immutable images

`POST /api/canvases/:id/renders` takes up to 512 closed requests `{ memberId, sourceRevision, graphDigest, assignment, boot, priority: "visible" | "other" }`
and answers from the store without waiting for a capture. Larger Canvases use sequential batches, visible members first. Each result
is `{ memberId, status, key, imageKey?, tiers, message? }` with status `current`, `stale`, `pending`, `unavailable` or `superseded`.
`key` is the requested key. `imageKey` names the render that `tiers`, `[{ tier, sha256, width, height }]`, belongs to; only
`imageKey === key` is current, any other image is shown as stale, also with `pending`. A request whose `sourceRevision` or
`graphDigest` is not the registered one answers `superseded` without images, and the Host refreshes the Canvas. For an offline
Canvas the newest stored render is `stale`. The call enqueues missing renders at the given priority. Completion emits
one coalesced SSE event `canvas-renders { id, keys }` at most every 100 ms; the Host then requests only members
  whose latest `key` is listed. The Host ignores a response older than its latest request for that member.

`GET /api/canvas-renders/<sha256>` serves an image referenced by a registered Canvas with its exact MIME type,
`cache-control: private, max-age=31536000, immutable` and `x-content-type-options: nosniff`, under the reviewer API's same-origin and
fetch-metadata checks (destination `image` or `empty`). No CORS. Unknown or purged digests answer 404. The service validates each receipt before storing (req-rs0001).

The Host picks the smallest tier at least as large as the Frame's on-screen size in device pixels, decodes it before showing it,
swaps only outside a gesture and keeps the previous image until then. It holds `s` for all members and at most 24 `m` or `l` images.

- Verified-by: `check:verify`

### ADDED req-rs0004: Light renderer bundle

Prebundled dependencies are minified without source maps, and served with a content-coded body (Brotli or zstd by
`Accept-Encoding`) and an immutable cache lifetime under their versioned URL. Compress each file once per bundle generation.

For an included package root whose package declares `sideEffects: false`, whose prebundled module exceeds 1 MiB and whose every
import from the admitted graphs is a static named import, prebundle a generated entry that re-exports exactly the union of those names.
Any namespace, default, dynamic or side-effect import, or `export *`, of that root uses the full entry. The scoped graph records the
imported names or "full" on each package edge. The bundle identity is the set of package roots with their names or "full": a new
name or a change to "full" replaces the bundle through the existing mechanism before the next document loads, in a new cache
directory and with new versioned URLs. Removing a name does not. Resolve through an explicit map from the package root file, as
Vite resolves it, to its optimized entry, not by comparing the generated entry path. One package keeps one module instance in a Frame. Adopter source
and its type checks are unchanged.

On the 78-Frame adopter workload one cold Frame decodes at most 12 MB and transfers at most 3 MB of script; a second Frame on the same
origin transfers under 200 kB of script.

- Verified-by: `check:verify`
- Verified-by: manual:recorded adopter transfer measurement on Hawk

### ADDED req-vw0001: Static overview

Overview mounts no iframe because a Frame is visible, near or large. Each member shows its render, or its last-good image marked
stale, or a skeleton while pending, or a message. The overview is complete and usable while the owner's dev server is offline.
Opening a Canvas shows stored images without waiting for the source connection.

Members farther than one viewport outside the view render as an empty box of the same size. Recompute this set when the camera
settles or has moved more than half a viewport since the last computation. Members do not re-render when neither their own data nor their
inclusion changed.

- Verified-by: `check:verify`

### ADDED req-vw0002: Select warms, open interacts

- **Select.** A click, or arrow keys with focus on the Canvas, selects one Frame. After 150 ms without a gesture or another
  selection the pool admits it in one warm slot: canvas mode, invisible, inert, outside the accessibility tree, at its stage
  size. The render stays visible. Normal lifecycle, including automatic CSF play, runs once at warm time.
- **Open.** Double-click or Enter opens the selected Frame in focus (page on compact hosts). A ready warm slot with the same
  assignment and boot becomes the active slot without reload or remount. Otherwise the stage shows the render until ready.
- **Leave.** Esc returns to Canvas. The slot stays warm while that Frame remains selected; `avalonia-wasm` slots are disposed.
- **Bound.** At most one active and one warm slot exist. Selecting another Frame retires the previous warm slot first.
  Do not warm on touch or compact hosts, with save-data, for `avalonia-wasm`, or after the pan degradation rule trips.
- **Compare live.** A Variant group offers "Compare live" in its existing group chrome. It admits the group's members up to the
  tested pool maximum, in declared order, with synchronized scroll and group controls (req-cp2007). Remaining members show
  renders labelled "Not live". Esc, deselecting the group or "Stop comparing" retires them. Group Fixture and device choices outside
  Compare live apply to renders.

- Verified-by: `check:verify`

### ADDED req-vw0003: Gesture path outside React

Wheel, pinch and drag update a camera reference and write one transform per animation frame to the world layer, the dot backdrop
and the pool layer. The React camera state changes once, when the gesture settles. A pan or zoom gesture causes no React commit
in the Canvas surface except the bounded recomputation of req-vw0001, no layout read, no image swap and no storage write. Live
slots move with the pool layer transform, not by measuring each slot. Zoom controls, fit and selection use the same path. Existing
gesture admission, layout drag, persistence of the camera and pan metering keep their behavior.

- Verified-by: `check:verify`

### ADDED req-vw0004: Fluency acceptance

Record on Hawk Chromium desktop at 1920 × 1080 with a synthetic 80-Frame Canvas and the 78-Frame adopter Canvas, three runs each, with host load:

| Metric | Limit |
| --- | --- |
| Open with stored renders: navigation to all visible images decoded | 1 s p95 |
| Pan and zoom, 80 Frames: main-thread work per animation frame | 4 ms p95, 8.3 ms max p99 |
| Pan at 60 Hz: animation-frame interval | 17.5 ms p95, none over 50 ms |
| Open a warm Frame: input to interactive stage | 300 ms p95 |
| Edit one Story: save to new image shown | 3 s p95 |
| Restart `construct dev` without edits: new captures | 0 |
| Iframes in an overview without selection | 0 |

The structural rows (last two, one state request per 512 members, and React commits per gesture) are asserted in `just verify`. Timing rows are
recorded with raw samples and commands; a miss is reported as a miss, and limits change only by an owner decision.

- Verified-by: `check:verify`
- Verified-by: manual:recorded fluency receipt on Hawk

### MODIFIED req-cp2006 @ sha256:531a5d8d2097: Real Host pool, lifecycle admission and preview identity (req-cx0004, req-cx0008)

Use real Host Canvas/DeviceStage/focus/page with bounded iframe-element pool. Each slot has independent desired assignment
and current registration/session + source/graph revision + document id + Frame generation + request identity; states include
reserved, mounting, ready, retiring and failed. No adopter code in Host, no shared-document Frames. Cap counts live, mounting,
reserved and retiring slots (no hidden overflow); prioritize focus/selected frames and visible candidates deterministically.
No member is admitted to the live pool because it is visible. Overview shows renders (req-vw0001, req-rs0001); the pool holds
only the slots of req-vw0002. For `avalonia-wasm` Frames leaving focus immediately retires and awaits document disposal for
that slot (req-av0004). The Host obtains render states for all members in bounded batches, not one request per member.
Prewarm only bounded slots/assets; retain last-good thumbs/placeholders until matching ready. During active pan/pinch/scroll
gesture coalesce desired changes and defer expensive mount/navigation/swap/HMR/layout work until settle; urgent revoked source
teardown is not permission to admit another frame. Start with one expensive admission at a time, stagger and adapt only within
measured envelope (req-cp2008). Bounded pending queue drains after settle without starving focus.

Actual Host owns exact-origin/source v2 channel and applies req-5bc002 / req-cp1005 (and req-av0003 for `avalonia-wasm`). On
retirement invalidate admission immediately, cancel/await command work, keep port until appropriate ACK. Same-graph interactive
document reuse only after successful Frame teardown and verified reset with new generation; different graph/revision/boot
environment, capture, `avalonia-wasm` Frames, or unsafe globals require awaited document close then new document. Failed/nonsettling
cleanup marks slot failed before discarding it, never reuses its document or claims finalizers succeeded. No readiness/applied
state from stale port/revision/request; reset pending controls on replacement. Retain P1 explicit remount for input updates,
no in-place assumption. Source removal/lease loss/index errors/HMR invalidate only affected assignments; an index-only reorder
or unrelated member/layout change does not reload a matching document or disable its valid controls. Existing bounded backoff
and four automatic reloads per frame per minute (req-5bc00h) apply; local status/details/manual retry, do not obscure stage
centre or crash siblings.

The bounded headless job navigates an **internal Host-origin parent**, never directly to renderer iframe.html. Service-issued
one-use job id binds current route/assignment; parent has exact CSP and one sandboxed iframe. Reuse T3b admission client: exact
origin/source init+hello, matching ready, awaitIdle/freeze in capture mode (halting further capture-clock/RAF ticks until
disposal), capture only frame thumbnail, await document-dispose ACK/release before publishing. Online mount check uses same
admission/idle/dispose receipt without image. Lanes and prerender scheduling follow req-rs0002. Never relax renderer parent/origin checks, closed Avalonia assignment checks
(`playMode: "auto"` only), or desktop-only `avalonia-wasm` boot validation. Capture the image tiers of req-rs0001 for every member from one frozen document. Keep the 15 s job deadline for web Frames and
up to 25 s for `avalonia-wasm` cold boot, capped at 30 s in `verificationJobSchema`. Failure/no ACK/late identity means no current result; close failed job.
Bounded jobs/bytes/deadline, no arbitrary navigation, adopter execution in service or live relay. Key/match full normalized
assignment+boot digest per req-5bc009, no transient state capture or one-shot replay. Prior image explicitly stale or
placeholder. A verification job is internal to the service: its URL is not a public capture or control API, and it updates no
baseline and gives no diff verdict.
- Verified-by: `check:verify`

### MODIFIED req-cp2008 @ sha256:56a15c7a8fff: Target-device admission and operational acceptance (req-cx0008)

P2 closure requires the recorded T13 trial from the actual fixed-origin Host and Hawk Chromium desktop, including its passing
route/socket/sidecar receipts. It does not require a passing performance verdict. The performance envelope below stays the
target and is unmet; its retest is deferred to a separately approved future change. That retest must exercise representative full-screen
Scenes with async/large Fixtures, real CSF Scripts, multiple scoped Variants, thumbnails/evictions, actual chrome/gesture/input
and the authorized route/socket/sidecar path. Record machine, OS, browser and Host build, renderer commit/locks, DPR/orientation,
workload, route/session and test method. Local separate-process tests, S1 iframe numbers and desktop emulation do not substitute
for T13. Keep external route use explicitly owner-authorized and outside the automatic local gate. Build/sign desktop only on Mac.

All physical-device and Safari/WKWebView measurements are deferred to a separately approved future change, including MacBook
Safari, iPad Safari, iPhone Safari, iOS WKWebView and measurement of the macOS fixed-Host shell. P2 acceptance is limited to
Hawk Chromium desktop.

6/3/2 are provisional maxima (desktop/tablet/phone) for explicit Compare live only (req-vw0002), never guaranteed. For each tested capacity retain raw cold navigation/
ready and warm settle durations (distinguish cold vs warmed Vite graph and post-gesture admission), p50/p95/max and deadline/
failure counts. In at least three independent Hawk Chromium desktop runs exercise sustained pans/pinches with queued HMR/
Fixture/device swaps. Record rAF intervals, p95 and count >50 ms. Current Host bad pan is p95 >34 ms or >=4 intervals >50 ms.
Retain/adapt two-bad-pan step-down and memory/touch/save-data degradation and test its effect. Require no heavy admission/swap start during active gesture,
valid queue drains after settle, selected stable cap passes pan threshold in repeated runs and app input stays responsive.
If not, lower cap (including below 2 if required), adjust admission, repeat; do not raise cap beyond evidence.

Record baseline/live/post-disposal heap where available and actual process/device memory with platform-appropriate method,
at least ten eviction/reassignment cycles; verify bounded live/retiring document count and balanced Frame acquisitions/releases,
no progressive leaked scopes/queue or unbounded memory growth. Distinguish browser caches and JS heap from process memory; no
claim of total release merely from GC.

T12a measured the real Host with Chromium 158.0.8127.88 on Hawk at 1920 × 993 CSS pixels and DPR 1. The three independent
baseline runs recorded cold-ready p95/max of 10.669 s and warm-settle p95/max of 6.032 s from nine valid intervals. The
supplemental clock run recorded a valid warm settle of 7.588 s. Three baseline cross-document HMR intervals remain in the
raw observations. The measured settle series uses intervals within one document clock. Aggregate Chromium peak PSS was
1,064 MiB, with 867–1,031 MiB still resident at the empty-pool checkpoints. One regular pan had four intervals over 50 ms,
meeting the existing bad-pan rule despite the pooled p95 of 33.3 ms. T13 must verify the stable cap and memory trend.

The cold acceptance archive contains the baseline at
`acceptance/construct/construct-p2-t12a-live.RvJnPX/desktop-summary.json`
(`sha256:34f4e1405d28b1856a0964433d22505162d56c015e4323906a45d8f765d269c7`) and the supplemental
`desktop-clock-check-summary.json` (`sha256:a2f2639d6ff93c855b828fba8bfce09a0ad47013f27038170b7a74fce87a5619`)
in the same directory.

The proposed Q4 envelope uses the T12a queue workload with async/large Fixtures, real Scripts and scoped Variants.

| Hawk Chromium desktop metric | Proposed limit |
| --- | --- |
| Cold ready p95 | 13 s from navigation start to the initial ready set, with a fresh browser profile and Vite cache |
| Warm settle p95 | 9 s from gesture end to the requested ready set, with a warmed Vite graph |
| Ready/settle deadline | 24 s per valid workload attempt from its timing origin, retaining the T12a recorder budget |
| Peak browser memory | 1,280 MiB aggregate Chromium process PSS, measured with CDP process IDs and Linux `/proc/<pid>/smaps_rollup` |
| Desktop pool | At most six counted slots, subject to repeated pan, memory, eviction and degradation evidence for the stable cap |

The p95 and memory limits provide headroom over the observed maxima. A pass requires the separate G-admission owner checkpoint
and independent receipts from the deferred retest reporting p95/max/peak against that exact approved envelope. Require zero valid workload deadline
failures and no progressive leak. Preserve failed and incomplete samples, exact commands, logs and hashes. Missing Hawk desktop
or authorized route/write evidence, failed admission or an unapproved envelope leaves performance acceptance open, but does
not block P2 closure. A changed envelope requires a new checkpoint and repeated acceptance.

The T13 trial on 2026-12-15 ran the deployed Host at `b877a36` with six slots and failed the envelope:

| Metric | T13 result | Limit | Verdict |
| --- | --- | --- | --- |
| Cold ready | 17.969 s and 22.642 s, plus two 24 s timeouts | 13 s p95, zero timeouts | Fail |
| Warm settle p95 | 10.099 s | 9 s | Fail |
| Regular pan | p95 up to 50 ms, up to nine intervals over 50 ms | p95 at most 34 ms, fewer than four | Fail |
| Peak browser memory | 1,088.874 MiB | 1,280 MiB | Pass |

Hawk had a one-minute load of 38 to 68 on 24 cores at the start of the three batches, so the trial cannot separate Host cost
from host contention. T12a also recorded a bad pan, so contention is not established as the cause. The route, agent socket and
sidecar receipts passed: layout writes and the CLI restore succeeded and every registered route was released. Evidence is in
`acceptance/construct/construct-p2-t13.s7WGh6/summary.json`
(`sha256:4334fb11e1f29ab1520a4055ebd31728296ebdd6993cd41014e97f6eed4318f4`). The pool keeps its six-slot desktop maximum.
The three-slot candidate `4eeda3f` is not adopted; the future change decides between them from a retest on a quiet host.
- Verified-by: `check:verify`
The envelope above describes the superseded visible-live overview. Fluency of the static overview is accepted by req-vw0004.
- Verified-by: manual:recorded T13 trial with passing route, socket and sidecar receipts and an unmet performance envelope (owner decision 2026-12-21)

### MODIFIED req-5bc00f @ sha256:1515fb637d43: Canvas and staged views

Canvas provides a pannable/zoomable overview of crisp static renders for every Frame and renderer. Select highlights a Frame and
warms it; double-click or Enter opens it live; Compare live is an explicit action on a Variant group (req-vw0001, req-vw0002). Focus stages the chosen device below the controls and mounts the live Frame on demand (including WebAssembly);
leaving Focus immediately disposes `overviewMode: "thumbnail"` live Frames. Page mode fills desktop tabs in review mode and
emulates mobile device geometry for web Frames. Raw-story links open without review mode. Keep navigation and appearance
stable through republish; live and snapshot schemes match the Host unless overridden by the app.

Phones and tablets support touch navigation, static overview without warming and a compact phone dock for web Frames. Use real
input on touch hosts, rather than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom. Legacy
device emulation uses addon geometry and applied keyboard overlap, not competing layout rules. Support orientation, safe areas
and browser/PWA/native shell modes. The legacy virtual keyboard follows editable focus or the reviewer's explicit mode; draw
bridge-applied overlap, with native shell geometry resizing the frame. New-format web stages use the shared catalogue and live
focus/keyboard/applied overlap (req-cp1007); `avalonia-wasm` stages in v1 enforce desktop catalogue devices, portrait
orientation, browser shell, and Light/Dark appearance across URL/storage restoration and controls.

Open registered Canvas documents in the existing dotted/glass Host, with semantic Sections/Frames, committed positions and
local Variant/build status tiles; drag persists only at gesture end via the serving dev, offline is last-good read-only (req-cp2003).
Every new-format live Frame is an iframe; use the bounded pool, renders, off-gesture admission/swaps and explicit teardown
(req-cp2006/8). Keep focus/page navigation and selected appearance/device stable across revisions; use explicit comparison and
Flow controls (req-cp2007) where supported, not a new design surface or another feedback tool.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/keyboard.ts`, `host/src/capability.ts`,
`host/src/canvas/CanvasDocument.tsx`, `host/src/canvas/view.ts`, `host/src/canvas/previews.tsx`.
- Verified-by: `check:verify`

### MODIFIED req-5bc009 @ sha256:bea60d6d94c4: Device and build consistency

Use per-variant explicit device choices, then story declarations, then
board defaults. Snapshot capture and canvas layout use the same device
selection. Cache snapshots by build, story, device and appearance, and report
source changes (including index changes without a new build id) so the Host
can refresh in place.

New-format named Frames use their declared catalogue device unless explicitly changed by the reviewer (restricted to desktop
devices, portrait orientation, and browser shell for `avalonia-wasm` across URL/storage/picker/admission/dev/verifier in v1);
comparison members use one group device (req-cp2007), with shared orientation/shell/theme controls. The actual renderer, Host
geometry and bounded preview capture use the shared T1a closed normalization of the **entire** assignment and boot
environment. Digest canonical JSON (sorted keys, normalized defaults/finite values) including Story/Scene export, Variant,
effective args, globals, selected Fixture slots/presets, play mode and full supported boot options: catalogue
device/orientation/shell, actual viewport/DPR, locale, timezone, theme, mode, epoch and animation policy. Source/graph
revision identifies nonserialized seeds/Layer code or compiled Avalonia WASM runtime-asset digests, not raw runtime objects.
Pin or reject any environment/assignment field not supported by that schema; never silently omit variation.
A render is keyed by content, not by dev session (req-rs0001). Runtime receipts use the same
complete normalization for their actual mode. Match the actual reported effective inputs and boot digest on ready; where defaults resolve only in the renderer, take the applied values from the receipt, not from static metadata. Publish only a render whose verified receipt matches the request and current revision. Never reuse an image or live assignment
as current for a different identity; a prior image may remain explicitly stale. Invalidate affected caches on source/draft/index
change without losing navigation or unrelated last-good views. A render is evidence of appearance, not a verification verdict.

- Verified-by: `test:tests/canvas.test.ts::canvas cells follow each variant`
- Verified-by: `test:tests/service.test.ts::pollStorybooks detects /index.json changes even when buildId stays constant`
- Verified-by: `check:verify`

### MODIFIED req-av0004 @ sha256:478ac5efc042: Thumbnail-only overview and on-demand WASM admission

Extend `CanvasSource`, `PublicCanvas`, and `IndexedMember` with a discriminated Avalonia branch carrying
`renderer: "avalonia-wasm"`, `overviewMode: "thumbnail"`, `project: "<relative>.csproj"`, and
`avaloniaSceneReferenceSchema` (while omitting `renderer`/`overviewMode` and keeping existing TS schemas byte-identical
for web Canvases), enforced across CLI, service, and Host.

- **Zero live WASM in overview and unbounded progressive preview scheduling.** Every `avalonia-wasm` Canvas and member
  declares `overviewMode: "thumbnail"`. In `view.mode === "canvas"` (overview), `CanvasDocument` never admits `overviewMode: "thumbnail"` members to `CanvasPool`,
  including the warm slot of req-vw0002. Render states cover every member and distinguish unscheduled, loading, stale, and
  unavailable (req-rs0003).
- **On-demand live WASM in Focus and Page.** Double-clicking a Frame, selecting Focus, or opening Page admits at most one
  live WebAssembly iframe for the selected member. Returning from Focus to Canvas immediately retires and awaits
  `disposeDocument` on that slot and removes the iframe, releasing its browser memory.
- **Crisp overview renders.** Avalonia members use the same tiers, key and store as web members (req-rs0001).
- **Uniform desktop-only and closed-assignment enforcement in v1.** Enforce desktop catalogue devices (`kind === "desktop"`),
  portrait orientation, browser shell, and the single legal closed Avalonia assignment (`playMode: "auto"`, no args/
  fixtures/selection/globals) across all layers: Roslyn generator, service manifest validation, Host URL/localStorage
  preference restoration (`view.ts` falls back to the declared desktop device when persisted/URL choices are incompatible),
  device picker UI (`device-controls.tsx` shows desktop devices and Appearance only), `admissionFor`, dev
  `/__construct/v2/frame/<graph-id>`, bootstrap, and `CanvasVerifier`. Unsupported Story Bar, Fixture, Flow, keyboard,
  orientation, and shell controls remain hidden.
- Verified-by: `check:verify`

## Verification

- Verified-by: `check:verify`
- Verified-by: manual:recorded fluency receipt on Hawk (req-vw0004)
