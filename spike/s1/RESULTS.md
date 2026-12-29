# S1 findings: Construct feasibility, not a production rollout

Parent proposal `chg-r4vyjb` at `42d3625`. S1 package
`chg-t5w5eb`, approved by the owner (doc-pwc51dnx,
`sha256:e75607589c74be26e3f96cd239f2e8bc6e6684dec8b2db4ce64ce28f46f9a319`);
approval checkpoint `ab8fc6d`. The approved spec is in Git history; these
findings are also recorded in its change package before closure. The parent
proposal has not been edited.

## Summary

| Criterion | Verdict | Narrow conclusion |
|---|---|---|
| (a) AppRuntime / Scope | **go-with-changes** | Registry-scoped Layer context and shared service state work; literal ManagedRuntime/shared evaluation Scope and async dispose guarantees do not. |
| (b) CSF4 / portable lifecycle | **go-with-changes** | Native/portable parity on real CSF4 stories, but use literal annotation spread and loader closures; portable disposal needs an explicit contract. |
| (c) Iframe pool / live budget | **go-with-changes** | Steady pan holds at 2/3/6; heavy six-way replacement exceeds the threshold. Staggering helps but does not make it free; physical devices remain unmeasured. |
| (d) React 19 / clock / Snapshots | **go-with-changes** | React/Effect/JS clock and strict repeat screenshots work with fixed raster flags, fresh capture documents, and an explicitly observed idle barrier. |
| (e) AST Canvas index | **go** | The literal subset can be indexed into JSON by a compiled tool without resolving/evaluating stories. |
| (f) Variant overrides | **go** | The nested View changes in an unchanged Connector/Scene, isolated per graph and iframe; no global resolver alias. |

No architectural no-go requiring a different renderer, framework, Storybook
format, vocabulary, or reopening resolved decisions 1–5. There are actual
API gaps in (a) and (b); these are not papered over by type casts at author
sites. Proceed to P1 only with the explicit parent amendments below.

## Environment and reproduction

The spike itself is in the Git history, up to commit `3bdae62`; run `spike/s1/scripts/verify.sh` there.
The experiment uses the actual published versions resolved on 2026-12-10:
Effect and @effect/atom-react **4.2.1**, React/ReactDOM **19.3.1**,
Storybook and @storybook/react-vite **11.0.4** (CSF4 factories),
Vite **8.4.2**, Vitest and browser-playwright **5.1.2**,
Playwright **1.65.2**, TypeScript **5.9.3**. The cached npm proxy could not
resolve two exact newly published versions; the standalone lockfile was
generated against the public npm registry and installed frozen afterward.
The browser is the root flake's locked Nix Chromium **158.0.8127.88**.
No upstream shim or compatibility fallback to Effect 3 / CSF3.

## (a) Runtime — go-with-changes

**Evidence:** `src/matrix/app-runtime.ts`, `src/construct/frame.ts`,
`src/construct/work.ts`, `tests/runtime.node.case.ts`,
`tests/typing.case.tsx`, `tests/frame.browser.case.ts`.

- A single `Atom.runtime(get => get(frameLayerAtom) ?? unseeded)`
  per app module is kept alive for each Registry. No Live/default
  provider is installed; an unseeded Registry fails with a tagged
  `UnseededFrame` result. The same Layer value seeded into two Registries
  acquires twice (once each). Independent commit and search Models and a
  persistent counter stream see one shared instance in a Registry: A
  observed two requests, B observed one, independent initial atom values
  and writes, distinct service object identities. Remount acquires a
  fresh service and all three acquisitions are released.
- The exact Effect 4.2.1 API builds a `Context` with a registry-scoped
  memo map, **not a ManagedRuntime**. Its `Effect.scope` values for two
  evaluations are different. The common service acquisition lifetime is
  not an identical Scope object for every evaluation. Native
  `Registry.dispose()` returns synchronously before a 30ms test finalizer
  completes; upstream runtime construction itself is not interrupted by
  that cancellation. Native `RegistryProvider` allocates its own Registry
  and delays disposal 500ms after unmount. These are observed API behavior
  and public type/source contracts, not assumptions about Effect 3.
- The spike owns an explicit closeable Frame Scope; a child build fiber
  allocates the composed Layer in it. The Registry is supplied through
  `RegistryContext.Provider` (the official atom-react binding). Dispose
  interrupts evaluations, waits for tracked work to drain, closes the
  acquisition Scope and awaits its finalizers. Tests cover a pending
  5s request interrupted, an async 25ms atom finalizer, a scope-owned
  persistent fiber, and an interruptible layer build that never becomes
  ready. Real React portable unmount releases the fixture and leaves zero
  wrappers/pending work. The native Storybook switch also runs that
  decorator's cleanup. The adapter must receive/await disposal before
  discarding the document; abrupt browser exit cannot promise finalizers.
