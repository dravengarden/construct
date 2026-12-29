---
description: Read before changing Construct's typed story annotations, Fixtures, Scripts, Frame runtime, Canvas format, renderer, or authoring rules.
---

# Construct format

### req-cp1001: Typed CSF-shaped authoring (req-cx0001)

Stories have the CSF 4 shape: `definePreview().type()`, `preview.meta()`, `meta.story()` and `.extend()` of `@construct/react/story`.
No Storybook package is a dependency of Construct or of an adopter, and nothing builds or runs one. Story ids and names follow the CSF rules. Legal literal Scene with Bar:
`meta.story({ ...scene({ fixtureName: "seeded", fixtures: Seeded, atoms, parameters: { construct: { bar: false } } }), args, render, play })`.
`fixtures` type-required, `atoms` and `parameters` optional, native args/play contextual types intact. The Fixture/Scene helper combines
its typed parameters with required `parameters.construct.fixtureName` (literal name from the helper), optional literal Bar array or
false and loader closures. Other parameters may pass through; the Fixture name key is reserved to the helper.
Without a helper at a level use direct literal `parameters: { construct: { bar: ... } }`. With a helper, supply parameters inside
its literal argument; no separate `parameters` property or ambiguous spread at that level (lint/AST reject, not silent overwrite).
Preview -> meta -> story -> extend precedence merges the namespace: omitted bar inherits without writing undefined, false disables,
later array replaces false/array atomically. Fixture name follows helper precedence independently and survives Bar-only replacement;
no Layer/atom values in parameters. The Story tag `renders-nothing` declares an intentionally empty Story.

One lifecycle hook/decorator owns/binds the Frame runtime in both consumers. Carry actual Layers, verified provenance and typed
standalone atom seeds in per-level symbol-keyed non-serialized loader closures, not arbitrary top-level annotations. Compose payloads
preview -> meta -> story -> extend -> Frame override. Scenes mount real Connectors or Frame components; a View may fill only a slot
of a Frame component. Both consumers use the same Story exports, not mockups.
- Verified-by: `check:verify`

### req-cp1002: Fixture and Script values (req-cx0001, req-cx0003, req-cx0005)

A Fixture is an Effect Layer, closed when mounted; retain type-level requirements/errors. Compose by verified Layer merge/provideMerge
(req-cp1003), later visible service/atom values winning. Two different Service tags with one key in the composed Fixtures are an
error before acquisition, never a replacement. A composition keeps the known Service and error types of its members.
Provide curated samples and Schema-derived entities seeded by Story id,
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

A Script is typed reusable steps with stable selectors and bounded idle waits, composed into `play`. One per-Frame runner
tracks cursor/progress/errors; run executes remaining steps, step executes one, reset remounts at the start with current inputs
(req-cp1005). No parallel Script format.
- Verified-by: `check:verify`

### req-cp1003: Frame-scoped Effect runtime (req-cx0002, req-cx0003)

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
Only value providers override across annotations; the overlap error names both Fixtures, their kinds and the remedy.
Any raw/unverifiable Layer, missing/incomplete/forged/mismatched provenance (including raw Layer.provide hiding a dependency) fails
before any Layer acquisition. Verify the full selected graph; reject repeated keys if either provider is resourceful, even hidden
providers. `Layer.provideMerge(later, earlier)` does not eliminate earlier acquisitions: select the final provider first (req-cp1002).
Fixtures remain Layers; do not claim introspection of erased Layer types.

`@construct/runtime` owns the production part of this contract: defineAppRuntime with seedLive, tracked, trackedStream, persistent,
the FrameWork tag and the tagged runtime failures; its `/react` subpath owns useConstructResult and useScrollSurface
with its context, which only a Frame provides; elsewhere the hook is inert. It depends only on Effect and, for
`/react`, the atom binding and React; no schema, Story-runtime, capture-environment or source-tooling dependency. `@construct/core` and
`@construct/react` re-export these exact bindings, so tags, error classes and persistent annotations have one identity per installation.

