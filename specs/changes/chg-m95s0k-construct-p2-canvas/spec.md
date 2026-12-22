# Construct P2: worktree Canvas and parallel design

## Context and scope

Child of approved chg-r4vyjb (`b30686f`, `sha256:330b584233d69ec57051981a8a0dd4810b463c30a5c61654ed7701d53e323814`).
Base is closed P1 chg-nsbkf8 (`bfee0fe`, `sha256:174dfac3c0efce4182ebc1f56cba3527d3d653bd329787b87d0e6d415797ac75`;
see [Construct format](../../architecture/construct-format.md) and [P1 evidence](../../../packages/evidence/README.md)).
Follow only the parent's P2 Migration row and S1 (c), (e), (f) obligations ([results](../../../spike/s1/RESULTS.md)).
Revised against the eleven planner-accepted findings from design review call-vfwaayg1.
Deliver the real Canvas tool and user-owned dev topology, not another format or renderer. For P2 closure, the owner decision
on 2026-12-14 supersedes the parent's physical-device acceptance scope with the Hawk Chromium desktop scope in req-cp2008.
The owner approved that envelope on 2026-12-15 and the single T13 trial did not meet it. On 2026-12-21 the owner decided to
close P2 without a passing performance verdict and to defer the retest to a separately approved future change (req-cp2008).

## Decisions and phase boundaries

- Keep resolved decisions 1–5 and validated 6/9: actual CSF 4 and Vite React renderer, Scene helper, one iframe per live Frame,
  one AppRuntime per app. Reuse P1 verified Fixture construction, loader closures, deterministic environment, Script runner,
  portable lifecycle, closed AST and versioned v2 bridge; preserve P1 conformance and immutable references.
- Validate decisions 7/8 in P2 with a real owner-run process, separate hardened service, registration/route lifecycle and
  committed sidecar drag/write persistence. The Host/service never start adopter processes or mount/evaluate adopter modules;
  only the owner-run renderer graph executes them. Use a generated literal-glob dev module and scoped graph invalidation,
  not global alias mutations or a parallel mockup/Story format.
- Retain P1 remount/reset for arg updates and declared input changes; no in-place parity claim. P2 adds the actual Host consumer,
  generic new-format settings/actions, focus/keyboard/applied overlap and per-Variant checks deferred by P1
  (req-5bc002, req-5bc00b/c/f/g, req-cp1007/8).
- Preserve published Storybooks, JSONC reviews, v1 bridge equality, legacy extraction, geometry, UI and CLI semantics through P4.
  Use existing Host chrome, pan/zoom/focus/page, touch dock, adaptive degradation and resilience; add no feedback, voting,
  approval state, build orchestration or MCP. The desktop shell remains a fixed-Host thin shell.
- Internal bounded preview thumbnails are P2 admission/read-only aids, not product Snapshots or verdicts. P3 owns Snapshot
  runner/CLI, canonical browser/CI acceptance for Snapshots, visual diff, interaction-test workflow, chromeless capture URL/control
  API and `construct-test`. No video output. P4 owns Matrix adoption and legacy retirement; Vue/Svelte/Solid are Later.
- Cross-project boundary: current Columbus route Add/Remove is hostname-only, which cannot fence a stale process from its
  successor. An owner-approved Columbus conditional route contract change (X1 below) is an explicit integration prerequisite,
  not a discovery at target-device acceptance. Construct's T2/T3a fake adapters model that target contract from the start.
  Columbus owns the external contract/enablement and any publisher/addon changes; Cowboy owns adoption. Actual route
  creation/exposure/activation on Hawk, external configuration changes, deployment and external repo edits need separate
  owner authorization and corresponding repo workflow. P2 must validate the real authorized route/socket path and Hawk Chromium
  desktop admission before closure. Local doubles do not discharge those obligations. No authentication or activation in the gate.

## Owner decisions to confirm in review

| Question | Recommended proposed answer (used for this draft unless amended) |
|---|---|
| Q1 — Is non-remount in-place update a P2 obligation? The parent requires evidence before claiming it, but assigns no phase for a new supported update path. | No. Keep P1 explicit reset/ACK lifecycle; a future in-place path requires a separate approved parity change. Do not add that optional optimization to P2 by inference. |
| Q2 — How should an args/Fixture-only winner be promoted? The parent allows input-only Variants but describes module replacement, not an automatic CSF source rewrite. | Require explicit source replacement(s). Before any deletion, actually mount the candidate base with no Variant override or input patch and verify its applied inputs match the current renderer-verified declared winner. Otherwise InputPromotionRequired or unavailable/invalid receipt, no mutation. No generic CSF codemod or static-only success. |
| Q3 — Does a Flow require branching or cross-Scene transient state? The parent specifies Script transitions but no graph syntax. | Linear literal Flow membership within a Section, advance only on successful typed Script completion, fresh Frame runtime per Scene; no implicit state transfer or branching DSL. |
| Q4 — What desktop acceptance envelope follows from the T12 measurements? | Use the authorized route and actual Host on Hawk Chromium desktop. The owner deferred all physical-device and Safari/WKWebView measurements to a future change on 2026-12-14. The T12 receipts support the proposed req-cp2008 envelope. The separate G-admission owner checkpoint records approval before T13. Retain the current pan threshold. T13 failed this envelope; the owner deferred the retest on 2026-12-21 without changing any limit. |
| Q5 — Approve the external route-contract prerequisite? Existing hostname-only Add replaces and Remove deletes without incarnation comparison. | Yes: arrange a separate Columbus change X1 with incarnation-bound conditional create/idempotent reuse/delete and independently verifiable mapping; approve its target interface before T2/T3a and verify delivery before real integration. No fallback to unconditional hostname operations, no Columbus edits in this package. |

These are reviewable decisions, not permission to widen the phase. Q1 is deliberately excluded absent an approved amendment;
Q2–Q5 have the conservative contracts below. Any different answer affecting requirements or verification changes this Draft's digest.

## External prerequisite and owner checkpoints (not implementation tasks)

- **X1 (Q5):** the planner arranges a separate owner-approved Columbus route-contract change defining the conditional semantics
  in req-5bc003. Its exact target contract is approved before T2/T3a; verified delivery is a prerequisite to completing their
  real adapter integration. Local work may use the target-contract fake while delivery is pending, but cannot claim that
  dependency discharged. No legacy hostname-only create/delete fallback. X1 is outside Construct ownership.
- **G-route:** separate explicit authorization for actual route/config/activation, after X1 delivery and before T12
  actual Host measurements. Not implied by P2 spec approval. No route activation from a local task gate.
- **G-admission (Q4):** after T12, the planner records owner approval of the exact amended change digest containing the
  proposed desktop envelope (cold/settle p95, deadline, memory ceiling, cap and workload). Record that approval as the
  separate G-admission checkpoint before executing T13. No executor sets or approves its own final thresholds. Changed
  envelopes require a new checkpoint and repeated acceptance, and any contract change requires an approved spec amendment.

## Task breakdown

| Task | Depends on | Implementation boundary (one executor per task) | Requirement coverage |
|---|---|---|---|
| T1a | P1 | Shared Canvas/Flow and typed literal Variant descriptor grammar/AST, source/route/revision/layout schemas, full normalized assignment/boot digest and v2 identity/message contracts (including later controls/scroll); establish `just verify-canvas`. | req-cp1006, req-cp2001, req-cp2003, req-cp2004, req-5bc002, req-5bc003, req-5bc006, req-5bc009 |
| T1b | T1a | Safe CLI worktree resolver/static path/AST checks (full scoped type/lint in T4), stable keys, cross-process mutation lock/fenced writer and confirmed repair library (fake lease; serving dev only in product). | req-cp2001, req-cp2003, req-cp2005, req-5bc008 |
| T2 | T1a–b, X1 contract | Service SQLite Canvas/dev registration, durable lease/fence epochs and agent socket, X1 conditional route verification/fake adapter, bounded AST/index/Bar status, source-aware CLI lookup/open; bounded desktop link allowlist. Real adapter completion depends on verified X1 delivery. | req-5bc001, req-5bc003, req-5bc004, req-5bc006, req-5bc007, req-5bc008, req-5bc009, req-5bc00d, req-cp2001, req-cp2002 |
| T3a | T2, T1b, X1 contract | User-owned `construct dev`, locked Vite plugin, conditional route/register lifecycle and fixed endpoints, fence handoff and cross-process layout commit/repair through HTTP and owner-local CLI. Target-contract fake integration; real adapter completion requires X1 delivery, no activation yet. | req-cp2002, req-cp2003, req-5bc001, req-5bc003, req-5bc007, req-5bc008 |
| T3b | T3a, T1a | Reusable v2 single-Frame admission/ready/idle/dispose client and internal Host-origin headless parent, actual runtime-check receipt for base/candidate inputs, exact identity. No live pool needed. | req-5bc002, req-5bc008, req-5bc009, req-cp2006 |
| T4 | T3b | Use T1a descriptor grammar for Variant discovery, generated globs, scoped graph/cache/watch invalidation, logical-role full-graph checks and renderer-verified per-Variant check via T3b. | req-cp2004, req-cp1008, req-5bc008, req-5bc009 |
| T5 | T4,T3b | `construct promote` plan/apply, actual unoverridden candidate-base input receipt, worktree-global lock/revalidation/durable journal and rollback, cleanup scoped to selected brief. | req-cp2005, req-5bc008 |
| T6 | T2,T3b,T4 | Canvas-specific CSP document, registered source/sections/positions, layout drag/offline view, preview capture via T3b and full-digest cache, focus/page routing and last-good metadata/thumbnail state. | req-5bc003, req-5bc004, req-5bc006, req-5bc007, req-5bc009, req-5bc00f, req-cp2003, req-cp2006 |
| T7 | T3b,T6 | Real Host iframe pool using shared v2 client, Frame/document ACKs and reuse, safe document switch/revocation with real browser/frames, live revision preservation, off-gesture scheduling and resilience. | req-5bc002, req-5bc003, req-5bc00f, req-cp2006 |
| T8 | T7 | Typed P2 settings/actions bindings in Core/React, v2 reports/ACKs, Fixture/preset switcher and Host Story Bar inline/overflow store. | req-5bc002, req-5bc00b, req-5bc00c, req-5bc00g |
| T9 | T7–T8 | Shared catalogue geometry in the actual stage/renderer, focus/keyboard dispatch and applied overlap; real touch input. | req-cp1007, req-5bc002, req-5bc003, req-5bc00f, req-5bc00g |
| T10 | T4,T8–T9 | Variant comparison preserves declared initial Fixture-only alternatives; explicit common override/clear, device/theme and correlated scroll sync in real Host. | req-cp2007, req-5bc00b, req-5bc00c, req-5bc00f, req-5bc00g |
| T11 | T1a,T7–T8,T10 | Script-controlled Frame/Flow UI, step/run/reset and linear Scene transition coordinator. | req-cp2007, req-cp1006, req-5bc002, req-5bc00g |
| T12 | T2–T11, X1 delivery, G-route | Preliminary actual Host performance harness and Hawk Chromium desktop measurements including route/layout. Propose the desktop envelope for the separate G-admission checkpoint. | req-cp2002, req-cp2003, req-cp2006, req-cp2008 |
| T13 | T12, G-admission | Final independent Hawk Chromium desktop runs with the actual Host against the approved desktop envelope, including real route/socket/sidecar acceptance receipts. | req-cp2002, req-cp2003, req-cp2006, req-cp2008, req-5bc003, req-5bc004, req-5bc009, req-5bc00f |
| T14 | T1a–T13 | `construct-design` skill, knowledge/link gate, area map, ADR lineage, reproducible package delivery and final integration evidence. | req-5bc001, req-5bc005, req-cp2008 |

