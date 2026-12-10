# Construct P1: typed format and deterministic frame runtime

## Context and scope

Child of approved chg-r4vyjb (`b30686f`, `sha256:330b584233d69ec57051981a8a0dd4810b463c30a5c61654ed7701d53e323814`).
Only its P1 Migration row and S1 obligations (chg-t5w5eb, [results](../../../spike/s1/RESULTS.md)); resolved decisions remain fixed.
Deliver format, adapter and harness only. Pin Effect 4.2 (4.2.1), React 19, CSF 4 and Vite/Storybook/test deps; gate upgrades on conformance.

## Decisions and phase boundaries

- Framework-agnostic core, React first, real Storybook compatibility, one iframe per live Frame; no adopter code in Host or service.
- Select **reject-before-acquisition** for overlapping resourceful providers and **explicit remount/reset** for arg updates until a
  supported in-place portable path passes parity. These are the S1 guardrails, not new renderer designs.
- Keep legacy JSONC reviews, v1 bridge, addon geometry, Story Bar and UI through P4. No external repository edits, deploy or activation.
- P2: per-worktree `construct dev`, registration/socket/routing and service consumers, Host Canvas documents, safe CLI path resolution
  and committed layout sidecar writes, generated literal Variant globs, scoped module graphs/cache keys/HMR invalidation, local Variant
  failure/status tiles, synchronized comparison, promotion, Fixture switcher, flows, Script playback UI, `construct-design`.
  Real-Host admission retains thumbnails, defers heavy swaps off gestures and verifies disposal/reset; 6/3/2 remain provisional until
  target desktop/tablet/phone (physical iOS/WKWebView) latency, pan and memory evidence. S1 confirmed 6/9; 7/8 remain untested until P2.
- P3: product Snapshot runner/CLI, canonical CI/browser acceptance, interaction test workflows, visual diff, chromeless capture
  URL/control API and `construct-test`. P1 only proves the format/runtime and small browser conformance references; no video output. P4:
  Matrix adoption, legacy retirement and `construct-adopt`. Other framework adapters (Vue 3, Svelte 5, SolidJS) are later.

## Task breakdown

| Task | Implementation boundary (planned) | Requirement coverage |
|---|---|---|
| T1 | `packages/construct-core`: author exports, typed CSF 4 annotations, Fixture composition/names/failure presets, Script step runner, shared Bar schema. | req-cp1001, req-cp1002, req-5bc00b |
| T2 | Core Frame Registry/Scope, provider provenance, typed errors, tracked work/idle, clock, seeded data, animation and environment. | req-cp1003, req-cp1004 |
| T3 | `packages/construct-react`: real Vite and native Storybook portable-lifecycle harness, mount/update/dispose; versioned bridge 2 and two-endpoint iframe conformance. | req-cp1005, req-5bc002, req-5bc00c |
| T4 | Core Canvas DSL and AST indexer; compiled offline index harness and static Bar declaration reader, no story resolution/evaluation. | req-cp1006, req-5bc001, req-5bc00d |
| T5 | `packages/device-catalogue`: shared geometry/keyboard APIs, renderer and Host-facing calculation tests, legacy manifest adapter unchanged. | req-cp1007, req-5bc003, req-5bc00f |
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
renderer/Storybook origin. Ignore stale ports, validate messages against the source's shared protocol and wait for compatible ready
before sending state patches. Settings and args can be replayed; one-shot actions must not be replayed. Display applied values, not
guesses. An unbridged publication remains viewable in plain mode with a republish hint.

New-format frames use `BRIDGE_PROTOCOL = 2`: `updateArgs`, `setFixture`, `setLatency`, `injectFailure`, `runScript`, `stepScript`,
`resetScript`, `awaitIdle`, `freeze`, structured render and Effect Cause error events, and `dispose`. Shared closed, bounded JSON
schemas validate both directions, including request correlation, origin/source, document identity and generation; reject unknown
commands, malformed/oversized values and stale responses. Serialize structured causes as bounded data, not live Layer/service/atom
objects. Dispose is idempotent and acknowledges only after awaited teardown; a failed or timed-out dispose fails the slot, never reports
successful cleanup. Use an explicit versioned v2 module; keep `shared/protocol.ts` v1 byte-identical to the addon and do not send v2
commands to a v1 frame.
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

