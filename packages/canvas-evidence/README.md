# P2 local execution evidence

The approved contract is [chg-m95s0k](../../specs/domains/construct-canvas.md),
amended digest `sha256:1aa3a25ea6b047ac8277f9c8458803590f12adf0dd474129366840fe70d87f8f`.
Re-approval checkpoint: `9a06bad980b1d8a5e1fc4130f3a8047c94a65d57`.
The original approval was `94f765d3c04ff4a21a7633752f185c0ffc136360`
(digest `sha256:637c6a3937b46b717be5f3502d91ed8d6f145045906bc8aec24697867c8faed8`).
[Gate receipts](gates.tsv) retain the earlier task/checkpoint commit ids,
exit codes and complete log hashes.
This directory records local execution evidence, not changes to the approved
contract or an admission/closure receipt.

## T1a — shared contracts (completed)

Commit `4a52c101849c8edb7dab7caab6456329edbbfd98`.

- Native CSF 4 compile-only Canvas/Flow/Variant cases:
  [typing.case.tsx](../tests/typing.case.tsx).
- Static AST parity and source locations, closed grammar negatives, compiled
  indexer non-execution sentinel, complete assignment/boot identities,
  bounded source/index, route/lease/fence/layout/repair contracts, v2
  base/extension compatibility and malformed messages:
  [contracts.test.ts](../../tests/canvas-p2/contracts.test.ts).
- Reproduction: `nix develop -c just verify-canvas` (11 tests, 173 assertions,
  zero failures; strict package lint, typecheck, compiled offline indexer).
- Required checkpoints: all commands exit 0. The root gate ran 86 Bun tests
  (75 pre-existing plus 11 P2), 26 P1 unit tests, 17 browser tests and two
  independent strict-reference reruns; native/portable and AST parity,
  immutable references, Nix build and flake checks passed. Biome emitted no
  warnings. Vasco reports the existing parent/child overlap warning, not a
  spec error.

| Command | Result | SHA-256 of execution log (in /tmp in the task environment) |
|---|---|---|
| `nix develop -c vasco spec check --require-specs` | 0 | `d02f7a1d363612d9e917fca33376b996186518e173e1004d69b98111a04765a9` (`construct-p2-t1a-spec.log`) |
| `nix develop -c just verify-canvas` | 0 | `cd82ff688cde3e25fd7f6ff2b811bbe608df0580c21cc5f75754ddc274b3ca15` (`construct-p2-t1a-canvas.log`) |
| `nix develop -c just verify` | 0 | `1602a96c6a18135fb51fc5145be3a4adfd5fdd9c063b3568c2ba6ec6fccef4ca` (`construct-p2-t1a-verify.log`) |

These are data contracts, not evidence of registration, isolation of a live
Variant graph, applied renderer state or pool behavior.

## T1b — historical deadline finding and approved resolution

See [counterexample and interpretation](t1b-deadline/README.md) and the
[raw receipt](t1b-deadline/receipt.txt). This probe is not a conformance test:
its successful exit confirms the counterexample to the literal hard deadline
requirement. It is intentionally not part of the automatic gate.

The owner selected option A; the spec amendment is `182da6b` and the
approval checkpoint is `9a06bad` with digest
`sha256:1aa3a25ea6b047ac8277f9c8458803590f12adf0dd474129366840fe70d87f8f`.
The original diagnostic remains an historical counterexample to the old
wording, not a failure against the amended admission-only contract.

### T1b — resolver/writer conformance

Reproduce with `nix develop -c bun test tests/canvas-p2/resolver-writer.test.ts`
or the complete `nix develop -c just verify-canvas`. The owner-side resolver,
static projection and writer are in [cli/canvas](../../cli/canvas);
the service can later consume the non-executing [shared projection](../../shared/canvasSource.ts).

The T1b tests cover canonical aliases/worktree identities, bounded contained
regular source reads, closed AST and reference resolution, literal Variant
paths, stable keys, read-only/offline CLI behavior, exact raw-byte revisions,
CAS/no-op, confirmed repair, permissions, current lease/fence, grant replay
and expiry before admission, and rollback. Separate processes use the real
kernel flock. For the amended positive case, strace delays entry into the
actual writer rename syscall by 1200 ms after a 500 ms grant was validly
admitted; a successor must wait through both success and injected rollback.
The local run reported 22 total P2 tests, zero failures. Actual delayed
rename times were 1223.475 ms (commit) and 1212.120 ms (rollback); the
successor observed persisted SHA-256 values
`ef6b2d44737a82b0ccb8f28fc26eb574b197ba7f310bd673cf99709c6219e4e3`
and `94562d158a926eb2ec48d0d5f13806baf9d4731d35a5eb4497c27fb33003113e`,
respectively. The higher fence then rejects the original writer.

The serving dev HTTP/owner-local CLI path, registry authorization and real
runtime receipts belong to subsequent tasks; offline CLI does not pretend
to implement them or to be fully renderer-valid.

## T2 — service registry / X1 target contract

Reproduce: `nix develop -c bun test tests/canvas-p2/registry.test.ts`
(7 tests, 109 assertions, zero failures in the targeted run). The gate
also runs the existing review/socket/HTTP tests.

- Real temporary SQLite registry and SO_PEERCRED agent socket: owner and
  session validation, canonical worktree collisions, idempotent registration,
  renewal/expiry, monotone durable fence across restart, one-use grant
  ordering against retirement, and pending successor not write-ready.
- Independently reconstructed Canvas/Story/Variant AST metadata, source
  hashes, index and graph revision checks; last-good missing/invalid/offline
  status, layout-only updates retaining member identities and Bar projection.
