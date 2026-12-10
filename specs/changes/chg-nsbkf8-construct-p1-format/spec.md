# Construct P1: typed format and deterministic frame runtime

## Context and scope

Child of approved chg-r4vyjb (`b30686f`, `sha256:330b584233d69ec57051981a8a0dd4810b463c30a5c61654ed7701d53e323814`).
Only its P1 Migration row and S1 obligations (chg-t5w5eb, [results](../../../spike/s1/RESULTS.md)); resolved decisions remain fixed.
Deliver format, adapter and harness only. Pin Effect 4.2 (4.2.1), React 19, CSF 4 and Vite/Storybook/test deps; gate upgrades on conformance.

## Decisions and phase boundaries

- Framework-agnostic core, React first, real Storybook compatibility, one iframe per live Frame; no adopter code in Host or service.
- Select **reject-before-acquisition** with construction-bound provenance for resourceful providers and **explicit remount/reset**
  for P1 arg updates (no in-place parity claim). These are the S1 guardrails, not new renderer designs.
- Keep legacy JSONC reviews, v1 bridge, addon geometry, Story Bar and UI through P4. No external repository edits, deploy or activation.
- P2: per-worktree `construct dev`, registration/socket/routing and service consumers, Host Canvas documents, safe CLI path resolution
  and committed layout sidecar writes, generated literal Variant globs, scoped module graphs/cache keys/HMR invalidation, local Variant
  failure/status tiles, synchronized comparison, promotion, Fixture switcher, flows, Script playback UI, `construct-design`.
  Defer new-format generic settings/actions dispatch, focus/keyboard messages and applied keyboard overlap to P2, leaving v1 unchanged.
  Real-Host admission retains thumbnails, defers heavy swaps off gestures and verifies disposal/reset; 6/3/2 remain provisional until
  target desktop/tablet/phone (physical iOS/WKWebView) latency, pan and memory evidence. S1 confirmed 6/9; 7/8 remain untested until P2.
- P3: product Snapshot runner/CLI, canonical CI/browser acceptance, interaction test workflows, visual diff, chromeless capture
  URL/control API and `construct-test`. P1 only proves the format/runtime and small browser conformance references; no video output. P4:
  Matrix adoption, legacy retirement and `construct-adopt`. Other framework adapters (Vue 3, Svelte 5, SolidJS) are later.

## Task breakdown

| Task | Implementation boundary (planned) | Requirement coverage |
|---|---|---|
| T1 | `packages/construct-core`: typed CSF 4 annotations, named Fixture replacements, Script step runner, static Bar schema. | req-cp1001, req-cp1002, req-5bc00b |
| T2 | Core Frame Registry/Scope, provider provenance, typed errors, tracked work/idle, clock, seeded data, animation and environment. | req-cp1003, req-cp1004 |
| T3 | `packages/construct-react`: Vite/native Storybook lifecycle harness, Frame generation and document close, Script mount modes/update/reset; versioned bridge 2 two-endpoint conformance. | req-cp1005, req-5bc002, req-5bc00c |
| T4 | Core Canvas DSL and AST indexer; compiled offline index harness and static Bar declaration reader, no story resolution/evaluation. | req-cp1006, req-5bc001, req-5bc00d |
| T5 | `packages/device-catalogue`: shared geometry/keyboard data and calculation tests, no new keyboard wire controls, legacy manifest adapter unchanged. | req-cp1007, req-5bc003, req-5bc00f |
| T6 | Reusable Biome overrides and import-graph check for Construct authoring files; positive/negative fixtures, no production draft imports. | req-cp1008 |
| T7 | `knowledge/{effect,csf4,practice}`, `skills/construct-author/SKILL.md`, compiling/rendering examples, link gate, workspace/Nix delivery and format verification. | req-cp1009, req-5bc005 |

