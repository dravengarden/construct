# Construct authoring practice

## Layers

| Module | Responsibility |
|---|---|
| `*.domain.ts` | Schema types, tagged errors, pure functions. |
| `*.service.ts` | Context tags and Effect interfaces. |
| `*.live.ts` / `*.fixtures.ts` | Live and verified Fixture Layers. |
| `*.model.ts` | Atoms on the one app runtime. |
| `*.connector.tsx` | Read/write Atoms and map results to view props. |
| `*.view.tsx` | Pure props-to-markup components. |

Use the Model for domain state and effects, not React View hooks. Views can
keep named ephemeral open/focus/IME/observer UI state, refs and ids. A View
may import another View and Domain types, never a Connector, Service,
Model, API client, or data-side-effect global.

The app's [runtime module](../../packages/conformance/example/app-runtime.ts)
calls `defineAppRuntime` once. The app entry explicitly calls
`application.seedLive(registry, live)`; a Frame seeds its selected verified
Layer and standalone atom seeds. Never supply an implicit Live fallback.
Expected domain errors become ordinary view props; a missing service becomes
a tagged MissingService render failure.

Production modules import `defineAppRuntime`, `tracked`, `trackedStream`,
`persistent` and `MissingService` from `@construct/runtime`, and Connectors
import `useConstructResult` and `useScrollSurface` from
`@construct/runtime/react`. That package carries only Effect and the React atom binding. `@construct/core` and
`@construct/react` re-export the same bindings but also load schemas,
Storybook and the capture environment, so import them only from Fixtures,
Stories, Canvases and preview configuration. `useScrollSurface` names a
scroll container for synchronized Variant comparison; outside a Construct
Frame it does nothing.

## Real examples

These files are type-checked and rendered through the same actual CSF 4
exports in the native Storybook and portable adapter:

- [Pure View](../../packages/conformance/example/task.view.tsx)
  and [pure story without Bar](../../packages/conformance/example/plain.stories.tsx).
- [Domain](../../packages/conformance/example/task.domain.ts),
  [Service](../../packages/conformance/example/task.service.ts),
  [Model](../../packages/conformance/example/task.model.ts) and
  [Connectors](../../packages/conformance/example/task.connector.tsx):
  async data, ordinary failure state and full Scene.
- [Fixtures](../../packages/conformance/example/task.fixtures.ts) and
  [Stories and Scenes](../../packages/conformance/example/task.stories.tsx).
- [Semantic Canvas](../../packages/conformance/example/overview.canvas.ts):
  static named Story imports, literal device/Fixture/theme fields, literal
  Variant globs (no expansion or layout writes in P1).

A Scene mounts Connectors, not a View redrawn from mock data. Write a pure
Story directly on a View when no Connectors are needed. Use the parent's
vocabulary: Story, Fixture, Scene, Script, Canvas, Section, Frame, Variant,
Snapshot.

## Fixtures and Scripts

Use `valueFixture` for already-available pure service values and
`effectFixture` for effectful/scoped acquisition. Combine them with
`mergeFixtures`, `provideFixture` and `provideMergeFixtures`. The actual
Layer and its sealed provenance are produced together. Raw Layers,
caller-written manifests and hidden raw Layer builds in provider bodies
are unsupported. Provider construction is inert; resourceful key overlaps
are rejected before acquisition. The static authoring checker verifies
the local import/construction boundary; it does not claim to introspect
arbitrary Effect or third-party code.

Each annotation contributes a named slot. Select a declared Fixture or
latency/failure alternative for that slot before acquiring it. Empty/huge
are named Fixture choices; presets replace, not append. Generate data with
`generateEntity` from Schema and Story id, Fixture name and entity path.
Use `seed(atom, value)` separately for standalone UI atoms; the Frame
retains seeds through async setup and resets them on remount.

Use `scriptPlay` with typed steps and stable accessible selectors or test ids.
Normal Storybook/Construct mounts execute play once; controlled Construct
mounts bind its context without executing steps. Run/step use that runner
and await idle; reset/update remount with the current declared inputs,
not transient state. Update is not an in-place render promise.

## Deterministic environment