- Native unprovided `Context.Service` produces a **defect** with
  `Context.isServiceNotFoundError` and a stable `key` in Effect >=4.2.
  The checked Effect boundary translates only this defect into Schema
  `MissingService{service}` while preserving the program's type-level
  `R`. The render boundary exposes that tag/key; expected domain errors
  are ordinary view states. Compile-only tests reject missing `R`, a
  service outside AppRuntime, a dependent unclosed fixture, and an
  incorrectly typed atom seed.
- `Layer.provideMerge(later, earlier)` gives later-visible-service
  precedence, but still builds *both* scoped providers for an overlapping
  service: the test acquires two, sees the override, and releases both.
  It cannot promise one physical allocation if overlapping resourceful
  layers are composed unchanged.

**Exact parent edits** (State and effects / Runtime binding; req-cx0003):

> An app defines one root AtomRuntime (a registry-scoped Context-building
> atom, not a ManagedRuntime). Each Frame seeds its layer atom and standalone
> atom values into one Registry. All Models see one winning service instance
> per tag in the resulting Context; effects/streams have their own evaluation
> lifetimes. The Frame explicitly owns the acquisition Scope, binds its
> Registry through the framework's context provider, cancels/awaits tracked
> evaluations and interrupts any interruptible layer construction, then
> awaits Scope.close on disposal. The Host/pool must await an explicit
> dispose acknowledgement before reassignment/removal. R remains checked
> at Model/Layer boundaries; where rendering erases R, convert the named
> ServiceNotFoundError defect into a tagged MissingService render failure.
> No default Live layer or silent fallback.

In CSF4 Fixture composition, qualify "later levels winning" as **visible
service Context precedence, not elimination of earlier acquisitions**.
For scoped/resourceful replacements prefer selecting/composing the final
provider before acquisition; P1 must reject or explicitly account for
overlapping resourceful providers. Pin the tested Effect 4 minor and gate
upgrades on these disposal and service-error tests. No separate runtime per
Model.

## (b) CSF4 — go-with-changes

**Evidence:** actual `.storybook/preview.tsx`, `src/stories/review.stories.tsx`,
`src/construct/annotations.ts`, `lifecycle.tsx`, `src/frame-session.ts`,
`tests/typing.case.tsx`, `scripts/compare-storybook.ts`,
`evidence/lifecycle.json`. The script builds native Storybook, opens its
real Manager preview and switches stories, then compares the same exports
through the Vite composeStory adapter.

The native and portable `PlayedPatch` traces match: preview beforeAll;
preview/meta/story/extend loaders; beforeEach in that order; decorator
order preview/meta/extend/story; typed play reads merged args, globals and
all loader values; afterEach extend/story/meta/preview. The actual light
patch and dark overview states, final DOM decorator order, marker and
request count agree. Switching to Overview runs the four cleanups in
reverse before new loaders. One runtime wrapper in both; native
`.extend()` is real, not a made-up story factory. A Frame override wins
over extend at runtime, and standalone atom seeds travel separately.
Native Storybook's static index recognizes the named story exports.

The literal `meta.story(scene({...}))` free generic wrapper failed the
native MetaTypes overload; making its renderer generic still loses
`args` in the inner callback (unknown). Both failed assumptions are
compile-only tests. The supported fallback spreads typed annotations into
a **literal** `meta.story({...})`; the native contextual type checks both
positive and negative arg and play cases, without explicit props type
arguments at author sites.

Storybook 11's addon typing adds args, globals, tags and parameters;
a new arbitrary top-level construct property is not a normalized
StoryContext annotation. RawAnnotation deliberately supplies a Layer only
in the raw custom property and fails visibly with MissingService. The
working representation is a typed `scene({fixtureName, fixtures, atoms})`
annotation helper using a symbol-keyed loader closure returning the
non-serialized Layer and seed. Storybook's own loaded merge and extend
loader concatenation preserve level order. Parameters contain only the
serializable fixture name; no Layer or atom objects are serialized.

