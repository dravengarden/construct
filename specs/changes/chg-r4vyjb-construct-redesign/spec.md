# Construct: Effect-based component format and vibe-design canvas

> Status: proposal draft for owner review, revised after the first design
> review (call-xf079739). Each phase package stamps the formal
> MODIFIED/REMOVED deltas for the requirements it touches (see Migration).

## Context

Storybook Canvas today is a review surface for already-published Storybook
stories: it renders supplied documents on device frames, takes feedback in
agent chat, and deliberately owns no story format, builds or data model
(req-5bc001, ADR-5bc001). That boundary served device review, but it leaves
the expensive parts of AI-driven UI work unsolved:

- Design exploration drifts from production: mockups, HTML prototypes and
  hand-written mock stores diverge from real components.
- Mocking is ad hoc (per-story fetch fallbacks, hand-written stores); a
  missing mock crashes at runtime and passes review.
- UI and business logic are not structurally separated, so components are
  hard to render in arbitrary states and hard for agents to change locally.
- Visual tests, interaction tests and demo/video capture each need their
  own setup instead of reusing the same deterministic states.

The project is renamed **Construct** (after the loading program in The
Matrix: a blank space where any program is loaded on demand). It becomes three
things in one repository:

1. **A practice**: a functional, strictly typed, composable way to write UI
   where components are pure views and all effects live in Effect services.
2. **A format**: CSF 4 stories plus typed Construct annotations (Fixture,
   Scene, Script) and canvas documents that compose them.
3. **A tool**: the canvas for parallel AI vibe design, visual testing and
   scripted, deterministic UI capture, delivered with CLI, skills and a
   knowledge base.

The first adopter and migration target is Matrix.

### Design principles (AI-first)

| Principle | How Construct enforces it |
|---|---|
| Modular | Services are `Context` tags with Layer implementations; views depend only on props. |
| Composable | Effects, Layers, Fixtures, Stories and Canvases compose by value; no global registries. |
| Explicit | `Effect<A, E, R>` states result, typed errors and dependencies; in Effect, Model and Fixture code missing dependencies fail compilation, and inside framework views (where `R` is erased) they fail loudly at render. |
| Local | A view change needs only its props interface; a service change only its tag. Lint forbids cross-layer imports. |
| Verifiable | Every state is a deterministic Story/Scene that doubles as interaction test, visual baseline and capture source. |
| Replaceable | Swapping a Fixture (a Layer) swaps everything behind the view: live, mock data or failure injection, with no monkey-patching. |

Only the latest major versions are supported (Effect 4, React 19, CSF 4,
and later Vue 3, Svelte 5, SolidJS latest). No compatibility shims for older
versions.

## Vocabulary

One noun per concept; skills, CLI, UI and docs use exactly these.

| Term | Meaning | Physical form |
|---|---|---|
| **Component** | A real production UI unit. Views are pure: props in, markup out. | Framework source file |
| **Story** | One named state of one component. | CSF 4 `meta.story()` |
| **Fixture** | The mocked dependencies a Story or Scene renders against: service implementations plus realistic data (curated samples and seeded Schema-derived generation). A Fixture *is* an Effect Layer, so Fixtures compose with `Layer.merge`/`provideMerge`; failure injection is just another Fixture. Initial values of standalone UI atoms are not services and travel separately as a typed `atoms` seed. Same meaning as in Playwright/pytest. | Layer exported next to the service, `*.fixtures.ts` |
| **Scene** | A composition of components (screen, panel, flow step) in a specific state under Fixtures, mounted through real Connectors. | CSF 4 story built with `meta.story(scene({...}))` |
| **Variant** | An alternative design of a Story or Scene, typically produced in parallel by agents. May change args, Fixtures, or draft component code. | One `*.variant.tsx` per Variant under `drafts/<brief>/`, discovered by glob |
| **Script** | A typed interaction sequence on a Story or Scene (steps with stable selectors and idle waits). | CSF 4 `play` built from Construct steps |
| **Canvas** | An infinite design surface document arranging frames for a purpose (a brief, a flow, a component library). | `*.canvas.ts` (statically analyzable subset) plus `*.canvas.layout.json` |
| **Section** | A titled group of frames on a Canvas (states, flow, variants). | Canvas DSL node |
| **Frame** | One rendered Story, Scene or Variant on a Canvas, with device, theme and Fixture overrides. | Canvas DSL node |
| **Snapshot** | A visual baseline captured from a Frame or Story. | Test artifact |

