---
description: Read before changing Construct's Avalonia WebAssembly Scene SDK, Roslyn manifest/analyzers, owner-run dotnet WASM dev server, Bridge v2 WASM bootstrapper, thumbnail-only overview, or Nix dotnet-wasm toolchain.
---

# Avalonia WebAssembly

### req-av0001: Single-declaration C# Avalonia Scenes and Roslyn manifest generation

Ship `Construct.Avalonia` (runtime library, Roslyn incremental source generator, Roslyn analyzer, and MSBuild targets) as
an offline local NuGet package under `share/construct/dotnet/nuget`. Adopters declare an Avalonia Canvas and its Scenes
once in a `*.canvas.cs` file inside a `net10.0-browser` (`Microsoft.NET.Sdk.WebAssembly`) project with zero TypeScript
wrappers.

- **Closed declaration grammar.** `[ConstructCanvas(title, DefaultDevice?)]` decorates one `static partial class` per
  `*.canvas.cs` file; `[ConstructScene(id, Section, Title, Device?, Theme? | Themes?)]` decorates `public static` methods
  returning `Control` or `ConstructSceneView` and taking zero parameters or one `ConstructSceneContext`. String arguments
  (`title`, `DefaultDevice`, `id`, `Section`, `Title`, `Device`) must be C# string literals (no `nameof`, interpolation,
  or constants); `id` must match kebab-case `^[a-z0-9][a-z0-9-]{0,63}$`. `Theme` and `Themes` must be direct compile-time
  enum member accesses bound to `ConstructTheme.*` or `ConstructThemes.*` (no casts, bitwise operations, or arbitrary
  expressions).
- **Desktop and theme semantics.** `DefaultDevice` defaults to `"desktop-1280"`. Every effective device must be a desktop
  key in Construct's shared device catalogue (`desktop-1280`, `desktop-1470`, `desktop-1512`, `desktop-1728`,
  `desktop-1920`, `desktop-2560`); phone and tablet ids fail compilation in v1. `Theme` selects `Inherit` (`null`),
  `Light`, or `Dark`; `Themes = ConstructThemes.LightAndDark` deterministically expands one Scene method into two Canvas
  Frames in the same Section (`"<Title> · Light"` with `theme: "light"` and `"<Title> · Dark"` with `theme: "dark"`),
  preserving exact `["frame", section, frameTitle]` layout keys.
- **Deterministic Roslyn-to-MSBuild manifest handoff.** The Roslyn incremental source generator compiles all `*.canvas.cs`
  files in the project (emitting a valid empty-canvas manifest when zero exist) and produces:
  1. `ConstructRegistry.g.cs` with an AOT/full-trimming-safe static dispatch switch mapping `(sceneId, ConstructSceneContext)`
     to the scene factory (zero reflection).
  2. One project-level `ConstructManifest.g.cs` (written via `<EmitCompilerGeneratedFiles>true</EmitCompilerGeneratedFiles>`
     to a fixed deterministic path under `$(IntermediateOutputPath)` and registered in MSBuild `CustomAdditionalCompileOutputs`
     so `CoreCompile` re-runs if generated outputs are deleted) carrying a closed delimited UTF-8 JSON manifest grouped by
     worktree-relative `*.canvas.cs` path, including each file's raw-byte SHA-256 computed over its exact UTF-8 source
     bytes, title, ordered sections, and scenes (`id`, `section`, `title`, `device`, `theme`, `line`, `column`).
  3. An incremental MSBuild target (`WriteConstructManifest`, `AfterTargets="CoreCompile"`, tracked `Inputs`/`Outputs`)
     that extracts the exact JSON payload from `ConstructManifest.g.cs` and atomically writes (temp + replace)
     `$(OutputPath)wwwroot/_construct/manifest.json`, cleaning deleted `*.canvas.cs` or deleted last-scene entries
     automatically without loading or executing the compiled WASM assembly.