Portable `composeStory` is used on the factory's `.input` and
`.meta.input`. `definePreview` already installs preview.composed as
globalProjectAnnotations; supplying it again would duplicate hooks.
`run()` handles loaders/hooks/render/play/afterEach, but has no
beforeAll execution or explicit teardown/update handle. Its cleanup list
is document/module-scoped, drained on the next run/load. The spike calls
the composed beforeAll once per realm and an empty core portable story's
`load()` to drain previous teardown callbacks (no new hooks/mount); it
awaits Frame cleanup and invokes beforeAll's release on document shutdown.
The native-beforeAll reconfiguration trace verifies the actual native
teardown at that boundary. An arbitrary live args update is not proven:
composed run arguments works but rerunning resets the runtime. Native
control-channel update parity is a P1 gate, not a claim here. Native Storybook
interactive mode currently starts its Frame clock in beforeEach, after its
loaders; the portable capture clock is installed before graph import. P1
must seed the deterministic environment before time-dependent loaders too.

**Exact parent edits** (CSF4 integration, Scene authoring, Vocabulary Scene,
req-cx0001/cx0005):

> A Scene is a literal CSF4 `meta.story({ ...scene({ fixtureName, fixtures,
> atoms }), args, render, play })` object, with fixtures type-required by
> the helper. Lint requires that helper for Scenes and Connector-only mounts.
> The Construct addon uses standard typed CSF4 annotations and per-level
> non-serialized loader closures (symbol-keyed loaded data), not an
> arbitrary new CSF4 top-level field or a Layer in parameters. Compose the
> loader payloads in preview/meta/story/extend/Frame order. Use the actual
> portable lifecycle and unwrap factory annotations correctly; one preview
> lifecycle hook owns the registry/runtime and its single decorator binds
> them into React. Call and release beforeAll per
> document, and expose an awaited teardown that runs upstream cleanups.
> Pin and conformance-test any temporary portable cleanup adapter (S1's
> empty-story load drain) or require a supported upstream disposal API.
> Do not claim in-place update(args) parity until tested against a
> supported portable update path; remount/reset is an explicit fallback.

The literal Scene retains Storybook's story shape, index, play, and
authoring ecosystem. This is the fallback already anticipated by the
proposal, not a new story format.

## (c) Pool — go-with-changes

**Evidence:** `src/construct/pool.ts`, `scripts/measure.ts`,
`evidence/pool-measurements-first.json`, `pool-measurements-concurrent.json`,
`pool-measurements-pre-integration.json`, `pool-measurements.json`.
Actual Hawk CPU, Chromium build, viewport, flags, raw samples and
per-slot acquire/release counts are in those receipts. The full-screen
80-row copied commit reader is real MUI/React/Effect/portable story markup;
the benchmark uses real same-origin iframes, not simulated frame costs.
A warmed Vite dependency/module graph is followed by new browser contexts
for each budget. Warm swaps alternate story/Fixture and exercise scope
disposal, actual previous-frame PNG thumbnails and reuse of the iframe
elements; capture reassignment instead navigates a fresh document.

Post-integration run (full raw samples in evidence; milliseconds and MiB):

| Live / concurrent admissions | Cold settle (ms) | Warm settle range (ms) | Worst steady / swap p95 (ms) | Worst swap >50ms count | Post-GC heap baseline → live → disposed (MiB) | Process PSS baseline → live → disposed (MiB) | Bad swap pans / 3 |
|---|---:|---:|---:|---:|---|---|---:|
| 2 / 2 | 2351 | 243–305 | 16.7 / 16.8 | 1 | 1.3 → 52.9 → 3.2 | 342.4 → 538.7 → 487 | 0 |
| 3 / 3 | 3242 | 257–369 | 16.8 / 16.8 | 1 | 1.3 → 72.3 → 2.4 | 343.7 → 568.8 → 474.5 | 0 |
| 6 / 6 | 5764 | 260–506 | 16.8 / 16.8 | 2 | 1.3 → 130.5 → 2.5 | 345.1 → 666.8 → 501.2 | 0 |
| 6 / 2 | 6528 | 744–922 | 16.8 / 33.4 | 1 | 1.3 → 130.5 → 2.5 | 346.9 → 654.8 → 507.8 | 0 |

