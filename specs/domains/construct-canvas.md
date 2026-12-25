---
description: Read before changing worktree Canvases, construct dev, layout sidecars, Variants, promotion, the Host Frame pool, or Canvas removal.
---

# Construct Canvas

## Requirements

### req-cp2001: Worktree-scoped Canvas identity and safe resolution (req-cx0001, req-cx0008)

Select one canonical Git worktree root in the owning user's process; resolve explicit CLI paths relative to its cwd, accepting
absolute paths only inside that root. Normalize source identities to canonical worktree-relative paths (case-sensitive, no
URL or shell interpretation). Validate every Canvas, sibling layout, Story source, literal glob, descriptor, MSBuild-evaluated
Avalonia project input/import/output and override destination at its consuming boundary: component-wise containment, existing
regular source files, permitted suffixes, no dependency/generated/.git paths or cross-worktree/symlink escapes. Do not follow
directory symlinks in discovery or write paths. Use race-safe directory-relative handles or equivalent containment checks at
actual open/rename; fail closed when unavailable. A missing layout destination must have a valid contained parent; writes are
limited to the derived sidecar or explicit promotion plan. No arbitrary path from a Host message, unvalidated module alias,
subprocess shell interpolation or service file-write API.

Each `*.canvas.ts` belongs to one project root: the nearest directory from the Canvas up to the Git root holding both
`package.json` and `tsconfig.json` as regular files, else the Git root. `construct dev`, `construct check` and promotion take
tsconfig (aliases, types, `extends`) and `package.json` from it, and `node_modules` from it and then each parent up to the Git
root. The Git root stays the worktree identity, lock and containment scope, and all reported paths stay relative to it. One Story
is served for one project; a Canvas of another project referencing it gets a local member diagnostic.

