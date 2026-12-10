# Construct: Effect-based component format and vibe-design canvas

> Status: proposal draft for owner review. Formal MODIFIED/REMOVED deltas
> (with `delta-init` baselines) are stamped after design review settles the
> open questions below.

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
| Explicit | `Effect<A, E, R>` states result, typed errors and dependencies; missing dependencies fail compilation. |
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
| **Fixture** | The mocked dependencies a Story or Scene renders against: service implementations plus realistic data (curated samples and seeded Schema-derived generation) and initial atom values. A Fixture *is* an Effect Layer, so Fixtures compose with `Layer.merge`/`provide` and failure injection is just another Fixture. Same meaning as in Playwright/pytest. | Layer exported next to the service, `*.fixtures.ts` |
| **Scene** | A composition of components (screen, panel, flow step) in a specific state under Fixtures, mounted through real Connectors. | CSF 4 story built with `meta.story(scene({...}))` |
| **Variant** | An alternative design of a Story or Scene, typically produced in parallel by agents. May change args, Fixtures, or draft component code. | Story/Scene in a variant file; draft code under `drafts/` |
| **Script** | A typed interaction sequence on a Story or Scene (steps with stable selectors and idle waits). | CSF 4 `play` built from Construct steps |
| **Canvas** | An infinite design surface document arranging frames for a purpose (a brief, a flow, a component library). | `*.canvas.ts` plus a layout sidecar |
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
| **C. CSF 4 + typed Construct addon annotations + separate Canvas documents** | **Chosen.** CSF 4 addon type extension, `preview.type` and `.extend` cover per-story needs; layout of many frames is a different concern and lives in `*.canvas.ts`, which imports story objects (rename-safe, compile-checked references). |

### State and effects in the UI

| Option | Verdict |
|---|---|
| Effect inside components | Rejected: hurts readability, portability across frameworks and agent accuracy. |
| React-only state (hooks/stores) + ad hoc fetch | Rejected: the status quo; mocks drift and logic leaks into views. |
| **Effect services + Atom view-models + pure views** | **Chosen.** Official `effect/reactivity` Atom with `@effect/atom-react`, `-vue`, `-solid` (Svelte binding pending upstream). |

Layering, enforced by lint and structure checks:

```
Domain    Schema types, pure functions
Service   Context tags + Layers (Live / Fixture)   — Effect
Model     Atoms (Atom.runtime(layer)), framework-agnostic — Effect reactivity
Connector thin per-framework hook: atoms -> props          — the only bridge
View      pure component, props only                       — no Effect, no fetch, no stores
```

Views must not import services, atoms, API clients or call `fetch`. A Scene
renders real Connectors against Fixtures, so a composed screen in the canvas
is the production composition, not a redraw.

### Renderer

| Option | Verdict |
|---|---|
| Keep rendering only published Storybook builds | Rejected: no per-frame Fixtures, slow parallel iteration, cannot host many live components in one surface. |
| **Construct renderer on Vite, consuming CSF 4 files directly; Storybook remains a compatible second consumer** | **Chosen** (owner decision); S1 validates the mounting details. Per-frame `RegistryProvider` + Layer gives isolation; heavy device frames use iframes, light component frames share a document. |

### Scene authoring

| Option | Verdict |
|---|---|
| Plain CSF 4 story with a `scene` tag | Rejected: nothing enforces Fixtures or Connector mounting; a typo in the tag silently downgrades a Scene. |
| Separate `scene()` story factory beside `meta.story()` | Rejected: a second export shape that Storybook, its indexer, codemods and official skills do not understand. |
| **`scene()` annotation builder inside `meta.story()`** | **Chosen.** `meta.story(scene({ fixtures, render }))` stays valid CSF 4 for every consumer, while `scene()` adds the `scene` tag and makes Fixtures and Connector mounting type-required. |

### Visual verification

| Option | Verdict |
|---|---|
| Existing headless-Chrome capture service as the test engine | Rejected as verdict engine: a second render path that can disagree with the canvas, and it lives in a long-running service rather than the test gate. |
| **Vitest browser mode (`toMatchScreenshot`) on the same Construct renderer** | **Chosen.** One renderer for canvas and tests; runs in the gate and from the CLI for agents; pinned Nix Chromium on Hawk keeps baselines stable. |

The headless-Chrome service remains for canvas thumbnails and previews only;
it never decides pass/fail.

### Framework support

Core (canvas DSL, Fixture/Script core and deterministic render environment, indexer, renderer protocol,
capture, Host) is framework-agnostic. Each framework ships a small adapter:
`mount(story, element, registry) -> unmount` plus its Atom binding and CSF 4
renderer. React ships first; Vue 3, Svelte 5 and SolidJS follow (Solid CSF 4
support is ours to provide).

## Decision & Invariants

