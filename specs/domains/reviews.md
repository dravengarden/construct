---
description: Read before changing review files, registration, validation, service APIs, preview capture, or CLI operations.
---

# Review registry and delivery

### req-5bc006: Agent-owned review definition

A JSONC file at an agent-chosen path defines a review with stable id, title,
bare HTTPS origin of a built site (`site`), and optional description and boards. Boards
select story files or titles, variants select stories in author order; omitted
boards include all boards, drafts first. Validate syntax and shape with
repairable line/column or JSON-path diagnostics and resolve references
against the manifest of the site. The published schema and CLI example must agree.
The schema id is `construct/review.schema.json`, with the installed schema
under `share/construct`. An origin without `construct.json` is not a site and is reported as unreachable.

Alongside JSONC reviews, a Canvas is a real `*.canvas.ts` or `*.canvas.cs` document and optional sibling
`*.canvas.layout.json`, identified by its canonical worktree-relative path (rejecting sibling `<Name>.canvas.ts` and
`<Name>.canvas.cs` basename collisions). For `*.canvas.ts`, Sections/Frames and literal Variant/Flow membership are semantic
code (req-cp1006); for `*.canvas.cs`, Sections and Frames are declared once in C# via `[ConstructCanvas]`/`[ConstructScene]`
and projected by the Roslyn source generator (req-av0001). Layout positions are separate committed data. Use the safe
consuming CLI resolver and bounded diagnostics (req-cp2001/3), not service execution of adopter code or a second mutable
review manifest.

- Verified-by: `test:tests/reviewConfig.test.ts::resolves titles, files, variant order, and notes; drafts first when omitted`
- Verified-by: `test:tests/reviewConfig.test.ts::gives AI-repairable errors: paths, unknown keys with suggestions, and hints`
- Verified-by: `test:tests/example.test.ts::the JSON schema parses and lists the same top-level keys`
- Verified-by: `check:verify`

### req-5bc007: Durable registry and last good view

Register the absolute file path in the service's SQLite registry. Reject
another active file claiming the same id or an id change in a registered
file. Re-read review files and site manifests; report ok, invalid,
missing or unreachable without discarding the last good resolution, unless that was not resolved against a site.
Unregister hides the review. Comments, pins and verdicts are not stored.

Keep Canvas/dev sources in the service-owned registry alongside, not replacing, reviews. Give each canonical owner/worktree and
Canvas path a stable opaque id, each dev run a fresh incarnation, and index/semantic/member source/graph/layout states distinct
verified revisions (req-cp2001).
Register/renew/unregister only the attested owner session (req-cp2002); forbid active collisions or stale incarnation updates.
Persist monotonically increasing per-worktree writeFence epochs across incarnations/service restart. Revoke an old lease before
issuing its successor fence; the successor is not write-ready until it installs that fence under the shared cross-process
mutation lock (req-cp2003). Commit authorization and lease retirement are ordered by the current registry, not cached credentials.
Source events carry identities/revisions so clients discard retired results. Retain bounded last-good index/layout/preview when a
source is invalid, missing, offline or unreachable, with explicit status; without a current reachable registered dev it is read-only.
Restart never treats a saved origin as a live lease; re-registration is required. No worktree database or design verdict storage.

- Verified-by: `test:tests/service.test.ts::rejects a second file claiming a registered id`
- Verified-by: `test:tests/service.test.ts::a version that was resolved without a site is not shown`
- Verified-by: `test:tests/service.test.ts::an unreachable site is reported; a new build reloads`
- Verified-by: `check:verify`

### req-5bc008: Separate reviewer and agent surfaces

The reviewer uses the same-origin HTTP API and event stream; enforce origin,
fetch metadata and CSRF checks. Agent registration, unregistration and
navigation use the Unix socket with kernel-attested peer uid admission,
not a client-supplied identity. The `construct` CLI exposes check,
register, list, show, open and unregister; open returns a shareable HTTPS
URL and a `construct://` deep link and can navigate already-open Hosts.
Keep validation failures machine-readable.

The default agent socket is `/run/construct/agent.sock`.
`CONSTRUCT_SOCKET` overrides this path.