Dispose cancels/awaits both finite and persistent tracked evaluations, interrupts interruptible Layer construction, awaits Scope.close
and async finalizers. Preserve `R` at Effect/Model/Fixture boundaries; at erased render boundaries translate only Context's named
ServiceNotFoundError defect into tagged MissingService with stable service key, for tracked Effects and streams alike. The
Frame records each missing key with its reader, whether or not the UI shows it; render failures name it. Unseeded frames fail;
no default Live/fallback. seedLive requires every Service. The test-only `seedTest` in `@construct/core` takes a typed subset
without a foreign Service or open dependency, and other tracked reads fail with MissingService.
- Verified-by: `check:verify`

### req-cp1004: Deterministic render environment (req-cx0003, req-cx0005)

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
CSS transitions/animations jump to end in capture; supported opt-ins are explicitly named/finite. In Canvas mode idle waits for
finite animations, not for an endless unnamed CSS animation: it has no settled state, like persistent work. In both modes a named
opt-in without an end is a policy error; an endless script animation never becomes idle. Untracked async or unsupported animations
are defects needing adapters, not generic introspection. Typed per-Frame locale/timezone, actual viewport/theme affect
render before loaders; reject unsupported settings. Freeze awaits idle, then holds virtual time after ACK until an explicit admitted
operation requiring advancement (including cleanup); no background pump. Canvas real timers are not claimed frozen.
Pin Hawk Nix Chromium, software raster without partial redraws, no LCD text/subpixel positioning, DPR, locale/timezone and bundled fonts. Immutable P1
references require zero differing pixels including antialiasing across fresh runs; noncanonical runs never update them.
- Verified-by: `check:verify`

### req-cp1005: React renderer lifecycle (req-cx0001, req-cx0005, req-cx0006, req-cx0008)

Core has no framework code. React 19 uses effect/reactivity Atom and @effect/atom-react. A document session owns beforeAll setup/release
once per document, independently of `mount(story, element, frame) -> { update(args), unmount() }`. One lifecycle hook and
RegistryContext.Provider decorator own/bind each Frame. Core composes and runs a Story without framework code; the React adapter mounts it.
An interactive Frame and a page of a built site use this one runtime. Compare both with the recorded CSF reference for preview/meta/story/extend, args/globals, loaders, beforeAll/beforeEach/afterEach, decorators,
play and teardown. A run owns its cleanups and runs each once, in reverse, also after a failing one. The testing tools load only for a
Story with play. A Story renders with its native args, callbacks and elements included; the applied
state lists the args that are bounded JSON data, and an update cannot replace the others.

`unmount()` is awaited/idempotent for its generation's story/Frame teardown: stop admission, abort supported loader/Script/update work, interrupt
tracked evaluations/acquisition, await settlement, React unmount, the remaining cleanups of the run and acquisition Scope closure, exactly once. No late completion can mount/publish. Noncancellable work must
settle under the deadline or fail the slot; never reuse a failed session. Frame teardown leaves beforeAll active; same-document
interactive remount retains document scope but gets fresh Frame generation/Registry/Scope. Awaited/idempotent `closeDocument()` disallows all new mounts,
cancels/awaits pending mounts and document setup, awaits Frame teardown then beforeAll's returned async release exactly once (also with
no active Frame), and environment cleanup. These are distinct protocol dispose scopes/ACKs; abrupt exit cannot guarantee finalizers.

Normal mounts run play, if present, once in both consumers. In explicit Script-controlled Construct mounts the typed play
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

### req-cp1006: Closed Canvas syntax and AST index (req-cx0001)

One `*.canvas.ts` module contains only named value imports (aliases allowed) from the core Canvas DSL and relative `*.stories` modules
plus one top-level `export default canvas({ title: String, sections: [Section, ...] })`. Section = `section(String, [Entry, ...])`
or `section(String, [Entry, ...], { flow: [String, String, ...] })`. Entry = `frame(String, StoryRef, { device: DeviceId,
fixture?: String, theme?: Theme, orientation?: Orientation, shell?: Shell, textScale?: Number, reducedMotion?: Boolean })` or `variants(StoryRef, "./drafts/<brief>/*.variant.tsx")`. Strings (not templates), arrays and objects are literals; StoryRef is a named Story import, DeviceId
a catalogue key, Theme 'light' or 'dark' (omit to inherit), Orientation and Shell the catalogue's values (no landscape desktop),
textScale from 0.5 to 4. The check of built Stories (req-cp1010) applies these settings; the interactive Canvas applies only the
theme, and its reviewer chooses orientation and shell. The glob's brief is a nonempty literal name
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