- **Compiler diagnostics (`CONSTRUCT001..CONSTRUCT010`).** Reject non-literal string arguments or non-enum `Theme`/`Themes`
  expressions, invalid scene `id` grammar, `[ConstructScene]` outside `*.canvas.cs`, multiple `[ConstructCanvas]` types in
  one file, duplicate scene ids or section/frame titles, unknown or non-desktop devices, conflicting `Theme`/`Themes`,
  invalid method signatures, and Scenes whose declared return type or body constructs a `Window`.
- Verified-by: `check:verify`

### req-av0002: Owner-run Avalonia WASM dev loop and immutable generation serving

Extend the owner-run `construct dev` process to build, watch, and serve `*.canvas.cs` Avalonia projects alongside (or
without) `*.canvas.ts` Vite projects over the same loopback listener, single X1 `hawk route` origin, and `/__construct/v2/*`
endpoints.

- **Project resolution, collision refusal, and pure-C# / mixed isolation.** Resolve each discovered `*.canvas.cs` to its
  single nearest ancestor `*.csproj` inside the canonical worktree (no symlinks; reject 0 or >1 `.csproj` in that
  directory). Reject any directory containing both `<Name>.canvas.ts` and `<Name>.canvas.cs` so two Canvases never share
  `<Name>.canvas.layout.json`. Worktrees containing only `*.canvas.cs` skip starting Vite; mixed worktrees serve both on
  one loopback listener while denying Vite `server.fs.deny` access to `**/bin/**`, `**/obj/**`, `**/_framework/**`, and
  `**/*.canvas.cs` and never falling through `/__construct/v2/avalonia/*` to Vite.
- **MSBuild-evaluated worktree boundary, watch closure, and `graphDigest`.** Use read-only MSBuild project evaluation
  (`dotnet msbuild -getProperty:... -getItem:Compile,AvaloniaResource,EmbeddedResource,AdditionalFiles,ProjectReference,MSBuildAllProjects`
  under `avalonia-build.lock`, blocking ancestor `Directory.Build.props`/`Directory.Build.targets`/`Directory.Packages.props`
  search above the canonical worktree root) to obtain the exact expanded inputs, imports, and outputs. Fail closed if any
  adopter source/resource/project input, `<Import>` (outside pinned SDK / `NUGET_PACKAGES` / `Construct.Avalonia` /
  `/nix/store`), or output path escapes the canonical worktree or traverses a symlink. Watch the full evaluated input
  closure (plus `global.json` and `NuGet.Config` inside the worktree), strictly excluding `bin/`, `obj/`, `.git/`,
  `node_modules/`, `drafts/`, and `*.canvas.layout.json`. Separate the **build input fingerprint** (which triggers a
  rebuild) from the canonical runtime **`graphDigest`** (SHA-256 of the sorted published runtime asset table
  `[(relativePath, contentSha256), ...]` plus the Canvas manifest slice), incrementing `graphRevision` only when
  `graphDigest` changes so `construct check` compares the exact same runtime digest against the live session.
- **Persistent NuGet cache, cross-process build lock, and clean cancellation.** Serialize all `dotnet build -c Debug`
  invocations across `construct dev` (including shared `<ProjectReference>` closures) and `construct check` using a
  dedicated worktree-wide owner-private `avalonia-build.lock`, separate from `WorktreeMutationLock` so builds never block
  layout commits, lease renewals, or `/__construct/v2/index` reads. Keep `NUGET_PACKAGES` in a stable owner-private cache
  (respecting existing `NUGET_PACKAGES`, else `${XDG_CACHE_HOME:-$HOME/.cache}/construct/nuget`, never inside ephemeral
  `cacheDir`) while isolating `DOTNET_CLI_HOME` and `TMPDIR` inside `cacheDir`. Pass `--no-restore` only when
  `obj/project.assets.json` exists, its recorded package folders match the current `NUGET_PACKAGES` and Construct local
  NuGet source, and no project/props/lockfile input changed; otherwise restore cleanly. Install `SIGTERM`/`SIGINT`
  cancellation before `startOwnerDev()` runs the initial build, track active `dotnet` child processes, terminate/await
  them, and run `dotnet build-server shutdown` before releasing `avalonia-build.lock` and deleting `cacheDir` so zero
  orphan MSBuild or Roslyn compiler processes survive even on startup interruption.