"Board" is not used. Storybook's own terms (Story, args, play) keep their
meaning so official Storybook tooling and agent skills stay applicable.

## Options & Trade-offs

### Story format

| Option | Verdict |
|---|---|
| A. New Construct-only format | Rejected: loses Storybook ecosystem, official agent skills, Vitest addon and model familiarity. |
| B. Plain CSF 4, conventions only | Rejected: Fixtures, Scenes and Scripts would be untyped parameters; drift returns. |
| **C. CSF 4 + typed Construct addon annotations + separate Canvas documents** | **Chosen.** CSF 4 addon type extension, `preview.type` and `.extend` cover per-story needs; layout of many frames is a different concern and lives in `*.canvas.ts`, which references stories by static named imports (rename-safe, compile-checked) and Variants by glob (see Canvas documents). |

**CSF 4 integration.** The Construct renderer runs stories through
Storybook's portable-stories API (`composeStory`, as the Vitest addon does),
so preview/meta/story annotations, `args`, `globals`, `loaders`,
`beforeAll`/`beforeEach`/`afterEach` and their teardowns, `decorators` and
`play` behave exactly as in Storybook; a conformance suite renders the same
stories in both and compares results. Fixtures live in a typed, non-serialized
`construct` annotation (never in `parameters`, which Storybook merges and
serializes); only serializable fixture names appear in `parameters` for
tooling. Fixtures compose preview -> meta -> story -> `.extend()` -> Frame
override with `Layer.provideMerge`, later levels winning. One Construct
decorator creates the Frame runtime and `RegistryProvider` in both Storybook
and Construct, so there is one execution path and never a double wrap.

### State and effects in the UI

| Option | Verdict |
|---|---|
| Effect inside components | Rejected: hurts readability, portability across frameworks and agent accuracy. |
| React-only state (hooks/stores) + ad hoc fetch | Rejected: the status quo; mocks drift and logic leaks into views. |
| **Effect services + Atom view-models + pure views** | **Chosen.** Official `effect/reactivity` Atom with `@effect/atom-react`, `-vue`, `-solid` (Svelte binding pending upstream). |

Layering, enforced by lint and structure checks:

```
Domain    *.domain.ts     Schema types, pure functions
Service   *.service.ts    Context tags; *.live.ts / *.fixtures.ts Layers — Effect
Model     *.model.ts      Atoms on the shared AppRuntime, framework-agnostic
Connector *.connector.tsx thin per-framework hook: atoms -> props — the only bridge
View      *.view.tsx      pure component, props only
```

Allowed imports form a DAG, enforced by Biome overrides plus an import-graph
checker (which also covers future `.vue`/`.svelte` files):

- Domain imports nothing above it and no UI framework. Service imports Domain.
  Model imports Service tags and Domain, never `*.live.ts` and never a UI
  framework.
- Connector imports Model, View and Domain. View imports View and Domain
  types only, never Connector, Model, Service or API clients.
- `*.live.ts` is imported only by app entry points; `*.fixtures.ts` only by
  stories, canvases and tests; nothing in production imports `drafts/`.
- Views may keep ephemeral UI state (`useState` for open/focus/IME,
  `useRef`, `useId`, observers). Domain state, data-fetching effects and
  side-effect globals (`fetch`, `WebSocket`, `EventSource`, `localStorage`)
  are forbidden in Views.

**Runtime binding.** An app has exactly one root `AtomRuntime` (`AppRuntime`)
whose layer is read from a layer atom with no default; Models build every
effectful atom on it and never bind a Layer themselves. The app entry seeds
the layer atom with the Live layer; each Frame creates its own `Registry`
seeded with the Frame's composed Fixture layer and `atoms` seed. Each Frame
therefore owns one `ManagedRuntime` and `Scope` shared by all its Models
(one in-memory store/bus per Frame), and a service missing from the Fixture
fails with a typed error naming the service. Closing the Frame closes the
Scope and interrupts its fibers. S1 proves this on the `effect/reactivity`
API before P1 fixes it.