P2 adds closed dev-register/dev-renew/dev-unregister and dev-authorize-layout-commit agent-socket operations with
peer-uid/session authorization (req-cp2002/3); commit authorization does not write files.
`construct dev` runs as the owning user. `construct check <canvas.ts|canvas.cs> --offline --json` reports separate static
AST/path/type/authoring (or C# compile/Roslyn analyzer/manifest under `avalonia-build.lock` for `.canvas.cs`) status and
runtime `not_run`; a successful static-only check may exit 0 but is explicitly static-only, never fully valid.
Without offline, check requires actual matching ready/idle/document-dispose receipts from the T3b verified renderer client for
each checked member, bound to current source/graph (including the canonical Avalonia runtime-asset `graphDigest`) and
complete normalized assignment/boot digest (req-5bc009, req-cp2006).
Report runtime pass/fail/unavailable separately; online success/fully valid requires static pass AND current runtime pass for
every checked member, absent/stale/failed receipt cannot yield success.
Runtime unavailable/timeout (including missing pinned `dotnet` / `wasm-tools` toolchain on the project's resolved SDK) is
operational failure (exit 1); invalid checked input/graph or C# compiler/analyzer error is invalid (exit 2), with typed
diagnostics. This is mount validity, not a P3 interaction/visual verdict. Service static metadata and typecheck/build alone
never count as render evidence.
Use explicit `construct list --canvas`, `show --canvas <id-or-path>` and `open --canvas <id-or-path>` source selectors
(accepting `.canvas.ts` or `.canvas.cs` paths locally and sending only registered ids). Legacy invocations/output remain
unchanged; dev unregisters only its current owner session. New links carry opaque Canvas/Frame ids, never arbitrary origin/path (req-5bc004).
`construct layout <canvas.ts|canvas.cs> --edit --json` submits a bounded revisioned JSON edit from stdin to that serving dev's
owner-only local control endpoint; Host drag edits go directly to its authorized HTTP endpoint.
`construct layout <canvas.ts|canvas.cs> --repair --confirm --json` is explicit invalid-sidecar repair via the same writer:
stdin gives expected semantic revision, exact raw-byte SHA-256 and complete valid replacement document (req-cp2003). No offline repair.
`construct promote <variant>` plans and explicitly applies chosen source replacement (req-cp2005; TS Variants only in v1).
Machine-readable JSON diagnostics, 0 success / 1 operational error / 2 invalid input or usage, including missing/offline/conflict;
preserve legacy commands and exit codes.
The service is neither writer nor relay for layout, interactive commands or promotion; no live dev means no layout mutation.

- Verified-by: `test:tests/service.test.ts::refuses cross-origin, cross-site, and token-less requests`
- Verified-by: `test:tests/service.test.ts::rejects peers outside the uid allowlist`
- Verified-by: `test:tests/service.test.ts::CLI: check, register, list, show, open (navigates), unregister`
- Verified-by: `check:verify`

### req-5bc009: Device and build consistency

Use per-variant explicit device choices, then story declarations, then
board defaults. Snapshot capture and canvas layout use the same device
selection and the same device table: the sizes of the shared catalogue. Cache snapshots by build id,
story, device and appearance, and report another build so the Host can refresh in place.

The manifest of a site (req-cp1010) is the one source of its stories, their declared devices and the build id.
Reading it is one request; the service never runs a site to learn its content.
The Host and the captures open a story as `iframe.html?id=<id>&theme=<light|dark>&kind=<phone|tablet|desktop>`, because a
frame of another origin cannot emulate a scheme or a pointer; captures also emulate both.
Capture in the background in at most three lanes: visible frames first, then
the rest of the appearance on screen, then everything else. Capture at twice
the CSS resolution once the page reports its Story as finished and fonts, images, finite animations and pending work are
done; a Story that still plays after six seconds is captured as it is, and one that never renders fails with its phase. Keep
reduced copies of at most 512 and 1280 device pixels. Retry a failed capture
once unless the page itself reported what it waits for, then report it as failed rather than pending. `POST
/api/reviews/:id/snapshots` takes the appearance and at most 256 visible names
and answers with the ready and failed names without waiting for a capture.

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
- Verified-by: `test:tests/service.test.ts::one request reads a site, with the devices of its Canvas documents`
- Verified-by: `test:tests/service.test.ts::captures by build, reports what is ready, and says when nothing will capture`
- Verified-by: `test:tests/service.test.ts::visible frames are captured first, then the scheme on screen`
- Verified-by: `check:verify`

### req-5bc00a: Review diagnostics

Capture story render failures and console diagnostics during preview
capture. Host and service telemetry is bounded, local and best-effort;
do not include story contents or sensitive fields. Agents can inspect
summaries via the CLI. Store telemetry by default at
`/var/lib/construct/telemetry`, with service names `construct-host` and
`construct` respectively. Each new LogFs generation starts with both
service definitions. Keep the structural event authoritative for queries
and compute. Mark summaries partial when included records lack a matching
service definition. Buffer events within the existing bound during Vela
maintenance and resume in a newer, exclusively created generation.
The Host measures what the reviewer feels on both of its pages, in Chromium and
in WebKit: main-thread stalls, slow interactions, the frames of each
gesture, and the load of each story. Every `perf.*` record of the Host names the
form factor, engine, view and build. Discard measurements that span
hidden or suspended time, and mark pages under automation. A stall names what the
page was doing; where the browser reports the script, the service adds the source
file and line of the build that it serves. Totals for each visible period give rates, so records
may be capped. The service measures capture time, queue time and
its own blocked event loop. `construct perf` answers from these records
which work costs the most time and how builds compare, and says when the evidence is partial.
Keep records for 90 days within 256 MiB.
The interaction sweep in tools/explore.ts
exercises visible controls within a finite action budget; a clean sweep
does not prove unvisited states correct.

- Verified-by: `test:tests/telemetry.test.ts::host batches are validated: closed event names, no secret keys, bounded text`
- Verified-by: `test:tests/telemetry.test.ts::only the structural event determines the Vela event and query code`
- Verified-by: `test:tests/telemetry.test.ts::summaries flag orphaned records while preserving their diagnostics`
- Verified-by: `test:tests/telemetry.test.ts::real Vela maintenance preserves every event and service across generations`
- Verified-by: `test:tests/perf.test.ts::a late frame counts only the time that it was late, at 60 and at 120 Hz`
- Verified-by: `test:tests/perf.test.ts::a stall belongs to the latest activity that it overlaps`
- Verified-by: `test:tests/perf.test.ts::a long frame names its slowest script without ids, sources or queries`
- Verified-by: `test:tests/perf.test.ts::the work of a story counts once, not again as a frame of the Host`
- Verified-by: `test:tests/perf.test.ts::the handler time of a tap covers the click that follows in the same frame`
- Verified-by: `test:tests/perf.test.ts::stall positions become source lines; a caller cannot supply one`
- Verified-by: `test:tests/explore.test.ts::findings group by message and preserve the shortest path with its context`