Register new Canvas/dev paths and the Canvas domain spec in the area map when introduced. Add
`specs/decisions/adr-5bc003-construct-dev-topology.md` and update only the topology/routing supersession of ADR-5bc001/002;
retain no-service-execution, no service worktree writes, chat ownership, legacy publication and fixed Host boundaries.
At closure place ADDED req-cp2001–req-cp2008 in `specs/domains/construct-canvas.md` and MODIFIED blocks at their original
Living Spec paths (the baselines below are from closed P1). No REMOVED delta. Leave req-cp1001–1005/1009, req-5bc00a/e/h/j
and the parent's proposal body unchanged: extend their consumers, keep their guarantees, and preserve the existing error/backoff policy.
The child refines req-cx0001–0008, does not stamp or close the parent.

## Delta

### MODIFIED req-5bc001 @ sha256:72ad89266678: Product and ownership boundary

Construct reviews published stories and owns a typed CSF 4 extension, Canvas format, renderer libraries and indexer. Agent chat owns
design decisions and feedback; Construct owns no worktrees, publication or build orchestration. Repo owns Host, review service, CLI,
desktop, format packages and Nix packaging; Columbus owns publisher, Apple-device addon, Hawk routing/activation; Cowboy its adoption.

- Legacy Variants are stories; tweaks are args. The review file selects existing stories. New Canvases reference real CSF 4
  Stories/Scenes and Variant globs, not a parallel story or mockup format.
- Host/service do not spawn builds or dev servers or relay Host-to-story interaction; the service never executes adopter code.
  Published/external Storybook delivery is unchanged. The owner-run per-worktree `construct dev` is the new-format renderer
  process, not a service-owned build system; register it over the agent socket and frame only its verified route (req-cp2002).
- Verified-by: `check:verify`

### MODIFIED req-5bc002 @ sha256:6df03433200b: Per-document bridge

The Host embeds the story document in a sandboxed iframe. Each load starts a fresh MessageChannel addressed to the exact
renderer/Storybook origin. Ignore stale ports and validate against the source's shared protocol. Legacy v1 waits for compatible ready
before state patches; settings/args are replayable, one-shot actions are not. Show applied values; unbridged publications remain
viewable in plain mode with a republish hint. Keep `shared/protocol.ts` v1 byte-identical to the addon, never send v2 to v1.

New-format frames use the explicit versioned `BRIDGE_PROTOCOL = 2` module: `updateArgs`, `setFixture`, `setLatency`, `injectFailure`,
`runScript`, `stepScript`, `resetScript`, `awaitIdle`, `freeze`, structured render/Effect Cause errors and `dispose`. Closed bounded
JSON schemas validate both directions (retain the 64 KiB message bound), exact origin/source, document identity, request correlation
and Frame generation; reject unknown/malformed/oversized messages. Causes are bounded data, not live Layer/service/atom objects.
The real Host verifies the current registered session/Canvas/member source and graph revisions and assignment identity before
creating a channel.
The renderer accepts init only from the configured exact Host origin and its parent window (not a same-origin harness assumption);
the iframe is sandboxed, reads its own renderer origin, and has no Host DOM/IPC or top-navigation privilege. P2 hello reports
`identity: { sessionId, canvasId, sourceRevision, graphId, graphRevision, bootId }` and a closed features list
(mountFrame, runtimeControls, keyboard, scrollSync); bootId identifies the validated document environment. Match the registered
entry before ready and admit only reported features; ready also matches the actual assignment. The internal headless parent
uses the same admission client at the configured Host origin, never an alternate accepted renderer parent (req-cp2006).
A new index/layout revision alone
does not retire an unchanged member source/graph assignment. The local P1 harness still
exercises the base protocol; no new-format traffic to v1 and no implicit fallback to unbridged live Canvas controls.

P2 adds correlated generation-scoped commands `setSetting { key, value }` (validated scalar), `invokeAction { action }` (one-shot,
no arbitrary payload), `setKeyboard { layout, heightOverride }` (catalogue layout, null or bounded CSS px), and
`setScroll { surface, x, y }` (named surface, finite fractions in [0,1]). Extend P1 ready/applied state with `argTargets`,
`runtime: { settings, actions, appliedSettings }` (req-5bc00b), `focus: { editable }`,
`keyboard: { layout, height, overlap, viewport: { width, height } }` (CSS px); scroll command ACK includes actual
`scroll: { surface, x, y }`. Keep existing args/Fixture/Script/clock fields. Observational reports are
`runtimeState { state }`, `focus { editable }`, `outsidePress {}` and `scroll { surface, x, y, cause, requestId? }`,
each with matching document/generation and positive monotone per-generation seq. Scroll cause is user or applied; requestId is
required only for applied. Reject invalid descriptor/value combinations or unknown fields on both endpoints. No input text,
selectors, DOM handles or executable bindings on the wire. Serialize commands, acknowledge actual normalized state after
bounded completion/idle; reports never echo or satisfy a pending request instead of its correlated ACK (req-5bc00b/c, req-cp1007/2007).

For same-graph interactive reuse only, `mountFrame { assignment }` with the last announced generation and request id is a special
admitted command after its successful frame-dispose ACK and no closing/replacement work. Validate the new assignment against the
same document graph and boot environment, announce a fresh generation before loaders; applied ACK refers to the successor ready.
Any different graph/revision or unresettable environment requires document close then a new document (req-cp1005/2006).

After compatible v2 handshake, allocate a Frame generation from a separate monotonic per-document counter on every mount, including
same-document remounts; announce before loaders, never reuse. Ready requires lifecycle completion and observed idle. Ordinary commands require matching ready generation
and at most one in-flight command; reject stale/not-ready/busy requests with typed results, without queueing across generations.
Validate replacement inputs first, then atomically retire admission to the old generation, cancel/await its work and unmount before
starting the successor. Only the correlated transition can acknowledge applied inputs with the successor's ready generation; other
late replies/events cannot publish; failed successor has no applied ACK. For a fresh document, retire admission and return
remount-required with requested inputs (not applied); admit only dispose, no successor in the old document. The Host awaits document
close, mounts the registered fresh document, and reports applied inputs only on its matching ready (one correlated transition).

`dispose(scope: "frame" | "document")` is admitted even during loading, command execution or replacement. Frame scope targets the
last announced generation (stale once a successor is announced); document scope targets exact document identity independent of
generation. Dispose supersedes in-flight work/cancels pending successor mounts and awaits teardown (req-cp1005). Frame ACK covers only
that generation's story/Frame cleanup; document ACK also covers beforeAll's async release and document cleanup. Only document ACK
permits clean navigation/removal. Repeated disposal of the same scope/identity joins/returns its result, never disposes a successor.
Keep the port until document ACK is sent; deadline/failure means failed slot, not successful cleanup or safe reuse.
- Verified-by: `test:tests/host-logic.test.ts::posts init to the exact publication origin and queues args until ready`
- Verified-by: `test:tests/host-logic.test.ts::a reload creates a new channel, closes the old port, and ignores it`
- Verified-by: `check:verify`

### MODIFIED req-5bc003 @ sha256:990864a8640c: Publication identity and routing

The addon supplies the manifest and document build identity for legacy publications. The Host uses that build's device geometry.
New-format Frame geometry comes from the shared Construct device catalogue, also used by the renderer and tests, not a separately
maintained Host table. The service reads bounded Storybook metadata and captures previews through headless Chrome, not as a relay for
interactive frames.

The reserved Host is `construct.columbus.stormbird.xyz`, with HTTPS origin `https://construct.columbus.stormbird.xyz`. By default, the
two former origins, `https://storybook-canvas.columbus.stormbird.xyz` and `https://storybook-review.columbus.stormbird.xyz`, are
legacyOrigins that redirect to the reserved Host, preserving the request path and query. The legacy external routing contract permits framing
only the static preview's iframe.html by this Host. The P2 dev route is separately bound to an active registered owner process
and fixed renderer/index/layout endpoints; permit framing the renderer only by this Host and only required direct layout traffic.
X1 is a prerequisite Columbus contract change: today's Add replaces by hostname and Remove deletes by hostname, neither is safe
for P2. Conditional create requires current owner/incarnation authority and expected absent host or idempotent retry of the same
binding/receipt; retired authority or conflicting mapping rejects. Conditional delete compares exact host, route receipt and incarnation, stale receipt
cannot remove a successor; retries return the prior result. Independently read back the exact origin/endpoint/incarnation and
revocation. T2/T3a fake adapters model these semantics, not the current hostname-only API; no production fallback.