- [Conditional route fake](../../service/canvas-routes.ts) models X1
  conditional create/read-back/compare-delete. The production reader is
  intentionally unavailable pending X1; no hostname-only fallback or
  external route activation. Fixed bounded read endpoints deny redirects.
- Source-aware CLI list/show/open over the real local socket, HTTP CSRF and
  fixed-Host opaque navigation links. Native deep-link allowlist tests are
  included in the desktop source; native Mac build/acceptance remains
  separate (not run on Hawk).

## T3a — owner dev / serving writer

Reproduce: `nix develop -c bun test tests/canvas-p2/dev.test.ts`.
The separate owner process runs the actual CLI entry with an explicitly
injected local X1 target-contract transport. The pinned Vite 8.4.2 plugin
serves real P1 CSF/React graph entry modules, fixed versioned endpoints and
exact Host frame-ancestors policy. The production command remains fail-closed
pending the delivered X1 adapter, with no route activation in the gate.

The targeted run passed 6 integration tests / 77 assertions: real loopback
Vite and agent socket registration, route refusal/retirement/conditional
cleanup, two independent worktrees, short-lived signed Host capabilities
using the shared kernel monotone clock, owner-local socket and actual CLI
CAS/repair, expired grant before admission, old HTTP and owner socket
rejection during successor fence handoff, and actual delayed syscall entry
after valid admission. The service writes only its temporary SQLite state.

The amended positive interleavings used a 2000 ms grant and strace's 3500 ms
delay on the real directory-relative rename syscall. The recorded local
commit returned after 3508.783 ms, rollback after 3506.946 ms, with the
successor pending until the old transaction settled. Successor write fence
was 2 in both cases; observed persisted SHA-256 values were
`3158f11993b35666035b67ff79aa4eedc6b60995d7b1cc9a90a008994f812889`
and `94562d158a926eb2ec48d0d5f13806baf9d4731d35a5eb4497c27fb33003113e`
respectively. A retirement before admission left the original bytes,
and a later valid successor write produced
`51923e83948e59202c3281140ff2ee51b5260dbd58469c8933f274ef00f7911a`.
T3b adds actual browser runtime receipts; no renderer-valid or physical
device claim is made from these transport/write tests.

## T3b — actual runtime verifier / shared admission client

The reusable browser client is
[canvas-client.ts](../construct-core/src/canvas-client.ts).
The [internal Host parent](../../host/src/canvas/job-entry.ts) and
[service verifier](../../service/canvas-verifier.ts) issue a bounded one-use
job/document identity, admit the exact registered iframe origin and graph,
verify actual ready/idle, and require the async document-dispose ACK before
returning a receipt. The parent never reads adopter DOM. Production CDP
navigates only the internal Host-origin parent; no public capture/control API.

`nix develop -c just verify-canvas` builds the actual Host asset and runs
`tests/canvas-p2/run-verifier.ts` with the locked Chromium. The local
Playwright and separate real CDP browser runs both returned the effective
Overview Scene digest
`sha256:aed0be6a0b96b62e94ecdf81db573620f1d9b05b5c43764c903bb1081de368bf`
(402x728, DPR 1, capture, en-GB, UTC, light, actual huge Fixture selection,
normal play). The trace includes `release-end:huge`,
`cleanup:preview` and `beforeAll-release-end` before the receipt is
accepted. This required one pinned optimizer generation/shared React
identity; dynamic optimizer re-generation had produced a duplicate React
instance and was removed from the locked plugin.

Wrong boot identity, different parent origin (browser CSP refusal), reused
job URL, source changed before publication, literal nonexistent Fixture and
a nonsettling loader cannot produce runtime pass. The actual CLI via the
local agent socket reports offline static-only / not_run and online
renderer-verified receipts, but cannot claim full validity until T4's
scoped type/authoring checks. This is not physical-device, product Snapshot
or live-pool evidence.

## T4 — effective scoped Variant graphs

`nix develop -c bun test tests/canvas-p2/scoped-graph.test.ts` exercises
native TypeScript checks and the full effective authoring graph. Replacements
inherit the original logical role; private companion code has an explicit
role and cannot import another Variant. Type-compatible View→Model and
Model→React violations are rejected by the graph checker (not by an incidental
type mismatch). Invalid native args and incompatible module types fail.

`nix develop -c just verify-canvas` runs
[run-variants.ts](../../tests/canvas-p2/run-variants.ts) against real distinct
owner Vite and Host browser processes. Base plus two nested multi-module
Variants were admitted concurrently (three overlapping jobs). Actual portable
story afterEach traces show distinct outer/leaf render markers, computed
CSS, literal lazy import results and SVG contents, with async document
release before receipt. The generated literal lazy glob module was loaded
but descriptor modules were not evaluated. The effective input/boot receipt
digests were:

- Base: `sha256:fd9f9333bc48ff6d7568473edd26e33beb232f2143d70e5045854751dfe9f74d`
- A: `sha256:039ca7957c3330ab1540e93f342ada7e50f0bd40b54fbaca6c788dcf503333cd`
- B: `sha256:29edb7681a8e65d2410a0fdbef48946c0c19de05fc175c05b1f8b0e3d2769a3f`

Alias/reexport and local style/asset edges propagate the graph scope; a
private leaf edit increases only A's graph revision, rejects the retired URL
and renders the edited leaf. Literal descriptor add/rename/remove regenerates
the affected glob keys. Shared-edge edit increments the actual consumers.
Local role errors do not prevent unrelated sibling receipts. The actual
separate CLI process reports offline AST/type/authoring pass without runtime
validity; a literal nonexistent Fixture passes static checks but fails actual
renderer verification and online exit 2. Online fully valid requires all
current local graph digests and actual ready/idle/document-disposed receipts.
Real Host pool revision replacement remains T7.

## T5 — explicit promotion and durable worktree transaction