A Scene renders real Connectors against Fixtures, so a composed screen in
the canvas is the production composition, not a redraw.

### Renderer

| Option | Verdict |
|---|---|
| Keep rendering only published Storybook builds | Rejected: no per-frame Fixtures, slow parallel iteration, cannot host many live components in one surface. |
| **Construct renderer on Vite, consuming CSF 4 files directly; Storybook remains a compatible second consumer** | **Chosen** (owner decision); S1 validates the mounting details. Every live Frame is its own same-origin iframe served by the adopter's Vite renderer; the Host document never mounts adopter code. |

Mounting light frames in a shared document was considered and rejected:
clock, timers, `Math.random`, `Intl`, `matchMedia`, focus, `document.head`
styles and `body` portals are document-global, so sibling frames could not
have their own theme, viewport, clock or Script state, a crashing draft could
take down the Host, and non-React adopters could not mount into the React
Host. Cost is managed with a pool of reusable iframes and static thumbnails
for frames outside the live-frame budget (req-5bc00f); S1 measures the pool.

### Runtime topology and security

- The hardened Hawk service (read-only home, bounded memory and tasks) never
  executes adopter code. It keeps the registry, thumbnails and Host assets.
- `construct dev` runs in the worktree as the owning user: a loopback Vite
  server with the Construct renderer plugin. It registers itself (worktree,
  origin, canvases) with the service over the agent socket and is exposed
  through a per-server `hawk route`; the Host frames only registered
  dev-server origins. The macOS shell still navigates only the Host origin;
  frames load inside the Host page.
- Layout: dragging in the Host sends layout edits to the dev server that
  serves the canvas, which writes `*.canvas.layout.json` with stable
  formatting on drag end. The service never writes worktrees, and a canvas
  without a running dev server is read-only. Sidecars are committed; agents
  change them only through the CLI.
- Device geometry and virtual-keyboard data move into a Construct device
  catalogue package shared by the renderer, Host and tests, replacing the
  apple-device addon as the single source (still no Host-only preset table).

### Scene authoring

| Option | Verdict |
|---|---|
| Plain CSF 4 story with a `scene` tag | Rejected: nothing enforces Fixtures or Connector mounting; a typo in the tag silently downgrades a Scene. |
| Separate `scene()` story factory beside `meta.story()` | Rejected: a second export shape that Storybook, its indexer, codemods and official skills do not understand. |
| **`scene()` annotation builder inside `meta.story()`** | **Chosen.** `meta.story(scene({ fixtures, atoms?, render }))` stays valid CSF 4 for every consumer, while `scene()` adds the `scene` tag and makes `fixtures` type-required. |

Limits stated honestly: framework component types erase `R`, so TypeScript
cannot prove that `fixtures` covers every service the Connectors inside
`render` reach; that case fails loudly at render (Invariant 3). Connector-only
mounting in Scene `render` is enforced by lint, not types. S1 checks that
`args` and `play` stay contextually typed from `meta` through `scene()`; if
not, `scene()` becomes a typed `construct` annotation on the plain
`meta.story({...})` object instead of a wrapper.

### Visual verification

| Option | Verdict |
|---|---|
| Existing headless-Chrome capture service as the test engine | Rejected as verdict engine: a second render path that can disagree with the canvas, and it lives in a long-running service rather than the test gate. |
| **Vitest browser mode (`toMatchScreenshot`) on the same Construct renderer** | **Chosen.** One renderer for canvas and tests; runs in the gate and from the CLI for agents; pinned Nix Chromium on Hawk keeps baselines stable. |

The headless-Chrome service remains for canvas thumbnails and previews only;
it never decides pass/fail.

### Framework support

Core (canvas DSL, Fixture/Script core and deterministic render environment, indexer, renderer protocol,
capture, Host) is framework-agnostic. Each framework ships a small adapter
plus its Atom binding and CSF 4 renderer. The adapter returns a frame handle:
`mount(story, element, frame) -> { update(args), unmount() }`, where `frame`
owns the Registry, runtime and Scope; `unmount` closes the Scope. React ships
first; Vue 3, Svelte 5 and SolidJS follow (Solid CSF 4 support is ours to
provide).