Serve a distinct Canvas Host document on the same fixed origin (GET with opaque canvas id), with response CSP snapshot of its
verified active dev origin: exact `frame-src <that origin>` and `connect-src 'self' <that origin>`, or
`frame-src 'none'; connect-src 'self'` when offline.
Keep the existing legacy review/home CSP and behavior (legacy wildcard frame-src and connect-src self); never apply that wildcard
to Canvas admission. An already-loaded document cannot widen response CSP on a registry event. Home open before dev registration
can receive metadata but cannot admit new-format frames even if legacy wildcard would allow loading. Selecting a Canvas/new origin
requires a fresh same-Host document response, not dynamic CSP mutation. On switching Canvas/origin, incarnation replacement
(even same hostname) or revocation, block admissions/writes and discard capabilities immediately; await all retiring v2
document ACKs (or mark failed/unreachable slots and discard without claiming cleanup) before the same-Host navigation. Revoked
source reloads a read-only document with no old dev origin; successor uses new policy/identity. No adopter top navigation.
Unrelated index/layout change with the same origin/session/graph does not force teardown. Legacy v1 navigation is unchanged.
Routing activation and the X1 external change require separate explicit owner authorization, not local gate actions.
- Verified-by: `check:verify`

### MODIFIED req-5bc004 @ sha256:041aadf8beca: Thin desktop shell

The macOS shell is Construct, with Tauri identifier
`xyz.stormbird.construct`. It hosts the remote Host on its fixed origin
`https://construct.columbus.stormbird.xyz`, opens other destinations
externally, maps supported `construct://` deep links to the Host, and grants
no remote IPC. Continue accepting `storybook-canvas://` deep links through
the same mapping and parameter allowlist. Keep native menus from taking
app shortcuts unnecessarily. Build and sign only on the Mac.

For new-format open links, extend the same bounded allowlist with the opaque `canvas` id and optional `frame` id and existing
device/orientation/shell fields. Both schemes map only to the fixed Host; no dev origin, filesystem path, arbitrary redirect, action,
or credential in a deep link. Preserve legacy query mappings and external navigation policy; no new desktop renderer or IPC.
- Verified-by: `check:verify`

### MODIFIED req-5bc005 @ sha256:acd3fcb97d7a: Reproducible delivery

Use the pinned Nix shell and locked dependencies. The Linux package ships Host assets, compiled CLI/service, schema, skills and
Construct knowledge. Verify the local gate before committing; Hawk deployment builds run on Hawk, never OVH. Native desktop acceptance
is separate from the Linux gate.

- The package.json name and Nix pname are `construct`. Flake outputs `packages.x86_64-linux.construct` and
  `packages.x86_64-linux.default` designate the same package. Install Host assets, schema, skills and knowledge under `share/construct`;
  ship `skills/construct/SKILL.md`, name `construct`, `skills/construct-author/SKILL.md`, name `construct-author`,
  and `skills/construct-design/SKILL.md`, name `construct-design`.
- The canonical binary is `construct`. Also ship a `storybook-canvas` compatibility wrapper (retained in P2) that prints one deprecation
  line to stderr and execs Construct with the original arguments.
- Keep `nixosModules.default`. The NixOS module uses `services.construct` with the same option set, with a renamed-option module from
  `services.storybook-canvas` to `services.construct`. The systemd unit is `construct.service`; StateDirectory and RuntimeDirectory are
  both `construct`.
- Before service start, copy prior state from `/var/lib/storybook-canvas` into an empty `/var/lib/construct` as in the previous
  migration. Preserve migration from `/var/lib/storybook-review` when there is no Canvas state to copy. Never overwrite nonempty
  destination state; retain the old directories for rollback.
- Verify the locked format packages, builds, lint/import graph, native and portable conformance, deterministic browser references and
  knowledge gate in `just verify`; retain `verify-format` and add `verify-canvas` for local source/registry/dev/Host/Variant conformance.
  Ship the locked P2 dev/renderer/index/CLI assets and check installed layout; keep Nix package builds reproducible/offline.
- `construct-design` teaches brief -> parallel private drafts -> check/dev Canvas -> feedback/selection in chat -> explicit promote
  plan/apply -> recheck, alongside `construct-author` and official Storybook skills. Gate its links and executable examples. No
  automatic winner, external route activation, adoption, product Snapshot or recording workflow.
- Verified-by: `check:verify`

### MODIFIED req-5bc006 @ sha256:a0d6e10e2a54: Agent-owned review definition

A JSONC file at an agent-chosen path defines a review with stable id, title,
bare HTTPS Storybook origin, and optional description and boards. Boards
select CSF files or titles, variants select stories in author order; omitted
boards include all boards, drafts first. Validate syntax and shape with
repairable line/column or JSON-path diagnostics and resolve references
against the Storybook index. The published schema and CLI example must agree.
The schema id is `construct/review.schema.json`, with the installed schema
under `share/construct`. Existing review files need no content migration.

Alongside legacy JSONC reviews, a Canvas is a real `*.canvas.ts` document and optional sibling `*.canvas.layout.json`, identified
by its canonical worktree-relative path. Sections/Frames and literal Variant/Flow membership are semantic code (req-cp1006);
layout positions are separate committed data. Use the safe consuming CLI resolver and bounded AST/index diagnostics
(req-cp2001/3), not execution of source or a second mutable review manifest. Legacy schema/example and review id rules are unchanged.

- Verified-by: `test:tests/reviewConfig.test.ts::resolves titles, files, variant order, and notes; drafts first when omitted`
- Verified-by: `test:tests/reviewConfig.test.ts::gives AI-repairable errors: paths, unknown keys with suggestions, and hints`
- Verified-by: `test:tests/example.test.ts::the JSON schema parses and lists the same top-level keys`
- Verified-by: `check:verify`

### MODIFIED req-5bc007 @ sha256:57ae05052b84: Durable registry and last good view

Register the absolute file path in the service's SQLite registry. Reject
another active file claiming the same id or an id change in a registered
file. Re-read review files and Storybook metadata; report ok, invalid,
missing or unreachable without discarding the last good resolution.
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
- Verified-by: `test:tests/service.test.ts::an unreachable Storybook is reported; a new build reloads`
- Verified-by: `check:verify`

### MODIFIED req-5bc008 @ sha256:3dbfc6df2788: Separate reviewer and agent surfaces

The reviewer uses the same-origin HTTP API and event stream; enforce origin,
fetch metadata and CSRF checks. Agent registration, unregistration and
navigation use the Unix socket with kernel-attested peer uid admission,
not a client-supplied identity. The `construct` CLI exposes check,
register, list, show, open and unregister; open returns a shareable HTTPS
URL and a `construct://` deep link and can navigate already-open Hosts.
Keep validation failures machine-readable.

The default agent socket is `/run/construct/agent.sock`.
`CONSTRUCT_SOCKET` overrides this path, with `STORYBOOK_CANVAS_SOCKET`
honored as a fallback.

P2 adds closed dev-register/dev-renew/dev-unregister and dev-authorize-layout-commit agent-socket operations with
peer-uid/session authorization (req-cp2002/3); commit authorization does not write files.
`construct dev` runs as the owning user. `construct check <canvas.ts> --offline --json` reports separate static AST/path/type/
authoring status and runtime not_run; a successful static-only check may exit 0 but is explicitly static-only, never fully valid.
Without offline, check requires actual matching ready/idle/document-dispose receipts from the T3b verified renderer client for
each checked member, bound to current source/graph and complete normalized assignment/boot digest (req-5bc009, req-cp2006).
Report runtime pass/fail/unavailable separately; online success/fully valid requires static pass AND current runtime pass for
every checked member, absent/stale/failed receipt cannot yield success.
Runtime unavailable/timeout is operational failure; invalid checked input/graph is invalid, with typed diagnostics. This is mount
validity, not a P3 interaction/visual verdict. Service static metadata and typecheck alone never count as render evidence.
Use explicit `construct list --canvas`, `show --canvas <id-or-path>` and `open --canvas <id-or-path>` source selectors;
resolve paths locally and send only registered ids. Legacy invocations/output remain unchanged; dev unregisters only its
current owner session. New links carry opaque Canvas/Frame ids, never arbitrary origin/path (req-5bc004).
`construct layout <canvas.ts> --edit --json` submits a bounded revisioned JSON edit from stdin to that serving dev's owner-only
local control endpoint; Host drag edits go directly to its authorized HTTP endpoint.
`construct layout <canvas.ts> --repair --confirm --json` is explicit invalid-sidecar repair via the same writer: stdin gives
expected semantic revision, exact raw-byte SHA-256 and complete valid replacement document (req-cp2003). No offline repair.
`construct promote <variant>` plans and explicitly applies chosen source replacement (req-cp2005). Machine-readable JSON diagnostics,
0 success / 1 operational error / 2 invalid input or usage, including missing/offline/conflict; preserve legacy commands and exit codes.
The service is neither writer nor relay for layout, interactive commands or promotion; no live dev means no layout mutation.

- Verified-by: `test:tests/service.test.ts::refuses cross-origin, cross-site, and token-less requests`
- Verified-by: `test:tests/service.test.ts::rejects peers outside the uid allowlist`
- Verified-by: `test:tests/service.test.ts::CLI: check, register, list, show, open (navigates), unregister`
- Verified-by: `check:verify`

### MODIFIED req-5bc009 @ sha256:1836ef6d7003: Device and build consistency

Use per-variant explicit device choices, then story declarations, then
board defaults. Snapshot capture and canvas layout use the same device
selection. Cache snapshots by build, story, device and appearance, and report
source changes (including index changes without a new build id) so the Host
can refresh in place.