The default `construct promote <variant> [--canvas <id-or-path>]` returns
a JSON plan (no worktree/Git mutation). Its digest binds the exact selected
maps, source/graph and byte/mode/owner/parent identities, all reviewed
write/delete targets and private directory identities, the current
declared-winner receipt, and an unoverridden candidate-base receipt with
the exact relocated content digest. The bounded reviewed-plan cache is
owner-private, outside the worktree. Only `--apply --plan-digest <digest>`
admits that exact plan.

[Promotion](../../cli/canvas/promotion.ts) uses
[the actual private candidate](../../cli/canvas/candidate.ts): a fresh
owner-local loopback Vite overlay, exact Host-origin one-use parent and
locked local Chromium/CDP, not a production route/service execution.
The candidate has no draft graph, descriptor args/Fixture patch or group
override. Its relocated resolved local edges must match the reviewed
effective modules. Actual applied args, globals, selected Fixture slots/
presets and boot must match the declared winner. Input-only/unmaterialized,
missing/stale/failed receipts, unknown private files, unmapped imports
and type errors reject without deletion.

Reproduce `nix develop -c bun test tests/canvas-p2/promotion-journal.test.ts`
(2 tests / 20 assertions). The [durable journal](../../cli/canvas/promotion-journal.ts)
is fsynced before mutation and recovery runs under the same canonical
worktree flock. A separate kernel publication gate excludes partial
index/graph reads without blocking layout grant RPCs. Injected mid-apply
failure restored exact original bytes and modes. A separate process was
terminated after its first real write; the durable backup existed, a
reader could not publish partial state, and the next reader recovered
the original files before acquiring a snapshot. Successful cleanup
deletes only the reviewed brief tree.

`nix develop -c just verify-canvas` also runs
[run-promotion.ts](../../tests/canvas-p2/run-promotion.ts) with the built
Host, actual owner Vite and private candidate Chrome. Two separate CLI
processes applied plans made at identical old production hashes. One
committed; the other returned PromotionConflict under the lock with no
write/delete. The winning production hash in the local receipt was
`sha256:9e6cc11fd3ec0a1986319c76630298e804518c080356065a3f502ab8cfbb85b5`.
The real promoted base rendered the chosen code; other brief, unrelated
dirty file, sidecar and Git index were unchanged. Permissions-only drift,
missing agent, retired session, unknown files, actual input mismatch,
unmapped private import, invalid native type and nonexistent Fixture
all rejected.

Q2 positive: explicit Story and preview replacements materialized title
`Materialized tasks` and the actual huge Fixture without an input patch
on the candidate base. The local candidate content digest was
`sha256:8d1c9864de7406c7d3facd792599129e2748ba2ae74a5caa5b0d9a5f87b71b10`.
Actual declared-winner receipt:
`sha256:4cd4d5834cce3bc9768ad9dc0c3d33cb7a8788d30093688376aa7eace7b37c91`.
Unoverridden candidate and post-apply real base both:
`sha256:c190780c43bab9dea4df95b1683edcdd8e6952e27a62c08234b069fab46bd230`.
The actual base acquired huge, not base; selected drafts were deleted
only after the candidate receipt and exact-plan revalidation.

The writer regressions (17 tests, 184 assertions locally) still pass
including the revised deterministic pre-grant preparation barrier, actual
3500 ms delayed rename with 2000 ms admission grant, and successor fencing.
No real Hawk route or external repo was modified.

## T6 — dedicated Canvas document and frozen thumbnail cache

The built `host/canvas.html` is served only for a same-Host root request
with a registered opaque Canvas id. Its immutable CSP and injected
document policy contain the exact current independently verified dev
origin/session, or frame-src 'none' and connect-src 'self' when offline.
The legacy review/home response retains its original wildcard frame-src
and self-only connect-src; its source picker/navigate event enters a fresh
Canvas document, never a v2 frame under the old CSP.

[CanvasDocument](../../host/src/canvas/CanvasDocument.tsx) uses the existing
Host chrome/device stage, semantic Section/Frame/comparison keys, shared
logical layout defaults and a settled camera. The actual browser sends
one direct serving-dev HTTP layout mutation at explicit drag end with a
fresh matching Canvas/session capability and original semantic/layout
revision. Camera gestures, invalid/offline sidecars and stale revisions do
not write. Successful receipts update persisted layout; a conflicting writer
wins without blind retry. Focus/page routes preserve opaque selections and
read-only previews; T7 adds live iframe admission and teardown.

[CanvasPreviewCache](../../service/canvas-previews.ts) is bounded
service-owned SQLite derived material (64 images / 32 MiB, bounded request
mappings and jobs). Full request mapping is established only after actual
effective assignment+boot receipt verification, keyed by session/member
source/graph revisions, complete normalized digest and preview-policy
version. The actual internal Host-origin parent awaits ready/idle/freeze,
holds the virtual clock, lets the private browser runner capture only the
iframe rectangle, then awaits asynchronous document cleanup before any
publication. Failed/no ACK or stale source cannot publish current pixels.
Prior images remain explicitly stale; no public Snapshot/capture URL or
external control API.

Reproduce with `nix develop -c just verify-canvas` (run-canvas.ts).
Actual locked Chromium receipts for one identical Story/graph with distinct
applied global and locale/timezone assignments:
- en-GB / UTC, density comfortable:
  `sha256:66ac14b928c1499a609fc4913167d2c90e85e602a5d5ed83e45a9b16e764c498`
- en-GB / UTC, density compact:
  `sha256:3bb358d37a447e5e3f8b056a372eedebdee85eb8c6d2270ce5c9ef863110dded`
- fr-FR / Europe/Paris, density compact:
  `sha256:464d3d181378dc9ea6356e4474a3af0a80e78c3d0bdf7e2d9cdb5fb4638d1685`