1. **Zero drift**: every frame on a Canvas renders real components through
   real Connectors. Design artifacts are code; promotion means merging the
   chosen Variant and deleting the others. No parallel mockup format.
2. **Deterministic rendering**: identical Story + Fixtures yields identical
   pixels. Determinism is a property of every Construct render (frozen clock,
   fixed random seed, controlled animation, pinned fonts, locale and theme),
   not something authors declare; Stories only override it explicitly. A
   state that cannot be made deterministic is a defect.
3. **Unmocked access fails loudly**: a Scene that reaches an unprovided
   service fails at compile time (missing `R`) or with a typed render error,
   never with a silent fallback response.
4. **One state, many uses**: the same Story/Scene/Script feeds the canvas,
   interaction tests, visual Snapshots and external capture.
5. **Parallel by default**: agents create Variants in separate files
   (`*.variants.tsx`, `drafts/<brief>/`) so N agents never edit the same file;
   the canvas shows Variants as they become renderable.
6. **Chat owns decisions**: feedback and selection stay in agent chat; the
   canvas does not add comments, votes or approval state (unchanged from
   ADR-5bc001).
7. **CLI + skills, no MCP**: agents drive Construct through a JSON CLI and
   skills (unchanged).
8. **Construct does not produce video**: it exposes a deterministic,
   scriptable live UI (load frame, run Script step, await idle, freeze) that
   a separate video tool drives and records.

## Canvas tool

The current Host GUI (dotted canvas, glass chrome, device frames, focus and
page modes, Story Bar dock, touch navigation, adaptive live-frame budgets,
resilient rendering) is kept. Extensions:

- **Canvas documents**: open any `*.canvas.ts`; Sections and Frames come
  from code, positions from a layout sidecar written by dragging (code stays
  semantic, diffs stay clean).
- **Variant comparison**: Variants of one Story/Scene sit side by side with
  synchronized Fixtures, device and scroll; pending Variants show progress and
  appear only once they render successfully.
- **Fixture switcher**: Story Bar gains Fixture selection, failure
  injection (typed errors from the service's `E`), latency and empty/huge
  data presets.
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
| P0 rename | Repository, package, CLI, Nix package, Hawk route host, skill and Columbus project registration renamed to Construct, behaviour unchanged. |
| S1 spike | 2–3 Matrix components (pure view, async data, full screen) in the new style; prove CSF 4 mounting outside Storybook, per-frame Fixture isolation, iframe vs shared-document trade-off, determinism of Snapshots. |
| P1 format | Construct addon types, Fixture/Script core and deterministic render environment, indexer, React adapter, lint/structure rules. |
| P2 canvas | Canvas documents, Variant comparison, Fixture switcher, flows, Script playback. |
| P3 verification | Snapshots via Vitest browser mode, interaction tests, capture mode. |
| P4 Matrix | Migrate Matrix UI to the style and format; retire its ad hoc Storybook mocks. |
| Later | Vue 3, Svelte 5, SolidJS adapters. |

Compatibility: existing review JSONC files and published Storybooks keep
working until P4 completes; Story Bar declarations become a typed Construct
annotation with the same schema. Requirements superseded by this change and
to be formalized as MODIFIED/REMOVED deltas after design review:

- req-5bc001 (no parallel story format; no builds or dev servers) —
  Construct owns its format extension and may run its renderer.
- req-5bc003 (reserved `storybook-canvas` host) — renamed in P0.
- ADR-5bc001 — superseded by a new ADR recording these decisions.

### Resolved decisions

1. Renderer: own Vite-based renderer (owner decision).
2. Scene: `scene()` annotation builder inside `meta.story()`.
3. Rename first, as P0 (owner decision).
4. Visual verification: Vitest browser mode on the Construct renderer.
5. Vocabulary approved by the owner.

## Delta

### ADDED req-cx0001: Construct vocabulary and format

Construct uses the vocabulary in this change. Stories, Scenes and Scripts
are CSF 4 with typed Construct annotations; Canvases are `*.canvas.ts`
documents that import story objects. No parallel story format is introduced.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0002: Pure views and Effect services

Views are pure props-to-markup components. Effects live in Effect services
provided by Layers; state lives in framework-agnostic Atoms; per-framework
Connectors are the only bridge. Views must not import services, atoms, API
clients or call `fetch`, enforced by lint and structure checks.
- Verified-by: manual:proposal review of chg-r4vyjb

### ADDED req-cx0003: Fixtures and deterministic rendering

Fixtures are Effect Layers supplying services, data and initial atom values.
Every render runs in a deterministic environment (time, randomness,
animation, fonts, locale, theme).
Unprovided services fail at compile time or with a typed render error;
silent fallback responses are forbidden.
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

## Verification

- Verified-by: manual:owner approval of this proposal, then design review
  before any implementation package is approved