### req-cp1007: Shared device catalogue (req-cx0003, req-cx0008)

Port current device geometry, hardware pixel ratio and keyboard data to one framework-agnostic catalogue package: validated ids,
viewport/orientation, safe areas, browser/PWA/native shell dimensions and pure keyboard geometry/overlap calculations. New renderer, Host-facing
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

### req-cp1008: Enforced authoring layers (req-cx0002, req-cx0006)

Domain (`*.domain.ts`) contains Schema/pure functions and no UI/upper layer; Service (`*.service.ts`) imports Domain; Model
(`*.model.ts`) imports Service tags and Domain, never Live or a UI framework. Connector (`*.connector.tsx`) imports Model, View,
Frame component and Domain and is the thin atom-to-props bridge. View (`*.view.tsx`) has layer edges to View and Domain types only.
It may keep ephemeral open/focus/IME state (useState), refs (useRef), ids (useId) and observers, not domain state, data effects, API clients or
fetch/WebSocket/EventSource/localStorage, and does not read React context in any form (`useContext`, `Consumer`, `contextType`).

A Frame component (`*.frame.tsx`; not a Canvas Frame) takes props and slots and returns markup and DOM behavior: focus, key order,
gestures, measurement, portals, and context between it and its descendants. It may use refs, DOM effects and React context. It
imports Views, other Frame components, Domain types and plain modules held to the same rules; no Model, Service, Live, Fixture,
Connector, atom, AppRuntime, state/data library, network or storage. Connectors, Frame components, composition roots, stories and
tests import it. A View does not: it stays a pure function of props, and Frame -> View would become a cycle; the Connector puts the
View in the Frame's slot. State the application needs belongs in a Model and reaches the Frame as props with callbacks. State hooks
in a Frame are therefore named after the DOM state they hold, promise reads and action hooks are rejected, and the diagnostic shows
an example of each side.

Live modules are entry-only, Fixtures story/canvas/test-only; Scenes require scene() and render only Connectors or Frame
components (req-cp1001). No production import of drafts; exclude drafts from production builds/default typecheck.
`construct check` checks each Variant separately against its selected Story and **full effective scoped graph** (req-cp2004).
Each replacement inherits the replaced original module's logical layer role, regardless of its physical draft path/suffix;
resolve and check all reachable private companions with their verified logical role (reject missing/ambiguous roles).
In Variant mode do not classify-and-skip draft edges/files: inspect effective imports (including aliases, reexports, types and
supported lazy edges) and syntax/provider boundaries for originals and replacements. Type-compatible View or Model replacement
that violates its role/DAG/purity fails even if TS assignability passes. Retain production exclusion and no cross-Variant imports.
Rules about runtime helpers match `@construct/runtime` and its `@construct/core` re-export alike; Views and Frame components import
neither, and only Connectors import the `/react` subpath. Annotation helpers come only from `@construct/core`.
There is no Model-Model, Fixture-Fixture or Connector-Connector edge. A Model reads another feature's Service, a Connector reads
several Models, stories and tests merge Fixtures, and a composition root or Scene render fills Connector slots. Diagnostics carry
this as a hint outside their identity.
A local import is judged by its resolved file, not its spelling. Leaving the root is a diagnostic, except `.construct/` files, which
have the Story role and are not followed. Exclusions are explicit paths, always reported, and invalid when they match nothing.
A Service key declared in more than one place under the root is a diagnostic naming both files, except between two test files, which
share no program. Keys are read statically; a computed key is not compared but always listed. In a scoped Variant graph a
replacement keeps the key it replaces, so this rule applies to the root check only.
Component files without a layer are counted, or held to a committed record with a reason per entry: unrecorded and stale
entries fail, and updates only remove.
Enforce this DAG/purity using Biome overrides and an import-graph checker covering resolved aliases, reexports, type imports and
relevant script blocks in .vue/.svelte files. Gate authoring examples and adopter-shaped fixtures, not a rewrite of the existing Host or
Matrix.
- Verified-by: `check:verify`