New-format named Frames use their declared catalogue device unless explicitly changed by the reviewer; comparison members use
one group device (req-cp2007), with shared orientation/shell/theme controls. The actual renderer, Host geometry and bounded
preview capture use the shared T1a closed normalization of the **entire** assignment and boot environment. Digest canonical JSON
(sorted keys, normalized defaults/finite values) including Story/export, Variant, effective args, globals, selected Fixture
slots/presets, play mode and full supported boot options: catalogue device/orientation/shell, actual viewport/DPR, locale,
timezone, theme, mode, epoch and animation policy. Source/graph revision identifies nonserialized seeds/Layer code, not raw
runtime objects. Pin or reject any environment/assignment field not supported by that schema; never silently omit variation.
Preview key is session/member source/graph revision + SHA-256 of full normalized assignment and capture boot environment +
preview policy version. Runtime receipts use the same complete normalization for their actual mode. Match the actual reported
effective inputs and boot digest on ready; where defaults can only resolve in the renderer, do not infer a valid effective key
from static metadata or hit a different prior cache entry. Publish only under the verified effective identity and current revision.
Never reuse an image or live assignment as current for a different identity; a prior image may remain explicitly stale.
Invalidate affected caches on source/draft/index change without losing navigation or unrelated last-good views. These are internal
preview thumbnails only, not P3 Snapshot artifacts or verification verdicts.

- Verified-by: `test:tests/canvas.test.ts::canvas cells follow each variant`
- Verified-by: `test:tests/service.test.ts::pollStorybooks detects /index.json changes even when buildId stays constant`
- Verified-by: `check:verify`

### MODIFIED req-5bc00b @ sha256:2ab5af0a85f4: Story-owned static declaration

Legacy business controls travel in `parameters.review.bar`, a static JSON array (atomic parameter replacement); false disables it and
absence selects compatibility controls. New-format CSF 4 uses the same schema in typed literal `parameters.construct.bar` (req-cp1001);
false explicitly disables, omitted inherits or remains absent. The first element is the single Bar root; types are Select, Segmented, Toggle, Stepper,
Action, ActionMenu and Divider.

The shared schema is authoritative: strict type-specific fields, unique element ids, one mount per node, no cycles, at most 64 elements,
depth 3 and 16 KiB per story. ActionMenu contains only Actions; bindings reference one args/settings key, actions reference runtime
actions. No serialized Layer/atom or arbitrary expressions/event handlers/json-render actions. Legacy service/Host validate, only a
reconstructed spec reaches json-render. New-format declarations are validated/indexed by the static parser; the v2 ready/report
state exposes actual allowed arg targets, Fixture/latency/data/failure alternatives, Script and runtime setting/action targets.

Add optional typed `controls` bindings to the existing Fixture/Scene helper's per-level non-serialized loader closure, not
a new serialized annotation or arbitrary top-level field. Each named setting binds a typed read/write of the current Frame Model
or standalone atom; actions bind typed tracked Frame operations. No additional runtime/Layer binding, arbitrary selector, global
store or Live fallback. Preview/meta/story/extend later declarations replace the same whole binding in its namespace.
Setting schema is closed (key, label, select with scalar options, boolean, finite number with optional min/max/positive step,
or bounded text, optional grouping); action schema is key/label and optional group/enabled. Keys use Bar identifiers, unique per
namespace; at most 64 settings, 64 actions, 64 options/setting, label <= 256 chars, with protocol bounds. Use closed setting
descriptors `{ key, label, type, options?, min?, max?, step?, group? }` with type-specific fields, and action descriptors
`{ key, label, group?, enabled? }`. Arg targets derive from actual CSF argTypes/args using the data-only arg type/control
vocabulary (not the v1 envelope); only usable compatible controls enable. Report validated descriptors and applied values;
typed callbacks/atoms never leave the renderer. Missing/invalid targets are disabled or diagnosed, never fabricated by metadata.

Source: `shared/storyBar.ts`.
- Verified-by: `test:tests/story-bar.test.ts::accepts an array, absent and disabled`
- Verified-by: `test:tests/story-bar.test.ts::creates the complete flat json-render spec`
- Verified-by: `check:verify`

### MODIFIED req-5bc00c @ sha256:5a6a2e049db6: Generation-scoped applied state

Legacy inline/overflow controls share one controlled store per generation. Bridge reports update applied state without echo. Only user
writes produce patches, revalidated against live targets and option/range constraints. Require matching origin/build/story/generation
and runtime/story reports before enabling a control; missing targets stay disabled. Serialize settings updates until acknowledged;
discard pending changes and confirmations on generation change. Actions are not replayable.

For v2 the real Host uses one controlled store shared by inline/overflow, scoped to registered session/source/graph,
story, document and ready Frame generation (req-5bc002). Join matching static Bar and actual arg/runtime/Fixture/Script reports;
revalidate live targets, types, options/ranges/step and enabled state at dispatch on both endpoints. Only explicit writes send
commands. Keep one active command and bounded current-generation pending writes, coalescing only value edits, never actions;
serialize through ACKs. Reports and confirmed applied values never echo. Reject wrong origin/identity, stale sequence/receipt,
unknown/disabled target, invalid value or busy generation.
Do not label requested values applied until correlated success; on failure report actual state/error, not a fabricated rollback.

Settings writes use the typed binding in the ready Frame and await bounded work/idle; actions execute once, with request receipt
deduplication, never replayed on retry or replacement. Retain P1 remount/reset for args/Fixture changes (req-cp1002/1005):
only declared inputs carry, not transient setting writes, pending confirmations, action or Script progress. New ready reports reset
the store. Fixture switcher addresses the reported slot and named choice/preset; no implicit overlapping Layers or fallback.
Keep complete legacy behavior.

Source: `host/src/storyBarModel.ts`.
- Verified-by: `test:tests/story-bar.test.ts::reports do not echo, typed writes queue, and a new generation drops pending writes`
- Verified-by: `test:tests/story-bar.test.ts::stepper validates the live range and clamps to a valid step`
- Verified-by: `check:verify`

### MODIFIED req-5bc00d @ sha256:c67d27a455a2: Build-specific extraction

For legacy publications, extract declarations separately from snapshot scheduling, with bounded headless evaluation. Verify document
build identity, limit payloads in the page to 16 KiB/story and 512 KiB/build and cache validated results by build. Transient errors or
mismatched builds retry, rather than poisoning the cache. The Host fetches the immutable build/story-specific bar; registry updates
notify interested Hosts. The CLI check distinguishes unavailable extraction from validity; bar-catalog prints authoring rules.

For new-format CSF 4, read supplied source ASTs: literal `definePreview({...})`, `preview.meta({...})`, `meta.story({...})` and
`Story.extend({...})` inputs, direct Bar annotations or recognized Fixture/Scene helper spreads per req-cp1001. Read literal
name/Bar fields without evaluating Layer/atom expressions; resolve helper identity syntactically from its named import. Reject
computed/dynamic metadata and ambiguous/overwriting parameter spreads with locations. Apply preview/meta/story/extend precedence,
atomic Bar replacement, schema/bounds and absence/false distinctions. Name/Bar projection must equal both native and portable
effective annotations; no adopter execution/headless evaluation. Legacy extraction/cache and routing are unchanged.

P2 uses that same non-executing parser on explicitly supplied, bounded preview/story texts for each validated dev source
revision (req-cp2001/2). The CLI resolves permitted paths only at the consumer boundary, not in the semantic AST reader.
The service validates the registered index/Bar projection before publishing it, associates it with the exact session/source and
affected graph revision, distinguishes invalid/missing/unavailable and last-good stale data, and rejects mismatched or late
results. The Host enables no control on stale metadata; no separate headless evaluation of new-format annotations.

Source: `service/bars.ts`, `cli/main.ts` (legacy).
- Verified-by: `test:tests/story-bar.test.ts::failed extraction is not cached and retries after backoff without crossing builds`
- Verified-by: `test:tests/story-bar.test.ts::preview bounds the per-story and total payload before CDP`
- Verified-by: `check:verify`

### MODIFIED req-5bc00f @ sha256:e37078740322: Canvas and staged views

Canvas provides a pannable/zoomable overview of variant/device snapshots, with selected live frames on desktop. Focus stages the chosen
device below the controls; page mode fills desktop tabs in review mode and emulates mobile device geometry. Raw-story links open without
review mode. Keep navigation and appearance stable through republish; live and snapshot schemes match the Host unless overridden by the
app.

Phones and tablets support touch navigation, bounded live frame budgets and a compact phone dock. Use real input on touch hosts, rather
than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom. Legacy device emulation uses addon geometry
and applied keyboard overlap, not competing layout rules. Support orientation, safe areas and browser/PWA/native shell modes. The
legacy virtual keyboard follows editable focus or the reviewer's explicit mode; draw bridge-applied overlap, with native shell
geometry resizing the frame. New-format stages use the shared catalogue and live focus/keyboard/applied overlap (req-cp1007).