- Actual separate CDP Chromium thumbnail (de-DE / Europe/Berlin):
  receipt `sha256:4b6c21ac5cb1740ce9eb0c6fd9e986f1e148c25f439b33018d0d833e0c6fc48a`,
  image `sha256:bfae7560e701cca387c0524e10f4aab5f66961f6c8aa16c91ee8e03bc5057e0c`.

The browser measured unchanged Date/performance clocks after freeze ACK,
actual Intl locale/timezone and applied globals; distinct effective keys
despite potentially identical pixels, no extra job on exact cache hit.
A layout-only commit retained the same verified preview document receipt.
An actual uncooperative story cleanup after freeze produced no thumbnail,
and a source change during receipt made prior pixels explicitly stale.
Reopened SQLite retained stale material offline.

Real Host at zoom 0.45 wrote exactly once on drag end; persisted bytes
`sha256:a757c38de9d8ce2553675d06d54776c1fc9b590a265292e32c86656373a0b91b`.
A competing direct writer's bytes
`sha256:6456a714b61f92b70a48afeb7f544bd9b2ba7e8c1265b6325382b213056ddea1`
survived the stale Host drag. Reload, focus/page URL and device stage,
camera-only pan, invalid sidecar, offline drag, exact CSP and legacy
unchanged response were exercised in the real browser. No live pool
or physical-device acceptance claim in T6.

## T7 — live Canvas pool and generation lifecycle

[CanvasPool](../../host/src/canvas/pool.ts) owns a bounded, stable DOM
iframe pool under the exact CSP document policy. Reserved, mounting,
ready and retiring slots count against the same cap. The single admission
pump waits for gesture settle; unchanged assignments only reposition
their existing browsing context. Failed/timeout cleanup discards rather
than reuses a document. Live input is admitted only for the matching
ready slot and is suspended during gestures and pickers.
[CanvasConnection](../construct-core/src/canvas-client.ts) validates
identity, generation, request and effective successor ready before
publishing a command ACK. The React session separates frame disposal
from document disposal; only interactive same-graph/same-boot reuse can
mount a new generation after successful frame ACK.

Reproduce with `nix develop -c just verify-canvas` (run-pool.ts).
Actual Chromium opened legacy Host before registration, received metadata
without any v2 navigation, then selected the Canvas through a new
response with the exact frame/connect policy. Three visible documents
settled; a committed layout edit and title-only index edit preserved all
three. While a real background pan was held, private A graph invalidation
caused zero new admissions. On settle its old document ACK preceded a
new navigation using the same pool element; B and base retained their
document ids, generations and graph revisions.

The same-document lifecycle trace (Frame generations 1, 2 and 3,
base -> huge -> args reset, one beforeAll and one async document release)
is `sha256:cedd1621da3ce2f7af83e685f45f441d7d9342bfe5ca6f9449c8fd76542d5054`.
The actual pool's capacity-one assignment and boot replacement event
order was navigation, frame-disposed, frame-reuse, document-disposed,
navigation. Duplicate disposal joined, stale generation could not
retire its successor, malformed/unsupported commands were refused.
Delayed loader, controlled Script and successor args-update retirement
cancelled and settled without late ready/step ACK; uncooperative story
cleanup produced failure, not disposal success.

Revocation while live blocked layout/admission and awaited the three
document ACKs before a fresh offline response without the old origin;
the former write capability failed. A new registered incarnation
reopened a fresh policy and three new documents. The actual server
observed ordered Host telemetry receipts, not inferred cleanup from
iframe removal. This is local functional browser evidence, not the
preliminary or final target-device admission evidence.

## T8 — actual Frame controls and unified Story Bar

`bindSetting(atom, descriptor)` type-checks the scalar write type (including
select option unions); `bindAction(descriptor, registry => Effect)` runs
the tracked operation on the same already-built AppRuntime Context,
Registry and Scope. The Fixture/Scene contribution carries only local
closures, merged by namespace/key in preview/meta/story/extend order.
The static AST reader recognizes the opaque controls field without
evaluating it or adding executable metadata. P1 native/portable
annotations and v1 request/response types retain their original behavior.

The P2 endpoint reports real usable arg targets, runtime descriptors
and actual atom reads. Invalid descriptor/value combinations are
rejected on both endpoints, unsupported or disabled bindings cannot
execute. Each control operation settles under the existing bounded
idle driver, including cancellation/actual state after an Effect failure.
A full correlated v2 reply is cached once per request; a duplicate action
does not execute again or enrich its old receipt with a successor's
state. Observational reports use monotone generation sequence and never
serve as command ACKs.

[CanvasBarModel](../../host/src/canvas/bar-model.ts) and the shared
StoryBar inline/overflow components use one controlled v2 store for
the exact session/source/graph/story/document/generation. Only explicit
writes dispatch, coalesced current-generation value edits are bounded,
one-shot actions are never queued/replayed, and replacement resets the
queue and confirmations. Focus uses the existing capsule layout,
page uses the dock secondary row, compact/overflow-only uses Story.
False disables the business Bar/editor, not Construct's Fixture
switcher; absence has at most two fallback settings plus the compatibility
editor. Menus use the existing labelled, priority/confirmation controls
and make the current live iframe inert.

Reproduce with `nix develop -c just verify-canvas`
(controls.test.ts, run-controls.ts). Actual typed browser receipt:
`sha256:05ad37d7a9754ef38c604b81d5e1306ebce3494d3587b98dd70d9cc51a0a3225`.
A requested setting of 5 normalized to 4 in the actual Model; the later
extend binding replaced the entire preceding descriptor/operation.
A real action used the current Tasks service; a typed domain failure
changed selection to 8 and reported that actual state. User increment
emitted a runtime report, not an echo. Type/range/step/options, unknown
and disabled commands rejected. Duplicate request produced identical
receipts once even after a separate action, stale generation rejected;
args reset restored the declared atom seed and resourceful Fixture
selection disposed/acquired only the chosen provider. Real Host focus
and page exercised inline/overflow, danger confirmation, picker
inertness, Fixture switching and absence/false. Unit tests independently
assert pending coalescing and discard across generations.