Business controls travel with published Storybook artifacts as `parameters.review.bar`, a static JSON array (atomic parameter
replacement). New-format CSF 4 Stories declare the same schema in typed `parameters.construct.bar` (static literal annotation, atomic
replacement); false disables it and absence selects compatibility controls in both formats. The first element is the single Bar root;
supported types are Select, Segmented, Toggle, Stepper, Action, ActionMenu and Divider.

The shared schema is authoritative: strict type-specific fields, unique element ids, one mount per node, no cycles, at most 64 elements,
depth 3 and 16 KiB per story. ActionMenu contains only Actions. Bindings reference one args or settings key, actions reference runtime
actions. New-format runtime descriptors also expose typed Fixture names, latency and empty/huge data presets and named failures, with
applied values and allowed targets; no serialized Layer/atom or arbitrary expressions/event handlers/json-render actions are accepted.
Service and Host validate; only a reconstructed spec reaches json-render. The new descriptors/commands do not change the legacy UI.

Source: `shared/storyBar.ts`.
- Verified-by: `test:tests/story-bar.test.ts::accepts an array, absent and disabled`
- Verified-by: `test:tests/story-bar.test.ts::creates the complete flat json-render spec`
- Verified-by: `check:verify`

### MODIFIED req-5bc00c @ sha256:76237048076c: Generation-scoped applied state

One controlled store per generation serves inline and overflow controls. Bridge reports update applied state without echo. Only user
writes produce patches, revalidated against live targets and option/range constraints. Wait for matching origin, build (legacy) or
renderer document identity, story, generation and runtime/story reports before enabling a control; missing targets stay disabled.
Serialize settings updates until acknowledged; discard pending changes and confirmations on generation change. Actions are not
replayable. Protocol 2 applies these rules to Fixture/latency/failure selection and Script state; do not replay Script actions across
replacement.

Source: `host/src/storyBarModel.ts`.
- Verified-by: `test:tests/story-bar.test.ts::reports do not echo, typed writes queue, and a new generation drops pending writes`
- Verified-by: `test:tests/story-bar.test.ts::stepper validates the live range and clamps to a valid step`
- Verified-by: `check:verify`

### MODIFIED req-5bc00d @ sha256:a21a3d84be9c: Build-specific extraction

For legacy publications, extract declarations separately from snapshot scheduling, with bounded headless evaluation. Verify document
build identity, limit payloads in the page to 16 KiB/story and 512 KiB/build and cache validated results by build. Transient errors or
mismatched builds retry, rather than poisoning the cache. The Host fetches the immutable build/story-specific bar; registry updates
notify interested Hosts. The CLI check distinguishes unavailable extraction from validity; bar-catalog prints authoring rules.