- **Immutable blob store and split generation-bound serving.** Never hardlink live `bin/` inodes. While holding
  `avalonia-build.lock` after a passing build, validate `wwwroot/_construct/manifest.json` (closed schema, containment,
  and exact worktree `*.canvas.cs` SHA-256), verify every regular output file listed in the closed runtime asset manifest
  (no symlinks, no path escape), ingest raw bytes atomically (temp + rename) into `cacheDir/avalonia/blobs/<sha256>`, and
  verify every `.br`/`.gz` precompressed sibling decompresses to that exact raw SHA-256 (or compress directly from the
  verified raw blob) before atomically publishing generation `gen-<N>`'s closed asset table and published input snapshot.
  Retain at most two active generations (current + draining) and bound blob store retention.
  - Serve entry/runtime JS and JS module trees with relative imports (`frame-bootstrap.js`, `assets.json`, `dotnet.js`,
    `dotnet.runtime.js`, `dotnet.boot.js`, and Avalonia JS modules loaded via `JSHost.ImportAsync`) strictly under
    generation-bound URLs `/__construct/v2/avalonia/<project-id>/g/<gen>/<path>` with `Cache-Control: no-store`; return
    HTTP 410 for evicted generations without falling back to another generation.
  - Serve verified self-contained binary/data assets (`.wasm`, `.dat`, `.icu`, `.pdb`, `.symbols`, fonts, images) under
    `/__construct/v2/avalonia/<project-id>/b/<sha256>/<filename>` (with `.br`/`.gz` negotiation) with
    `Cache-Control: public, max-age=31536000, immutable`, `Vary: Accept-Encoding, Sec-Fetch-Dest`, and
    `Origin-Agent-Cluster: ?1`, mapped exclusively from the generation's `assets.json`.
  - Enforce a closed asset boundary on all `/__construct/v2/avalonia/*` routes: GET/HEAD only, closed MIME allowlist
    (`.js`/`.mjs` `text/javascript`, `.wasm` `application/wasm`, `.json` `application/json`, `.css` `text/css`,
    `.dat`/`.icu`/`.pdb`/`.symbols` `application/octet-stream`, `.otf`/`.ttf`/`.woff2`, `.png`/`.svg`/`.webp`; never
    `.html`), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: frame-ancestors 'none'`,
    `Vary: Accept-Encoding, Sec-Fetch-Dest`, and reject `Sec-Fetch-Dest` in
    `{ document, iframe, frame, object, embed, navigate }` (only `/__construct/v2/frame/<graph-id>` may be framed).
- **Non-blocking control plane, independent layout watcher, and fast invalidation.** `/__construct/v2/identity` and
  `/__construct/v2/index` serve from in-memory state and never wait on `dotnet build` or `avalonia-build.lock`. Watch
  sibling `*.canvas.layout.json` files (and refresh after layout commits) independently of C# builds so external or CLI
  layout updates refresh `layoutRevision`, `indexRevision`, and SSE without rebuilding or changing `graphRevision`. Wait
  for the initial build before emitting `ready` on stdout (an initial compile error still emits `ready` with local
  `status: "invalid"` and structured compiler diagnostics so watching continues). On subsequent rebuild completion,
  trigger an immediate coalesced `dev-renew` so `construct.service` polls `/__construct/v2/index` and emits SSE
  `canvas-changed` without waiting for the 5-second heartbeat. On rebuild failure, keep the previous good generation
  intact for stale views and publish bounded compiler diagnostics (`path`, `line`, `column`, `message`).
- **Warm loop target.** Incremental XAML or C# edit to refreshed live pixels in a focused Frame targets <= 10 s on a quiet
  Hawk host (cold restore/first build measured separately), with unchanged native WASM blobs hitting browser cache on the
  second load.
- Verified-by: `check:verify`

### req-av0003: Avalonia WASM Bridge v2 runtime and deterministic capture

Ship a Construct-owned JavaScript frame bootstrapper (`share/construct/avalonia/frame-bootstrap.js`) served from
`/__construct/v2/frame/<graph-id>` for Avalonia members, paired with `ConstructBrowserApp.RunAsync<TApp>` in
`Construct.Avalonia`.

- **Exact Bridge Protocol v2 and closed assignment compliance.** Validate `construct-init` from exact `window.parent` and
  `config.hostOrigin`, matching `documentId`, `storyId`, and `requestedAssignmentId(memberId, assignment)`. Reject any
  assignment outside the single legal closed Avalonia shape (`playMode: "auto"`, no `args`, `fixture`, `selection`,
  `selectionOverrides`, or `globals`) and any non-desktop boot environment (`device.kind !== "desktop"`,
  `orientation !== "portrait"`, `shell !== "browser"`) before booting `.NET`. Emit `hello` with matching `FrameIdentity`
  and `features: []`, then `mounting { generation: 1 }`. Never accept arbitrary URL scene parameters that bypass the
  registered `FrameAddress` / `assignmentId`.
- **Managed scene execution, module resolution, and cached blob loading.** Boot generation-bound `dotnet.js`
  (`WasmEnableThreads=false`; no COOP/COEP or `SharedArrayBuffer` required). Configure
  `BrowserPlatformOptions.FrameworkAssetPathResolver` to resolve Avalonia's JS framework modules under
  `/__construct/v2/avalonia/<project-id>/g/<gen>/`, and configure `dotnet.withResourceLoader` to fetch verified binary/data
  assets (`.wasm`, `.dat`, `.icu`, `.pdb`, `.symbols`) from `/__construct/v2/avalonia/<project-id>/b/<sha256>/<name>`
  using `fetch(blobUrl, { cache: "force-cache", integrity })` (overriding `.NET 10`'s default `cache: "no-cache"` while
  preserving SRI integrity checks). Pass `{ sceneId, theme, locale, timeZone, epoch, seed, width, height, mode }` to
  `ConstructBrowserApp`. Apply `ThemeVariant.Light` or `ThemeVariant.Dark` from `boot.theme`, construct
  `ConstructSceneContext` with fixed `Now` from `boot.epoch`, deterministic `Seed` from `[canvasId, sceneId]`, and
  `Track(Task)` finite setup registration, and mount the returned `Control` on `ISingleViewApplicationLifetime.MainView`.
  Use `BrowserRenderingMode.Software2D` when `boot.mode === "capture"` for deterministic headless Chromium capture, and
  default WebGL2 when `boot.mode === "canvas"` for interactive 60 fps rendering.
- **Ready, finite setup tracking, capture freeze, and cancellation-safe disposal.**
  - Emit `ready` only after all tracked finite setup tasks (`ConstructSceneView.ReadyAsync` and `ctx.Track(Task)`) settle,
    `MainView` is attached to the visual tree with non-zero bounds, `document.fonts.ready` resolves, `Dispatcher.UIThread`
    drains, and two consecutive render frames complete with no pending layout/render invalidation (bounded by the frame
    deadline; non-settling scenes fail closed with typed `IdleTimeout` instead of returning false-green).
  - In `capture` mode, `awaitIdle` verifies finite task and render settlement and `freeze` halts further JS
    `requestAnimationFrame`/timer/capture-clock advancement before replying `applied`, holding the canvas frozen until
    `dispose(scope: "document")` (aligned with `req-cp1004`; unmanaged background C# threads/timers violating A8 cannot be
    generically introspected and fail the bounded barrier rather than returning false-green).
  - Admit `dispose(scope: "document")` at any phase, including mid-`mounting` and during `ReadyAsync` or `.NET` runtime
    boot: immediately cancel the generation `CancellationTokenSource`, block any late mount or `ready` emission, join
    repeated disposal calls idempotently, await in-flight cleanup within the deadline (failing closed without claiming
    clean disposal on timeout), detach `MainView`, dispose `ConstructSceneView.Cleanup` and `IDisposable` `DataContext`,
    and send `disposed { scope: "document" }` before closing the port. Support `dispose(scope: "frame")` for the current
    generation cleanly per `req-5bc002` (detaching `MainView` and disposing scene resources).
  - Catch JS boot failures and managed unhandled exceptions (`AppDomain` / `Dispatcher.UIThread`) and report bounded
    `FailureReport` (`render-error` or `error { requestId: "init" }`), never hanging silently until timeout.
- **Sandboxed interactive permissions without ambient clipboard read.** Keep `sandbox="allow-scripts allow-same-origin"`
  and `Origin-Agent-Cluster: ?1` with `frame-ancestors <hostOrigin>; base-uri 'none'; form-action 'none'`. Do **not**
  delegate `clipboard-read` by default on Avalonia iframes (rely on standard user-initiated copy/paste keyboard events);
  preview capture, verifier checks, and other renderers never receive clipboard permissions.
- Verified-by: `check:verify`

### req-av0004: Thumbnail-only overview and on-demand WASM admission

Extend `CanvasSource`, `PublicCanvas`, and `IndexedMember` with a discriminated Avalonia branch carrying
`renderer: "avalonia-wasm"`, `overviewMode: "thumbnail"`, `project: "<relative>.csproj"`, and
`avaloniaSceneReferenceSchema` (while omitting `renderer`/`overviewMode` and keeping existing TS schemas byte-identical
for web Canvases), enforced across CLI, service, and Host.

- **Zero live WASM in overview and unbounded progressive preview scheduling.** Every `avalonia-wasm` Canvas and member
  declares `overviewMode: "thumbnail"`. In `view.mode === "canvas"` (overview), `CanvasDocument` never admits
  `overviewMode: "thumbnail"` members to `CanvasPool`. `useCanvasPreviews` schedules all visible/eligible members through
  a bounded-concurrency progressive queue (never hard-dropping members past index 64), distinguishing unscheduled, loading,
  stale, and unavailable states while keeping the in-memory client cache bounded.
- **On-demand live WASM in Focus and Page.** Double-clicking a Frame, selecting Focus, or opening Page admits at most one
  live WebAssembly iframe for the selected member. Returning from Focus to Canvas immediately retires and awaits
  `disposeDocument` on that slot and removes the iframe, releasing its browser memory.
- **Crisp overview screenshots with isolated preview policy.** For `overviewMode: "thumbnail"` members, `CanvasVerifier`
  captures PNG screenshots at native 1× viewport resolution up to 1920 px max edge within a 1 MiB PNG bound under
  Avalonia's dedicated preview policy version (`2`), leaving `overviewMode: "live"` web Frames on policy version `1`
  (512 px / 512 KiB) so existing TS offline caches remain valid across upgrade and rollback.
- **Uniform desktop-only and closed-assignment enforcement in v1.** Enforce desktop catalogue devices (`kind === "desktop"`),
  portrait orientation, browser shell, and the single legal closed Avalonia assignment (`playMode: "auto"`, no args/
  fixtures/selection/globals) across all layers: Roslyn generator, service manifest validation, Host URL/localStorage
  preference restoration (`view.ts` falls back to the declared desktop device when persisted/URL choices are incompatible),
  device picker UI (`device-controls.tsx` shows desktop devices and Appearance only), `admissionFor`, dev
  `/__construct/v2/frame/<graph-id>`, bootstrap, and `CanvasVerifier`. Unsupported Story Bar, Fixture, Flow, keyboard,
  orientation, and shell controls remain hidden.
- Verified-by: `check:verify`

### req-av0005: Pinned Nix .NET WebAssembly toolchain

Provide reproducible, offline-verifiable Nix packaging for `.NET 10` WebAssembly compilation without bloating
`construct.service` or depending on temporary host directories.

- **Dedicated `dotnet-wasm` package.** Export `packages.x86_64-linux.dotnet-wasm` and `devShells.x86_64-linux.avalonia`
  from `flake.nix`. Combine nixpkgs `dotnetCorePackages.sdk_10_0` with a fixed-output derivation pinning the exact
  `wasm-tools` workload set (`packs/`, `sdk-manifests/`, `metadata/workloads/`, `library-packs/`), patch native ELF
  binaries (`autoPatchelfHook` with required runtime libraries and `python3`) so Emscripten, Node, LLVM, and
  `mono-aot-cross` execute inside pure Nix sandboxes without host `nix-ld`, and wrap `dotnet` with `DOTNET_ROOT`,
  `DOTNET_SKIP_WORKLOAD_INTEGRITY_CHECK=1`, `DOTNET_CLI_TELEMETRY_OPTOUT=1`, and `AVALONIA_TELEMETRY_OPTOUT=1`.
- **Lean `construct` runtime package.** `packages.x86_64-linux.construct` builds the pure-managed `Construct.Avalonia`
  `.nupkg` (using only `dotnetCorePackages.sdk_10_0` + pinned NuGet deps FOD, never Emscripten) and installs it to
  `share/construct/dotnet/nuget/` alongside `share/construct/avalonia/frame-bootstrap.js`.
- **Project-aware fail-closed toolchain discovery.** `construct dev` and `construct check` resolve `dotnet` from
  `CONSTRUCT_DOTNET_BIN` (falling back to `dotnet` on `PATH`), probe the actual SDK band resolved in the adopter project
  directory (respecting `global.json`) via `dotnet --info` / `dotnet workload list` to verify `wasm-tools` and required
  packs are installed on that active SDK, and pass Construct's local NuGet source automatically. Missing `dotnet` or
  mismatched/missing `wasm-tools` fails closed with exit code 1 and an actionable message naming
  `packages.x86_64-linux.dotnet-wasm` — never downloading workloads into `/tmp` or `TMPDIR`.
- **Offline sandbox native-link, ELF, and Skia render check.** Export `checks.x86_64-linux.avalonia-wasm` building
  Construct's real C# Avalonia conformance fixture (`Avalonia.Browser` + SkiaSharp) inside the offline Nix sandbox using
  `dotnet-wasm` and a pinned NuGet deps FOD, verifying:
  1. Native link inputs actually include `libSkiaSharp.a` and `libHarfBuzzSharp.a` and produce the relinked
     `dotnet.native.*.wasm`.
  2. Packaged `emcc`, `clang`/`wasm-ld`, `node`, and `mono-aot-cross` binaries have `/nix/store` ELF interpreters and pass
     direct execution smoke tests with zero host `nix-ld`.
  3. A headless Skia render check draws the conformance view and produces non-blank pixels.
- Verified-by: `check:verify`

### req-av0006: C# Avalonia functional authoring guideline and conformance example

Ship `knowledge/avalonia/README.md` with `.NET 10 / C# 14` LTS project defaults (`<Nullable>enable</Nullable>`,
`<AvaloniaUseCompiledBindingsByDefault>true</AvaloniaUseCompiledBindingsByDefault>`,
`<WarningsAsErrors>CS8509;CS8524</WarningsAsErrors>`), WebAssembly CJK font bundling guidance (`WithInterFont()` plus
bundled Regular/Bold fallback fonts via `WithConstructFallbackFont`), and rules `A1`–`A8` separating official Avalonia
conventions from Construct opinions and mechanical checks from review-only guidance:

| # | Origin | Rule | Checked |
| --- | --- | --- | --- |
| A1 | Official | Use MVVM + XAML with `CommunityToolkit.Mvvm` (`ObservableObject`, `[ObservableProperty]`, `[RelayCommand]`). | Review |
| A2 | Official | Use compiled bindings everywhere (`x:DataType` on views and `DataTemplate`s; no `ReflectionBinding` or local `x:CompileBindings="False"`). | XAML compiler (`AvaloniaUseCompiledBindingsByDefault=true`); `CONSTRUCT011` inspects `*.axaml` `AdditionalFiles` in analyzer-referenced projects for `ReflectionBinding` and `x:CompileBindings="False"`; `x:DataType` completeness on `DataTemplate`s and UI projects without the analyzer is Review |
| A3 | Official | Keep `*.axaml.cs` code-behind view-only (focus, animation, visual-tree wiring; no domain state or service I/O). | Review |
| A4 | Construct | Author every screen as a `UserControl`; `Window` is only a thin desktop shell. | `CONSTRUCT006` rejects Scenes returning or constructing `Window` |
| A5 | Construct | Model domain data as immutable `record`s and mutually exclusive states as closed hierarchies: on C# 14 mark an `abstract record` with `[ConstructClosed]`, `private T()` (forbidding `public T(T original)`; C# 14 `CS8878` forbids `private` copy constructors on non-sealed records), and nested `sealed record` cases (ending switches with `_ => throw new UnreachableException()` for `CS8509`); on C# 15 use `closed record`. Avoid parallel status booleans. | `CONSTRUCT013` validates `[ConstructClosed]` record structure, rejects external/non-sealed derivations (including copy-constructor derivations) in the compilation, and verifies unconditional type-pattern coverage of every nested case (guarded `when`, partial property patterns, and `_` do not satisfy coverage; cross-assembly enforcement without analyzer is documented as a C# 14 `CS8878` limit); `CS8509`/`CS8524` check enums; parallel booleans by Review |
| A6 | Construct | Keep branching, validation, and transitions in pure static functions; return expected failures as values, not exceptions. | Review |
| A7 | Construct | Keep ViewModels thin (state, commands, injected service calls, pure-logic delegation). | Review |
| A8 | Construct | Inject I/O, clock (`Func<DateTimeOffset>` / `TimeProvider`), randomness, and platform services at the boundary so Scenes construct real Views with `ConstructSceneContext`. | `CONSTRUCT012` rejects `DateTime.Now`/`UtcNow`, `DateTimeOffset.Now`/`UtcNow`, `Random.Shared`, and parameterless `new Random()` in `*.canvas.cs` |

- **Verified source-extracted snippets.** Ship a self-contained C# Avalonia conformance app under
  `packages/conformance/avalonia/` implementing `A1`–`A8` (compiling cleanly under `<WarningsAsErrors>CS8509;CS8524</WarningsAsErrors>`).
  Extract code blocks in `knowledge/avalonia/README.md` from that compiled source and fail `verify-avalonia` on drift or
  broken links.
- **Mechanical analyzer tests.** Ship passing and failing unit tests for every diagnostic `CONSTRUCT001..CONSTRUCT013`,
  including missing `private` constructor, external copy-constructor derivation, adding a new nested case, guarded `when`
  arm, partial property pattern, `x:CompileBindings="False"`, and `ReflectionBinding`.
- **Author skill integration.** Update `skills/construct-author/SKILL.md` to link `knowledge/avalonia/README.md` and
  summarize the C# Avalonia workflow (`*.canvas.cs`, `UserControl` surfaces, `construct check`, `construct dev`) while
  preserving existing React/TS guidance.
- Verified-by: `check:verify`
- Verified-by: `check:verify-avalonia`