## T9 — actual assigned device and keyboard geometry

The shared device catalogue now supplies the bounded keyboard plan for
both endpoints (including the ported 0.55 detection cap). The new renderer's
document-owned adapter observes editable focus and trusted outside presses,
without text or element handles. Desktop review of a mobile device
applies the virtual VisualViewport overlap and measures the resulting
CSS pixels; a native shell resizes the actual iframe viewport once and
reports zero additional overlap. The Host accepts only the correlated
layout/height/viewport report, uses actual viewport/overlap for the
existing DeviceStage art, and restores the assigned viewport on reset.
The stable pool element is repositioned after its actual stage geometry
commits. Real touch hosts retain real input and viewport; they do not
install the simulated overlap or issue fake keyboard/key/touch actions.

Device/orientation/shell/appearance choices use the shared catalogue,
persist valid local preferences and require a document identity change
with the declared inputs retained. A boot theme change does not retain
an obsolete automatic default theme global. Anchored pickers use the
existing chrome, inert live iframe and exact-generation outside report.
Legacy geometry/keyboard paths are unchanged.

Reproduce with `nix develop -c just verify-canvas`
(keyboard.test.ts, run-keyboard.ts). Actual locked Chromium receipt:
`sha256:4ac7aced9e28cdc1be8a05a97c601615b22deaf795d4e6ca93991fe2f5725aaf`.
- iPhone 18 Pro browser: 402x728 assigned viewport; iOS English
  height/actual overlap 345 CSS px, measured VisualViewport reduction 345.
- Native shell: base 402x874, actual iframe viewport 402x529,
  height 345, zero additional overlap (no double subtraction).
- Landscape iPad Pro 11 PWA: 1194x834, hardware height/overlap 55,
  actual catalogue safe-area variables; floating layout overlap zero.

Real Host followed focus, drew the actual overlap, switched shell,
orientation, theme and device via fresh renderer documents, retained
declared Fixture/args, handled manual mode and picker ownership.
Invalid layout/height and stale-generation commands rejected at the
actual endpoints; args reset restored native viewport and keyboard state.
The local touch-browser test observed a trusted touch pointer event,
real input and DPR 2, with no virtual keyboard or fake overlap. This
is functional browser conformance only; physical iOS/WKWebView input
and performance receipts remain T13.

## T10 — comparison, explicit Fixture selection and scroll

The comparison session starts with no group override. Current ready
members keep their isolated declared args and Fixture inputs, including
Fixture-only descriptors. An explicit group slot/provider/preset choice
is a distinct closed P2 requested-assignment overlay, included in the
admission digest, resolved against actual loader slots **before**
acquisition. The P1 complete-selection schema and authored descriptor
remain unchanged. The pool awaits retiring Frame/document ACKs and
admits the entire final assignment once; it does not append or
sequentially acquire overlapping Layers. Clear restores each member's
declared selection. Actual ready descriptors validate compatible
members, busy work settles first, offscreen members carry the override
on admission, and incompatible/error/pending/mixed statuses are explicit.

One valid persisted local device/orientation/shell/appearance choice
applies to a semantic comparison group; its default is the catalogue
desktop. The local preference does not write layout or restore a prior
comparison's group Fixture override. Committed positions remain exact.
Named scroll surfaces are actual elements registered by the Connector's
renderer adapter; the pure View receives its ref as a prop. Document
scrolling is the default root surface. Trusted input produces normalized
user observations, sibling applied commands carry their exact request
id and actual clamped fractions, and programmatic events stay suppressed
until new real input. A bounded latest-value queue restores desired
scroll when a ready member returns; unsupported surfaces remain
explicitly unsynced, not globally successful.

Reproduce with `nix develop -c just verify-canvas`
(comparison.test.ts, run-comparison.ts). Actual browser receipt:
`sha256:2c4f6d724cb0ba62bd49b5bf27d5e343344678c6e6f1096edd7b40d018bb1fd9`.
Initial acquisition arrays were exactly [base], [huge], [empty] for
base, scoped module/args alternative A, and Fixture-only alternative B.
A's type-compatible actual Fixture catalogue intentionally omitted empty:
explicit empty synchronized compatible members only, A stayed huge
without another acquisition and was marked incompatible. A real tracked
action finished before group reset; transient selection did not transfer.
Empty/huge, huge-slow, failure and clear receipts confirmed one final
provider acquisition per reset; offscreen B rejoined with only [huge],
not an intermediate empty. Group device changes produced new actual
documents with the same iPad landscape/PWA/dark choice and unchanged
sidecar bytes; reload retained geometry but restored declared Fixtures.

Actual trusted native PageDown events on registered named/root surfaces
produced fractions 0.1193181818 and 0.9372163389, synchronized siblings
within rounding tolerance, missing A named surface marked unsynced,
and evicted B restored desired scroll on fresh admission. Direct actual
endpoint command ACK matched its applied observation/request id, no user
echo; unknown surface, invalid fraction and invalid override slot rejected
(the latter before any provider acquisition). Actions/Script state did
not synchronize. In the local scaled cross-origin Chromium CDP wheel
probe, a trusted wheel reached the intended overflow element but did not
perform native default scrolling; the gate uses actual keyboard scrolling
rather than fabricating a scrollTop change. Target-device wheel/touch
and admission measurements are still T12/T13, not claimed by this receipt.