For new-format CSF 4 input, read supplied source ASTs: literal `definePreview({...})`, `preview.meta({...})`, `meta.story({...})`
and `Story.extend({...})` inputs, direct `parameters.construct.bar` (literal JSON or false), and known Fixture/Scene spreads that
cannot change Bar. Reject computed keys, dynamic values and ambiguous spreads with locations. Apply annotation precedence/atomic
replacement, same schema/bounds and false/absence. No adopter execution/headless evaluation; expose reader/JSON results.
Legacy extraction/cache and routing remain unchanged.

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
than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom. Device emulation uses addon geometry for
legacy publications and the shared Construct catalogue for new-format Frames, with applied keyboard overlap rather than competing layout
rules. Support orientation, safe areas and browser/PWA/native shell modes. The virtual keyboard follows editable focus or the reviewer's
explicit mode; draw the applied overlap returned by the bridge, with native shell geometry resizing the frame.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/keyboard.ts`, `host/src/capability.ts`.
- Verified-by: `check:verify`

### ADDED req-cp1001: Typed CSF 4 authoring (req-cx0001)

Use standard addon typed annotations and `preview.type`, real `meta.story()` and `.extend()`. A Scene is a literal `meta.story({
...scene({ fixtureName, fixtures, atoms }), args, render, play })`; `fixtures` is type-required, `atoms` optional, native args/play
contextual types intact. One Frame preview lifecycle hook and decorator own/bind the runtime in both consumers. Carry Layer and typed
standalone atom seeds only in per-level symbol-keyed non-serialized loader closures; parameters contain serializable Fixture names,
never the values or arbitrary new top-level annotations. Compose loaded payloads preview -> meta -> story -> extend -> Frame override.
Use the parent's vocabulary; Scenes mount real Connectors and production components, not alternate mockups; both consumers use the same
Story exports.
- Verified-by: `check:verify`

### ADDED req-cp1002: Fixture and Script values (req-cx0001, req-cx0003, req-cx0005)

A Fixture is an Effect Layer, closed when mounted; retain type-level service requirements and typed errors. Compose via Layer
merge/provideMerge, with later visible service/atom values winning. Provide curated samples and Schema-derived entity generation; seed
each entity from Story id, Fixture name and entity path, independent of evaluation/merge order, never a global random seed. Export typed
latency, empty/huge data presets and named `failures` map of Layers from Schema-tagged error classes; only declared names can be
injected. A Script is typed reusable interaction steps using stable selectors and bounded idle waits, composed into CSF 4 `play`. One
per-Frame runner supports run/step/reset with explicit progress and failures; reset returns to initial state for the current selected
inputs via verified reset or remount. No second story format.
- Verified-by: `check:verify`

### ADDED req-cp1003: Frame-scoped Effect runtime (req-cx0002, req-cx0003)

Each app defines one root AtomRuntime whose layer atom has no default; the app entry seeds Live, and each Frame seeds its composed
Fixture Layer and standalone atoms in one Registry. Models never bind Layers or separate runtimes. One winning Context service per tag
is shared; evaluation scopes are distinct from the Frame-owned acquisition Scope (not ManagedRuntime). `Layer.provideMerge(later,
earlier)` does not eliminate earlier acquisitions. Authoring helpers retain and compose complete typed Context-key provenance (including
resource-owning dependencies of composite Layers) in loader metadata; reject before acquisition any repeated key for which either
provider is resourceful. Compose/select the final provider instead; opaque or unclassified compositions without a declared, accountable
manifest fail as invalid Fixtures, not silently pure. Resourcefulness is not introspectable from Layer's erased types. Layers remain
Layers. Dispose cancels/awaits tracked evaluations, interrupts interruptible Layer construction, and awaits Scope.close and async
finalizers. Preserve `R` at Effect/Model/Fixture boundaries; at erased render boundaries translate only Context's named
ServiceNotFoundError defect into tagged MissingService with the stable service key. Unseeded frames fail; no default Live/fallback.
- Verified-by: `check:verify`

### ADDED req-cp1004: Deterministic render environment (req-cx0003, req-cx0005)

Canvas mode starts at fixed T0 with real timers; capture assigns a fresh document and installs its clock before adopter graph
evaluation/mount and time-dependent loaders in both consumers. Date, performance.now, timers, RAF and Effect Clock share one virtual
source advanced only by bounded awaitIdle; real task scheduler, microtasks and MessageChannel stay real. Explicit Model/Service boundary
tracks all one-shot effects; persistent streams/subscriptions require atom/fiber annotation. Idle observes tracked fibers, pending
observed atoms, real task/commit quiescence, fonts.ready, decoded images (typed asset error on failure) and settled animations; typed
IdleTimeout names busy work. CSS transitions/animations jump to end by default in capture; opt-ins must be explicitly named, finite and
supported by the bounded driver. Untracked async or unsupported animation is a defect needing an adapter, not generic introspection.
Typed per-Frame locale/timezone, actual viewport and theme controls affect the render environment before loaders; reject unsupported
settings. The capture freeze command awaits idle and holds virtual time until an explicit subsequent operation; do not claim frozen real
timers in Canvas mode. Pin canonical Hawk Nix Chromium, software raster/no LCD text/subpixel positioning, DPR, locale/timezone and
bundled web fonts. P1's conformance references are immutable, with zero changed pixels including antialiasing across fresh runs;
noncanonical runs never update them.
- Verified-by: `check:verify`

### ADDED req-cp1005: React renderer lifecycle (req-cx0001, req-cx0005, req-cx0006, req-cx0008)

Core contains no framework code. React 19 uses effect/reactivity Atom and @effect/atom-react. `mount(story, element, frame)` returns
`{ update(args), unmount() }`; one lifecycle hook and RegistryContext.Provider decorator. Use actual composeStory, factory
.input/.meta.input and installed preview annotations only once. Compare native Storybook and portable
preview/meta/story/extend annotations, args/globals, loaders, beforeAll/beforeEach/afterEach, decorators, play and teardown, including
native story switch. Call/release beforeAll per document. Await upstream cleanups (supported disposal API or pinned, conformance-tested
empty-story load drain), then Frame Scope closure. Update(args) is an explicit remount/reset unless supported in-place parity is
demonstrated. Live Construct Frames mount in their own adopter-renderer iframe; fresh capture realm, reuse only same graph with verified
reset. A dispose acknowledgement waits for all teardown; abrupt document exit does not guarantee finalizers. Expected domain errors are
view states; render failures and bounded structured Effect Cause reach protocol 2.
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

Port current device geometry and keyboard data to one framework-agnostic catalogue package: validated device ids, viewport geometry,
orientation, safe areas, browser/PWA/native shell dimensions and virtual keyboard data/calculations. New renderer, Host-facing geometry
and browser fixtures consume that same source; measure applied keyboard overlap rather than maintain competing presets. Preserve the
legacy manifest geometry adapter for published stories; do not edit or replace the external addon in P1.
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
| T1 | Compile-only native args/play positives and negatives, required/typed Fixtures/atom seeds and unclosed R; real extend precedence; independent Schema seed reorder; named injection/latency/presets, Script run/step/reset same play path; reject unsupported Bar values and preserve absent/false. |
| T2 | Two Registries with shared service within each, independent writes and new remount; pure override wins, resourceful conflict before any acquire; unseeded/MissingService tag/key, expected domain errors; pending request/stream/interruptible acquisition cancelled, async finalizer awaited. Verify loader clock ordering in both consumers, exact JS/Effect time, real microtasks/channel, pending atoms and persistent annotations, busy timeout, font/image (including failure), default/opt-in animation, locale/viewport/theme isolation. |
| T3 | Native Storybook Manager story switch versus actual composeStory trace, DOM/args/globals/loader/play parity, cleanup and beforeAll release exactly once; supported update parity or explicit reset tested. Concurrent iframe state isolation and dispose ack after finalizers; reject stale origin/generation, invalid protocol/target/payload, verify applied state/no replay and failed disposal. Keep v1 addon equality/regressions. |
| T4 | Typed DSL accepts the grammar; compiled index reports references/locations and rejects malformed, dynamic, spread/duplicate/unknown nodes with locations; import sentinel would write/throw if evaluated and remains untouched. Compare index to Vite-evaluated valid Canvas. Static Bar AST tests cover atomic precedence, literal/false/absent and dynamic rejection without evaluation. |
| T5 | Renderer and Host-facing geometry agree for catalogue ids/orientation/modes/safe areas/keyboard; invalid ids diagnosed, no duplicate preset table; legacy manifests and device selection remain green. |
| T6 | Allowed authoring graph and ephemeral UI pass; forbidden direct/indirect upper imports, Model layer binding, View domain state/data effects, API side effects, Scene bypass, production drafts and disguised imports fail. |
| T7 | Typecheck and render pure View, async Model/Connector and full Scene examples in both consumers. Check every knowledge link, broken link fails; built package includes both skills/knowledge, locked builds and offline Nix package succeed. Three fresh Vitest browser runs against immutable strict references in pinned Hawk Chromium, zero differing pixels, hashes unchanged (not P3 product Snapshot acceptance). |

Run `nix develop -c vasco spec check --require-specs` and `nix develop -c just verify` (including format gate) before each commit and
after default-branch integration at closure. Retain test traces, version/environment receipts and reference hashes.
- Verified-by: `check:verify`