The Host talks to each frame iframe over `BRIDGE_PROTOCOL` 2 (req-5bc002
successor): `updateArgs`, `setFixture`, `setLatency`, `injectFailure`,
`runScript`/`stepScript`/`resetScript`, `awaitIdle`, `freeze`, structured
render and Effect `Cause` error events, and `dispose`.

## Decision & Invariants

1. **Zero drift**: every frame on a Canvas renders real components through
   real Connectors. Design artifacts are code; promotion means merging the
   chosen Variant and deleting the others. No parallel mockup format.
2. **Deterministic rendering**: in capture mode, identical Story + Fixtures
   yields identical pixels on the canonical baseline environment.
   Determinism is a property of every Construct render (see Deterministic
   runtime contract), not something authors declare; Stories only override
   it explicitly. A state that cannot be made deterministic is a defect.
3. **Unmocked access fails loudly**: reaching an unprovided service fails at
   compile time where `R` is visible (Effect, Model, Fixture code) and
   otherwise with a typed render error naming the service, never with a
   silent fallback response.
4. **One state, many uses**: the same Story/Scene/Script feeds the canvas,
   interaction tests, visual Snapshots and external capture.
5. **Parallel by default**: each agent adds its own Variant files under
   `drafts/<brief>/` and never edits a shared file; canvases discover
   Variants by glob, and the canvas shows each one as it becomes renderable.
6. **Chat owns decisions**: feedback and selection stay in agent chat; the
   canvas does not add comments, votes or approval state (unchanged from
   ADR-5bc001).
7. **CLI + skills, no MCP**: agents drive Construct through a JSON CLI and
   skills (unchanged).
8. **Construct does not produce video**: it exposes a deterministic,
   scriptable live UI (load frame, run Script step, await idle, freeze) that
   a separate video tool drives and records.

### Deterministic runtime contract

- **Modes.** Canvas mode (interactive) starts every Frame at a fixed epoch
  `T0` with real timers, so latency presets and debounces behave naturally.
  Capture mode (Snapshots, tests, external capture) runs on a virtual clock:
  `Date`, `performance.now`, timers and `requestAnimationFrame` advance only
  when `awaitIdle` steps time, and the Frame's Effect `Clock` reads the same
  clock. Microtasks and `MessageChannel` are never faked, so React's
  scheduler keeps running; S1 is a go/no-go for React 19 under this clock.
- **`awaitIdle`** resolves when the Frame has no in-flight one-shot fibers,
  no pending atom evaluations, drained microtasks, `document.fonts.ready`,
  decoded images and no running animations. Long-lived streams and
  subscriptions are marked persistent (a Construct atom/fiber annotation)
  and do not block idle. Timeout raises a typed error listing busy fibers.
- **Animation**: CSS animations and transitions jump to their end state in
  capture mode; Stories may opt a specific animation back in.
- **Randomness**: no global seed. Each Fixture and generated entity derives
  its seed from Story id, Fixture name and entity path, so reordering or
  merging Fixtures does not change data.
- **Environment**: bundled web fonts only; pinned Nix Chromium with fixed
  rendering flags on Hawk is the canonical baseline. Runs elsewhere report
  diffs but never update baselines.

## Canvas tool

The current Host GUI (dotted canvas, glass chrome, device frames, focus and
page modes, Story Bar dock, touch navigation, adaptive live-frame budgets,
resilient rendering) is kept. Extensions:

- **Canvas documents**: open any `*.canvas.ts`; Sections and Frames come
  from code, positions from `*.canvas.layout.json` written by dragging (code
  stays semantic, diffs stay clean). Canvases use a statically analyzable
  subset (one top-level `canvas()` call, literal structure, Story references
  as named imports, Variant globs as string literals), so the compiled CLI
  and service index them from the AST, as Storybook indexes CSF, without
  executing adopter code. Only the Vite renderer evaluates them.