The T6 revocation regression also runs with comparison enabled. Repeated
blocking is idempotent: rebuilding desired inputs from slot reports
cannot recursively publish another blocked report. The reachable
renderer can acknowledge disposal before the Host reopens with its
offline CSP; the separate T7 failed-ACK path remains unchanged.


## T11 — controlled Script and linear Scene Flow

The [playback coordinator](../../host/src/canvas/playback.tsx) uses
literal Section membership and ordered source/graph identities, not a
new Story or Script representation. Only actual typed `scriptPlay` closures
can execute manual steps. The registered member's Flow role participates
in its source revision, and the renderer checks actual composed Scene
metadata and its local loader contribution. A nonterminal member must
bind a nonempty typed Script; a terminal may have typed or absent play,
not arbitrary play. Static authoring also rejects a manually fabricated
Scene tag. An absent-play terminal's exact negative controlled admission
has no generation, loaders, setup or acquisition. After its document ACK,
the Host admits the actual terminal normally; no arbitrary-play fallback
or sticky failed-probe cache is used.

Ordinary mode switches reset to declared inputs, normal play runs once,
controlled mount starts at zero, and Step/Run/Reset use the actual P1
runner and replacement lifecycle. A Flow has one staged live slot and
a fresh document/runtime per member. Successful applied Script completion
and idle are required before the current document ACK and next admission.
Terminal completion stops. Flow-specific args/Fixture mutations are
guarded during coordinated playback so that every new Scene gets its
declared inputs; transient local settings/actions are not transferred.
A synchronous epoch and current registry identity cancel late transitions
on reset, source change, navigation or disposal. Aborted/timed-out
commands await raw settlement under the bounded driver; uncooperative
raw work cannot produce an ACK or safe document reuse.

Reproduce with `nix develop -c just verify-canvas`
(flow.test.ts, run-flow.ts). The actual browser receipt is
`sha256:a68ec3936a665934200308ac9ce97135026d1d364431311759c355be01be5ab2`.
The real ordinary Frame ran two normal steps once, rejected manual
normal run, reset its explicit empty Fixture choice to declared huge on
mode change, and used zero/one/reset/two controlled cursor transitions.
A literal three-Scene Flow produced base seed 2, next huge seed 10, and
terminal empty seed 0 with distinct document ids. The next Scene's
typed Script and a separate typed terminal ran only on explicit playback.
Step/Run across members, full repeated reset/run and a no-play terminal
were verified, including the repeated terminal probe. The actual server
observed positive document ACKs before successor navigation and after
asynchronous release. Non-Scene, no-Script, empty nonterminal Script
and arbitrary terminal play were refused before acquisition. An
uncooperative typed step failed both run and document close (no ACK).
An actual cooperative timeout stopped with IdleTimeout and cancellation
settled without late click. Reset while busy, navigation while executing
and while async cleanup was in progress, source revision change and
coordinated leave to another Canvas prevented late advance. Busy
duplicate controls were disabled; terminal completion did not replay.

## T2/T3a — delivered X1 adapter

Columbus closed `chg-d943yt`, req-f5c8r2, at
`58b8dccb0a8841d280e21cc598f4f4bb67f03836`. The read-only inspection
of the living requirement and `TestRouteClaimCLIContract` used
Columbus origin/main `55b780803089b3098849452071f8bf778f22b552`.
The installed executable had SHA-256
`5693ae0a5b3eb1338bc8fce27274eb1edf8d58a2937b5b2b56a3fe1555d0dad4`.
The hashes of its exact help stdout are:

| Command | SHA-256 |
| --- | --- |
| `hawk route --help` | `349510442531687adec55c15919b1b685ec3f84c0f632922288ec7df99a39eeb` |
| `hawk route claim --help` | `ff9e79b17838fa64db6f8c5b3cc419a01af31911ec0c3904e7a2bd076cd28fba` |
| `hawk route renew --help` | `14b58f9678d099d3485e31d8136b86ddf9dd8e6131113310dcf852de5cf6ee41` |
| `hawk route release --help` | `e81c02356f6ccf904d4cf27f29a0239d1df6886a1c70dbc61cc1f849a36a53f0` |
| `hawk route show --help` | `484c0624cd4160765849096f1f4601cd8132e29a042248d12d0d28fc3fd7d540` |

The full captured help, requirement, upstream CLI contract and
verification receipts are in the acceptance store's
`construct/construct-p2-x1.EnX7kX/` receipt directory.

The [adapter](../../service/hawk-routes.ts) uses argv-only claim/renew/release/show,
an explicit absolute config, a two-second deadline and 64 KiB per pipe.
The service constructs a read-only reader. The owner-side client uses the
attested UID as `construct:<uid>` and the timestamped process incarnation
as the stable create operation ID. Each process requests an independent
incarnation-derived DNS label. The registry receipt binds the port;
renew/release use host, owner, incarnation, receipt and the CLI's kernel UID,
not a hostname-only operation. Independent show requires a complete
matching claim and router-equivalent serving verdict; legacy, foreign,
expired, displaced or unverifiable mappings are not live. Error codes and
exit status pairs are checked; unknown/malformed output retires admission.

The external TTL is 30 seconds (well below the 24-hour maximum). The
owner extends the *same* receipt on the five-second heartbeat, before
renewing its existing 20-second server-monotonic lease. Neither route
renewal nor retry creates/extends a service lease on its own. A failed
renewal stops the owner; a route read failure retires the registry session
and keeps last-good data offline. Lost/ambiguous claim responses cannot
authorize cleanup by guesswork and expire by TTL. The seven-day incarnation
start window and retirement ledger are enforced by Hawk, with corresponding
fake coverage. On age/retirement/expiry refusal a fresh owner process is
required; never resurrect the same incarnation. The Vite listener remains
IPv4 loopback, matching the delivered Hawk port route. These are binding
choices within the approved conditional contract, not specification changes.