### req-cp1009: Knowledge and author skill (req-cx0007)

Ship knowledge/effect (official v4 Effect, Layer, Schema, Atom, bindings, migration), knowledge/csf4 (the CSF 4 shape and how its levels compose, testing-library and
visual-test refs), knowledge/practice (layering, Connectors, Fixtures, Scripts, lint, examples). Gate every link; compile/render examples.
construct-author teaches this style. Install knowledge/skill alongside the existing review skill.
- Verified-by: `check:verify`

### req-cp1010: External adopter packages (req-cx0001, req-cx0006)

One pack command produces runtime, core, react and device-catalogue tarballs and their SHA-256 list from the locked workspace. They
contain compiled ESM and declarations, valid under strict adopter compiler options and Node's own loader, never raw TypeScript
sources or `workspace:` ranges. Repeated runs with the pinned toolchain yield identical bytes; packing publishes nothing. Packages
whose identity crosses adopter code (Effect, the atom binding, React) are peers, and so is Vite, which builds the site. Construct packages are exact-version
optional peers of each other, so tarballs installed by URL resolve to one copy without a registry lookup.

Core ships the `construct-authoring` bin: the req-cp1008 checker for a given root and tsconfig, without the service, renderer or
network. An optional committed JSON baseline is a ratchet. Identity is file plus message with an occurrence count, independent of
position. New diagnostics fail; fixed ones fail until the file shrinks. The explicit update only shrinks it unless growth is also
explicitly allowed, and a refused update leaves the file unchanged. Usage and input errors are distinct from diagnostics.

React ships the `construct-build` bin: Vite alone builds the Stories of given directories to a static site with `iframe.html?id=<story>`,
an `index.html` list, given directories of static files, and `construct.json`. That manifest has the Stories with their source files,
the devices that Canvas documents declare for them, and a build id derived from every served byte, so readers never run the site to know
its content. A page publishes the phase, end and problems of its Story in one global. The build reads no application Vite configuration. A preview
without `reactLifecycle()` runs its Stories on the real clock, without Fixtures, idle or error boundary.

Core also ships the `construct-stories` bin. Given such a site and a Chromium executable it renders every Story in its own
browser context and fails on render, play, uncaught and console errors, failed reports, a missing Service (named with Story and
reader), and an undeclared empty or wrongly declared Story. It applies the Canvas idle rule to
animations: an endless CSS animation is accepted and listed. Given Canvas documents, it renders a Story once for every distinct
device and settings its Frames declare (web view, screen, pixel ratio, touch, pointer and hover from the catalogue; upright in a
browser unless declared) instead of the default 1280x800 window, and the Story must pass in each. Settings are orientation, shell,
theme and reduced motion (media features) and text scale (default font size); a declared default equals an omitted one. A Frame
that declares orientation or shell has the catalogue's safe area in `env(safe-area-inset-*)`, same-origin child pages included, and in
the variables of an interactive Frame; one that declares neither keeps zero insets. A Frame that cannot be matched to the build is an input error. A Story may
show nothing on one device if it shows something on another; that is listed. Each result names its device and settings.
On request it writes one PNG per judged rendering, named by Story, device and settings, into one given directory and nowhere else,
whatever a Story id or an existing link says. Moving content is held still first, after the judgement; equal inputs give equal bytes, and a
picture that does not settle is reported. It compares nothing. It speaks the DevTools protocol over inherited pipes with no further
dependency. Protocol calls, Stories and the run have deadlines; unreached Stories fail. An option sets the real-time deadline of idle
(req-cp1004) for the Story and the pages in it, below the Story's own; the default and virtual time stay. A report of an idle timeout names it. It terminates the browser's process group
and deletes only the one temporary directory it created, never a path derived from its contents.

Gate a consumer outside the workspace that installs the served tarballs with a frozen lockfile, typechecks, builds a production
bundle and a site, and runs every bin. That bundle contains no testing-library, zod, fake-timer, TypeScript or non-runtime Construct module and stays
below 95 KiB gzip with React external.
- Verified-by: `check:verify`