- **Variant comparison**: `variants(StoryRef, "./drafts/<brief>/*.variant.tsx")`
  discovers Variant files through `import.meta.glob`, each compiled and
  rendered in isolation: a missing, failing or still-building Variant is a
  status tile, never a broken canvas. A Variant that redesigns a nested View
  declares module overrides (original module -> draft module); the renderer
  applies them only inside that Variant's frame, so the real Connectors and
  ancestors stay untouched. Variants sit side by side with synchronized
  Fixtures, device and scroll. `construct promote <variant>` moves the chosen
  draft modules over the originals and deletes the brief's other drafts.
  `drafts/` is excluded from production builds and the default type-check;
  `construct check` type-checks each Variant on its own, and lint forbids
  production imports from `drafts/`.
- **Fixture switcher**: Story Bar gains Fixture selection, latency and
  empty/huge data presets, and failure injection. TypeScript erases `E`, so
  injectable failures are a named `failures` map of Layers exported with the
  Fixture, built from Schema-tagged error classes; the Story Bar lists those
  names.
- **Flows**: Scenes connected by Script transitions; play a flow in place.
- **Script playback**: step/run/reset a Script on a live frame.
- **Visual diff**: overlay or side-by-side Snapshot diff on any frame.
- **Capture mode**: chromeless, deterministic frame URL plus a control API
  for external recording.

## Skills and knowledge base

Shipped in this repository and installed by adopters:

- `knowledge/effect/` — curated links into official Effect 4 docs and API
  reference (Effect, Layer, Schema, `effect/reactivity` Atom, framework
  bindings) and the v4 migration guide, plus our usage notes.
- `knowledge/csf4/` — official CSF 4, addon type extension, Vitest addon and
  visual-testing references, plus our conventions.
- `knowledge/practice/` — the Construct style: layering, Connectors,
  Fixtures, Scripts, lint rules, with canonical examples that compile in CI.
- Skills (names provisional): `construct-design` (brief -> parallel Variants
  -> canvas -> chat -> promote), `construct-author` (write components,
  Stories, Scenes, Fixtures in the style), `construct-test` (interaction and
  visual tests), `construct-adopt` (migrate a project, starting with Matrix).
  They compose with Storybook's official agent skills rather than replace them.

Every link in the knowledge base is checked by a link gate; examples are
type-checked and rendered in CI so guidance cannot rot.

## Migration / Compatibility

Phases (each its own change package after this one is approved):

| Phase | Outcome |
|---|---|
| P0 rename | Done in chg-zft5nw and live on Hawk: repository, package, CLI, Nix module and service, state-dir migration, socket, route with legacy-host redirects, desktop identity and skill renamed, behaviour unchanged. |
| S1 spike | 2–3 Matrix components (pure view, async data, full screen) in the new style. Go/no-go: (a) one `AppRuntime` with per-Frame layer seeding works on `effect/reactivity`; (b) CSF 4 lifecycle parity via portable stories, `args`/`play` typing through `scene()`; (c) pooled iframe frame cost within the live-frame budget; (d) React 19 under the capture-mode virtual clock with stable Snapshots; (e) AST indexing of `*.canvas.ts`; (f) per-Variant module overrides. |
| P1 format | Construct annotations, Fixture/Script core, deterministic runtime, indexer, React adapter, bridge protocol 2, device catalogue, lint/import-graph rules; `knowledge/` skeleton with link gate and `construct-author` skill. |
| P2 canvas | `construct dev` and its registration/routing, canvas documents and layout sidecar, Variant discovery and `promote`, Fixture switcher, flows, Script playback; `construct-design` skill. |
| P3 verification | Snapshots via Vitest browser mode, interaction tests, visual diff, capture mode; `construct-test` skill. |
| P4 Matrix | Migrate Matrix UI to the style and format; retire its ad hoc Storybook mocks; `construct-adopt` skill. |
| Later | Vue 3, Svelte 5, SolidJS adapters. |

Compatibility: existing review JSONC files and published Storybooks keep
working until P4 completes; Story Bar declarations become a typed Construct
annotation with the same schema plus Fixture, latency and failure controls.
Requirements this change modifies or removes; each phase package stamps the
formal MODIFIED/REMOVED deltas (with `delta-init` baselines) for the
requirements it touches, keeping every package within Vasco's size limits:

- req-5bc001 (no parallel story format; no builds or dev servers) —
  Construct owns its format extension and runs a per-worktree renderer.
- req-5bc002 (per-document bridge) — bridge protocol 2, one iframe per Frame.
- req-5bc003 (routing; geometry from the addon) — Host also frames registered
  dev-server origins; geometry from the Construct device catalogue.
- req-5bc006, req-5bc007, req-5bc009 (JSONC review definitions, registry,
  build consistency) — canvases and dev servers become registered sources
  alongside legacy reviews until P4.
- req-5bc008 (reviewer and agent surfaces) — dev-server registration over the
  agent socket; layout writes only through the serving dev server.
- req-5bc00b, req-5bc00c, req-5bc00d, req-5bc00g (Story Bar) — typed
  annotation and AST extraction replace build-time extraction.
- req-5bc00f (canvas and staged views) — canvas documents, Variants, all live
  frames in iframes.
- ADR-5bc001 — superseded by a new ADR recording these decisions.

Already covered by P0 (chg-zft5nw): the host rename in req-5bc003, the
desktop identity in req-5bc004 and the brand name in req-5bc00j.

### Resolved decisions

1. Renderer: own Vite-based renderer (owner decision).
2. Scene: `scene()` annotation builder inside `meta.story()`.
3. Rename first, as P0 (owner decision).
4. Visual verification: Vitest browser mode on the Construct renderer.
5. Vocabulary approved by the owner.

### Decisions from design review (pending owner confirmation)

6. Every live Frame is an iframe; no shared-document frames.
7. Adopter code runs only in a per-worktree `construct dev` as the owning
   user, never in the hardened service.
8. Layout sidecars are committed and written only by the serving dev server.
9. One `AppRuntime` per app with per-Frame layer seeding; Models never bind
   Layers.

## Delta

### ADDED req-cx0001: Construct vocabulary and format

Construct uses the vocabulary in this change. Stories, Scenes and Scripts
are CSF 4 with typed Construct annotations and run through Storybook's
portable-stories lifecycle; Canvases are statically analyzable `*.canvas.ts`
documents that reference Stories by named import and Variants by glob. No
parallel story format is introduced.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0002: Pure views and Effect services

Views are pure props-to-markup components. Effects live in Effect services
provided by Layers; state lives in framework-agnostic Atoms on one app
runtime; per-framework Connectors are the only bridge. The layer import DAG
and View purity rules in this change are enforced by lint and an
import-graph check.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0003: Fixtures and deterministic rendering

Fixtures are Effect Layers supplying services and data; initial atom values
are a separate typed seed. Each Frame owns one isolated runtime and Scope.
Every render follows the deterministic runtime contract (modes, virtual
clock, `awaitIdle`, animation, derived seeds, canonical environment).
Unprovided services fail at compile time where `R` is visible, otherwise
with a typed render error; silent fallback responses are forbidden.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0004: Zero-drift canvas

Every canvas frame renders real components through real Connectors under
Fixtures. Variants are code; promotion merges the chosen Variant and removes
the rest. Feedback and selection stay in agent chat.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0005: One state, many uses

The same Story, Scene and Script feed canvas rendering, interaction tests,
visual Snapshots and the external capture control API. Construct does not
encode video.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0006: Framework-agnostic core

Core packages contain no framework code. Framework support is an adapter
(mount/unmount, Atom binding, CSF 4 renderer). Only the latest major version
of each framework is supported; React is first.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0007: Shipped guidance

The repository ships skills and a knowledge base covering official Effect 4
and CSF 4 references and the Construct practice. Links are gate-checked and
examples are type-checked and rendered in CI.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0008: Runtime isolation and topology

Every live Frame is an isolated iframe; the Host never mounts adopter code.
Adopter code runs only in a per-worktree dev server owned by the user and
registered over the agent socket; the hardened service never executes it
or writes worktrees. Layout sidecars are written only by the serving dev
server.
- Verified-by: manual:proposal review of chg-r4vyjb

## Verification

- Verified-by: manual:owner approval of this proposal, then design review
  before any implementation package is approved