Reproduce the installed binary, argv/error bounds and isolated route
lifecycle tests with the pinned shell:

```sh
nix develop -c bun test tests/canvas-p2/hawk-routes.test.ts
nix develop -c just verify-canvas
```

The installed-binary test creates a private config and state directory
under the gate's `TMPDIR`, copying only the zone fields from the delivered
CLI test. It checks receipt identity and unchanged TTL on retry, renew,
conflict, read-back, expiry, start window, release retry and stale release
against a successor. The isolated registry is empty of live claims on
completion and is removed. An unavailable binary is explicitly skipped.
The default application tests still inject the local fake, including the
actual owner heartbeat, renewal refusal, registry retirement, write fence
and browser paths. No test changes the real Hawk registry or loads the
installed route config.

**At the X1 checkpoint, G-route remained pending.** Without explicit operator opt-in the service
uses a disabled reader and the CLI refuses `dev` with `GRoutePending`.
Only after separately recorded G-route authorization may the planner
configure both processes with `CONSTRUCT_G_ROUTE=1` and the approved
absolute `CONSTRUCT_HAWK_ROUTE_CONFIG`; `CONSTRUCT_HAWK_ROUTE_BIN` may
select the approved absolute executable (default
`/run/current-system/sw/bin/hawk`). These settings are not themselves an
approval or an activation receipt. No deployment/module settings were
changed and no actual route or device acceptance is claimed.

## T12a — G-route checkpoint and Host preflight (measurement pending)

Owner checkpoint relayed by planner session `sess-ac2ea8de`, 2026-12-11.
The supplied question and answer are recorded verbatim:

> "Construct P2 的 G-route 关卡：... 下一步 T12 需要在 Hawk 真实注册表上用 `hawk route claim` 建 `*.columbus.stormbird.xyz` 开发路由，并在真机上测量（桌面、平板、iPhone/iOS WKWebView）。你现在授权吗？"
>
> option "授权路由+真机"

Scope granted: claim/renew/release Construct dev routes on the REAL Hawk
registry, claim only, TTL <= 8h, never --force, never add/rm, release
everything you claim when done; plus physical-device measurement (devices
are operated by the owner via the planner — you cannot contact the human).

This authorizes the route and device work, not publication, deployment,
external repository changes or replacement of the reserved Host.

The mandatory Host-first preflight found a deployment prerequisite:

- The active Hawk deployment and Columbus origin/main are
  `55b780803089b3098849452071f8bf778f22b552`.
  The aggregate `machines/flake.lock` pins `nodes.construct` to
  `fc90b36c821f7b46f48040ff85e99f7d4ca685f9`, before P1/P2.
  The running `construct.service` serves the reserved Host at port 47621;
  its installed Host assets have no `canvas.html` and its environment
  has no G-route opt-in.
- Req-5bc003 and req-cp2002 require the fixed reserved HTTPS Host.
  The production dev configuration in
  [cli/main.ts](../../cli/main.ts) fixes that origin; the
  [Vite renderer](../scripts/dev-vite.ts) returns exact
  `frame-ancestors`, the
  [Frame endpoint](../construct-react/src/dev-frame.ts) checks the parent's
  origin, and layout CORS and Canvas document admission also use that
  identity. A second claimed Host origin cannot satisfy this contract.
- Columbus's `machines/hawk/nixos/services/construct/default.nix` reserves
  the canonical and legacy hosts at port 47621. An independent, read-only
  `hawk route show` of the canonical host returned exit 4 with
  `effective.reason: "site_authoritative"`. It cannot be replaced by a
  fenced dev claim. No claim was attempted.
- The existing candidate harness (`tools/acceptance.ts`, in the Git history) can preserve
  the browser's Host origin through CDP Fetch interception for local
  correctness checks. This does not deliver the branch Host at real
  HTTPS through the reserved route to physical iPad/iPhone/WebKit/WKWebView
  targets. Such interception is not the real route/device evidence of
  req-cp2008 and is not used as a substitute.

The verified code-bearing deployment candidate is
`10e3fd446fee57ed29a372dfe086e5d4ccac1cf9`, with git-flake source NAR
hash `sha256-sjoJbHPnm2+E6TvTepT2K5NflfMa6yV9o+PW860MOTk=`.
The locally built standalone package has NAR hash
`sha256-6IVSCdMsykeO9G6UhD9lXTpFs/IhwhdIfBUXFpAdL+w=`;
the Columbus package must be evaluated with its aggregate locked
nixpkgs input.

The planner must separately arrange publication and authorized deployment:
refresh only the intended Construct pin in Columbus's
`machines/flake.lock` (the `hawk/construct` input), and add these
explicit opt-ins to the existing `systemd.services.construct.environment`
in `machines/hawk/nixos/services/construct/default.nix`:

```nix
CONSTRUCT_G_ROUTE = "1";
CONSTRUCT_HAWK_ROUTE_CONFIG = "/etc/hawk-routes/config.json";
CONSTRUCT_HAWK_ROUTE_BIN = "/run/current-system/sw/bin/hawk";
```

Preserve the reserved Host, its port, existing legacy redirects,
framing and service hardening. The owner dev will use the same approved
config and agent socket after the canonical Host is available. The full
checkpoint, preflight, exact source/package metadata and gate receipts
are in the acceptance store's `construct/construct-p2-t12a.Fe54TI/`
directory.

The initial T12a preflight stopped at the Host prerequisite, before starting an owner dev,
claiming a route, building a measurement harness or contacting devices.
No latency/memory/device measurements, envelope proposals or acceptance
verdicts exist for this checkpoint.