Discover sorted `*.canvas.ts` and `*.canvas.cs` paths in the worktree, excluding dependency/build/cache/.git/drafts/obj
trees (and C# project `bin/` build outputs). Derive the sibling layout sidecar as `name.canvas.layout.json` from either
`name.canvas.ts` or `name.canvas.cs`; reject any directory containing both `name.canvas.ts` and `name.canvas.cs` at
discovery, explicit CLI resolution, and index validation so two Canvases can never share a layout sidecar. For `*.canvas.ts`,
keep existing `storyReferenceSchema` (`*.stories.*` + JS identifier) and TS comparison keys untouched; resolve a relative
Story ref to its explicit permitted source suffix (or exactly one matching .stories.ts/.tsx file for an extensionless ref);
reject ambiguity, and enumerate direct matching Variant descriptors from literal Canvas-relative globs. For `*.canvas.cs`,
resolve the owning `.csproj`, MSBuild-evaluated contained input closure, and Roslyn-generated manifest per req-av0001/2;
use the separate `avaloniaSceneReferenceSchema` (`{ module: "<relative>.canvas.cs", exported: "<kebab-scene-id>" }`) and
`project: "<relative>.csproj"` on the discriminated Avalonia member branch.
Bound input and output:
at most 128 Canvases/worktree, 512 semantic entries/Canvas, 128 Variant descriptors/group, 1 MiB/file and 5 MiB per index/source
response, 64 KiB mutation request. Reject over-limit input with typed repairable diagnostics; no silent truncation as valid.
The P1 parser still takes only supplied text and emits original refs/locations, never resolves/imports Story modules.
The CLI/dev resolves permitted references and reads explicitly identified text for static annotation/descriptor checks (or
validated Roslyn manifests for `*.canvas.cs`); only the owner-run renderer evaluates or compiles adopter code. Service parses
bounded supplied TS text and independently reconstructs Avalonia Canvas projections from the bounded supplied manifest slice
without arbitrary filesystem paths, imports, or spawning compilers.

Registry identity separates stable opaque Canvas id (owner uid + canonical worktree + relative Canvas path) from fresh dev
incarnation, monotone index revision of the registered manifest, Canvas semantic revision of the indexed document/member keys,
per-member sourceRevision (its declared Story/Scene/ref/inputs/metadata digest), scoped graph revision and layout byte revision.
Section/Frame/member ids derive from stable semantic tuples (req-cp2003), not array index, title slug collision, port or absolute
path in a URL. Reorder alone keeps identity, rename creates a new semantic key; unrelated index/layout changes keep unaffected
member source/graph identity and do not expire their previews or live documents. Reject ambiguity rather than first-match selection.
- Verified-by: `check:verify`

### req-cp2002: Owner-run dev process and registered route lifecycle (req-cx0008)

`construct dev` starts one owner-run loopback renderer server in the selected worktree as its owning user: pinned serve-only
Vite middleware when `*.canvas.ts` Canvases are present, the Avalonia WASM builder/blob-backed snapshot handler (req-av0002)
when `*.canvas.cs` Canvases are present, or both dispatched behind one loopback listener for mixed worktrees (with Vite
denied `bin/`, `obj/`, `_framework/`, and `*.canvas.cs` via `server.fs.deny` and no fallback from `/__construct/v2/avalonia/*`).
Use the actual P1 CSF/React adapter for TS Canvases and the pinned `.NET` WebAssembly toolchain (req-av0005) for Avalonia
Canvases; never download JS packages or `.NET` workloads automatically. TS renderer and type checks take shared packages from
the installed format workspace; type checks use a project's own Construct packages (req-cp2001) only when all of them
resolve from one of its `node_modules`, never a mix. The renderer bundles the packages that the worktree's own graphs import,
each from the installation its importer resolves, together with the shared packages before a frame loads, so that they have
one instance and a frame does not load a component library file by file. A package first imported by a later edit joins a
replaced bundle before the next frame loads. An index scan reuses the effective graph of unchanged inputs, including files
it looked for and did not find. Avalonia projects consume `Construct.Avalonia` from the installed local NuGet directory,
keep `NUGET_PACKAGES` in a stable owner-private cache, and coordinate builds with `construct check` under a dedicated
worktree-wide `avalonia-build.lock` separate from `WorktreeMutationLock`. Host and hardened service never spawn `construct dev`
or `dotnet`, evaluate adopter modules, relax home write protection, memory/task bounds, or become a proxy for commands.
Service owns its registry, bounded indexes/previews and Host assets.

Use closed `dev-register`, `dev-renew`, `dev-unregister` and `dev-authorize-layout-commit` on the agent socket. Bind owner to
kernel peer uid (allowlist and canonical worktree ownership), not request identity. Registration supplies worktree, fresh
incarnation, loopback endpoint, exact routed HTTPS origin and verifiable route receipt. Independently verify the configured
read-only route registry maps that origin to this owner-run endpoint and the fixed renderer identity endpoint proves this
incarnation; an unverified/unreachable/mismatched route is not live. No registration by arbitrary origin string or suffix.
At most one active incarnation per owner/worktree and one per route origin; re-register same identity idempotently, reject
conflicting active claims. Return opaque session lease and durable monotone writeFence (req-5bc007); renew every 5 seconds
with 20-second server-monotonic expiry (and allow immediate coalesced renewal when a build or layout change completes so
updates reach the Host promptly). An unanswered route command is retried within the current lease; a refusal or expiry ends
dev with a stated reason and nonzero status. Only current owner/lease renews, authorizes layout commit or unregisters. Stale session/
revision cannot revive a source; restart saved sessions offline. Route/lease loss revokes live admission and new write admission,
retains last-good read-only data; an already-admitted commit settles under the worktree lock (req-cp2003).
New incarnation installs its fence under the worktree lock before write-ready (req-cp2003).

The user process requests its per-server `hawk route` through the X1 conditional adapter (req-5bc003), not hostname-only Add/Remove.
T2/T3a fake implements the target conditional contract, including rejecting stale deletes/creates after successor registration.
X1 contract approval precedes adapter work; verified X1 delivery precedes real binding completion. Probe only
the fixed identity/index endpoints of a route verified against the trusted registry before registering it as live. Install
signal cancellation before startup so interrupting an initial Avalonia build stops active `dotnet` children and shuts down
dev-private MSBuild servers before releasing locks or cache. Ready means bind + verified route + accepted initial bounded
index response (after initial Avalonia builds settle when `*.canvas.cs` is present); individual invalid/missing Canvas
records are local statuses, not denial of valid sibling Canvases. Handle failure/stop by retiring the session, ceasing new
work, shutting down dev-private MSBuild build servers, and releasing only its own route/control resources by conditional
receipt/incarnation deletion. A crash expires the lease; no service process killing, arbitrary route deletion or automatic
resurrection. No weaker route fallback.

Expose fixed versioned dev endpoints: GET `/__construct/v2/identity`, GET `/__construct/v2/index` (bounded source/index/layout
snapshot, always served from in-memory state without blocking on builds, with independent sibling `*.canvas.layout.json`
watching in pure-C# worktrees), GET `/__construct/v2/frame/<graph-id>` (registered graph only, closed validated boot
environment and opaque assignment identity, not a filesystem path), GET/HEAD
`/__construct/v2/avalonia/<project-id>/{g/<gen>/*,b/<sha256>/*}` (strictly manifest-listed generation JS/entry assets and
verified immutable content-addressed binary blobs with verified `.br`/`.gz`, `Vary: Accept-Encoding, Sec-Fetch-Dest`,
`frame-ancestors 'none'`, closed MIME allowlist, no `.html`, no document/embed `Sec-Fetch-Dest`, and no Vite fallback),
and POST `/__construct/v2/layout`. The renderer entry is internal Host/preview delivery, not a product capture URL/API.
Except the verified registration probe above, the service fetches only the current registered origin and allowed read
endpoints with bounded deadlines/bytes, no redirects or arbitrary source URLs. For `*.canvas.ts` it parses supplied Canvas
and explicitly identified preview/story/descriptor text using non-executing AST readers; for `*.canvas.cs`
(`renderer: "avalonia-wasm"`) it verifies `source.sha256 === hashBytes(source.text)` and `avaloniaManifest` matches that
source digest, then **independently reconstructs** `sections`, `LightAndDark` theme expansion, `members`, `member.id`,
`key`, closed Avalonia `assignment`, `semanticRevision`, and `sourceRevision` from the bounded supplied manifest JSON,
rejecting any mismatch, extra member, sibling basename collision, non-desktop device, Variant, Flow, or Bar claim (noting
explicitly that the service does not execute C# and relies on `CanvasVerifier` receipts for runtime semantics). It publishes
validated revision/status/metadata (omitting `renderer`/`overviewMode` on web Canvases for rollback compatibility), never
adopter source or raw manifest text to Host API; distinguish static-only from actual renderer receipt (req-5bc008). Publish
separate semantic/member/graph/layout revisions; invalid Variant or failing Avalonia build is local status. Legacy review
registry/API/route remain unchanged. Source and geometry changes notify the Host via its existing event stream.

Reviewer API remains exact same-origin/CSRF/fetch-metadata checked; layout is a direct narrow Host-to-dev request with exact
Host origin/CORS, method/body schema and short-lived unforgeable capability bound to current session and Canvas (obtained via
the authenticated reviewer API, bound also to writeFence and expiring no later than lease). No credentials in URLs/logs/last-good data.
CLI layout uses the owner-only local dev control channel and same writer, not a service filesystem operation. Frame routes
allow only the renderer document to be framed by the fixed Host, never top-level Host navigation to adopter origin.
Use Canvas-specific response CSP and safe document switch/revocation in req-5bc003, not dynamic widening. Gate local route
double in `just verify`; actual authorized route/socket lifecycle after X1/G-route requires final receipt (T13).
- Verified-by: `check:verify`
- Verified-by: manual:owner-authorized real dev route and agent socket acceptance receipt (T13)

### req-cp2003: Committed layout sidecar and single writer (req-cx0001, req-cx0008)

For `name.canvas.ts` or `name.canvas.cs` derive `name.canvas.layout.json` only as its sibling (rejecting sibling
`name.canvas.ts` and `name.canvas.cs` basename collisions before discovery, resolution, or mutation). Closed JSON schema:
`{ "version": 1, "positions": [{ "key": LayoutKey, "x": Number, "y": Number }] }`. LayoutKey is a tuple
`["section", sectionTitle]`, `["frame", sectionTitle, frameTitle]`, or
`["comparison", sectionTitle, storyModule, storyExport, literalGlob, member]` (canonical worktree-relative TS Story module
using the untouched `storyReferenceSchema`, literal Canvas-relative glob; member is reserved "base" or canonical relative
Variant descriptor path). Avalonia Canvases use only `section` and `frame` keys in v1.
Unique keys, at most 4096 entries within 1 MiB, finite coordinates in logical Canvas px
(abs <= 1000000). Section coordinates relative to Canvas; member/frame coordinates relative to their Section. Device dimensions,
pan/zoom, selection and applied runtime state do not live in layout. Missing positions use deterministic semantic-order defaults;
unmatched prior positions are ignored but retained, not rewritten on read/reorder/temporary errors. Invalid JSON/schema returns
diagnostic with exact raw-byte SHA-256 and last-good read-only; never silently reset.

Use one serving dev writer for Host and CLI: `{ canvasId, semanticRevision, layoutRevision, edits }` with bounded closed
set-position/remove-key edits, exact stable keys; removal is explicit (can clean existing stale entries), no arbitrary file path.
Host transforms drag pointer to logical positions in memory, submits once on drag end, no writes for pan/zoom or each move.
`construct layout <canvas.ts|canvas.cs> --json` reads current positions/revision; `--edit --json` reads the bounded edit from
stdin and submits it to the same dev (owner-local). Offline read/check may inspect the sidecar; no offline edit.
No running dev, stale identity/revision or invalid sidecar means no ordinary writes. Use one owner-private OS-backed cross-process
mutation lock keyed by canonical worktree, stable across incarnations/briefs (also promotion/fence handoff), not an in-process mutex.
Registry revokes old lease before successor fence; new incarnation installs durable current writeFence and becomes write-ready
under this lock. Request admission is insufficient: under lock compare request semanticRevision/layoutRevision to current
semantic index and exact layout-byte hash (missing sentinel), repeat at final commit admission immediately before invoking rename
with lease/incarnation/fence validation. For `*.canvas.cs`, do not spawn `dotnet build` under the mutation lock; instead
verify synchronously before final commit admission that no build is dirty or in-flight for that project, sibling collision
state is unchanged, and every `*.canvas.cs` raw SHA-256 and watched project input matches the published build snapshot,
rejecting stale or dirty state with conflict (`409`) without mutating the sidecar. Obtain bounded one-use registry commit
authorization for that session/fence/Canvas/revision ordered against lease retirement and expiring no later than lease. If
retirement wins the ordering, reject authorization. Grant expiry bounds one-time commit admission only, not filesystem
completion time: consume the grant at final validated admission while it is still valid. Reject admission on cached
authority, expired/unavailable grant or changed raw bytes; no grant reuse or extension. A transaction admitted within
validity may complete or roll back under the same lock even after expiry.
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

### req-cp2004: Literal Variant discovery and isolated graph identity (req-cx0004, req-cx0008)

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

### req-cp2005: Explicit, validated Variant promotion (req-cx0004, req-cx0007)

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

Preflight the resulting production graph in an isolated owner-run candidate overlay with the same project root: relocate mapped bytes, validate destination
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

### req-cp2006: Real Host pool, lifecycle admission and preview identity (req-cx0004, req-cx0008)

Use real Host Canvas/DeviceStage/focus/page with bounded iframe-element pool. Each slot has independent desired assignment
and current registration/session + source/graph revision + document id + Frame generation + request identity; states include
reserved, mounting, ready, retiring and failed. No adopter code in Host, no shared-document Frames. Cap counts live, mounting,
reserved and retiring slots (no hidden overflow); prioritize focus/selected frames and visible candidates deterministically.
Members with `overviewMode: "thumbnail"` (including all `avalonia-wasm` Frames) are excluded from overview live pool admission
and are admitted only when opened in focus or page mode (req-av0004); leaving focus immediately retires and awaits document
disposal for that slot. `useCanvasPreviews` progresses through all visible/eligible members in bounded batches rather than
truncating at 64 members.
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
admission/idle/dispose receipt without image. Never relax renderer parent/origin checks, closed Avalonia assignment checks
(`playMode: "auto"` only), or desktop-only `avalonia-wasm` boot validation. For `overviewMode: "thumbnail"` members, capture
at native 1× viewport resolution up to 1920 px max edge within a 1 MiB PNG bound under dedicated preview policy version `2`
(with up to 25 s verifier job deadline for `avalonia-wasm` cold boot, capped at 30 s in `verificationJobSchema`, and a 64 MiB
bounded `canvas-previews.sqlite` cache); retain policy version `1` and existing 512 px / 15 s defaults for `overviewMode: "live"`
web Frames so existing TS offline caches stay valid. Failure/no ACK/late identity means no current result; close failed job.
Bounded jobs/bytes/deadline, no arbitrary navigation, adopter execution in service or live relay. Key/match full normalized
assignment+boot digest per req-5bc009, no transient state capture or one-shot replay. Prior image explicitly stale or
placeholder. Internal service-owned job only, no public capture/control API, baseline update, Snapshot CLI/verdict/diff.
- Verified-by: `check:verify`

### req-cp2007: Synchronized Variant comparison and Script/Flow playback (req-cx0004, req-cx0005)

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

### req-cp2008: Target-device admission and operational acceptance (req-cx0008)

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

### req-cr0001: Exact owner-confirmed Canvas removal

Discover with existing `construct list --canvas --json`. Accept only
`construct canvas remove <id> --dry-run [--json]` or
`construct canvas remove <id> --confirm --revision <digest> [--json]`.
Use shared/canvasNavigation.ts canvasIdSchema (literal `canvas:` plus 64 lowercase hex digits).
Reject paths, names, prefixes, wildcards, extra arguments, duplicate, unknown or mixed flags before dispatch.

In service/socket.ts accept only strict shapes `{op:"canvas-remove",id,dryRun:true}` and
`{op:"canvas-remove",id,confirm:true,revision}`. Use the existing admitted Unix peer and match its kernel uid
to canvas_worktrees.owner_uid for either mode on an existing row. No body identity, reviewer mutation API or prompt.
Return the existing socket envelope and expose result or error code/message via CLI JSON. Exit zero for success,
2 for usage and 1 for service failures. Use invalid for malformed requests, forbidden for wrong owner,
not_found for absent preview, unavailable for unreadable state or storage failure. A well-formed apply against
an absent id succeeds as `{id,outcome:"absent"}` with no effects, including after a lost reply.

Preview returns the list summary plus `eligible`, nullable `blocker`, `revision` and the final loss of registration,
last-good data and thumbnails. Compute `sha256:<64 lowercase hex>` over canonical JSON of [persisted Canvas,
worktree write_fence]. The fence advances even when re-registration repeats identical content and indexRevision.
Under CanvasRegistry.exclusive, inspect the current worktree lease and row for both modes. Any unexpired session,
including pending write readiness or degraded source, blocks as live. Otherwise require offline status (blocker
not_offline). Preview never mutates state. Apply rechecks immediately before mutation, fails with the blocker
or stale on digest mismatch and requires a fresh preview after change. Never stop dev or alter a lease.
- Verified-by: check:verify

### req-cr0002: Final registry and preview retirement

Within that serialized operation, first purge only matching canvas_id rows in canvas-previews.sqlite
(requests cascade), then delete exactly that canvas_records row including saved index and layout projection
in canvases.sqlite. These are separate WAL databases. On purge failure keep the registration. On interruption
between commits only disposable previews may be lost. Retry with the same revision if unchanged. Fence pending
capture, cache reads and stale fallback against retirement and successor registration, including asynchronous
receipt validation. An absent Canvas cannot serve or repopulate a thumbnail.

Preserve siblings, worktree fences and incarnation history. Never touch worktree files (including *.canvas.ts,
*.canvas.layout.json, Stories and drafts), Git, routes, telemetry or legacy snapshots. P1/S1 examples indexed
as Canvas records use the same rules, including spike/s1/review.canvas.ts. Actual JSONC reviews remain separate
under req-5bc007 and req-5bc008. Only existing `construct unregister <review-id>` hides those registrations.
Never fall through to review lookup.

After commit return `{id,outcome:"removed"}` and emit one `canvas-removed` SSE invalidation with id
(no synthetic dev session). List omits it, show/open and HTTP detail report not_found (HTTP 404).
App and CanvasDocument refresh lists and revalidate on event or reconnect. On confirmed absence stop admission,
discard retained content and late results, follow existing document disposal ACK/failure rules and show the
unavailable state. Preserve other selections and re-fetch a successor instead of applying a late removal to it.
No wait for browser acknowledgements or promise to erase already downloaded copies.
- Verified-by: check:verify
