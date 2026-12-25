---
description: Read before changing Construct's render store, capture lanes, prerender, render APIs, renderer prebundles, static Canvas overview, warm selection, gesture path, or fluency acceptance.
---

# Canvas rendering

## Requirements

### req-rs0001: Content-keyed render store

A render is the frozen capture-mode image set of one member plus its runtime receipt. There is one key, computable before capture:
SHA-256 of canonical JSON of [policy version `3`, canvas id, member id, sourceRevision, graphDigest, rendererDigest,
environmentDigest, normalized requested assignment, normalized boot]. It contains no session, graph revision, route, port or time.
Defaults resolved by the renderer are a deterministic function of these inputs, so no second effective key exists. Publish only when
the receipt's applied story, Variant, play mode, boot and assignment match the request (`matchesAssignment`).

- `rendererDigest` is computed by the owner's dev process over what the scoped graph digest omits: the bytes of the Construct renderer
  sources and dev server module it serves (or the immutable Nix store path that contains them), the format workspace lockfile
  and every lockfile from the adopter project directory up to the worktree root.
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

### req-rs0002: Warm capture lanes and prerender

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

### req-rs0003: Batched render state and immutable images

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
swaps only outside a gesture and keeps the previous image until then. It holds `s` for all members and at most
24 `m` or `l` images, visible members first. A visible member beyond that bound without an `s` tier shows a reduced copy.

- Verified-by: `check:verify`

### req-rs0004: Light renderer bundle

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

### req-vw0001: Static overview

Overview mounts no iframe because a Frame is visible, near or large. Each member shows its render, or its last-good image marked
stale, or a skeleton while pending, or a message. The overview is complete and usable while the owner's dev server is offline.
Opening a Canvas shows stored images without waiting for the source connection.

Members farther than one viewport outside the view render as an empty box of the same size. Recompute this set when the camera
settles or has moved more than half a viewport since the last computation. Members do not re-render when neither their own data nor their
inclusion changed.

- Verified-by: `check:verify`

### req-vw0002: Select warms, open interacts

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

### req-vw0003: Gesture path outside React

Wheel, pinch and drag update a camera reference and write one transform per animation frame to the world layer, the dot backdrop
and the pool layer. The React camera state changes once, when the gesture settles. A pan or zoom gesture causes no React commit
in the Canvas surface except the bounded recomputation of req-vw0001, no layout read, no image swap and no storage write. Live
slots move with the pool layer transform, not by measuring each slot. Zoom controls, fit and selection use the same path. Existing
gesture admission, layout drag, persistence of the camera and pan metering keep their behavior.

- Verified-by: `check:verify`

### req-vw0004: Fluency acceptance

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