At implementation register new package/knowledge paths and the format spec in Vasco's area map. Add
`specs/decisions/adr-5bc002-construct-format.md`, superseding only ADR-5bc001's format decisions; retain legacy publication/chat/
service/routing boundaries until their applicable phase. P2 records topology supersession. At closure integrate ADDED
req-cp1001–req-cp1009 into `specs/architecture/construct-format.md` and MODIFIED blocks at their original paths. The P1 IDs refine,
not duplicate, the parent's req-cx0001–req-cx0008. No REMOVED delta: legacy contracts survive. req-5bc006/7/8/9 and req-5bc00g
stay unchanged pending P2 (registry, device selection and controls' presentation).

## Delta

### MODIFIED req-5bc001 @ sha256:baff925f347b: Product and ownership boundary

Construct reviews published stories and owns a typed CSF 4 extension, Canvas format, renderer libraries and indexer. Agent chat owns
design decisions and feedback; Construct owns no worktrees, publication or build orchestration. Repo owns Host, review service, CLI,
desktop, format packages and Nix packaging; Columbus owns publisher, Apple-device addon, Hawk routing/activation; Cowboy its adoption.

- Legacy Variants are stories; tweaks are args. The review file selects existing stories. New Canvases reference real CSF 4
  Stories/Scenes and Variant globs, not a parallel story or mockup format.
- Host/service do not spawn builds or dev servers or relay Host-to-story interaction; the service never executes adopter code.
  Published/external Storybook delivery is unchanged; new-format isolated frames are exercised in the local harness only.
- Verified-by: `check:verify`

### MODIFIED req-5bc002 @ sha256:e915de0e571b: Per-document bridge

The Host embeds the story document in a sandboxed iframe. Each load starts a fresh MessageChannel addressed to the exact
renderer/Storybook origin. Ignore stale ports and validate against the source's shared protocol. Legacy v1 waits for compatible ready
before state patches; settings/args are replayable, one-shot actions are not. Show applied values; unbridged publications remain
viewable in plain mode with a republish hint. Keep `shared/protocol.ts` v1 byte-identical to the addon, never send v2 to v1.

New-format P1 frames use an explicit versioned `BRIDGE_PROTOCOL = 2` module: `updateArgs`, `setFixture`, `setLatency`, `injectFailure`,
`runScript`, `stepScript`, `resetScript`, `awaitIdle`, `freeze`, structured render/Effect Cause errors and `dispose`. Closed bounded
JSON schemas validate both directions, exact origin/source, document identity, request correlation and Frame generation; reject
unknown/malformed/oversized messages. Causes are bounded data, not live Layer/service/atom objects. New-format generic settings/action
bindings, focus/keyboard messages and applied overlap reports are not P1 v2 commands; defer to P2.

After compatible v2 handshake, allocate a Frame generation from a separate monotonic per-document counter on every mount, including
same-document remounts; announce before loaders, never reuse. Ready requires lifecycle completion and observed idle. Ordinary commands require matching ready generation
and at most one in-flight command; reject stale/not-ready/busy requests with typed results, without queueing across generations.
Validate replacement inputs first, then atomically retire admission to the old generation, cancel/await its work and unmount before
starting the successor. Only the correlated transition can acknowledge applied inputs with the successor's ready generation; other
late replies/events cannot publish; failed successor has no applied ACK. For a fresh document, retire admission and return
remount-required with requested inputs (not applied); admit only dispose, no successor in the old document. The P1 harness awaits
document close, mounts the fresh document, and reports applied inputs only on its matching ready.

`dispose(scope: "frame" | "document")` is admitted even during loading, command execution or replacement. Frame scope targets the
last announced generation (stale once a successor is announced); document scope targets exact document identity independent of
generation. Dispose supersedes in-flight work/cancels pending successor mounts and awaits teardown (req-cp1005). Frame ACK covers only
that generation's story/Frame cleanup; document ACK also covers beforeAll's async release and document cleanup. Only document ACK
permits clean navigation/removal. Repeated disposal of the same scope/identity joins/returns its result, never disposes a successor.
Keep the port until document ACK is sent; deadline/failure means failed slot, not successful cleanup or safe reuse.
- Verified-by: `test:tests/host-logic.test.ts::posts init to the exact publication origin and queues args until ready`
- Verified-by: `test:tests/host-logic.test.ts::a reload creates a new channel, closes the old port, and ignores it`
- Verified-by: `check:verify`

### MODIFIED req-5bc003 @ sha256:6f471c9d304a: Publication identity and routing

The addon supplies the manifest and document build identity for legacy publications. The Host uses that build's device geometry.
New-format Frame geometry comes from the shared Construct device catalogue, also used by the renderer and tests, not a separately
maintained Host table. The service reads bounded Storybook metadata and captures previews through headless Chrome, not as a relay for
interactive frames.

The reserved Host is `construct.columbus.stormbird.xyz`, with HTTPS origin `https://construct.columbus.stormbird.xyz`. By default, the
two former origins, `https://storybook-canvas.columbus.stormbird.xyz` and `https://storybook-review.columbus.stormbird.xyz`, are
legacyOrigins that redirect to the reserved Host, preserving the request path and query. The external routing contract permits framing
only the static preview's iframe.html by this Host. Routing activation requires explicit owner approval.
- Verified-by: `check:verify`

### MODIFIED req-5bc005 @ sha256:3dd7c7cb0648: Reproducible delivery

Use the pinned Nix shell and locked dependencies. The Linux package ships Host assets, compiled CLI/service, schema, skills and
Construct knowledge. Verify the local gate before committing; Hawk deployment builds run on Hawk, never OVH. Native desktop acceptance
is separate from the Linux gate.

- The package.json name and Nix pname are `construct`. Flake outputs `packages.x86_64-linux.construct` and
  `packages.x86_64-linux.default` designate the same package. Install Host assets, schema, skills and knowledge under `share/construct`;
  ship `skills/construct/SKILL.md`, name `construct`, and `skills/construct-author/SKILL.md`, name `construct-author`.
- The canonical binary is `construct`. Also ship a `storybook-canvas` compatibility wrapper (retained in P1) that prints one deprecation
  line to stderr and execs Construct with the original arguments.
- Keep `nixosModules.default`. The NixOS module uses `services.construct` with the same option set, with a renamed-option module from
  `services.storybook-canvas` to `services.construct`. The systemd unit is `construct.service`; StateDirectory and RuntimeDirectory are
  both `construct`.
- Before service start, copy prior state from `/var/lib/storybook-canvas` into an empty `/var/lib/construct` as in the previous
  migration. Preserve migration from `/var/lib/storybook-review` when there is no Canvas state to copy. Never overwrite nonempty
  destination state; retain the old directories for rollback.
- Verify the locked format packages, builds, lint/import graph, native and portable conformance, deterministic browser references and
  knowledge gate in `just verify`; keep Nix package builds reproducible/offline.
- Verified-by: `check:verify`

### MODIFIED req-5bc00b @ sha256:8b65f241c58e: Story-owned static declaration

Legacy business controls travel in `parameters.review.bar`, a static JSON array (atomic parameter replacement); false disables it and
absence selects compatibility controls. New-format CSF 4 uses the same schema in typed literal `parameters.construct.bar` (req-cp1001);
false explicitly disables, omitted inherits or remains absent. The first element is the single Bar root; types are Select, Segmented, Toggle, Stepper,
Action, ActionMenu and Divider.

The shared schema is authoritative: strict type-specific fields, unique element ids, one mount per node, no cycles, at most 64 elements,
depth 3 and 16 KiB per story. ActionMenu contains only Actions; bindings reference one args/settings key, actions reference runtime
actions. No serialized Layer/atom or arbitrary expressions/event handlers/json-render actions. Legacy service/Host validate, only a
reconstructed spec reaches json-render. P1 validates/indexes new-format declarations, and v2 exposes allowed names/targets and applied
args, Fixture, latency/data/failure alternatives and Script state. Generic settings/actions declarations remain metadata-only in P1;
their new-format dispatch, compatibility controls and Story Bar UI are P2 work, not a P1 promise.

Source: `shared/storyBar.ts`.
- Verified-by: `test:tests/story-bar.test.ts::accepts an array, absent and disabled`
- Verified-by: `test:tests/story-bar.test.ts::creates the complete flat json-render spec`
- Verified-by: `check:verify`

### MODIFIED req-5bc00c @ sha256:76237048076c: Generation-scoped applied state

Legacy inline/overflow controls share one controlled store per generation. Bridge reports update applied state without echo. Only user
writes produce patches, revalidated against live targets and option/range constraints. Require matching origin/build/story/generation
and runtime/story reports before enabling a control; missing targets stay disabled. Serialize settings updates until acknowledged;
discard pending changes and confirmations on generation change. Actions are not replayable.

For P1 v2, the two-endpoint harness keeps applied args, selected Fixture alternatives and Script state scoped to document and Frame
generation (req-5bc002). Only explicit valid commands against currently reported targets can change state; reports never echo.
Replacement carries only declared input selections, never pending/one-shot Script operations; discard retired-generation results.
Unsupported generic settings/actions never dispatch or receive a success ACK. New-format inline/overflow stores and generic control
dispatch are P2; retain the complete legacy behavior.

Source: `host/src/storyBarModel.ts`.
- Verified-by: `test:tests/story-bar.test.ts::reports do not echo, typed writes queue, and a new generation drops pending writes`
- Verified-by: `test:tests/story-bar.test.ts::stepper validates the live range and clamps to a valid step`
- Verified-by: `check:verify`

### MODIFIED req-5bc00d @ sha256:a21a3d84be9c: Build-specific extraction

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

Source: `service/bars.ts`, `cli/main.ts` (legacy).
- Verified-by: `test:tests/story-bar.test.ts::failed extraction is not cached and retries after backoff without crossing builds`
- Verified-by: `test:tests/story-bar.test.ts::preview bounds the per-story and total payload before CDP`
- Verified-by: `check:verify`

### MODIFIED req-5bc00f @ sha256:c743bd37b97d: Canvas and staged views

Canvas provides a pannable/zoomable overview of variant/device snapshots, with selected live frames on desktop. Focus stages the chosen
device below the controls; page mode fills desktop tabs in review mode and emulates mobile device geometry. Raw-story links open without
review mode. Keep navigation and appearance stable through republish; live and snapshot schemes match the Host unless overridden by the
app.

Phones and tablets support touch navigation, bounded live frame budgets and a compact phone dock. Use real input on touch hosts, rather
than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom. Legacy device emulation uses addon geometry
and applied keyboard overlap, not competing layout rules. Support orientation, safe areas and browser/PWA/native shell modes. The
legacy virtual keyboard follows editable focus or the reviewer's explicit mode; draw bridge-applied overlap, with native shell
geometry resizing the frame. P1 provides new-format catalogue geometry and keyboard calculations (req-cp1007), not new Host UI;
new-format focus, keyboard dispatch and applied-overlap behavior remain P2.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/keyboard.ts`, `host/src/capability.ts`.
- Verified-by: `check:verify`

### ADDED req-cp1001: Typed CSF 4 authoring (req-cx0001)

Use standard addon typed annotations and `preview.type`, real `meta.story()` and `.extend()`. Legal literal Scene with Bar:
`meta.story({ ...scene({ fixtureName: "seeded", fixtures: Seeded, atoms, parameters: { construct: { bar: false } } }), args, render, play })`.
`fixtures` type-required, `atoms` and `parameters` optional, native args/play contextual types intact. The Fixture/Scene helper combines
its typed parameters with required `parameters.construct.fixtureName` (literal name from the helper), optional literal Bar array or
false and loader closures. Other Storybook parameters may pass through; the Fixture name key is reserved to the helper.
Without a helper at a level use direct literal `parameters: { construct: { bar: ... } }`. With a helper, supply parameters inside
its literal argument; no separate `parameters` property or ambiguous spread at that level (lint/AST reject, not silent overwrite).
Preview -> meta -> story -> extend precedence merges the namespace: omitted bar inherits without writing undefined, false disables,
later array replaces false/array atomically. Fixture name follows helper precedence independently and survives Bar-only replacement;
no Layer/atom values in parameters.

One lifecycle hook/decorator owns/binds the Frame runtime in both consumers. Carry actual Layers, verified provenance and typed
standalone atom seeds in per-level symbol-keyed non-serialized loader closures, not arbitrary top-level annotations. Compose payloads
preview -> meta -> story -> extend -> Frame override. Scenes mount real Connectors/production components; both consumers use the same
Story exports, not mockups.
- Verified-by: `check:verify`

### ADDED req-cp1002: Fixture and Script values (req-cx0001, req-cx0003, req-cx0005)

A Fixture is an Effect Layer, closed when mounted; retain type-level requirements/errors. Compose by verified Layer merge/provideMerge
(req-cp1003), later visible service/atom values winning. Provide curated samples and Schema-derived entities seeded by Story id,
Fixture name and entity path, independent of merge/evaluation order, never a global random seed.

Each effective annotation contribution has a stable slot (level/occurrence) with a default and named Fixture Layers (incl. empty/huge).
Names resolve only in that Story's assembled catalogue, not a global registry; commands address slot and name, Canvas fixture-name
shorthand must resolve uniquely. Each named Fixture exports its latency alternatives and named `failures` map of Layers from
Schema-tagged errors. Select `setFixture` in that slot (reset preset to default), or `setLatency`/`injectFailure` from
the selected Fixture's declared alternatives in that slot. One active alternative per slot: each selection replaces the previous
Layer, never appends to it; clear/default restores base. Combined behavior requires its own declared replacement, not implicit mixing.
Apply the Frame's named override as a final slot selection, not an additional Layer. Validate the full selected graph before successor
acquisition; invalid/unknown/ambiguous selections leave the current state applied. A valid switch remounts after old teardown,
acquires only selected providers, reports actual selection on ready. Preserve annotation-order composition between slots.

A Script is typed reusable steps with stable selectors and bounded idle waits, composed into CSF 4 `play`. One per-Frame runner
tracks cursor/progress/errors; run executes remaining steps, step executes one, reset remounts at the start with current inputs
(req-cp1005). No parallel Script format.
- Verified-by: `check:verify`

### ADDED req-cp1003: Frame-scoped Effect runtime (req-cx0002, req-cx0003)

Each app defines one root AtomRuntime whose layer atom has no default; the app entry seeds Live, each Frame seeds its composed
Fixture Layer and standalone atoms in one Registry. Models never bind Layers or separate runtimes. One winning Context service per tag
is shared; evaluation Scopes are distinct from each other and the Frame-owned acquisition Scope (not ManagedRuntime).
Cancelling one evaluation neither cancels another nor releases Frame services early.

Verified Fixture constructors/combinators produce both the actual Layer and sealed, identity-bound Context-key provenance from the
same construction graph, not a caller assertion. Leaf constructors derive provider key and kind (pure value vs conservatively
resourceful Effect/scoped); composition helpers build Layer merge/provide/provideMerge from verified children and derive all provider
nodes, including hidden acquired dependencies, from those exact operands. Construction is inert; acquire only after verification
under Scope. No ambient registry/free-form manifest for an opaque Layer. Provider bodies cannot hide Layer builds/composition;
enforce the closed construction boundary by authoring API/lint.
Any raw/unverifiable Layer, missing/incomplete/forged/mismatched provenance (including raw Layer.provide hiding a dependency) fails
before any Layer acquisition. Verify the full selected graph; reject repeated keys if either provider is resourceful, even hidden
providers. `Layer.provideMerge(later, earlier)` does not eliminate earlier acquisitions: select the final provider first (req-cp1002).
Fixtures remain Layers; do not claim introspection of erased Layer types.

Dispose cancels/awaits both finite and persistent tracked evaluations, interrupts interruptible Layer construction, awaits Scope.close
and async finalizers. Preserve `R` at Effect/Model/Fixture boundaries; at erased render boundaries translate only Context's named
ServiceNotFoundError defect into tagged MissingService with stable service key. Unseeded frames fail; no default Live/fallback.
- Verified-by: `check:verify`

### ADDED req-cp1004: Deterministic render environment (req-cx0003, req-cx0005)

Canvas mode starts at fixed T0 with real timers; capture assigns a fresh document and installs its clock before adopter graph
evaluation, beforeAll and loaders in both consumers. Date, performance.now, timers, RAF and Effect Clock share one virtual source;
only the bounded internal idle driver advances it. Keep real task scheduler, microtasks and MessageChannel available.
Drive lifecycle promises (beforeAll, loaders, hooks/play, teardown/finalizers including beforeAll release) to settlement through that
driver, not await a virtual-timer promise before pumping it. Use phase-specific completion plus idle barriers where appropriate,
bounded virtual steps and an independent real-time deadline (unpatched monotonic clock/scheduler); nested idle waits share the driver.
Keep the clock installed through async cleanup. Deadline/nonsettlement gives typed failure with busy labels, no success ACK.

Track all one-shot Model/Service effects. Explicitly annotated persistent atom/fiber streams/subscriptions **do not block idle**
(including their pending atom nodes); finite child work remains tracked. Idle observes finite fibers/pending observed atoms, real task/commit quiescence,
fonts.ready, image decode (typed asset failure), settled animations; typed IdleTimeout names busy work. Dispose awaits both work kinds.
CSS transitions/animations jump to end in capture; supported opt-ins are explicitly named/finite. Untracked async or unsupported
animations are defects needing adapters, not generic introspection. Typed per-Frame locale/timezone, actual viewport/theme affect
render before loaders; reject unsupported settings. Freeze awaits idle, then holds virtual time after ACK until an explicit admitted
operation requiring advancement (including cleanup); no background pump. Canvas real timers are not claimed frozen.
Pin Hawk Nix Chromium, software raster/no LCD text/subpixel positioning, DPR, locale/timezone and bundled fonts. Immutable P1
references require zero differing pixels including antialiasing across fresh runs; noncanonical runs never update them.
- Verified-by: `check:verify`

### ADDED req-cp1005: React renderer lifecycle (req-cx0001, req-cx0005, req-cx0006, req-cx0008)

Core has no framework code. React 19 uses effect/reactivity Atom and @effect/atom-react. A document session owns beforeAll setup/release
once per document, independently of `mount(story, element, frame) -> { update(args), unmount() }`. One lifecycle hook and
RegistryContext.Provider decorator own/bind each Frame. Actual composeStory uses factory .input/.meta.input without duplicating preview
annotations. Compare native/portable preview/meta/story/extend, args/globals, loaders, beforeAll/beforeEach/afterEach, decorators,
play and teardown, including native story switch.

`unmount()` is awaited/idempotent for its generation's story/Frame teardown: stop admission, abort supported loader/Script/update work, interrupt
tracked evaluations/acquisition, await settlement, React unmount, remaining upstream cleanups (supported API or pinned/tested
empty-story load drain) and acquisition Scope closure, exactly once. No late completion can mount/publish. Noncancellable work must
settle under the deadline or fail the slot; never reuse a failed session. Frame teardown leaves beforeAll active; same-document
interactive remount retains document scope but gets fresh Frame generation/Registry/Scope. Awaited/idempotent `closeDocument()` disallows all new mounts,
cancels/awaits pending mounts and document setup, awaits Frame teardown then beforeAll's returned async release exactly once (also with
no active Frame), and environment cleanup. These are distinct protocol dispose scopes/ACKs; abrupt exit cannot guarantee finalizers.

Normal mounts run CSF 4 play, if present, once in both consumers. In explicit Script-controlled Construct mounts the typed play
builder captures actual play context but executes zero steps; upstream lifecycle (including afterEach) runs once as usual.
Run/step/reset use the same runner only in a ready controlled generation with a typed Script, no repeat loaders/hooks.
Reject manual commands in normal mode and controlled mounts for arbitrary non-Script play. Reset remounts at cursor zero
without auto-play. P1 `update(args)` merges validated args into current selected inputs (story/globals, Fixture/presets, atom seed,
environment and play mode retained), then resets via remount: new runtime/seeded state, cursor zero; normal mode plays once anew,
controlled mode stays at start. No claim of in-place update or retained transient state; any future in-place path needs supported
portable parity evidence. Reuse interactive document only for same graph with verified cleanup/reset; capture remount, graph change
or unresettable globals require document close ACK then fresh document. Expected domain errors are view states; render failures and
bounded Effect Cause reach v2.
- Verified-by: `check:verify`

### ADDED req-cp1006: Closed Canvas syntax and AST index (req-cx0001)

One `*.canvas.ts` module contains only named value imports (aliases allowed) from the core Canvas DSL and relative `*.stories` modules
plus one top-level `export default canvas({ title: String, sections: [Section, ...] })`. Section = `section(String, [Entry, ...])`;
Entry = `frame(String, StoryRef, { device: DeviceId, fixture?: String, theme?: Theme })` or `variants(StoryRef,
"./drafts/<brief>/*.variant.tsx")`. Strings (not templates), arrays and objects are literals; StoryRef is a named Story import, DeviceId
a catalogue key, Theme 'light' or 'dark' (omit to inherit). The glob's brief is a nonempty literal name
(letters/digits/underscore/hyphen). Bind helper calls to their named core imports, including aliases. No other statements,
default/namespace/side-effect imports, spreads, computed keys/properties, dynamic expressions/calls, unknown fields, duplicates or
malformed syntax. Require unique section titles and frame titles within each section. Return JSON references (original module
specifier/export name), sections, options, literal globs and 1-based source locations with repairable diagnostics. Use only AST parsing
of supplied source text; compiled indexer neither resolves nor opens/evaluates adopter story modules. Value DSL type-checks the same
documents for renderer consumption; only renderer evaluates them. Keep `*.canvas.layout.json` out of the semantic AST; no layout
writing, path resolution, glob expansion or Variant graph building in this indexer.
- Verified-by: `check:verify`

### ADDED req-cp1007: Shared device catalogue (req-cx0003, req-cx0008)

Port current device geometry and keyboard data to one framework-agnostic catalogue package: validated ids, viewport/orientation,
safe areas, browser/PWA/native shell dimensions and pure keyboard geometry/overlap calculations. New renderer, Host-facing
calculation helpers and test fixtures consume the same source, no competing presets. Actual new-format focus/keyboard dispatch,
applied overlap reports and UI integration are P2; P1 tests data/calculations, not a new keyboard wire path. Preserve legacy manifest
geometry adapter; do not edit/replace the external addon in P1.
- Verified-by: `check:verify`

### ADDED req-cp1008: Enforced authoring layers (req-cx0002, req-cx0006)

Domain (`*.domain.ts`) contains Schema/pure functions and no UI/upper layer; Service (`*.service.ts`) imports Domain; Model
(`*.model.ts`) imports Service tags and Domain, never Live or a UI framework. Connector (`*.connector.tsx`) imports Model, View and
Domain and is the thin atom-to-props bridge. View (`*.view.tsx`) has layer edges to View and Domain types only. It may keep ephemeral
open/focus/IME state (useState), refs (useRef), ids (useId) and observers, not domain state, data effects, API clients or
fetch/WebSocket/EventSource/localStorage. Live modules are entry-only, Fixtures story/canvas/test-only; Scenes require scene() and
Connector-only render. No production import of drafts; exclude drafts from production builds/default typecheck (per-Variant checking is
P2). Enforce this DAG/purity using Biome overrides and an import-graph checker covering resolved aliases, reexports, type imports and
relevant script blocks in .vue/.svelte files. Gate authoring examples and adopter-shaped fixtures, not a rewrite of the existing Host or
Matrix.
- Verified-by: `check:verify`

### ADDED req-cp1009: Knowledge and author skill (req-cx0007)

Ship knowledge/effect (official v4 Effect, Layer, Schema, Atom, bindings, migration), knowledge/csf4 (official CSF 4, addon, Vitest and
visual-test refs), knowledge/practice (layering, Connectors, Fixtures, Scripts, lint, examples). Gate every link; compile/render examples.
construct-author teaches this style alongside official Storybook skills. Install knowledge/skill alongside the existing review skill.
- Verified-by: `check:verify`

## Verification

Implement `just verify-format` within `just verify`; the pinned-shell gate must enforce these positive/negative cases and existing checks.

| Task | Evidence required at P1 closure |
|---|---|
| T1 | Compile-only native args/play positives and negatives, typed/required Fixtures/atom seeds and unclosed R; real extend precedence; independent Schema seed reorder; named choices scoped to Story/slot, unknown/ambiguous rejection, deterministic replacement/clear and typed latency/failure/data presets. Reject invalid Bar values. |
| T2 — provenance and lifetime | Two Registries, shared service within each, independent writes/remount; pure override wins. Assert distinct evaluation Scopes; cancel one, another completes with the same Frame service and zero early releases. Verify helper-built hidden dependency graph; raw Layer, raw provide/provideMerge hiding dependencies, absent/incomplete/forged/mismatched provenance and resourceful overlaps (incl. hidden dependencies) each reject with **zero acquisitions**. Real scoped Fixture/preset switch releases old once and acquires only final selected provider, never its unselected base/alternative. Unseeded/MissingService tag/key, expected domain errors. Dispose interrupts pending evaluation/build and awaits async finalizers. |
| T2 — deterministic work | Both consumers seed before graph/init/loaders; exact JS/Effect time, real task/microtasks/channel. Timer-using beforeAll/loaders/play, Frame and document async cleanup settle via bounded driver; stalled promise hits real deadline. Annotated persistent stream/atom present -> idle succeeds, finite work (incl. spawned work) blocks; dispose cancels and awaits both, busy timeout labels. Font/image incl. asset failure, animation default/opt-in, locale/viewport/theme isolation. |
| T3 — lifecycle and ACKs | Native Manager switch vs actual composeStory trace, DOM/args/globals/loaders/play/hook parity; same-document remount drains story/Frame once without beforeAll release. Final document close (also after Frame already unmounted) releases beforeAll once; frame vs document ACKs follow their respective async finalizers/release. Timer-using cleanup and uncooperative timeout -> no success ACK; concurrent iframe isolation. Fresh capture/reset uses document ACK then fresh ready; freeze ACK holds Date/performance/Effect time and queued virtual timers through real elapsed time until explicit advancement. |
| T3 — command races | Two endpoints: dispose during delayed loader, update before ready rejected, ACK after cancellation/settlement and no late mount/ready. During delayed Script, update is Busy and dispose cancels/awaits Script. Dispose interleaved with update remount cancels pending successor; retired results never apply. Same-doc generations distinct; stale frame dispose cannot close successor; document close works during replacement. Reject stale origin/generation, malformed protocol/targets/payloads and deferred generic settings/actions/keyboard commands; ACK only applied state, no replay. Keep v1 equality/regressions. |
| T3 — Script modes/update | Use one real CSF Script with observable step effects: normal native/portable play exactly once per mount; controlled mount zero steps, step/run only remaining, no double play/hooks. Reset and update preserve declared inputs/selected Fixture/seed/mode but reset state/cursor (controlled no auto-play; normal plays once anew). Reject manual non-Script/normal-mode runs. Verify scoped switch via v2 applied selection and only selected provider's acquisition. |
| T4 | Typed DSL, compiled index refs/locations; reject malformed/dynamic/spread/duplicate/unknown nodes, import sentinel untouched; compare Vite-evaluated Canvas. For real preview/meta/story/extend inputs with direct Bar and Scene/helper parameter form, compare AST effective Fixture name and Bar to **both** consumers: omitted/inherited/false/later arrays, name retained on Bar replacement; reject overwritten parameters/reserved name/dynamic metadata without execution. |
| T5 | Renderer/Host-facing pure geometry and keyboard calculations agree for catalogue ids/orientation/modes/safe areas, invalid ids diagnosed, no duplicate table. No v2 focus/applied-keyboard behavior claimed; legacy manifests, keyboard and selection regressions remain green. |
| T6 | Allowed authoring graph and ephemeral UI pass; forbidden direct/indirect upper imports, Model layer binding, hidden Layer builds/composition outside verified Fixture boundary, View domain state/data effects, API side effects, Scene bypass, production drafts and disguised imports fail. |
| T7 | Typecheck and render pure View, async Model/Connector and full Scene examples in both consumers. Check every knowledge link, broken link fails; built package includes both skills/knowledge, locked builds and offline Nix package succeed. Three fresh Vitest browser runs against immutable strict references in pinned Hawk Chromium, zero differing pixels, hashes unchanged (not P3 product Snapshot acceptance). |

Run `nix develop -c vasco spec check --require-specs` and `nix develop -c just verify` (including format gate) before each commit and
after default-branch integration at closure. Retain test traces, version/environment receipts and reference hashes.
- Verified-by: `check:verify`
