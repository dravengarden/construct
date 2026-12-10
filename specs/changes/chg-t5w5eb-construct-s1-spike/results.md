# Construct S1 result — chg-t5w5eb

This is the result of the approved spike, not a modification of parent
chg-r4vyjb. The durable full [findings and exact parent amendments](../../../spike/s1/RESULTS.md)
and [reproduction guide](../../../spike/s1/README.md) are kept with the
spike after this package is closed. Evidence paths below are relative to
`spike/s1/`. The pinned runner is
`nix develop -c bash spike/s1/scripts/verify.sh`; root gate is
`nix develop -c just verify`.

| Criterion | Verdict | Evidence |
|---|---|---|
| (a) Runtime | go-with-changes | `src/matrix/app-runtime.ts`, `src/construct/frame.ts`, `tests/runtime.node.case.ts`, `tests/typing.case.tsx` |
| (b) CSF4 | go-with-changes | real native/portable `evidence/lifecycle.json`, `tests/typing.case.tsx`, `src/construct/annotations.ts` |
| (c) Pool | go-with-changes | `evidence/pool-measurements*.json`, six-way replacement degrades; 2/3/6 steady pans remain viable |
| (d) Clock | go-with-changes | `tests/frame.browser.case.ts`, two strict screenshots, repeat/hash receipt |
| (e) AST | go | `scripts/index-canvas.ts`, `tests/index.node.case.ts`, `evidence/canvas-index.json` |
| (f) Variants | go | `scripts/variant-modules.ts`, browser isolation cases, graph IDs in pool receipt |

## Exact edits requested for the parent proposal

### (a) Runtime binding and fixture composition

Replace the ManagedRuntime/shared evaluation Scope claim with this:

> An app defines one root AtomRuntime, a registry-scoped Context-building
> atom. Each Frame seeds one Registry with its composed Layer and standalone
> atom values. Every Model sees the same winning service instance per tag;
> effect/stream evaluations have distinct scopes. A Frame explicitly owns
> the acquisition Scope, binds its existing Registry through the official
> framework context provider, interrupts and drains tracked evaluations
> and in-progress interruptible construction, and awaits Scope.close.
> Await disposal acknowledgement before removing or reassigning the
> document. Preserve R in Model/Layer code; where rendering erases R,
> convert the named ServiceNotFoundError defect into tagged MissingService.
> No Live default.

Qualify provideMerge precedence as visible Context precedence, not elimination
of earlier scoped acquisitions. Select final resourceful provider before
acquisition or require explicit conflict accounting. Pin/test this Effect 4
minor's disposal and missing-service APIs. Native Registry.dispose is
synchronous before async finalization; RegistryProvider delays disposal.

### (b) CSF4 integration / Scene authoring

Replace `meta.story(scene({...}))` with
`meta.story({ ...scene({ fixtureName, fixtures, atoms }), args, render, play })`.
The helper type-requires fixtures; lint ensures Scenes use it and mount
Connectors. Tested unbound wrappers fail contextual typing (or yield unknown).
Use standard CSF4 typed metadata and symbol-keyed loader closures, not a raw
top-level construct annotation nor a Layer in parameters. Preview/meta/story/
extend loaders concatenate, and Frame override is applied last. One preview
lifecycle hook creates the scope and registry; its single decorator binds them. Use the actual portable lifecycle
on factory input/meta input, run and release beforeAll per realm, and require
an awaited cleanup adapter or upstream cleanup API. The actual 11.0.4 run()
has no teardown/update handle; S1 drains prior cleanups with an empty
portable load() and explicitly releases beforeAll. This workaround must be
pinned and conformance-tested. Do not promise in-place arg updates until an
upstream-supported path is proved; remount/reset is explicit fallback.

### (c) Renderer

Keep every live Frame an iframe. 6/3/2 are provisional upper bounds, not
guaranteed capacity on physical devices. Retain thumbnails until ready,
prewarm the pool, bound admission concurrency and defer expensive swaps until
pan settles. Reuse elements; reuse an interactive document only for the same
graph with verified cleanup/reset. Navigate a new document on graph changes,
capture assignment or unknown document-global state. Device acceptance
measures cold/warm settle, p95 and >50ms intervals, memory, repeated eviction
and adaptive tier behavior with real Host chrome including iOS/WKWebView.
Two independent runs had two consecutive six-way swap samples breach the
threshold (worst p95 150ms); the post-integration run passed all tiers,
showing variability. Two-admission batching helps but does not establish consistently smooth swaps during pan.

### (d) Deterministic runtime contract

Install capture clock before loading adopter graph; use fresh capture
documents. Date/performance/timers/RAF and Effect Clock share virtual time;
leave microtasks/MessageChannel real. Require explicit tracking of one-shot
app work and persistent subscription annotation. Idle is bounded observed
quiescence over tracked fibers, pending atom nodes, task/commit turns,
fonts, image decode (typed failure), and animations; report busy labels
on timeout. Unsupported untracked effects are defects, not promises of
universal introspection. Pin raster flags (software, no LCD/subpixel),
DPR, locale, timezone and bundled fonts, and compare immutable baselines
with zero mismatched pixels including antialiasing in fresh Chromium
runs. Native time-dependent loaders and animation opt-ins need P1
coverage; no general cross-framework or physical Safari claim.

### (e), (f)

No parent design changes. Define the closed AST grammar and path-resolution
boundary in P1/P2. Variant isolation must include Vite graph identity/cache
keys, not just iframe identity; invalidate affected graphs on edits/removal,
generate literal Vite glob imports, and keep errors local. S1 verifies static
overrides, actual native/portable stories and local missing/broken variants;
HMR/promotion and layout writes are later phases.

Decisions 6/9 are supported with the above changes; 7 is respected by the
process topology but actual routing/registration remains P2; 8 was not
exercised by the scoped S1 experiment. Resolved decisions 1–5 remain fixed.
No owner decision blocks completing this spike.