The current Host's exact threshold is p95 > 34ms or at least four frame
intervals > 50ms (`host/src/Canvas.tsx`, `capability.ts`); two bad pans
step down. The spike measures rAF while translating the pool and during
warm replacement, not full production Host blur/gesture/input/display.
The first concurrent run had six-way swaps within the current threshold,
but a second independently launched run triggered two degradation samples
(p95 150ms / 50ms, 4 / 3 long frames). The pre-integration repeat again
triggered two (49.9ms / 50.1ms); a two-admission batch limited that run to
one bad pan (50ms, one long frame), at a higher total settle latency.
The post-integration run stayed within the threshold for all four
configurations (two-admission p95 33.4ms, near the 34ms boundary);
this variation is why the full samples, including failures, are retained.
Stable six-frame pans were fine in every run. **Unrestricted concurrent heavy swaps
during a pan are no-go** under the current adaptive threshold. Admission
parallelism alone is not a guarantee: keep thumbnails during the active
gesture and defer expensive swaps to settle, then adapt budget on devices.
The six live documents are genuinely expensive on first navigation
(seconds, not milliseconds); warmed reuse is far cheaper but still material. V8 heap after forced GC is renderer-wide,
not independent per-iframe heap; Linux PSS sums only the isolated
Chromium process tree (shared memory apportioned). After disposal the
document count returns to one, all scoped acquisitions and releases
balance, V8 heap nearly returns to baseline; PSS does not establish complete
release because renderer/font/code caches persist. No leak or device
capacity claim from that metric alone. No physical macOS, iPad or iPhone
measurement in S1.

**Exact parent edits** (Renderer / Canvas tool; req-cx0008):

> Keep 6/3/2 as provisional upper bounds, gated by measured device
> performance and memory. Retain static thumbnails until a new Frame is
> ready; prewarm/reserve a bounded pool and stagger new-document admission
> and expensive swaps off the active pan path (a bounded admission queue
> alone is not a substitute for deferring heavy work during gestures). A pool reuses iframe elements;
> reuse an interactive document only for the same graph with verified
> cleanup/reset. Navigate a new document when the graph changes, in capture
> mode, or when adopter document-global state cannot be reset. Wait for
> disposal or mark the slot failed before reassignment. P2 acceptance
> measures cold/settle latency, sustained-pan p95 and >50ms intervals,
> heap/memory and repeated eviction on target desktop/tablet/phone with
> the real Host (including physical iOS/WKWebView), and retains/adapts
> the existing degradation mechanism.

This supports, rather than refutes, "every live Frame is an iframe".
No shared-document frame alternative is needed.

## (d) Virtual clock / Snapshots — go-with-changes

**Evidence:** `src/construct/clock.ts`, `work.ts`, `frame-session.ts`,
`seed.ts`, `tests/frame.browser.case.ts`, `tests/seed.node.case.ts`,
`tests/__screenshots__/frame.browser.case.ts/`, `evidence/snapshot-hashes.txt`,
`evidence/verification.txt`.

Capture installs restricted Sinon fake timers before importing/mounting
the React app graph; Date and performance, timer/interval and RAF are
virtual. React scheduler's real MessageChannel and microtasks remain real;
the explicit Effect Clock reads the same Date/performance and uses the same
virtual timer queue for sleep. A real file/commit Scene renders, search
debounces/aborts a superseded query, file and text results navigate to
the patch, and Storybook play performs a typed click/wait Script. The
browser test verifies time stays frozen across real microtask/channel
turns, both timer and RAF fire after stepping, Effect time agrees exactly,
and independent epochs remain isolated. Canvas Date is offset to T0 with
real timers, reset on interactive mount. Capture pool reassignment reuses
the element but navigates a fresh realm.

The idle barrier monitors one-shot tracked fibers and pending AsyncResult
nodes and ignores explicitly persistent subscriptions; it waits for three
quiet real event-loop/virtual-RAF turns, a mutation observer, font readiness,
decoded images and no active animations. A stuck tracked request returns
a tagged IdleTimeout naming the work. The browser tests exercise the CSS
animation end state, bundled font/image readiness and typed timeout.
Independent per-entity seeds use the story id, fixture name and entity
path; Schema-validated generated file data does not change on reorder.
This is a bounded observed quiescence barrier, not omniscience about
arbitrary third-party work, observers, hidden async browser resources or
continuous animations. No physical Safari or non-React claim.

Snapshot references: full dark commit overview and light scripted patch.
The first intermediate comparison under the initial raster flags reported
71 pixels differing at glyph edges. The final canonical environment adds
software raster/LCD and subpixel flags and fixed DPR/locale/timezone/fonts.
After generating and inspecting the final references once, three
independent initial comparisons and the full/repeated comparisons in both
pre- and post-integration gates passed. Vitest browser comparisons use zero mismatches, threshold zero and include
antialiasing; reference hashes are checked before/after. No tolerance
widening and no auto-updates during verification.

**Exact parent edits** (Deterministic runtime contract; req-cx0003/cx0005):