Install the [environment prelude](../../packages/conformance/native-prelude.ts)
as the first side-effect import in native preview configuration, before
any adopter modules. The Vite entry installs the prelude before the dynamic
story graph import. Both native lifecycle and portable lifecycle use the
bounded driver for timer-based promises and release. Do not use an
independent fake clock.

Use tracked effects/streams at Model and Service boundaries; explicitly
mark persistent subscriptions and their atom nodes. Persistent work does
not block idle; finite child work still does. Idle observes tracked finite
work, pending atoms, task/commit turns, fonts, images and supported animations.
Capture requires fresh documents. Default CSS animations/transition end
immediately; explicitly named finite CSS opt-ins are driven by virtual time.
Use the environment's locale/timezone formatting defaults (Intl and
locale-sensitive formatting), actual viewport and theme; do not assume
browser-local calendar getters emulate another OS timezone. Unsupported
settings are errors. The [device catalogue](../../packages/device-catalogue/src/index.ts)
provides shared viewport/safe-area/keyboard calculations, not a new keyboard
wire path. Frame dispose awaits evaluations and Scope; document dispose
also awaits beforeAll release before clean navigation.

## Check the structure

Run the reusable [Biome overrides](../../packages/biome.authoring.json)
and [import graph checker](../../packages/construct-core/src/authoring.ts).
The checker follows local aliases, reexports, type-only edges and script
blocks in Vue/Svelte files. Use named local UI state and observer-only
View effects so the allowed boundary is statically checkable. Effectful
Model atoms/functions use the shared AppRuntime and tracked boundary.
Do not construct Layers inside Models or hide construction in Fixture
dependencies. Keep `drafts/` out of production imports and default builds.
The checker treats a runtime helper from `@construct/runtime` and its
`@construct/core` re-export alike; `scene` and Fixture helpers come only from
`@construct/core`.

## Adopt in another repository

`just pack` writes `construct-runtime`, `construct-core`, `construct-react`
and `construct-device-catalogue` tarballs plus `SHA256SUMS`. List every
package you use by URL; the Construct packages are peers of each other, so
an omitted one is not fetched for you:

```json
{
  "dependencies": {
    "@construct/runtime": "https://…/construct-runtime-0.1.0.tgz",
    "@effect/atom-react": "4.2.1",
    "effect": "4.2.1"
  },
  "devDependencies": {
    "@construct/core": "https://…/construct-core-0.1.0.tgz",
    "@construct/device-catalogue": "https://…/construct-device-catalogue-0.1.0.tgz",
    "@construct/react": "https://…/construct-react-0.1.0.tgz",
    "@storybook/react": "11.0.4",
    "@storybook/react-vite": "11.0.4",
    "storybook": "11.0.4"
  }
}
```

The authoring gate needs no Construct service:

```sh
construct-authoring --root . --tsconfig tsconfig.json --baseline authoring-baseline.json
```

Without `--baseline` every diagnostic fails. With it, the committed file is a
ratchet over the number of diagnostics per file and message, so moving code
within a file changes nothing. New diagnostics fail. Fixed ones also fail
until `--update` shrinks the file, and `--update` refuses to add any unless
`--allow-growth` is also given (needed once, to create the file). Replacing
one diagnostic with an identical one in the same file is not detected.
Exit codes are 0 pass, 1 diagnostics or stale baseline, 2 usage or input error.

Run the View and layer import rules with
`biome lint --config-path node_modules/@construct/core/biome.authoring.json src`.
The [consumer fixture](../../packages/tests/consumer/README.md) is a complete
small adopter that the gate installs, typechecks and builds this way.

The P1 gate is `nix develop -c just verify-format`. Its compiled index
harness is built by `bun run build:index` in the locked packages workspace;
`dist/index-canvas conformance/example/overview.canvas.ts` emits references
and source locations without loading the imported Stories.

This practice covers authoring and runtime conformance. Per-worktree dev
server registration, Host Canvas layout, Variant comparison, generic
settings/action controls and keyboard dispatch are part of the worktree
Canvas; see the [construct-design skill](../../skills/construct-design/SKILL.md). Product Snapshot/interaction
workflows, visual diff and external capture belong to P3. Do not rewrite old
published reviews or v1 bridge behavior.
