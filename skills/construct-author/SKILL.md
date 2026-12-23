---
name: construct-author
description: Author real Construct components, CSF 4 Stories/Scenes, single-declaration C# Avalonia WebAssembly Scenes, verified Effect Fixtures, and typed Scripts with deterministic Frame rendering.
---

# Construct author

Read the [Construct practice](../../knowledge/practice/README.md), the
[Effect 4 references](../../knowledge/effect/README.md), the
[CSF 4 references](../../knowledge/csf4/README.md), and for C# desktop apps the
[Avalonia WebAssembly authoring guideline](../../knowledge/avalonia/README.md).
Compose this skill with Storybook's installed
[write-stories skill](https://storybook.js.org/docs/ai/skills/write-stories);
use its native CSF 4 conventions and test tooling, not a parallel story format.
Use Construct Fixtures rather than ad hoc fetch/mock stores for Construct
service dependencies.

## React / TypeScript (`*.canvas.ts`)

1. Find the real Component and its props. Keep Domain, Service, Model,
   Connector and View in their declared import DAG. Keep domain state and
   effects out of Views; only Connectors bind framework Atom hooks. A
   component that owns focus, gestures, measurement, a portal or React context
   but no application state is a Frame, `*.frame.tsx`. Pass it props,
   callbacks and slots from a Connector; a View never imports one. Which
   sheet is open belongs in a Model, the drag offset in the Frame. Do not
   rename application state to satisfy the naming rule. Give each Service one
   literal key that contains its feature's name, declared in one file.
2. Define one app-runtime module. Seed Live explicitly at the app entry.
   Production modules import runtime helpers from `@construct/runtime` and
   `useConstructResult`/`useScrollSurface` from `@construct/runtime/react`, never from
   `@construct/core` or `@construct/react`; those stay in Fixtures, Stories,
   Canvases and preview configuration.
   Author a verified Layer Fixture beside its Service, using the Construct
   constructors and composition helpers. No raw or hidden Layer construction,
   manual manifest or default Live fallback. Keep standalone atom seeds
   separate from Layers.
   Features meet at three places only: a Model reads another feature's
   Service, a Connector reads several Models, and the composition root (or a
   Scene's render) fills a Connector's `ReactNode` slot. Never import a Model
   from a Model, a Fixture from a Fixture or a Connector from a Connector.
   Call the Service function directly in the event handler when work needs the
   user gesture; `AppRuntime.fn` may start later. Atoms compare with
   `Object.is` unless given `Atom.withEquality`.
3. Use realistic curated or Schema-generated data with per-entity seeds,
   named latency/empty/huge/failure alternatives and typed error classes.
   Select alternatives before acquisition, never append scoped overrides.
4. Write literal `meta.story({...})` exports; spread `scene(...)` for real
   Connector compositions, or for a Frame directly. Put serializable Bar
   metadata in the helper's literal parameters argument when using a helper.
5. Use typed Script steps in play with stable selectors and bounded idle
   waits. Controlled mounts do not auto-play; reset and arg updates remount.
   Track finite effects and explicitly annotate persistent observations.
6. Run the authoring graph and Biome checks, typecheck and native/portable
   conformance. In an adopter repository the graph check is
   `construct-authoring --root <dir> --tsconfig <file>`, with the
   repository's committed `--baseline` when it has one; fix new diagnostics
   instead of passing `--allow-growth`. Name generated code with `--exclude`
   and record a component without a layer, with its reason, in the
   `--unlayered` file. Then render every story:
   `construct-stories --storybook <built dir> --chromium <file> --canvas <dir>`.
   A story that only a narrow screen shows needs a Canvas Frame with that
   device, not the tag for an empty story. Declare `orientation`, `shell`
   (`browser`, `pwa`, `native`), `theme`, `textScale` and `reducedMotion` on a
   Frame where the story looks different with them. Add `--pictures <dir>` to
   look at every rendering. When a story with many `iframe` pages reports
   an `IdleTimeout` only because it is slow, pass `--idle-timeout <s>`. Fix a
   reported missing Service by providing its Fixture in the story; tag a story
   `renders-nothing` only when it is meant to be empty. In a unit test seed
   only the Services under test with `seedTest`. Do not widen pixel tolerance, auto-update reference
   screenshots, ignore missing services or bypass awaited disposal.

## C# Avalonia WebAssembly (`*.canvas.cs`)

Follow rules `A1`–`A8` in the
[Avalonia WebAssembly authoring guideline](../../knowledge/avalonia/README.md):

1. Author every reviewed screen as a `UserControl` (`A4`); keep `Window` as a
   thin desktop shell only (`CONSTRUCT006` rejects `Window` in Scenes).
2. Enable `<Nullable>enable</Nullable>`, `<AvaloniaUseCompiledBindingsByDefault>true</AvaloniaUseCompiledBindingsByDefault>`,
   and `<WarningsAsErrors>CS8509;CS8524</WarningsAsErrors>`. Keep `*.axaml`
   bindings compiled (`CONSTRUCT011` rejects `ReflectionBinding` and
   `x:CompileBindings="False"`).
3. Model mutually exclusive domain states with `[ConstructClosed] abstract record`
   declaring `private T()` and nested `sealed record` cases (`CONSTRUCT013`
   blocks external derivations and verifies unconditional switch coverage),
   and keep branching/transitions in pure static functions (`A5`, `A6`).
4. Inject I/O, clock (`TimeProvider` / `ctx.Now`), and randomness at the
   boundary (`CONSTRUCT012` rejects ambient `DateTime.Now`/`UtcNow`,
   `DateTimeOffset.Now`/`UtcNow`, `Random.Shared`, and `new Random()` in
   `*.canvas.cs`).
5. Declare Scenes once in `*.canvas.cs` with `[ConstructCanvas]` and
   `[ConstructScene]` (literal strings, direct `ConstructTheme`/`ConstructThemes`
   enum members, desktop catalogue devices only) and wire `Program.cs` to
   `ConstructBrowserApp.RunAsync<TApp>`. Do not write parallel `.canvas.ts`
   wrappers or collide with `<Name>.canvas.ts` in the same directory.
6. Run `construct dev` (with `packages.x86_64-linux.dotnet-wasm` /
   `devShells.x86_64-linux.avalonia`) and validate with
   `construct check <file.canvas.cs> --json`.

Existing legacy reviews remain compatible.