> Capture installs its clock before the adopter graph mounts and uses a
> fresh document at Frame assignment. Browser wall/monotonic time and
> Effect Clock are the same virtual source; advance only in the bounded
> idle driver, leave the real task scheduler and microtasks available.
> All one-shot app effects must be registered through the tracked Model/
> Service boundary; persistent streams/subscriptions use an explicit
> annotation. Idle includes tracked fibers, pending observed atom nodes,
> real task/commit quiescence, font readiness, image decode (typed asset
> failure on rejection) and settled animations; report typed busy labels
> on timeout. Untracked async resources or unsupported animation opt-ins
> are defects requiring adapters, not promises of generic introspection.
> The canonical baseline environment pins Chromium, rendering flags,
> DPR, locale/timezone and bundled fonts; a strict pixel gate with immutable
> baselines is required across fresh runs.

P1 still needs the general tracking discipline, CSS opt-in animation
policy, locale/viewport/theme controls and cross-framework proof; P3
needs canonical CI/browser acceptance.

## (e) Canvas AST — go

**Evidence:** `review.canvas.ts`, `src/construct/canvas.ts`,
`scripts/index-canvas.ts`, `tests/index.node.case.ts`,
`evidence/canvas-index.json`. The compiled standalone indexer (106 MiB including Bun runtime, not an
incremental shipping-size estimate) reads the
file with TypeScript createSourceFile and walks only one default-exported
canvas call, named imports (aliases preserved), literal sections and frames,
devices/fixture names, literal variant globs. Output is references and
source locations. Test a named story import from an actual temporary
module whose evaluation would write a sentinel and throw: no sentinel,
no execution. Reject computed/dynamic expressions, spread, invalid
devices, duplicates, malformed syntax and extra top-level calls with
line/column diagnostics. The Vite renderer imports/evaluates the same valid
canvas and reports the expected two sections and one variants node.
No eval, transpile-to-run, module resolution or service execution in the
indexer. No parent design change needed. P1/P2 should define the closed
AST grammar explicitly, keep layout sidecars separate, and add safe
path resolution at the consuming CLI boundary. Sidecar writing itself
is not an S1 criterion and is untested.

## (f) Variant graph — go

**Evidence:** `drafts/commit/*.variant.tsx`, `scripts/variant-modules.ts`,
`src/frame-entry.ts`, `src/construct/pool.ts`,
`tests/frame.browser.case.ts`, pool JSON's variantGraph and renderedVariants.

The two draft components have the same CommitPatchView props and different
presentation. The real ReviewCommitConnector and its ancestor/story
are untouched. A Vite serve-only resolve plugin reads the literal override
descriptor and propagates a graph query through all reachable local TS/TSX
modules; only the target View resolves to the draft. Each iframe uses its own
module realm and one React/Effect dependency graph. No process-wide
resolve.alias changes. The browser renders base (no variant), amber, and
blue concurrently, interacts with only amber, reuses its clean canvas
realm, navigates another slot for a missing/broken draft, observes a
local status or ErrorBoundary, confirms base/amber siblings are unchanged,
and removes all slots. The pool's lazy import.meta.glob discovers all
four files without executing them in the pool document. The post-integration measurement receipt reports 34 unscoped local
module IDs and 30 for each variant scope, with distinct patch IDs
`CommitPatch.view.tsx`, `amber.variant.tsx?s1variant=amber` and
`blue.variant.tsx?s1variant=blue`. The default spike build excludes the dev-only draft glob; separate
variant typecheck verifies their props.

No parent decision change. P2 must preserve graph identity in Vite cache
keys (not just iframe identity nor a global alias), reload/reset when
switching graph, invalidate affected scoped graphs on draft edits/removal,
and keep errors and build status local. This experiment disables HMR;
general multi-module descriptors, watch invalidation and promotion are
not validated here. The fixed brief glob is a Vite literal; P2 must generate
literal glob imports from indexed Canvas globs, not pass a runtime string
to import.meta.glob.

## Boundary and phase decisions

- Decision 6 (iframe per live Frame): supported by (c), (d), (f).
- Decision 7 (adopter code only in per-worktree renderer): respected here
  by local process topology, no hardened service changes; actual route/
  socket registration and service integration are P2 work, not exercised.
- Decision 8 (committed layout sidecar written only by serving dev server):
  untouched assumption; S1 indexes static semantic documents but does not
  implement drag persistence.
- Decision 9 (one AppRuntime, no Model Layers): supported with the literal
  Effect API/lifetime clarifications in (a).

Recommended next phase: retain CSF4 + Vite + Effect 4, amend (a)-(d)
before approval of P1, then implement the production contracts. Owner
needs no decision to finish S1. Remaining choices for P1 are the supported
portable teardown/update path and the resourceful Fixture overlap rule;
P2 needs target-device admission evidence. No proposal edit is made by
this spike.