## T12a resumed — deployed Host and Hawk desktop evidence

The live Hawk activation receipt reports Columbus revision
`69109b2dd8f70cd70dc8acfc345c9f71e7f3aa81` and outcome `succeeded`.
The pinned Construct revision is `c9c233d60c94635309c8334fe377e66049cf3949`.
The deployment pin and both GitHub main refs were checked independently.
The running service exposes the P2 Canvas assets, has the explicit
G-route environment and answers HTTPS health checks at the fixed Host.
Read-only route verification also ran inside the deployed service
during real successful registrations.

The first real registration reached the actual loopback Vite listener
through Hawk but received HTTP 403 from Vite's hostname check.
Vite snapshots its allowed hosts when it installs middleware. The owner
process now binds loopback and determines its exact routed hostname first.
The forwarded hostname regression checks the admitted hostname and rejects
an unrelated name. The Host and service used the same deployed closure
throughout this batch. The desktop harness uses the worktree's locked
format dependencies at the owner's optimizer lookup location.

The real lifecycle receipts contain the matching claim tuple and
receipt digest, HTTPS identity 200, heartbeat extension of the same claim,
exit 3 `route_not_owned` for the prior real receipt against a current
incarnation, and exit 4 `route_absent` after the owner shuts down. Release
retry returns the same outcome. A retired incarnation refuses renewal
and a retired claim retry was refused. The registry view becomes offline
with its write fence disabled. Raw route credentials stay in the
temporary owner process and its private scratch. Durable receipts retain
receipt hashes.

The [measurement harness and device procedure](../../tools/canvas-measure/README.md)
exercise the actual deployed Host and registered owner process. The desktop
baseline uses three independent Chromium 158 sessions on Hawk, each with a
fresh browser profile and Vite cache, 1920×993 CSS px and DPR 1.

| Observation | Preliminary samples |
| --- | --- |
| Cold navigation to all six initial Frames ready | n=3, p50 10.353 s, p95 and max 10.669 s |
| Warm post-gesture ready after eviction | n=9, p50 5.459 s, p95 and max 6.032 s |
| Sustained-pan rAF intervals | n=2,017, p50 16.7 ms, p95 33.3 ms, max 83.4 ms, seven over 50 ms |
| Reassignment | 12 observed cycles, 43 replaced document identities |
| Observed Fixture balance at empty-pool checkpoints | 69 acquisitions and 69 releases across the three current documents |
| Chrome aggregate PSS, blank / initial live / empty pool after evictions | 304–315 / 768–782 / 867–1,031 MiB. The observed peak was 1,064 MiB |
| Injected bad-pan step-down | Two full → balanced runs and one balanced → lite run |
| Fixture and device swaps | Both scoped View alternatives rendered. The captured-pointer samples recorded zero new Frame navigations during the queued control changes |
| Actual layout writer | HTTPS POST 200, persisted A1 logical position (80, 40), owner CLI restore |
| Failure and input | The intentional nonsettling loader surfaced a Host error. The real Frame accepted input in all three runs |

The first HMR settle in each baseline run traversed a Host document
replacement. The supplemental capture observed `unreachable` followed by
`live` with the same service session and an advanced index revision. Raw
samples are retained. The derived warm series excludes the three
cross-document timing intervals. The recorder now compares time origins
before calculating a settle duration. Frame-side WebSocket closure messages
and the earlier failed prebundle, CDP attachment and upload attempts are also
retained in the raw receipts. The empty-pool observations retain browser
process memory beyond the blank baseline.

The receipt index is in the acceptance store under
`construct/construct-p2-t12a-live.RvJnPX/`, with the three-run baseline in
`construct/construct-p2-t12a-desktop-final.RvJnPX/`.
The supplemental clock check and Chromium rehearsal of the owner device
bootstrap use their own receipt directories. The bootstrap ships the
actual browser's observations to the existing same-origin Host telemetry
intake, and the Hawk collector reconstructs complete samples. The
physical MacBook, iPad, iPhone Safari and iOS WKWebView runs remain pending.
Their Canvas URLs, setup and upload procedure are in the operator handoff.

## T13 — Hawk desktop trial (performance not met)

The owner approved the desktop envelope on 2026-12-15 (`6fa7fe9`). The
single trial that day ran the deployed Host at `b877a36` with six slots.

| Metric | Result | Limit | Verdict |
| --- | --- | --- | --- |
| Cold ready | 17.969 s and 22.642 s, plus two 24 s timeouts | 13 s p95, zero timeouts | Fail |
| Warm settle p95 | 10.099 s | 9 s | Fail |
| Regular pan | p95 up to 50 ms, up to nine intervals over 50 ms | p95 at most 34 ms, fewer than four | Fail |
| Peak browser memory | 1,088.874 MiB | 1,280 MiB | Pass |
| Route, agent socket and layout writes | All receipts passed, routes released | — | Pass |

The host was busy (one-minute load 38 to 68 on 24 cores), so the trial
does not separate Host cost from contention. Receipts are in the
acceptance store under `construct/construct-p2-t13.s7WGh6/`. The six-slot
cap stays. The three-slot candidate `4eeda3f` is not adopted.

## T14 — delivery

The `construct-design` skill, link gate, area map and ADR lineage are
recorded above and in the ADRs. `just verify` builds the frozen offline
package, which ships the three skills, the knowledge and the format
workspace. The owner approved closure on 2026-12-22 (`0d881e6`).

## Deferred to future changes

- Performance retest against the unchanged envelope on a quiet host.
- Physical MacBook, iPad and iPhone, Safari and WKWebView measurements.
- `construct dev` reports `ready` when a renderer dependency is missing,
  which leaves blank Frames.
- Tablet Frames have rounded top corners but square bottom corners.
