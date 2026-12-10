# Construct S1: renderer and Effect feasibility spike

## Context

Parent: [chg-r4vyjb](../chg-r4vyjb-construct-redesign/spec.md), proposal
revision `42d3625`. This phase gathers executable evidence before P1 fixes
any public contracts. It neither implements P1 nor changes the proposal.
Resolved decisions 1–5 remain fixed. Decisions 6–9 are working assumptions
to test, not a renewed design review.

The experiment uses copies of real Matrix UI from Cowboy
(`0261ae9a5` at discovery, record the exact source revision and paths):

- Pure view: `web/src/mobile/review/DocumentLoadErrorView.tsx` (error
  presentation and retry affordance).
- Async UI: `web/src/mobile/review/ReviewSearchResults.tsx` and its
  debounced file/content search hook.
- Full screen: `web/src/mobile/review/ReviewCommit.tsx` (commit overview,
  changed-file navigation and patch reader).

Keep the real props, markup and interactions where practical; document
narrowed contracts and replaced dependencies. Move data fetching,
domain state and cancellation into Schema domain types, tagged Effect
services, scoped Fixtures and Atoms, with React Connectors as the only
bridge. A Scene mounts the real copied composition. Use synthetic
review data only, with no running Matrix API or production credentials.

## Options & Trade-offs

- A standalone, dependency-locked project under `spike/s1/` is chosen
  over incorporating experimental dependencies into the production Host.
- Test current upstream Effect 4, `effect/reactivity`,
  `@effect/atom-react`, React 19, CSF 4/portable stories, Vite and Vitest
  browser mode. Pin the actual published versions (including prereleases
  if necessary); do not silently substitute Effect 3 or CSF 3. Record
  upstream limitations rather than hiding them behind an imitation API.
- Use the same adapter for native Storybook and the Vite frame renderer;
  do not approximate Storybook composition or lifecycle in the renderer.
- Use disposable same-origin iframes. Either reuse clean documents after
  explicit disposal or measure reload when needed to reset module or
  global state. No adopter code executes in the production Host/service.

## Decision & Invariants

All six criteria below need a verdict (`go`, `no-go` or
`go-with-changes`), repro commands, measured/tested evidence, observed
limits and, for changes, precise proposed edits to the parent contract.
A failed hypothesis is a valid spike outcome, not permission to change
production or falsify a test.

### (a) Effect runtime

Test one root `AppRuntime` whose layer atom has no Live default; seed
two Frame Registries with distinct layers and typed standalone atom
values. Demonstrate that independently mounted Models share a single
service acquisition and mutable service state in one Frame, that sibling
Frames are isolated, and that disposal releases the shared Scope and
interrupts ongoing fibers, including on remount. Test a missing layer
and an omitted required service, recording native failure behavior and
whether a typed service-naming render error can be implemented without
silent fallback. Retain compile-time negative tests for visible service
requirements. Explain how the actual Atom API maps to the proposal's
ManagedRuntime terminology.

### (b) CSF 4

Author real `meta.story(scene(...))` and extending stories via the
published CSF 4 API. Compare preview/meta/story/extend annotations,
args/globals, loaders, hooks/cleanup, decorators and play in native
Storybook and the Vite adapter using the same stories. Test typed
fixtures (not serialized in parameters), precedence up through Frame
overrides and exactly one runtime wrapper. Use compile-only positive and
negative cases for `args` and `play` contextual types, including
required fixtures. If the wrapper or lifecycle has a gap, test the
smallest viable alternative and describe the required contract edit.

### (c) Live frames

Run real browser measurements on Hawk with the copied full-screen Scene.
Exercise a bounded pool at the current Host tiers (2/3/6), switching
stories/fixtures and evicting frames outside the budget to static
thumbnails. Report cold start, reuse/settle latency, frame pacing
(p95 and long frames), memory/heap estimates with their measurement
limits, and cleanup across repeated replacements. Compare with the
existing sustained-pan threshold (34 ms p95 or four long frames,
`host/src/capability.ts`). No device performance claim from desktop
headless measurements alone; explain necessary device acceptance.

### (d) Virtual capture clock

In the actual React 19 adapter, install a capture clock before mounting.
Step Date, performance, timers, animation frames and Effect Clock
together; leave microtasks and MessageChannel real. Exercise async
loading/debounce, a Script interaction and React rendering. Implement
an idle barrier that distinguishes one-shot work from persistent
subscriptions, reports busy work on timeout and settles CSS motion,
fonts and image decoding. Generate a Vitest browser screenshot baseline
of a deterministic state and compare it in independent runs on the
same pinned Chromium with unchanged baselines/pixel tolerance. Test
different frames and epoch seeds. Report what is not proven (e.g.
untracked libraries or other browsers).

### (e) Canvas index

Implement and test a narrow TypeScript AST subset: one top-level
`canvas()`, literal sections/frames/device/fixture references, named
Story imports (including aliases), literal Variant globs. Produce JSON
references/locations without evaluating modules. Reject dynamic calls,
computed structures and unsupported expressions with source locations.
Include a test source that would throw or perform a side effect if
evaluated and show that indexing does not execute it. A Vite-only
consumer can evaluate valid source separately.

### (f) Variant modules

A nested View override must propagate through the real, unchanged
Connector and screen. Render original plus two variants in parallel
with distinct overrides of that module. Exercise interactivity, pool
reuse, removal and isolation from the original and other variants.
Test a failing/missing override with a local status and no impact on
siblings. Measure/describe how the Vite module graph is scoped; avoid
global aliases that affect base builds or sibling frames.

## Migration / Compatibility

No durable Living Spec requirements change during S1. No production
Host, service, CLI, desktop or deployment changes, no edit to Columbus
or Cowboy, no push or service activation. Retain the active parent
proposal unchanged. Limit shared tooling changes to what is needed to
keep the experimental project's separate gate reproducible; document
any exclusions from root tools and run an equivalent dedicated check.

Use the pinned Nix shell for dependencies, builds, typechecks and tests,
and pinned Nix Chromium for browser evidence. Keep a lockfile, test
sources, reproducible measurement tooling and results in the task
worktree. Do not treat a fresh install or an unavailable upstream version
as a successful test.

## Delta

None. This is a time-bounded experiment referenced by
chg-r4vyjb, not a new production requirement or a modification of the
current review-only architecture. Proposed deltas belong in the parent
or later approved phase, not this spike.

## Verification

- Verified-by: `check:verify`
- Verified-by: manual:run the standalone S1 typecheck, lint, build, browser and AST tests and repeated screenshot comparison
- Verified-by: manual:review the S1 evidence for criteria (a)–(f) and proposed contract edits

Record the findings under this change package in a separate results file
and retain the reproducible evidence with the spike after closure.