Open registered Canvas documents in the existing dotted/glass Host, with semantic Sections/Frames, committed positions and
local Variant status tiles; drag persists only at gesture end via the serving dev, offline is last-good read-only (req-cp2003).
Every new-format live Frame is an iframe; use the bounded pool, thumbnails, off-gesture admission/swaps and explicit teardown
(req-cp2006/8). Keep focus/page navigation and selected appearance/device stable across revisions; use explicit comparison and
Flow controls (req-cp2007), not a new design surface or another feedback tool.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/keyboard.ts`, `host/src/capability.ts`.
- Verified-by: `check:verify`

### MODIFIED req-5bc00g @ sha256:49c6ee099f42: Unified Story Bar and dock

Show story controls only in bridged focus/page views. Focus uses a separate
top-centre capsule; desktop/tablet page mode attaches an inline bar to the
single draggable dock. Both dock rows share persisted position, collapse,
opacity and shadow. Compact phones and stories with only overflow controls
use a Story button, not a second surface.

Reserve overflow width first; choose visible non-danger controls by pin
and priority, then render in declaration order. Collapse below 160 px.
Overflow presents full labels and confirmation for confirmed actions;
danger actions stay menu-only. Anchored pickers close on outside press,
including the iframe; the frame is inert while a picker is open.
Absent declarations retain up to two compatible runtime settings inline
and the full legacy editor; false disables the bar.

New-format uses the same bridged focus/page story-owned Bar layout and compatibility behavior, joined to v2 live targets
(req-5bc00b/c). Absent retains up to two compatible runtime settings and full editor; false disables the story-owned business Bar
and compatibility editor. Construct-owned Frame controls (Fixture/preset/device, Script/Flow progress and run/step/reset) remain
available when supported, in the same existing chrome/dock/overflow, not a competing bar. Expose only valid reported fixture slot
choices and typed Script state; pending/mixed/failed values are explicit, not optimistic applied controls. Preserve overflow
priority, danger confirmation, inert frame during anchored picker, compact touch dock and legacy false/absence semantics.

- Verified-by: `test:tests/story-bar.test.ts::layout reserves overflow and admits visible pinned controls before priority`
- Verified-by: `test:tests/story-bar.test.ts::default bar uses two compatible settings and the inline renderer mounts`
- Verified-by: `check:verify`

### MODIFIED req-cp1006 @ sha256:e7aea3d5710d: Closed Canvas syntax and AST index (req-cx0001)

One `*.canvas.ts` module contains only named value imports (aliases allowed) from the core Canvas DSL and relative `*.stories` modules
plus one top-level `export default canvas({ title: String, sections: [Section, ...] })`. Section = `section(String, [Entry, ...])`
or `section(String, [Entry, ...], { flow: [String, String, ...] })`. Entry = `frame(String, StoryRef, { device: DeviceId,
fixture?: String, theme?: Theme })` or `variants(StoryRef, "./drafts/<brief>/*.variant.tsx")`. Strings (not templates), arrays and objects are literals; StoryRef is a named Story import, DeviceId
a catalogue key, Theme 'light' or 'dark' (omit to inherit). The glob's brief is a nonempty literal name
(letters/digits/underscore/hyphen). Bind helper calls to their named core imports, including aliases. No other statements,
default/namespace/side-effect imports, spreads, computed keys/properties, dynamic expressions/calls, unknown fields, duplicates or
malformed syntax. Require unique section titles, named frame titles and Variant groups (StoryRef + glob) within each section. The optional literal
flow array is an ordered list of at least two distinct named Frame titles in that same Section (no Variant entries or unknown
titles); actual Scene/typed Script eligibility is verified by the renderer (req-cp2007). Existing two-argument sections are valid.
Return JSON references (original module specifier/export name), sections, options, literal globs, optional flow membership and
1-based source locations with repairable diagnostics. Use only AST parsing
of supplied source text; compiled indexer neither resolves nor opens/evaluates adopter story modules. Value DSL type-checks the same
documents for renderer consumption; only renderer evaluates them. Keep `*.canvas.layout.json` out of the semantic AST; no layout
writing, path resolution, glob expansion or Variant graph building in this indexer; those belong to the separate authorized
consumer boundary in req-cp2001/3/4.
- Verified-by: `check:verify`

### MODIFIED req-cp1007 @ sha256:0500f476ed8f: Shared device catalogue (req-cx0003, req-cx0008)

Port current device geometry and keyboard data to one framework-agnostic catalogue package: validated ids, viewport/orientation,
safe areas, browser/PWA/native shell dimensions and pure keyboard geometry/overlap calculations. New renderer, Host-facing
calculation helpers and test fixtures consume the same source, no competing presets. P2 actual new-format focus/keyboard uses the
v2 commands/reports (req-5bc002). Observe editable focus without transmitting text; follow focus or explicit reviewer layout
from the catalogue (ios-en, ios-zh, ipad-docked, ipad-floating, hardware, none). Derive requested height/accessory from assigned
geometry before keyboard resize and bounded override (null or finite CSS px within assigned viewport), apply one viewport/overlap
rule, then ACK effective layout/height, viewport and measured finite overlap within the current viewport. Host draws the
bridge-applied overlap, not a predicted duplicate table. Native shell resizes the actual frame once using catalogue base geometry
(zero additional overlay); browser/PWA use the applied overlap and safe areas. Real touch hosts
use real keyboard/focus/input/viewport, not synthetic finger or key emulation. Device/orientation/shell/boot environment change
requires a fresh document with declared inputs retained. Reject invalid layout/device/height and stale reports. Preserve legacy
manifest geometry and v1 keyboard path; do not edit/replace the external addon in P2.
- Verified-by: `check:verify`

### MODIFIED req-cp1008 @ sha256:c85836b90b42: Enforced authoring layers (req-cx0002, req-cx0006)

Domain (`*.domain.ts`) contains Schema/pure functions and no UI/upper layer; Service (`*.service.ts`) imports Domain; Model
(`*.model.ts`) imports Service tags and Domain, never Live or a UI framework. Connector (`*.connector.tsx`) imports Model, View and
Domain and is the thin atom-to-props bridge. View (`*.view.tsx`) has layer edges to View and Domain types only. It may keep ephemeral
open/focus/IME state (useState), refs (useRef), ids (useId) and observers, not domain state, data effects, API clients or
fetch/WebSocket/EventSource/localStorage. Live modules are entry-only, Fixtures story/canvas/test-only; Scenes require scene() and
Connector-only render. No production import of drafts; exclude drafts from production builds/default typecheck.
`construct check` checks each Variant separately against its selected Story and **full effective scoped graph** (req-cp2004).
Each replacement inherits the replaced original module's logical layer role, regardless of its physical draft path/suffix;
resolve and check all reachable private companions with their verified logical role (reject missing/ambiguous roles).
In Variant mode do not classify-and-skip draft edges/files: inspect effective imports (including aliases, reexports, types and
supported lazy edges) and syntax/provider boundaries for originals and replacements. Type-compatible View or Model replacement
that violates its role/DAG/purity fails even if TS assignability passes. Retain production exclusion and no cross-Variant imports.
Enforce this DAG/purity using Biome overrides and an import-graph checker covering resolved aliases, reexports, type imports and
relevant script blocks in .vue/.svelte files. Gate authoring examples and adopter-shaped fixtures, not a rewrite of the existing Host or
Matrix.
- Verified-by: `check:verify`

### ADDED req-cp2001: Worktree-scoped Canvas identity and safe resolution (req-cx0001, req-cx0008)

Select one canonical Git worktree root in the owning user's process; resolve explicit CLI paths relative to its cwd, accepting
absolute paths only inside that root. Normalize source identities to canonical worktree-relative paths (case-sensitive, no
URL or shell interpretation). Validate every Canvas, sibling layout, Story source, literal glob, descriptor and override
destination at its consuming boundary: component-wise containment, existing regular source files, permitted suffixes, no
dependency/generated/.git paths or cross-worktree/symlink escapes. Do not follow directory symlinks in discovery or write paths.
Use race-safe directory-relative handles or equivalent containment checks at actual open/rename; fail closed when unavailable.
A missing layout destination must have a valid contained parent; writes are limited to the derived sidecar or explicit promotion
plan. No arbitrary path from a Host message, unvalidated module alias, subprocess shell interpolation or service file-write API.

Discover sorted `*.canvas.ts` paths in the worktree, excluding dependency/build/cache/.git/drafts trees. Resolve a relative
Story ref to its explicit permitted source suffix (or exactly one matching .stories.ts/.tsx file for an extensionless ref);
reject ambiguity. Literal Variant glob is relative to the Canvas directory, enumerates only direct matching descriptors.
Bound input and output:
at most 128 Canvases/worktree, 512 semantic entries/Canvas, 128 Variant descriptors/group, 1 MiB/file and 5 MiB per index/source
response, 64 KiB mutation request. Reject over-limit input with typed repairable diagnostics; no silent truncation as valid.
The P1 parser still takes only supplied text and emits original refs/locations, never resolves/imports Story modules.
The CLI/dev resolves permitted references and reads explicitly identified text for static annotation/descriptor checks; only the
renderer evaluates the verified story graph. Service parses bounded supplied text, not arbitrary filesystem paths or imports.

Registry identity separates stable opaque Canvas id (owner uid + canonical worktree + relative Canvas path) from fresh dev
incarnation, monotone index revision of the registered manifest, Canvas semantic revision of the indexed document/member keys,
per-member sourceRevision (its declared Story/ref/inputs/metadata digest), scoped graph revision and layout byte revision.
Section/Frame/member ids derive from stable semantic tuples (req-cp2003), not array index, title slug collision, port or absolute
path in a URL. Reorder alone keeps identity, rename creates a new semantic key; unrelated index/layout changes keep unaffected
member source/graph identity and do not expire their previews or live documents. Reject ambiguity rather than first-match selection.
- Verified-by: `check:verify`

### ADDED req-cp2002: Owner-run dev process and registered route lifecycle (req-cx0008)

`construct dev` starts one pinned Vite server with the serve-only Construct renderer plugin in the selected worktree as its
owning user. Listen on loopback, use actual P1 CSF/React adapter and local graph, no automatic dependency installation/build
or second runtime. Host and hardened service never spawn it, evaluate adopter modules, relax home write protection, memory/task
bounds, or become a proxy for commands. Service owns its registry, bounded indexes/previews and Host assets.

Use closed `dev-register`, `dev-renew`, `dev-unregister` and `dev-authorize-layout-commit` on the agent socket. Bind owner to
kernel peer uid (allowlist and canonical worktree ownership), not request identity. Registration supplies worktree, fresh
incarnation, loopback endpoint, exact routed HTTPS origin and verifiable route receipt. Independently verify the configured
read-only route registry maps that origin to this owner-run endpoint and the fixed renderer identity endpoint proves this
incarnation; an unverified/unreachable/mismatched route is not live. No registration by arbitrary origin string or suffix.
At most one active incarnation per owner/worktree and one per route origin; re-register same identity idempotently, reject
conflicting active claims. Return opaque session lease and durable monotone writeFence (req-5bc007); renew every 5 seconds
with 20-second server-monotonic expiry. Only current owner/lease renews, authorizes layout commit or unregisters. Stale session/
revision cannot revive a source; restart saved sessions offline. Route/lease loss revokes live admission and new write admission,
retains last-good read-only data; an already-admitted commit settles under the worktree lock (req-cp2003).
New incarnation installs its fence under the worktree lock before write-ready (req-cp2003).

The user process requests its per-server `hawk route` through the X1 conditional adapter (req-5bc003), not hostname-only Add/Remove.
T2/T3a fake implements the target conditional contract, including rejecting stale deletes/creates after successor registration.
X1 contract approval precedes adapter work; verified X1 delivery precedes real binding completion. Probe only
the fixed identity/index endpoints of a route verified against the trusted registry before registering it as live. Ready means
bind + verified route + accepted initial bounded index response; individual invalid/missing Canvas records are local statuses,
not denial of valid sibling Canvases. Handle failure/stop by retiring the session, ceasing new work and releasing
only its own route/control resources by conditional receipt/incarnation deletion. A crash expires the lease; no service
process killing, arbitrary route deletion or automatic resurrection. No weaker route fallback.

Expose fixed versioned dev endpoints: GET `/__construct/v2/identity`, GET `/__construct/v2/index` (bounded source/index/layout
snapshot), GET `/__construct/v2/frame/<graph-id>` (registered graph only, closed validated boot environment and opaque assignment
identity, not a filesystem path) and POST `/__construct/v2/layout`. The renderer entry is internal Host/preview delivery, not
a product capture URL/API. Except the verified registration probe above, the service fetches only the current registered origin
and allowed read endpoints with bounded deadlines/bytes, no redirects or arbitrary source URLs. It parses supplied Canvas and
explicitly identified preview/story/descriptor text using non-executing AST
readers and publishes validated revision/status/metadata, never adopter source to Host API; distinguish static-only from actual
renderer receipt (req-5bc008). Publish separate semantic/member/graph/layout revisions; invalid Variant is local status. Legacy
review registry/API/route remain unchanged. Source and geometry changes notify the Host via its existing event stream.

Reviewer API remains exact same-origin/CSRF/fetch-metadata checked; layout is a direct narrow Host-to-dev request with exact
Host origin/CORS, method/body schema and short-lived unforgeable capability bound to current session and Canvas (obtained via
the authenticated reviewer API, bound also to writeFence and expiring no later than lease). No credentials in URLs/logs/last-good data.
CLI layout uses the owner-only local dev control channel and same writer, not a service filesystem operation. Frame routes
allow only the renderer document to be framed by the fixed Host, never top-level Host navigation to adopter origin.
Use Canvas-specific response CSP and safe document switch/revocation in req-5bc003, not dynamic widening. Gate local route
double in `just verify`; actual authorized route/socket lifecycle after X1/G-route requires final receipt (T13).
- Verified-by: `check:verify`
- Verified-by: manual:owner-authorized real dev route and agent socket acceptance receipt (T13)

### ADDED req-cp2003: Committed layout sidecar and single writer (req-cx0001, req-cx0008)

For `name.canvas.ts` derive `name.canvas.layout.json` only as its sibling. Closed JSON schema:
`{ "version": 1, "positions": [{ "key": LayoutKey, "x": Number, "y": Number }] }`. LayoutKey is a tuple
`["section", sectionTitle]`, `["frame", sectionTitle, frameTitle]`, or
`["comparison", sectionTitle, storyModule, storyExport, literalGlob, member]` (canonical worktree-relative Story module,
literal Canvas-relative glob; member is reserved "base" or canonical relative Variant descriptor path).
Unique keys, at most 4096 entries within 1 MiB, finite coordinates in logical Canvas px
(abs <= 1000000). Section coordinates relative to Canvas; member/frame coordinates relative to their Section. Device dimensions,
pan/zoom, selection and applied runtime state do not live in layout. Missing positions use deterministic semantic-order defaults;
unmatched prior positions are ignored but retained, not rewritten on read/reorder/temporary errors. Invalid JSON/schema returns
diagnostic with exact raw-byte SHA-256 and last-good read-only; never silently reset.

Use one serving dev writer for Host and CLI: `{ canvasId, semanticRevision, layoutRevision, edits }` with bounded closed
set-position/remove-key edits, exact stable keys; removal is explicit (can clean existing stale entries), no arbitrary file path.
Host transforms drag pointer to logical positions in memory, submits once on drag end, no writes for pan/zoom or each move.
`construct layout <canvas.ts> --json` reads current positions/revision; `--edit --json` reads the bounded edit from stdin and
submits it to the same dev (owner-local). Offline read/check may inspect the sidecar; no offline edit.
No running dev, stale identity/revision or invalid sidecar means no ordinary writes. Use one owner-private OS-backed cross-process
mutation lock keyed by canonical worktree, stable across incarnations/briefs (also promotion/fence handoff), not an in-process mutex.
Registry revokes old lease before successor fence; new incarnation installs durable current writeFence and becomes write-ready
under this lock. Request admission is insufficient: under lock compare request semanticRevision/layoutRevision to current
semantic index and exact layout-byte hash (missing sentinel), repeat at final commit admission immediately before invoking rename
with lease/incarnation/fence validation. Obtain bounded one-use registry commit authorization for that session/fence/Canvas/revision
ordered against lease retirement and expiring no later than lease. If retirement wins the ordering, reject authorization.
Grant expiry bounds one-time commit admission only, not filesystem completion time: consume the grant at final validated admission
while it is still valid. Reject admission on cached authority, expired/unavailable grant or changed raw bytes; no grant reuse or
extension. A transaction admitted within validity may complete or roll back under the same lock even after expiry.
The successor must not install its fence or become write-ready until the admitted old transaction has finished (committed or
rolled back). Never an old commit after new write-ready. Reject stale HTTP capability and old owner-local CLI endpoint equally.
Return conflict/current state, not last-write-wins, no writes on failure.
Explicit `--repair --confirm --json` (req-5bc008) replaces an invalid sidecar only via the same writer/lock/fence/commit check:
expected semantic revision + exact current raw-byte SHA-256 + complete valid replacement document from stdin. Missing confirmation,
changed hash or invalid replacement rejects; no partial repair, blind rewrite or offline Git-conflict exception.
Canonically sort by serialized key, indent two spaces and final newline, retain untouched entries, no rewrite for identical bytes.
Use validated contained parent/regular file, same-directory temp + flush/atomic rename/parent flush and cleanup; failure leaves prior bytes.
Report actual persisted revision after success. No service writes, no auto-commit; sidecars are ordinary committed worktree files.
- Verified-by: `check:verify`

### ADDED req-cp2004: Literal Variant discovery and isolated graph identity (req-cx0004, req-cx0008)

Each agent owns a descriptor `drafts/<brief>/<id>.variant.tsx` relative to the Canvas and private companion tree
`drafts/<brief>/<id>/` (literal ids use the brief slug grammar). No shared draft module or production import of drafts.
P2 proposed descriptor is a closed typed value, not a Story format: named import `defineVariant` from the core Variant module,
named base Story import from relative `*.stories`, one `export default defineVariant(StoryRef, { ... })`. Optional fields:
literal bounded JSON `args` object (native Story args type), `fixture` string or literal `selection` of P1 slot/Fixture/preset
choices (mutually exclusive), and `modules` array of literal `{ from: String, to: String }` mappings (default empty).
At least one nonempty change, no unknown fields, spreads, dynamic paths or extra statements. T1a provides shared grammar/types;
descriptor StoryRef resolves to its group base. Static AST/path/TS checks do not execute or prove actual Fixture graph/render.
Require runtime receipt per req-5bc008 for actual applied inputs; no raw Layer serialization or appended acquisitions.
A descriptor is metadata; replacement source files are separate.

Mappings identify canonical existing local source modules outside drafts and regular compatible TS/TSX files inside that
Variant's own companion tree; no duplicate originals/targets, chains, cycles, dependency/other-Variant/escaping paths.
The renderer applies only that map within the scoped graph, preserving real ancestors/Connectors unless expressly replaced.
Generate a dev-only lazy module containing literal `import.meta.glob("./drafts/<brief>/*.variant.tsx")` calls from indexed
Canvas globs, relative to the indexed Canvas. Discover sorted literal descriptor keys without eager evaluation and reconcile
with the safe index; never pass a runtime string to Vite glob. Watch additions/removal/rename and regenerate affected modules.

Use explicit graph identity in Vite resolved module and transform/cache keys: current dev incarnation + base/group/Variant identity
+ canonical override digest and graph revision. Propagate scope through reachable local imports (aliases, reexports, supported
literal lazy imports and local style/asset dependencies); preserve shared package identity inside each iframe, no process-wide
resolve.alias or scope by iframe alone. If a local edge/isolation cannot be verified, fail that Variant with a location.
Watch descriptor/replacement and shared source/dependency edges; invalidate affected scoped graphs and revisions (including
glob keys), not unrelated siblings/base. Shared-source change affects its actual consumers. Reload/reset the affected document
with awaited teardown, not unsupported in-place HMR of the old Frame. Ignore retired revisions and late builds.
Missing, invalid, building or failed variants are local status tiles with last-good preview if available; other frames keep working.

`construct check` statically checks each full scoped graph, including inherited logical roles of replacements/private companions
(req-cp1008), no draft skip, plus native args/Story/override type compatibility. Report static-only or runtime-verified
status as req-5bc008; T4 uses T3b actual renderer receipts. Base/default production excludes drafts and dev globs.
Test actual multi-module nested replacement, base and two variants concurrently, and edit/add/remove/shared-edge invalidation,
not only the static S1 example.
- Verified-by: `check:verify`

### ADDED req-cp2005: Explicit, validated Variant promotion (req-cx0004, req-cx0007)

`construct promote <variant>` resolves one current worktree/Canvas/group/descriptor id (explicit Canvas qualifier if ambiguous).
The default JSON plan is non-mutating: chosen maps, checked source/graph and runtime receipt digests, byte hashes/modes of
inputs, all write/delete targets and exact deletion set for that brief's descriptors/private trees. Selection stays in chat; an agent invokes
`--apply --plan-digest <digest>` only after explicit selection/authorization, no Host winner/approval store.
Unknown files in the deletion scope, non-owned path, stale map/revision, changed original or conflicting worktree edit abort.
Preserve unrelated dirty files, other briefs, layouts and Git state; no implicit reset, commit, push or deployment.

Proposed input-promotion guard (Q2): args/Fixture metadata choices are not production source. Require explicit checked source
replacement(s) materializing the declared winner (not transient group override), including Story/Fixture source as needed.
For input-only/unmaterialized inputs return InputPromotionRequired with intended values/repair plan and delete nothing.
No automatic CSF rewrite or silent loss of chosen state.

Preflight the resulting production graph in an isolated owner-run candidate overlay: relocate mapped bytes, validate destination
imports/no residual draft deps and type/authoring checks. Use T3b actual portable renderer ready/idle/dispose evidence for the
current declared winner and the candidate base with same boot environment, **no Variant module override, descriptor args/
Fixture patch or group input override on candidate**. Compare actual applied args/globals/Fixture selections to the winner,
not inferred static metadata; missing, failed, stale or unequal receipt prohibits deletion. Candidate uses an owner-private
local parent/renderer with the same exact configured-origin v2 checks, no production route activation or service execution.
Bind receipt to exact candidate bytes and plan revision.

Acquire the canonical **worktree-wide cross-process mutation lock** (req-cp2003) for apply, not brief-level lock. Inside lock
re-verify every write/delete target's path, content hash, mode/ownership/permissions and parent permissions, exact set and
reviewed plan/receipt revision; abort conflict before mutation. Flush durable journal of touched bytes/modes and its parent
before first write; atomic per-file replace/deletion, flush affected directories, persist completion or rollback/crash recovery
under same lock; do not release/declare success
until transaction or recovery settles. Affected graph publication observes this boundary. Delete only reviewed descriptor/
companion set including selected draft after verified materialization, never other content or another transaction's changes.
Return actual result/diagnostics; trigger affected dev graph/index refresh and render the promoted base with no draft dependency.
- Verified-by: `check:verify`

### ADDED req-cp2006: Real Host pool, lifecycle admission and preview identity (req-cx0004, req-cx0008)

Use real Host Canvas/DeviceStage/focus/page with bounded iframe-element pool. Each slot has independent desired assignment
and current registration/session + source/graph revision + document id + Frame generation + request identity; states include
reserved, mounting, ready, retiring and failed. No adopter code in Host, no shared-document Frames. Cap counts live, mounting,
reserved and retiring slots (no hidden overflow); prioritize focus/selected frames and visible candidates deterministically.
Prewarm only bounded slots/assets; retain last-good thumbs/placeholders until matching ready. During active pan/pinch/scroll
gesture coalesce desired changes and defer expensive mount/navigation/swap/HMR/layout work until settle; urgent revoked source
teardown is not permission to admit another frame. Start with one expensive admission at a time, stagger and adapt only within
measured envelope (req-cp2008). Bounded pending queue drains after settle without starving focus.

Actual Host owns exact-origin/source v2 channel and applies req-5bc002 / req-cp1005. On retirement invalidate admission
immediately, cancel/await command work, keep port until appropriate ACK. Same-graph interactive document reuse only after
successful Frame teardown and verified reset with new generation; different graph/revision/boot environment, capture or unsafe
globals require awaited document close then new document. Failed/nonsettling cleanup marks slot failed before discarding it,
never reuses its document or claims finalizers succeeded. No readiness/applied state from stale port/revision/request; reset
pending controls on replacement. Retain P1 explicit remount for input updates, no in-place assumption.
Source removal/lease loss/index errors/HMR invalidate only affected assignments; an index-only reorder or unrelated member/layout
change does not reload a matching document or disable its valid controls. Existing bounded backoff and four automatic
reloads per frame per minute (req-5bc00h) apply; local status/details/manual retry, do not obscure stage centre or crash siblings.

The bounded headless job navigates an **internal Host-origin parent**, never directly to renderer iframe.html. Service-issued
one-use job id binds current route/assignment; parent has exact CSP and one sandboxed iframe. Reuse T3b admission client: exact origin/source init+hello,
matching ready, awaitIdle/freeze in P1 capture mode, capture only frame thumbnail, await document-dispose ACK/release before
publishing. Online mount check uses same admission/idle/dispose receipt without image. Never relax renderer parent/origin checks.
Failure/no ACK/late identity means no current result; close failed job. Bounded jobs/bytes/deadline, no arbitrary navigation,
adopter execution in service or live relay. Key/match full normalized assignment+boot digest per req-5bc009, no transient
state capture or one-shot replay. Prior image explicitly stale or placeholder. Internal service-owned job only, no public
capture/control API, baseline update, Snapshot CLI/verdict/diff.
- Verified-by: `check:verify`

### ADDED req-cp2007: Synchronized Variant comparison and Script/Flow playback (req-cx0004, req-cx0005)

A Variant group shows real base Story and discovered alternatives side by side (stable member ids), retaining per-Variant args
and isolated runtime/graph. Initially group Fixture override is unset, not restored from a prior comparison session: each member renders its own declared inputs, including
Fixture-only Variant selection/preset (base uses its declarations). One common device (persisted valid group choice, otherwise
catalogue desktop default), orientation,
shell and appearance. Only explicit user action applies compatible group slot/name/preset override; clearing it restores each
member's original declared selection, not a shared default. Preserve named frame declarations. Show empty/huge and latency/failure names
from the actual P1 catalogue/Schema-tagged failure map; one active alternative per slot, replace before acquisition, never synthesize
or append Layers. Group command validates current targets, fans out correlated ready-generation requests; nonlive members keep
their declared inputs plus current explicit group override (if any) and validate on admission. Each applied only on its own
ready/ACK. Missing/incompatible/busy/failed member is explicit
mixed/pending/local error, not silent fallback or a globally successful partial apply. Device/boot changes follow fresh-doc rules.
No action/Script cursor or transient Model state synchronization.

Sync scroll over v2 on common logical surface keys: document scrolling element by default, optional renderer-owned named
scroll surface registered to an actual element (no remote selector). Report normalized x/y fractions in [0,1] on user scroll,
apply/clamp on sibling ready surfaces and ACK actual fraction; no echo loop (correlated applied report + monotonic generation
sequence), ignore stale/removed/unsupported surface, show unsynced if not common. Restore desired declared selection/scroll
when re-admitted (cleared group override restores declarations), never replay one-shots. Keep controls/status in existing chrome.

Regular live Frame exposes explicit normal vs Script-controlled mount; normal CSF play once, controlled zero steps at mount.
Step/run/reset use P1 typed runner, idle waits, correlated command admission and reset remount. Mode switch resets with declared
inputs; no repeated upstream hooks within a ready controlled generation. Errors/pending/cursor visible; no manual play on
normal or arbitrary non-Script play. Q1 retains remount/reset on args updates.

Flow (Q3) is a Section's literal ordered list of named Scene Frames (req-cp1006), not a new Story or Script format. Renderer
validates actual Scenes and nonempty typed Script for each nonterminal member; terminal has typed Script or no play, not
arbitrary hidden play. Play in one focus/page stage slot; mount first controlled, cursor zero (a terminal without play mounts
normally and completes on ready). Step executes one typed step; successful
completion/idle of a member's Script (cursor == total) advances exactly once to the next declared Scene through awaited
Frame/document teardown and new ready generation. Run completes remaining steps/members in order; terminal completion stops.
Scene-specific declared inputs/Fixtures seed the new runtime, no implicit transfer of transient state between Scenes.
Reset cancels/awaits work and returns to first; error/timeout stops on current member with details, no auto advance.
Source revision/graph change, navigation or dispose cancels transition; drop late receipts, no busy duplicate or replay.
Show progress/current Scene in existing dock; overview remains a semantic Canvas of Frames, not all Scenes live or a
recording timeline. No branching DSL, external capture, visual diff or Snapshot verdict in P2.
- Verified-by: `check:verify`

### ADDED req-cp2008: Target-device admission and operational acceptance (req-cx0008)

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

6/3/2 are provisional maxima (desktop/tablet/phone), never guaranteed. For each tested capacity retain raw cold navigation/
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
- Verified-by: manual:recorded T13 trial with passing route, socket and sidecar receipts and an unmet performance envelope (owner decision 2026-12-21)

## Verification

Grow `just verify-canvas` inside `just verify` from T1a onward. Local integration uses isolated temp worktrees, distinct
owner-dev/service processes, test socket and X1 target-contract route fake, and actual Host/renderer browser endpoints; no
Hawk activation or external repo writes. T1a shared AST/descriptor/identity/wire contracts are inputs, not deferred to
consumers. T3b single-Frame verifier is independent of T7 pool. T6 tests metadata/layout/cache and its internal parent;
actual live pool/teardown/gesture/CSP-switch evidence belongs to T7 or later.
Keep `verify-format` (strict Biome, locked P1 native/portable and pixel refs) and legacy tests/builds/flake checks passing,
including byte-identical v1/addon protocol. These are implementation acceptance requirements, not evidence already obtained by drafting.

| Task | Required evidence at P2 closure |
|---|---|
| T1a — shared contracts | Compile-only typed old Canvas + literal Flow and optional args/Fixture/multi-module Variant descriptor positives/negatives; AST refs/locations, unknown/duplicate flow members/fields, dynamic forms, non-execution sentinel. Closed source/index/route/session/fence/layout schemas and shared v2 base/extension requests/reports, features/hello identity, bounded JSON and strict decode both directions, unsupported/malformed/oversized values reject. Canonical complete assignment/boot digest changes for globals/locale/timezone/viewport/theme/etc.; pin/reject unsupported variation. All delivered before T2/T3a/T6 consumers; no runtime/pool claim. |
| T1b — resolver/writer library | Canonical alias/relative path, worktree collision, missing file, out-of-root/symlink/nonregular/oversize input reject with no outside reads/writes. Stable tuple keys over reorder/rename, absent/default/stale positions, invalid raw-byte hash diagnostics, canonical bytes/CAS/no-op/failure. Two processes contend on the same canonical worktree mutation lock across briefs/incarnations; fenced writer with injected current-lease/commit validator rejects stale revision/fence and preserves bytes. Attempted commit admission after grant expiry is rejected with unchanged bytes; delay actual rename syscall entry beyond expiry after valid one-time admission, verify completion under the lock and that the successor cannot install its fence or become write-ready until the transaction commits or rolls back. Reject grant reuse/extension. Confirmed full-document repair succeeds only for matching invalid raw hash; no confirmation/stale hash/bad replacement/offline reject. Static-only CLI never claims runtime valid. |
| T2 — registry/socket | Temp SQLite + real agent socket peer uid admission; wrong owner/lease/route/identity, two worktree/canvas same title no collision, active collision, idempotent registration/renewal, clock-expiry/restart offline until fresh verified session. Durable monotone writeFence/commit authorization ordered with lease retirement; pending successor not write-ready until fence handoff. X1 fake implements conditional create with current authority/absent host or idempotent same receipt and compare-delete; retired/conflicting create/delete rejects, cannot overwrite/remove successor. Verified read-back only, no hostname-only fallback. Bounded source/Bar/descriptor AST projection without execution; malformed/missing/oversize/mismatched revisions and local invalid statuses retain stale last-good, index-only updates preserve member identity. Legacy HTTP/CSRF/socket/CLI and fixed Host link allowlist regression. X1 contract approved before task; verified delivery required for real adapter completion. |
| T3a — dev/write fence | Real user-owned loopback Vite process, fixed endpoints, registers only after verified X1-target route and usable index, no service execution/worktree write. Conditional fake permit/refusal/stop/restart/expiry releases only own receipt; old cleanup cannot delete new route, two worktrees independent; no live activation. HTTP exact Host origin/capability and owner-only CLI share writer. **Cross-incarnation race:** pause old write holding canonical cross-process lock after preparation before final commit admission, retire/expire old lease and start successor waiting for fence handoff; old transaction not yet admitted is rejected with unchanged bytes, successor installs higher fence and writes, old HTTP capability AND old CLI requests reject. **Admitted commit:** delay the actual rename syscall entry past grant expiry after valid one-time admission; the admitted transaction completes or rolls back under the same lock, successor cannot install its fence or become write-ready until it has finished. Verify completion with delayed syscall and rollback on failure, no reuse/extension of the grant and never an old commit after new write-ready. CAS/conflict/disk receipts, confirmed raw-hash full repair through this path; stale hash, invalid replacement, missing confirmation, invalid/expired fence/lease and offline at admission reject. X1 delivery precedes real adapter completion. |
| T3b — renderer verifier | Actual internal Host-origin single-Frame parent with exact CSP/current job identity and v2 client, real P1 Scene, verified origin/source hello/session/boot, ready/effective inputs, idle and async document-dispose ACK. Wrong parent/identity/late receipt, invalid Fixture or failed/no cleanup cannot be runtime pass; no direct iframe.html navigation or relaxed origin. Offline AST/typecheck reports static-only with runtime not_run; online requires matching current receipt, unavailable/failure non-success. Candidate-local owner parent uses same exact configured origin checks. No live pool/UI dependency and no P3 capture/control. |
| T4 — variants | T1a typed grammar consumed; reject ambiguous/missing/dynamic/escaping/cross-Variant maps and incompatible types. Lazy generated glob equals discovery; base + two nested multi-module variants concurrently through T3b verify distinct scoped graph incl alias/reexport/literal lazy/style, shared package identity. Add/edit/rename/remove/shared dependency invalidates affected cache keys, verifier closes/resets affected document; unaffected sibling/base keys remain, stale or local build error not runtime pass. Full effective graph authoring check inherits original logical roles and checks private draft edges/files; a TS-compatible View replacement importing Model/data effects and Model replacement importing UI/binding Layer fail, no draft skip. Per-Variant static vs actual runtime status (wrong Fixture may statically pass but runtime must fail); default production build/typecheck excludes drafts. Real Host pool HMR switch tested T7. |
| T5 — promote | Non-mutating plan with exact files/hashes/permissions and current winning runtime receipt; candidate relocated base actually mounted via T3b with no Variant module/args/Fixture/group overrides, actual applied args/globals/selected slots/presets equal winner before deletion. Static pass but different/missing/failed/stale runtime receipt or InputPromotionRequired leaves everything unchanged. Explicit plan/apply moves chosen code, deletes only reviewed brief, base renders verified chosen declared inputs, unrelated dirty files/layout/Git unchanged. **Concurrent two-brief same production module:** both planned at old hashes, worktree-global lock lets one commit; second under lock rechecks all write/delete hashes/permissions/parents, conflicts with zero write/delete, no rollback of winner. Wrong paths/changed permissions/unmapped imports/type errors reject; inject mid-apply failure/interruption and verify durable journal/rollback/recovery under lock, no partial success/auto commit/push. |
| T6 — Canvas documents/cache | Real Host read-only/thumbnail Canvas selection and AST section/frame/group ids, logical positions, drag at non-unit zoom writes once on end, reload/conflict persistence, no camera/offline/invalid edits; stable routing/last-good statuses. Canvas response CSP exact registered origin vs offline none, legacy response unchanged. Internal Host-origin headless parent (T3b) captures after ready/idle/freeze, awaits doc cleanup, never direct renderer; failure/no ACK/stale identity yields no current thumbnail. **Cache isolation:** same Story/graph with different globals and locale/timezone/other boot environment yields distinct full-normalized digests and actual applied receipts; no wrong cache hit or dropping unsupported variation. Layout/index-only change preserves unaffected preview identity. Full live gesture/navigation/CSP teardown is T7, not T6. |
| T7 — pool/CSP/lifecycle | Actual browser Host + real pool/renderer: Host open first before dev registers, event adds source but cannot widen old CSP or admit v2 via legacy wildcard; selection navigates fresh same-origin Canvas doc with exact dev frame/connect policy; only then live frame/direct layout allowed. Route revoked/replaced while live => block writes/admission, await document ACK or explicitly fail/discard, navigate fresh readonly/new policy without old origin; stale cap/port/revision cannot act. Legacy behavior unchanged. Exact origin/source/identity/gen/request, bounded slots incl pending/retiring, malformed/unsupported rejected; live pan/zoom/focus/page stable, thumbs until ready, coalesce gesture and settle scheduling, no heavy admission mid-pan. Same-graph frame ACK then fresh gen, different graph/env doc ACK before nav; actual HMR affected graph switch, delayed loader/Script/update/replace/dispose races, async release, failed/no ACK => no safe reuse, duplicate dispose joins. Preserve unchanged docs on unrelated index/layout, bounded resilience retry. P1/v1 regressions. |
| T8 — live controls | Real typed setting/action on actual Model/atom/Effect, metadata projection and ready target descriptors join; no function/Layer serialization. Valid normalize/ACK, invalid type/range/step/option/unknown/disabled/unsupported and duplicate action request, one-shot executed once, bounded error and actual state on failed operation, stale generation and pending writes reset; no report echo. Args reset vs transient setting state, resourceful Fixture still replaces before acquisition. Same inline/overflow store, absent/false, compatibility controls, danger confirmation/priority/picker behavior and v1 regression. |
| T9 — device/keyboard | Actual Host and renderer catalogue ids/orientations/safe areas/shell/theme, focus reports without input text, valid auto/manual keyboard layouts and measured applied overlap, native resize no double subtraction, invalid layout/height/stale ACK, real touch input (no synthetic keys), device change close/reset, picker outside press/inert. Existing legacy geometry/keyboard and UI tests pass. |
| T10 — comparison | Base/two scoped alternatives including Fixture-only Variant: initial each declared Fixture/preset/args rendered, no implicit common override; explicit compatible group sync applies selected provider only, clear restores each member's original declaration including Fixture-only choice, offscreen re-admit follows declaration+active override. Named empty/huge/latency/failures, group device/appearance, actual selected-provider counters, no unselected acquisition; incompatible/failed/busy/offscreen pending/mixed, no false global success. Common root/named scroll normalize/clamp, correlated/no feedback, stale/unsupported ignored, sibling independence and no action/Script replay. |
| T11 — Scripts/flows | Real multi-Scene literal Flow and typed play builder: normal play once vs zero controlled, step/run/reset, only successful member completion advances after idle/teardown/new ready, terminal/no-play handled, fresh runtime and declared inputs, no transient state or hooks replay. Reject invalid Scene/non-Script flow or normal manual run, error/timeout stays current, duplicate/busy/cancellation during transition, navigation/source change/dispose prevents late advance. Existing P1 conformance unchanged. |
| T12 — preliminary measurement | After X1 delivery/G-route, actual Host on Hawk Chromium desktop with authorized route/layout, representative workload and preliminary raw cold/settle/pan/memory/eviction/degradation receipts per req-cp2008. Include failed samples. Submit the proposed desktop envelope in this amendment for the separate G-admission owner checkpoint. T13 owns the final verdict. |
| T13 — final acceptance | Requires recorded G-admission approval of the change digest covering the desktop envelope. Verify the real Host full authorized route/socket/registry/dev and committed sidecar persistence (decisions 7/8) in addition to the local gate's target fake. Run independent Hawk Chromium desktop trials against the approved cold/settle p95, deadline, memory ceiling and cap. Keep raw pan/long intervals and repeated eviction counters, off-gesture scheduling, degradation on bad pans, responsive input, resilience and failed-slot evidence. The trial ran once and failed the performance envelope; route/socket/sidecar evidence passed. Record it as failed, never as passed. The performance retest moves to a future change and does not block P2 closure. |
| T14 — delivery | `construct-design` skill and actual CLI workflow, all knowledge/skill links incl negative broken link, installed package all three skills/knowledge/dev assets and frozen offline Nix builds, no P3 tooling. `verify-canvas` and P1/legacy full gate green with no P1 Biome warnings. ADRs record only topology supersession; correct area map and approved delta baselines/paths at closure. |

Run `nix develop -c vasco spec check --require-specs` and `nix develop -c just verify` before each implementation commit,
`just verify-canvas` as it grows, and re-run at closure. Retain test traces, byte/reference hashes, actual version/environment
and Hawk Chromium desktop receipts, X1 verified delivery, G-route and G-admission approvals and route/write acceptance results.
Manual checkpoints require actual desktop or external integration evidence as specified. Preserve parent approval digest and P1
Living Specs outside MODIFIED set. Record and commit the exact amended digest approval checkpoint before T13, remaining T14
work or closure.
- Verified-by: `check:verify`
- Verified-by: manual:owner-authorized X1 delivery, actual route/layout receipts and the recorded, unmet Hawk Chromium desktop performance trial (T13)
