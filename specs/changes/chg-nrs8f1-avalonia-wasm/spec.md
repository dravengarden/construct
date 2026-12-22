# Construct: Avalonia WebAssembly support and C# authoring guideline

## Context

Construct currently supports React/TypeScript Canvases (`*.canvas.ts` served by an owner-run Vite dev server) and legacy
published Storybooks. On 2026-12-22 the owner evaluated Avalonia (.NET desktop GUI) support against real NexaDesk screens
(`ui/NexaDesk.App`) and compared two interactive architectures on Hawk:

| Metric (Hawk local trial, 2026-12-22) | Avalonia WebAssembly (`Avalonia.Browser`) | Headless `.NET` frame streaming |
| --- | --- | --- |
| Interaction latency | **13–19 ms** click | ~60 ms typing, ~110 ms scroll (HD) |
| Scrolling | **60 fps** steady | Noticeably stuttery |
| Network sensitivity | None after initial load (~8 MiB gzipped) | Every input/frame round-trips |
| First open | 1.3–1.8 s | 0.2–1 s |
| Memory (4 live Frames simultaneously) | 520–560 MiB in browser | ~350 MiB on Hawk |
| Edit-to-pixels loop | **8.9 s** incremental Debug (down from 23–48 s Release publish) | Seconds + server restart |
| Avalonia API stability | Public `Avalonia.Browser` single-view API | Relied on internal Avalonia input APIs |

The owner selected **WebAssembly** and approved the v1 scope:

1. **One command to start (`construct dev`)** with automatic rebuild and live Frame refresh on save (~9 s warm loop).
2. **Declare Scenes once in C#** (`*.canvas.cs`); Construct lists sections and Frames on the Canvas automatically with no
   hand-written TypeScript `.canvas.ts`, `.stories.tsx`, or `.view.tsx` wrappers.
3. **Overview uses screenshots; opening a Frame loads WebAssembly** so memory stays bounded regardless of Scene count.
4. **Pinned Nix toolchain** replacing the temporary `TMPDIR` `wasm-tools` installation.
5. **C# functional MVVM guideline and self-contained conformance app** (real `UserControl` screen compiled to WebAssembly
   and verified end-to-end inside Construct; downstream NexaDesk adoption is deferred to a separate change).

Five gaps in Construct currently block formal delivery:

- Worktree discovery, `storyReferenceSchema`, `canvasSourceSchema`, `layoutPath`, and `construct dev`/`check` accept only
  `*.canvas.ts` and unconditionally start Vite.
- `CanvasDocument` auto-mounts up to six live iframes on desktop Canvas overview (exhausting memory for WASM), and
  `useCanvasPreviews` caps requests at the first 64 members.
- `CanvasVerifier` scales preview captures down to a 512 px max edge (`512 KiB` cap), which makes text unreadable when an
  overview renders screenshots without live iframe replacement.
- `construct dev` notifies `construct.service` of rebuilds only on the 5-second `dev-renew` heartbeat (adding up to 5 s
  to edit-to-pixels latency), and `dotnet build` writes `wwwroot/` in place, racing with active browser loads.
- No pinned Nix `dotnet` + `wasm-tools` derivation, C# Scene SDK/source generator, or C# authoring guideline exists.

### Explicit non-goals (v1)

- **F# / Avalonia.FuncUI**: deferred until C# proves daily value.
- **Multi-window / popup dialogs** (`Window`, `ConsentDialog`, `SessionWindow`, `ToolbarWindow`): unsupported in single-view
  `Avalonia.Browser`; each reviewed surface must be authored as a `UserControl` Scene.
- **Mobile / tablet devices, Safari / WKWebView, and touch/mobile IME**: v1 targets desktop catalogue devices on Hawk/desktop
  browsers only.
- **Avalonia Variants (`variants()`, `construct promote`) and Flows (`flow: [...]`)**: v1 compares named C# Scenes side by side.
- **Story Bar, live runtime controls, virtual keyboard emulation, and synchronized scroll**: Avalonia Frames advertise
  `features: []` on Bridge Protocol v2.
- **WebAssembly AOT compilation (`RunAOTCompilation=true`)**: interpreter Debug mode is used for the interactive dev loop.
- **Legacy JSONC reviews, `hawk-routes` / Caddy / X1 routing contract, and `chg-59y4vh` React runtime**: unchanged; this
  change does not depend on `chg-59y4vh` and can land in either order.
- **NexaDesk adoption (`dravengarden/nexadesk`)**: deferred to a separate future change after Construct's own Avalonia
  WASM runtime, pinned Nix toolchain, C# guideline, and conformance app are complete and verified.

## Options & Trade-offs

| Question | Options | Choice |
| --- | --- | --- |
| Interactive runtime | Headless `.NET` frame streaming; `Avalonia.Browser` WebAssembly | **WebAssembly.** Measured 13–19 ms clicks, 60 fps scroll, zero network round-trip latency, and public APIs only. |
| Overview screenshots | Second headless `net10.0` (`Avalonia.Headless`) project; existing `CanvasVerifier` capturing WASM in `capture` mode | **Existing `CanvasVerifier` + `CanvasPreviewCache` at native 1× resolution.** One build target (`net10.0-browser`), identical Skia WASM + bundled fonts, reuses `RuntimeReceipt` and SQLite cache/purge (with a separate policy version `2` so web/TS policy version `1` offline caches remain intact), and switches to `BrowserRenderingMode.Software2D` in `capture` mode. |
| Scene declaration & discovery | Hand-written `.canvas.ts` wrappers; hand-rolled TypeScript parser for C#; `*.canvas.cs` + Roslyn incremental source generator | **`*.canvas.cs` + Roslyn incremental source generator.** Zero TypeScript wrappers, zero reflection (AOT/trim-safe), zero second C# parser drift. `construct dev` supplies the bounded project manifest slice; `service` independently recomputes sections, theme expansion, member keys, assignments, and revisions from that manifest without running `dotnet`, and relies on `CanvasVerifier` receipts for runtime C# semantics. |
| Dev server & origin topology | Separate `construct avalonia-dev` / 4 origins (`nexadesk-wasm-1..4`); unified `construct dev` on the existing single X1 dev origin | **Unified `construct dev` on one X1 dev origin.** Overview mounts zero live WASM iframes and Focus/Page mounts one, so one origin suffices. Zero `hawk-routes`, Caddy, or response CSP changes; pure C# worktrees skip Vite, while mixed worktrees serve both on one loopback listener with Vite denied access to `bin/`, `obj/`, `_framework/`, and `*.canvas.cs`. |
| Rebuild speed & immutable asset serving | `dotnet publish -c Release` (23–48 s) + server restart; hardlinks into `bin/`; incremental `dotnet build -c Debug --no-restore` + content-addressed blob store + generation-bound JS module tree + immediate `dev-renew` | **Incremental Debug + split generation/blob store.** Entry HTML, `dotnet.js`, `dotnet.runtime.js`, and relative-import JS modules (including Avalonia's `JSHost.ImportAsync` via `FrameworkAssetPathResolver`) stay on generation-bound `/g/<gen>/*` (`no-store`); verified binary/data payloads (`.wasm`, `.dat`, `.icu`, `.pdb`, `.symbols`) are stored by SHA-256 in `/b/<sha256>/*` and fetched via `dotnet.withResourceLoader` with `cache: "force-cache"` + SRI integrity so unchanged 9 MiB `dotnet.native` blobs skip network transfer across edits. |
| Nix toolchain packaging | User-local `TMPDIR` `dotnet workload install`; bundle Emscripten into `construct.service`; separate `packages.dotnet-wasm` + lean `Construct.Avalonia` `.nupkg` in `packages.construct` | **Separate `dotnet-wasm` output + lean `construct` package.** Keeps `construct.service` free of ~1.5 GB Emscripten closure. FOD pins exact `wasm-tools` workload packs and `autoPatchelfHook` removes host `nix-ld` reliance so offline `nix flake check` passes with real SkiaSharp native WebAssembly relinking and a headless Skia render check. |
| Target framework (v1) | `.NET 11 / C# 15` (`closed record`, STS); `.NET 10 / C# 14` (LTS) | **`.NET 10 / C# 14` LTS in v1.** Proven with `Avalonia.Browser` and matches existing `.NET 10` LTS Avalonia apps. Guideline uses `[ConstructClosed]` on `abstract record` with both `private T()` and `private T(T original)` copy constructors + nested `sealed record`s, checked by Roslyn analyzer `CONSTRUCT013` for exhaustive switches, with `_ => throw new UnreachableException()` so `CS8509` stays an error. |
| Screen root element | Build-time XAML string replacement (`<Window` -> `<UserControl`); author screens as `UserControl` | **Author screens as `UserControl`** hosted inside a thin `Window` shell (rule A4), eliminating the fragile XAML string rewriting used in the NexaDesk trial. |

## Decision & Invariants

1. **Preserve the Construct trust boundary.** `construct.service` and the Host never spawn `dotnet`, run Roslyn, execute
   adopter code, or write adopter worktrees. Only the owner-run `construct dev` and `construct check` processes build the
   adopter project, under the existing attested peer-UID, canonical worktree, single X1 route, and immutable Host response
   CSP boundaries. The service independently reconstructs positive Avalonia Canvas projections from the bounded supplied
   manifest and relies on `CanvasVerifier` receipts (never unverified index metadata) for runtime validity.
2. **Keep Bridge Protocol v2 intact on the wire.** Avalonia WASM Frames speak the existing `BRIDGE_PROTOCOL = 2` protocol
   (`construct-init`, `hello` with `features: []`, `mounting`, `ready`, `awaitIdle`, `freeze`, `dispose` for both `frame`
   and `document` scopes, `render-error`). No new wire message types, no default `clipboard-read` delegation, and no
   weakening of origin/parent/assignment checks.
3. **Single C# source of truth, separated reference schemas, and collision-free layout.** Every Avalonia Scene is declared
   once in `*.canvas.cs` via `[ConstructCanvas]` and `[ConstructScene]`. The Roslyn source generator emits both the
   AOT-safe dispatch table and the project-level JSON manifest grouped by `*.canvas.cs` path. Existing TS `storyReferenceSchema`
   and TS `comparison` `LayoutKey` schemas stay untouched; Avalonia uses a separate closed `avaloniaSceneReferenceSchema`
   (`*.canvas.cs` + kebab-case `sceneId`) and discriminated member branch. `*.canvas.layout.json` stays the sibling layout
   sidecar (`req-cp2003`); sibling `Foo.canvas.ts` and `Foo.canvas.cs` in the same directory are rejected everywhere so
   two Canvases never share a layout sidecar, and C# layout writes reject when source/project inputs drifted since the
   last published build.
4. **Thumbnail-only overview, on-demand live WASM, uniform desktop enforcement.** Frames with `overviewMode: "thumbnail"`
   (required for `renderer: "avalonia-wasm"`) never enter the live `CanvasPool` in overview mode. Opening Focus or Page
   admits at most one live WASM iframe; leaving Focus awaits `disposeDocument` and removes the iframe to release browser
   memory. Overview thumbnails are captured at crisp native 1× viewport resolution (up to 1920 px max edge, 1 MiB PNG cap)
   under Avalonia's separate preview policy version (`2`), leaving web/TS policy version `1` caches intact, and
   `useCanvasPreviews` queues all visible members progressively without dropping members past index 64. Desktop-only boot
   constraints (`kind === "desktop"`, `orientation === "portrait"`, `shell === "browser"`) and the single legal closed
   Avalonia assignment (`playMode: "auto"`, no args/fixtures/selection/globals) are enforced across Roslyn, service
   validation, Host URL/storage restoration, `admissionFor`, dev `/__construct/v2/frame`, bootstrap, and `CanvasVerifier`.
5. **Non-blocking control plane, bounded MSBuild evaluation, and immutable serving.** `/__construct/v2/identity` and
   `/__construct/v2/index` answer from in-memory state and never wait on `dotnet build`. `construct dev` and
   `construct check` evaluate actual expanded MSBuild inputs/imports/outputs (rejecting worktree escapes or symlinks),
   serialize `dotnet build` under a dedicated worktree-wide `avalonia-build.lock` (separate from `WorktreeMutationLock`),
   keep `NUGET_PACKAGES` in a stable owner-private cache while isolating `DOTNET_CLI_HOME`/`TMPDIR` in `cacheDir`, install
   signal cancellation before initial build, ingest verified outputs into an immutable SHA-256 blob store (verifying
   `.br`/`.gz` decompressed bytes), watch sibling `*.canvas.layout.json` independently of C# builds, and shut down
   dev-private MSBuild server nodes cleanly on exit.
6. **Pure, reproducible Nix delivery.** `packages.x86_64-linux.dotnet-wasm` pins `.NET 10` SDK + `wasm-tools` packs and
   patches native ELF binaries so builds (including native Emscripten/SkiaSharp relinking) succeed inside offline Nix
   sandboxes without host `nix-ld`. `construct dev` / `check` probe the actual resolved project SDK (respecting
   `global.json`) and fail closed with an actionable Nix diagnostic when `dotnet` or `wasm-tools` is absent.
7. **Honest C# guideline enforcement.** `knowledge/avalonia/README.md` separates official Avalonia conventions from
   Construct opinions and distinguishes compiler/Roslyn-checked rules from review-only rules. Never claim more static
   enforcement than exists.

## C# Avalonia authoring guideline (reference example for `knowledge/avalonia/README.md`)

Normative rules `A1`–`A8` live in `req-av0006` below (so they remain intact in `specs/domains/avalonia-wasm.md` after
closure). The example below is compiled and verified under `<Nullable>enable</Nullable>`,
`<AvaloniaUseCompiledBindingsByDefault>true</AvaloniaUseCompiledBindingsByDefault>`, and
`<WarningsAsErrors>CS8509;CS8524</WarningsAsErrors>` in `packages/conformance/avalonia/`; `knowledge/avalonia/README.md`
extracts its snippets directly from that source:

```csharp
using System.Diagnostics;
using Construct.Avalonia;

// Domain (A5, A6 — C# 14 LTS closed hierarchy checked by CONSTRUCT013)
[ConstructClosed]
public abstract record ConnectState
{
    private ConnectState() { }
    private ConnectState(ConnectState _) { } // blocks synthesized protected copy constructor
    public sealed record Idle : ConnectState;
    public sealed record Connecting : ConnectState;
    public sealed record Connected(string Host) : ConnectState;
    public sealed record Failed(string Reason) : ConnectState;
}

public static class ConnectLogic
{
    public static string StatusText(ConnectState state) => state switch
    {
        ConnectState.Idle => "Enter an address",
        ConnectState.Connecting => "Connecting…",
        ConnectState.Connected c => $"Connected to {c.Host}",
        ConnectState.Failed f => f.Reason,
        _ => throw new UnreachableException(), // required for CS8509 on C# 14; CONSTRUCT013 checks every case
    };
}
```

```csharp
// Single-declaration Canvas & Scenes in Connect.canvas.cs (req-av0001)
[ConstructCanvas("Connect example", DefaultDevice = "desktop-1280")]
public static partial class ConnectCanvas
{
    [ConstructScene("connect-idle", Section = "Connect", Title = "Idle", Themes = ConstructThemes.LightAndDark)]
    public static Control Idle(ConstructSceneContext ctx) =>
        new ConnectView { DataContext = new ConnectViewModel(new ConnectState.Idle(), new FakeConnector(ctx)) };

    [ConstructScene("connect-failed", Section = "Connect", Title = "Failed", Themes = ConstructThemes.LightAndDark)]
    public static Control Failed(ConstructSceneContext ctx) =>
        new ConnectView { DataContext = new ConnectViewModel(new ConnectState.Failed("Auth failed"), new FakeConnector(ctx)) };
}
```

## Migration / Compatibility

- **Backward-compatible schema evolution and clean rollback.** Existing TS `storyReferenceSchema`, TS `comparison`
  `LayoutKey` schema, and TS `CanvasSource`/`PublicCanvas`/`IndexedMember` wire and SQLite shapes remain **byte-identical**
  (omitting `renderer` and `overviewMode`, retaining `preview`, and keeping preview policy version `1`). Avalonia Canvases
  use a distinct discriminated branch (`renderer: "avalonia-wasm"`, `overviewMode: "thumbnail"`, `project: "*.csproj"`,
  `avaloniaSceneReferenceSchema`, and Avalonia preview policy version `2`), with `avaloniaManifest` stripped before
  `PublicCanvas`. Verify both persisted TS rows and offline TS preview caches survive upgrade and rollback cleanly.
- **Pure TypeScript / legacy adopters untouched.** Worktrees with only `*.canvas.ts` never invoke `dotnet` and require no
  `.NET` installation. Legacy JSONC reviews and `construct.service` runtime closure are unchanged.
- **Independent of `chg-59y4vh`.** No changes to `packages/construct-react/` or Storybook runtime code; `chg-59y4vh` and
  `chg-nrs8f1` can be implemented and closed in either order.
- **Repository ownership and rollout sequence:**
  - `construct` (`dravengarden/construct`): this change is **fully self-contained inside Construct**. It delivers
    `Construct.Avalonia`, JS bootstrapper, core/CLI/service/Host changes, `nix/dotnet-wasm.nix`, `knowledge/avalonia/`,
    `skills/construct-author/`, the C# conformance app, and `verify-avalonia`. At closure of `chg-nrs8f1` (`T7`),
    manually integrate `req-av0001..req-av0006` into `specs/domains/avalonia-wasm.md` (listed in `spec.ts` `targets` and
    registered in `specs/vasco-spec.ts`), update the modified Living Specs, record `specs/decisions/adr-5bc004-avalonia-wasm.md`
    (explicitly noting the web-only clauses of `ADR-5bc002` and `ADR-5bc003` extended to support Avalonia WASM alongside
    web Canvases), and run `vasco spec close chg-nrs8f1`.
  - Downstream Hawk deployment (`columbus`: bumping the `construct` flake input and exposing `dotnet-wasm` in Hawk's
    owner environment) and adopter migrations (`nexadesk`) are separate follow-up changes and do not block closing
    `chg-nrs8f1`.
- **Rollback.** Revert commits in Construct; omitted default fields and unchanged web preview policy version `1` preserve
  existing TS `canvases.sqlite` rows and `canvas-previews.sqlite` offline fallbacks under the prior strict schema.

## Task breakdown

| Task | Depends on | Work |
| --- | --- | --- |
| T1 | — | Pin Nix `.NET 10` + `wasm-tools` toolchain (`nix/dotnet-wasm.nix`, `packages.dotnet-wasm`, `devShells.avalonia`) with FOD workload packs and `autoPatchelfHook`; prove pure offline sandbox execution (including native SkiaSharp relinking, `/nix/store` ELF interpreter checks, direct tool smoke tests, and a headless Skia render check) without host `nix-ld`. |
| T2 | T1 | Build `packages/construct-avalonia/` (`Construct.Avalonia` runtime library with `ConstructSceneView.ReadyAsync` / `ctx.Track` + `FrameworkAssetPathResolver`, Roslyn incremental source generator + `CONSTRUCT001..CONSTRUCT013` analyzers, `CustomAdditionalCompileOutputs` -> MSBuild `WriteConstructManifest` target, `frame-bootstrap.js` with split `/g/<gen>` vs `/b/<sha256>` `withResourceLoader` + `cache: "force-cache"` + SRI + mid-mount `dispose` cancellation) with unit tests for every diagnostic, closed-record copy-ctor/new-case/guarded-arm failures, and incremental manifest cleanup. |
| T3 | — | Extend `packages/construct-core/` and `shared/` schemas (separate `avaloniaSceneReferenceSchema` and discriminated `avalonia-wasm` member/Canvas branch preserving byte-identical TS schemas, `.canvas.cs` discovery + sibling basename collision rejection + layout path derivation, `AvaloniaManifest` schema, single legal closed Avalonia assignment, uniform desktop-only boot validation, separate Avalonia preview policy version `2` with 1920 px / 1 MiB bounds keeping web policy version `1`, 30 s max / 25 s WASM verifier deadline). |
| T4 | T2, T3 | Implement owner-side Avalonia support in `cli/canvas/` (`construct dev` unified loopback dispatch skipping Vite for pure C# repos and denying Vite access to `bin/`/`obj/`/`_framework/`/`*.canvas.cs` in mixed repos, MSBuild-evaluated bounded worktree input closure, persistent `NUGET_PACKAGES` + `project.assets.json` validation, `avalonia-build.lock` shared by `dev` and `check`, early SIGTERM/SIGINT cancellation during initial build, isolated warm MSBuild server + clean shutdown, immutable SHA-256 blob store with verified `.br`/`.gz` + `/g/<gen>` & `/b/<sha256>` routes + `Vary: Accept-Encoding, Sec-Fetch-Dest` + `frame-ancestors 'none'`, independent `*.canvas.layout.json` watcher + C# pre-commit input staleness check, immediate coalesced `dev-renew`, separate input fingerprint vs runtime `graphDigest`, and `construct check <file.canvas.cs>`). |
| T5 | T3 | Update `service/` (`canvas-index.ts` independent positive projection from supplied Avalonia manifest + strict TS rollback compatibility test, `canvas-verifier.ts` 1× capture scaling + 25 s WASM deadline + closed Avalonia assignment & desktop-only checks, `canvas-previews.ts` per-policy version `1`/`2` + 1 MiB PNG / 64 MiB cache bound + upgrade/rollback offline fallback test) and `host/src/canvas/` (`CanvasDocument.tsx` thumbnail-only overview + on-demand Focus/Page WASM + immediate dispose on leave, `previews.tsx` progressive queue for >64 visible frames, `view.ts` & `device-controls.tsx` desktop-only enforcement across URL/storage/picker, no default `clipboard-read` on `pool.ts`). |
| T6 | T2, T4, T5 | Add real C# conformance app (`packages/conformance/avalonia/` linking `Avalonia.Browser` + native SkiaSharp), `knowledge/avalonia/README.md` (with source-extracted snippets), `skills/construct-author/SKILL.md` updates, `nix/package.nix` `.nupkg` + bootstrapper installation, `checks.avalonia-wasm` (verifying `libSkiaSharp.a`/`libHarfBuzzSharp.a` link inputs, packaged tools, and headless Skia render), and `just verify-avalonia`. |
| T7 | T6 | Pass full Construct gate (`just verify`, `just verify-avalonia`, `nix build`, `nix flake check`), measure warm edit-to-pixels loop (<= 10 s), second-load cached transfer bytes, and live-browser overview/Focus/dispose behavior on `packages/conformance/avalonia/`, write `adr-5bc004-avalonia-wasm.md`, integrate `req-av0001..req-av0006` into `specs/domains/avalonia-wasm.md`, and close `chg-nrs8f1`. |

## Delta

### ADDED req-av0001: Single-declaration C# Avalonia Scenes and Roslyn manifest generation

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

### ADDED req-av0002: Owner-run Avalonia WASM dev loop and immutable generation serving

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

### ADDED req-av0003: Avalonia WASM Bridge v2 runtime and deterministic capture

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

### ADDED req-av0004: Thumbnail-only overview and on-demand WASM admission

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

### ADDED req-av0005: Pinned Nix .NET WebAssembly toolchain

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

### ADDED req-av0006: C# Avalonia functional authoring guideline and conformance example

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
| A5 | Construct | Model domain data as immutable `record`s and mutually exclusive states as closed hierarchies: on C# 14 mark an `abstract record` with `[ConstructClosed]`, both `private T()` and `private T(T original)` copy constructors, and nested `sealed record` cases (ending switches with `_ => throw new UnreachableException()` for `CS8509`); on C# 15 use `closed record`. Avoid parallel status booleans. | `CONSTRUCT013` validates `[ConstructClosed]` record structure, rejects external/non-sealed derivations in the compilation, and verifies unconditional type-pattern coverage of every nested case (guarded `when`, partial property patterns, and `_` do not satisfy coverage; cross-assembly enforcement without analyzer is documented as a C# 14 limit); `CS8509`/`CS8524` check enums; parallel booleans by Review |
| A6 | Construct | Keep branching, validation, and transitions in pure static functions; return expected failures as values, not exceptions. | Review |
| A7 | Construct | Keep ViewModels thin (state, commands, injected service calls, pure-logic delegation). | Review |
| A8 | Construct | Inject I/O, clock (`Func<DateTimeOffset>` / `TimeProvider`), randomness, and platform services at the boundary so Scenes construct real Views with `ConstructSceneContext`. | `CONSTRUCT012` rejects `DateTime.Now`/`UtcNow`, `DateTimeOffset.Now`/`UtcNow`, `Random.Shared`, and parameterless `new Random()` in `*.canvas.cs` |

- **Verified source-extracted snippets.** Ship a self-contained C# Avalonia conformance app under
  `packages/conformance/avalonia/` implementing `A1`–`A8` (compiling cleanly under `<WarningsAsErrors>CS8509;CS8524</WarningsAsErrors>`).
  Extract code blocks in `knowledge/avalonia/README.md` from that compiled source and fail `verify-avalonia` on drift or
  broken links.
- **Mechanical analyzer tests.** Ship passing and failing unit tests for every diagnostic `CONSTRUCT001..CONSTRUCT013`,
  including missing `private` copy constructor, external derivation, adding a new nested case, guarded `when` arm,
  partial property pattern, `x:CompileBindings="False"`, and `ReflectionBinding`.
- **Author skill integration.** Update `skills/construct-author/SKILL.md` to link `knowledge/avalonia/README.md` and
  summarize the C# Avalonia workflow (`*.canvas.cs`, `UserControl` surfaces, `construct check`, `construct dev`) while
  preserving existing React/TS guidance.
- Verified-by: `check:verify`

### MODIFIED req-5bc001 @ sha256:a9f56a8b727e: Product and ownership boundary

Construct reviews published stories and owns a typed CSF 4 extension, Canvas format (supporting both TypeScript
`*.canvas.ts` and C# Avalonia `*.canvas.cs` WebAssembly Canvases), renderer libraries, `Construct.Avalonia` SDK/analyzers,
and indexer. Agent chat owns design decisions and feedback; Construct owns no worktrees, publication or build orchestration.
Repo owns Host, review service, CLI, desktop, format packages, `Construct.Avalonia`, and Nix packaging (including
`packages.dotnet-wasm`); Columbus owns publisher, Apple-device addon, Hawk routing/activation; Cowboy its adoption.

- Legacy Variants are stories; tweaks are args. The review file selects existing stories. New Canvases reference real CSF 4
  Stories/Scenes and Variant globs (`*.canvas.ts`) or single-declaration C# Avalonia Scenes (`*.canvas.cs`, req-av0001),
  not a parallel story or mockup format.
- Host/service do not spawn builds, `dotnet`, or dev servers or relay Host-to-story interaction; the service never executes
  adopter code. Published/external Storybook delivery is unchanged. The owner-run per-worktree `construct dev` is the
  new-format renderer process, not a service-owned build system; register it over the agent socket and frame only its
  verified route (req-cp2002).
- Verified-by: `check:verify`

### MODIFIED req-cp2001 @ sha256:d60eb76cd0d5: Worktree-scoped Canvas identity and safe resolution (req-cx0001, req-cx0008)

Select one canonical Git worktree root in the owning user's process; resolve explicit CLI paths relative to its cwd, accepting
absolute paths only inside that root. Normalize source identities to canonical worktree-relative paths (case-sensitive, no
URL or shell interpretation). Validate every Canvas, sibling layout, Story source, literal glob, descriptor, MSBuild-evaluated
Avalonia project input/import/output and override destination at its consuming boundary: component-wise containment, existing
regular source files, permitted suffixes, no dependency/generated/.git paths or cross-worktree/symlink escapes. Do not follow
directory symlinks in discovery or write paths. Use race-safe directory-relative handles or equivalent containment checks at
actual open/rename; fail closed when unavailable. A missing layout destination must have a valid contained parent; writes are
limited to the derived sidecar or explicit promotion plan. No arbitrary path from a Host message, unvalidated module alias,
subprocess shell interpolation or service file-write API.

Discover sorted `*.canvas.ts` and `*.canvas.cs` paths in the worktree, excluding dependency/build/cache/.git/drafts/obj
trees (and C# project `bin/` build outputs). Derive the sibling layout sidecar as `name.canvas.layout.json` from either
`name.canvas.ts` or `name.canvas.cs`; reject any directory containing both `name.canvas.ts` and `name.canvas.cs` at
discovery, explicit CLI resolution, and index validation so two Canvases can never share a layout sidecar. For `*.canvas.ts`,
keep existing `storyReferenceSchema` (`*.stories.*` + JS identifier) and TS comparison keys untouched; resolve a relative
Story ref to its explicit permitted source suffix (or exactly one matching .stories.ts/.tsx file for an extensionless ref);
reject ambiguity, and enumerate direct matching Variant descriptors from literal Canvas-relative globs. For `*.canvas.cs`,
resolve the owning `.csproj`, MSBuild-evaluated contained input closure, and Roslyn-generated manifest per req-av0001/2;
use the separate `avaloniaSceneReferenceSchema` (`{ module: "<relative>.canvas.cs", exported: "<kebab-scene-id>" }`) and
`project: "<relative>.csproj"` on the discriminated Avalonia member branch.
Bound input and output:
at most 128 Canvases/worktree, 512 semantic entries/Canvas, 128 Variant descriptors/group, 1 MiB/file and 5 MiB per index/source
response, 64 KiB mutation request. Reject over-limit input with typed repairable diagnostics; no silent truncation as valid.
The P1 parser still takes only supplied text and emits original refs/locations, never resolves/imports Story modules.
The CLI/dev resolves permitted references and reads explicitly identified text for static annotation/descriptor checks (or
validated Roslyn manifests for `*.canvas.cs`); only the owner-run renderer evaluates or compiles adopter code. Service parses
bounded supplied TS text and independently reconstructs Avalonia Canvas projections from the bounded supplied manifest slice
without arbitrary filesystem paths, imports, or spawning compilers.

Registry identity separates stable opaque Canvas id (owner uid + canonical worktree + relative Canvas path) from fresh dev
incarnation, monotone index revision of the registered manifest, Canvas semantic revision of the indexed document/member keys,
per-member sourceRevision (its declared Story/Scene/ref/inputs/metadata digest), scoped graph revision and layout byte revision.
Section/Frame/member ids derive from stable semantic tuples (req-cp2003), not array index, title slug collision, port or absolute
path in a URL. Reorder alone keeps identity, rename creates a new semantic key; unrelated index/layout changes keep unaffected
member source/graph identity and do not expire their previews or live documents. Reject ambiguity rather than first-match selection.
- Verified-by: `check:verify`

### MODIFIED req-cp2002 @ sha256:d15baf98e27b: Owner-run dev process and registered route lifecycle (req-cx0008)

`construct dev` starts one owner-run loopback renderer server in the selected worktree as its owning user: pinned serve-only
Vite middleware when `*.canvas.ts` Canvases are present, the Avalonia WASM builder/blob-backed snapshot handler (req-av0002)
when `*.canvas.cs` Canvases are present, or both dispatched behind one loopback listener for mixed worktrees (with Vite
denied `bin/`, `obj/`, `_framework/`, and `*.canvas.cs` via `server.fs.deny` and no fallback from `/__construct/v2/avalonia/*`).
Use the actual P1 CSF/React adapter for TS Canvases and the pinned `.NET` WebAssembly toolchain (req-av0005) for Avalonia
Canvases; never download JS packages or `.NET` workloads automatically. TS renderer and type checks take shared packages from
the installed format workspace; Avalonia projects consume `Construct.Avalonia` from the installed local NuGet directory,
keep `NUGET_PACKAGES` in a stable owner-private cache, and coordinate builds with `construct check` under a dedicated
worktree-wide `avalonia-build.lock` separate from `WorktreeMutationLock`. Host and hardened service never spawn `construct dev`
or `dotnet`, evaluate adopter modules, relax home write protection, memory/task bounds, or become a proxy for commands.
Service owns its registry, bounded indexes/previews and Host assets.

Use closed `dev-register`, `dev-renew`, `dev-unregister` and `dev-authorize-layout-commit` on the agent socket. Bind owner to
kernel peer uid (allowlist and canonical worktree ownership), not request identity. Registration supplies worktree, fresh
incarnation, loopback endpoint, exact routed HTTPS origin and verifiable route receipt. Independently verify the configured
read-only route registry maps that origin to this owner-run endpoint and the fixed renderer identity endpoint proves this
incarnation; an unverified/unreachable/mismatched route is not live. No registration by arbitrary origin string or suffix.
At most one active incarnation per owner/worktree and one per route origin; re-register same identity idempotently, reject
conflicting active claims. Return opaque session lease and durable monotone writeFence (req-5bc007); renew every 5 seconds
with 20-second server-monotonic expiry (and allow immediate coalesced renewal when a build or layout change completes so
updates reach the Host promptly). An unanswered route command is retried within the current lease; a refusal or expiry ends
dev with a stated reason and nonzero status. Only current owner/lease renews, authorizes layout commit or unregisters. Stale session/
revision cannot revive a source; restart saved sessions offline. Route/lease loss revokes live admission and new write admission,
retains last-good read-only data; an already-admitted commit settles under the worktree lock (req-cp2003).
New incarnation installs its fence under the worktree lock before write-ready (req-cp2003).

The user process requests its per-server `hawk route` through the X1 conditional adapter (req-5bc003), not hostname-only Add/Remove.
T2/T3a fake implements the target conditional contract, including rejecting stale deletes/creates after successor registration.
X1 contract approval precedes adapter work; verified X1 delivery precedes real binding completion. Probe only
the fixed identity/index endpoints of a route verified against the trusted registry before registering it as live. Install
signal cancellation before startup so interrupting an initial Avalonia build stops active `dotnet` children and shuts down
dev-private MSBuild servers before releasing locks or cache. Ready means bind + verified route + accepted initial bounded
index response (after initial Avalonia builds settle when `*.canvas.cs` is present); individual invalid/missing Canvas
records are local statuses, not denial of valid sibling Canvases. Handle failure/stop by retiring the session, ceasing new
work, shutting down dev-private MSBuild build servers, and releasing only its own route/control resources by conditional
receipt/incarnation deletion. A crash expires the lease; no service process killing, arbitrary route deletion or automatic
resurrection. No weaker route fallback.

Expose fixed versioned dev endpoints: GET `/__construct/v2/identity`, GET `/__construct/v2/index` (bounded source/index/layout
snapshot, always served from in-memory state without blocking on builds, with independent sibling `*.canvas.layout.json`
watching in pure-C# worktrees), GET `/__construct/v2/frame/<graph-id>` (registered graph only, closed validated boot
environment and opaque assignment identity, not a filesystem path), GET/HEAD
`/__construct/v2/avalonia/<project-id>/{g/<gen>/*,b/<sha256>/*}` (strictly manifest-listed generation JS/entry assets and
verified immutable content-addressed binary blobs with verified `.br`/`.gz`, `Vary: Accept-Encoding, Sec-Fetch-Dest`,
`frame-ancestors 'none'`, closed MIME allowlist, no `.html`, no document/embed `Sec-Fetch-Dest`, and no Vite fallback),
and POST `/__construct/v2/layout`. The renderer entry is internal Host/preview delivery, not a product capture URL/API.
Except the verified registration probe above, the service fetches only the current registered origin and allowed read
endpoints with bounded deadlines/bytes, no redirects or arbitrary source URLs. For `*.canvas.ts` it parses supplied Canvas
and explicitly identified preview/story/descriptor text using non-executing AST readers; for `*.canvas.cs`
(`renderer: "avalonia-wasm"`) it verifies `source.sha256 === hashBytes(source.text)` and `avaloniaManifest` matches that
source digest, then **independently reconstructs** `sections`, `LightAndDark` theme expansion, `members`, `member.id`,
`key`, closed Avalonia `assignment`, `semanticRevision`, and `sourceRevision` from the bounded supplied manifest JSON,
rejecting any mismatch, extra member, sibling basename collision, non-desktop device, Variant, Flow, or Bar claim (noting
explicitly that the service does not execute C# and relies on `CanvasVerifier` receipts for runtime semantics). It publishes
validated revision/status/metadata (omitting `renderer`/`overviewMode` on web Canvases for rollback compatibility), never
adopter source or raw manifest text to Host API; distinguish static-only from actual renderer receipt (req-5bc008). Publish
separate semantic/member/graph/layout revisions; invalid Variant or failing Avalonia build is local status. Legacy review
registry/API/route remain unchanged. Source and geometry changes notify the Host via its existing event stream.

Reviewer API remains exact same-origin/CSRF/fetch-metadata checked; layout is a direct narrow Host-to-dev request with exact
Host origin/CORS, method/body schema and short-lived unforgeable capability bound to current session and Canvas (obtained via
the authenticated reviewer API, bound also to writeFence and expiring no later than lease). No credentials in URLs/logs/last-good data.
CLI layout uses the owner-only local dev control channel and same writer, not a service filesystem operation. Frame routes
allow only the renderer document to be framed by the fixed Host, never top-level Host navigation to adopter origin.
Use Canvas-specific response CSP and safe document switch/revocation in req-5bc003, not dynamic widening. Gate local route
double in `just verify`; actual authorized route/socket lifecycle after X1/G-route requires final receipt (T13).
- Verified-by: `check:verify`
- Verified-by: manual:owner-authorized real dev route and agent socket acceptance receipt (T13)

### MODIFIED req-cp2003 @ sha256:fc796cae164a: Committed layout sidecar and single writer (req-cx0001, req-cx0008)

For `name.canvas.ts` or `name.canvas.cs` derive `name.canvas.layout.json` only as its sibling (rejecting sibling
`name.canvas.ts` and `name.canvas.cs` basename collisions before discovery, resolution, or mutation). Closed JSON schema:
`{ "version": 1, "positions": [{ "key": LayoutKey, "x": Number, "y": Number }] }`. LayoutKey is a tuple
`["section", sectionTitle]`, `["frame", sectionTitle, frameTitle]`, or
`["comparison", sectionTitle, storyModule, storyExport, literalGlob, member]` (canonical worktree-relative TS Story module
using the untouched `storyReferenceSchema`, literal Canvas-relative glob; member is reserved "base" or canonical relative
Variant descriptor path). Avalonia Canvases use only `section` and `frame` keys in v1.
Unique keys, at most 4096 entries within 1 MiB, finite coordinates in logical Canvas px
(abs <= 1000000). Section coordinates relative to Canvas; member/frame coordinates relative to their Section. Device dimensions,
pan/zoom, selection and applied runtime state do not live in layout. Missing positions use deterministic semantic-order defaults;
unmatched prior positions are ignored but retained, not rewritten on read/reorder/temporary errors. Invalid JSON/schema returns
diagnostic with exact raw-byte SHA-256 and last-good read-only; never silently reset.

Use one serving dev writer for Host and CLI: `{ canvasId, semanticRevision, layoutRevision, edits }` with bounded closed
set-position/remove-key edits, exact stable keys; removal is explicit (can clean existing stale entries), no arbitrary file path.
Host transforms drag pointer to logical positions in memory, submits once on drag end, no writes for pan/zoom or each move.
`construct layout <canvas.ts|canvas.cs> --json` reads current positions/revision; `--edit --json` reads the bounded edit from
stdin and submits it to the same dev (owner-local). Offline read/check may inspect the sidecar; no offline edit.
No running dev, stale identity/revision or invalid sidecar means no ordinary writes. Use one owner-private OS-backed cross-process
mutation lock keyed by canonical worktree, stable across incarnations/briefs (also promotion/fence handoff), not an in-process mutex.
Registry revokes old lease before successor fence; new incarnation installs durable current writeFence and becomes write-ready
under this lock. Request admission is insufficient: under lock compare request semanticRevision/layoutRevision to current
semantic index and exact layout-byte hash (missing sentinel), repeat at final commit admission immediately before invoking rename
with lease/incarnation/fence validation. For `*.canvas.cs`, do not spawn `dotnet build` under the mutation lock; instead
verify synchronously before final commit admission that no build is dirty or in-flight for that project, sibling collision
state is unchanged, and every `*.canvas.cs` raw SHA-256 and watched project input matches the published build snapshot,
rejecting stale or dirty state with conflict (`409`) without mutating the sidecar. Obtain bounded one-use registry commit
authorization for that session/fence/Canvas/revision ordered against lease retirement and expiring no later than lease. If
retirement wins the ordering, reject authorization. Grant expiry bounds one-time commit admission only, not filesystem
completion time: consume the grant at final validated admission while it is still valid. Reject admission on cached
authority, expired/unavailable grant or changed raw bytes; no grant reuse or extension. A transaction admitted within
validity may complete or roll back under the same lock even after expiry.
The successor must not install its fence or become write-ready until the admitted old transaction has finished (committed or
rolled back). Never an old commit after new write-ready. Reject stale HTTP capability and old owner-local CLI endpoint equally.
Return conflict/current state, not last-write-wins, no writes on failure.
Explicit `--repair --confirm --json` (req-5bc008) replaces an invalid sidecar only via the same writer/lock/fence/commit check:
expected semantic revision + exact current raw-byte SHA-256 + complete valid replacement document from stdin. Missing confirmation,
changed hash or invalid replacement rejects; no partial repair, blind rewrite or offline Git-conflict exception.
Canonically sort by serialized key, indent two spaces and final newline, retain untouched entries, no rewrite for identical bytes.
Use validated contained parent/regular file, same-directory temp + flush/atomic rename/parent flush and cleanup; failure leaves prior bytes.
Report actual persisted revision after success. No service writes, no auto-commit; sidecars are ordinary committed worktree files.
- Verified-by: `check:verify`

### MODIFIED req-cp2006 @ sha256:a5d41a208df1: Real Host pool, lifecycle admission and preview identity (req-cx0004, req-cx0008)

Use real Host Canvas/DeviceStage/focus/page with bounded iframe-element pool. Each slot has independent desired assignment
and current registration/session + source/graph revision + document id + Frame generation + request identity; states include
reserved, mounting, ready, retiring and failed. No adopter code in Host, no shared-document Frames. Cap counts live, mounting,
reserved and retiring slots (no hidden overflow); prioritize focus/selected frames and visible candidates deterministically.
Members with `overviewMode: "thumbnail"` (including all `avalonia-wasm` Frames) are excluded from overview live pool admission
and are admitted only when opened in focus or page mode (req-av0004); leaving focus immediately retires and awaits document
disposal for that slot. `useCanvasPreviews` progresses through all visible/eligible members in bounded batches rather than
truncating at 64 members.
Prewarm only bounded slots/assets; retain last-good thumbs/placeholders until matching ready. During active pan/pinch/scroll
gesture coalesce desired changes and defer expensive mount/navigation/swap/HMR/layout work until settle; urgent revoked source
teardown is not permission to admit another frame. Start with one expensive admission at a time, stagger and adapt only within
measured envelope (req-cp2008). Bounded pending queue drains after settle without starving focus.

Actual Host owns exact-origin/source v2 channel and applies req-5bc002 / req-cp1005 (and req-av0003 for `avalonia-wasm`). On
retirement invalidate admission immediately, cancel/await command work, keep port until appropriate ACK. Same-graph interactive
document reuse only after successful Frame teardown and verified reset with new generation; different graph/revision/boot
environment, capture, `avalonia-wasm` Frames, or unsafe globals require awaited document close then new document. Failed/nonsettling
cleanup marks slot failed before discarding it, never reuses its document or claims finalizers succeeded. No readiness/applied
state from stale port/revision/request; reset pending controls on replacement. Retain P1 explicit remount for input updates,
no in-place assumption. Source removal/lease loss/index errors/HMR invalidate only affected assignments; an index-only reorder
or unrelated member/layout change does not reload a matching document or disable its valid controls. Existing bounded backoff
and four automatic reloads per frame per minute (req-5bc00h) apply; local status/details/manual retry, do not obscure stage
centre or crash siblings.

The bounded headless job navigates an **internal Host-origin parent**, never directly to renderer iframe.html. Service-issued
one-use job id binds current route/assignment; parent has exact CSP and one sandboxed iframe. Reuse T3b admission client: exact
origin/source init+hello, matching ready, awaitIdle/freeze in capture mode (halting further capture-clock/RAF ticks until
disposal), capture only frame thumbnail, await document-dispose ACK/release before publishing. Online mount check uses same
admission/idle/dispose receipt without image. Never relax renderer parent/origin checks, closed Avalonia assignment checks
(`playMode: "auto"` only), or desktop-only `avalonia-wasm` boot validation. For `overviewMode: "thumbnail"` members, capture
at native 1× viewport resolution up to 1920 px max edge within a 1 MiB PNG bound under dedicated preview policy version `2`
(with up to 25 s verifier job deadline for `avalonia-wasm` cold boot, capped at 30 s in `verificationJobSchema`, and a 64 MiB
bounded `canvas-previews.sqlite` cache); retain policy version `1` and existing 512 px / 15 s defaults for `overviewMode: "live"`
web Frames so existing TS offline caches stay valid. Failure/no ACK/late identity means no current result; close failed job.
Bounded jobs/bytes/deadline, no arbitrary navigation, adopter execution in service or live relay. Key/match full normalized
assignment+boot digest per req-5bc009, no transient state capture or one-shot replay. Prior image explicitly stale or
placeholder. Internal service-owned job only, no public capture/control API, baseline update, Snapshot CLI/verdict/diff.
- Verified-by: `check:verify`

### MODIFIED req-5bc005 @ sha256:ccbd3e01b3ce: Reproducible delivery

Use the pinned Nix shell and locked dependencies. The Linux package ships Host assets, compiled CLI/service, schema, skills,
`Construct.Avalonia` local NuGet/bootstrapper assets, and Construct knowledge. Verify the local gate before committing; Hawk
deployment builds run on Hawk, never OVH. Native desktop acceptance is separate from the Linux gate.

- The package.json name and Nix pname are `construct`. Flake outputs `packages.x86_64-linux.construct` and
  `packages.x86_64-linux.default` designate the same package. Install Host assets, schema, skills, knowledge (`knowledge/avalonia/`
  alongside existing trees), `share/construct/dotnet/nuget/Construct.Avalonia.*.nupkg`, and
  `share/construct/avalonia/frame-bootstrap.js` under `share/construct`; ship `skills/construct/SKILL.md`, name `construct`,
  `skills/construct-author/SKILL.md`, name `construct-author`, and `skills/construct-design/SKILL.md`, name `construct-design`.
- Export `packages.x86_64-linux.dotnet-wasm` and `devShells.x86_64-linux.avalonia` separately (req-av0005) so `construct.service`
  does not pull the Emscripten/WASM SDK closure, while offline `checks.x86_64-linux.avalonia-wasm` proves pure Nix sandbox
  compilation with verified native SkiaSharp relinking (`libSkiaSharp.a`/`libHarfBuzzSharp.a`), `/nix/store` ELF tool smoke
  checks, and a headless Skia render check without host `nix-ld`.
- The canonical binary is `construct`. Also ship a `storybook-canvas` compatibility wrapper (retained in P2) that prints one deprecation
  line to stderr and execs Construct with the original arguments.
- Keep `nixosModules.default`. The NixOS module uses `services.construct` with the same option set, with a renamed-option module from
  `services.storybook-canvas` to `services.construct`. The systemd unit is `construct.service`; StateDirectory and RuntimeDirectory are
  both `construct`.
- Before service start, copy prior state from `/var/lib/storybook-canvas` into an empty `/var/lib/construct` as in the previous
  migration. Preserve migration from `/var/lib/storybook-review` when there is no Canvas state to copy. Never overwrite nonempty
  destination state; retain the old directories for rollback.
- Verify the locked format packages, builds, lint/import graph, native and portable conformance, deterministic browser references and
  knowledge gate in `just verify`; retain `verify-format`, `verify-canvas`, and add `verify-avalonia` for `Construct.Avalonia`,
  C# conformance, and Avalonia dev/bridge/overview integration. Ship the locked P2 dev/renderer/index/CLI assets and check
  installed layout; keep Nix package builds reproducible/offline.
- `construct-design` teaches brief -> parallel private drafts -> check/dev Canvas -> feedback/selection in chat -> explicit promote
  plan/apply -> recheck, alongside `construct-author` (covering both TS/React and C# Avalonia) and official Storybook skills.
  Gate its links and executable examples. No automatic winner, external route activation, adoption, product Snapshot or
  recording workflow.
- Verified-by: `check:verify`

### MODIFIED req-5bc006 @ sha256:5308c38c0d4a: Agent-owned review definition

A JSONC file at an agent-chosen path defines a review with stable id, title,
bare HTTPS Storybook origin, and optional description and boards. Boards
select CSF files or titles, variants select stories in author order; omitted
boards include all boards, drafts first. Validate syntax and shape with
repairable line/column or JSON-path diagnostics and resolve references
against the Storybook index. The published schema and CLI example must agree.
The schema id is `construct/review.schema.json`, with the installed schema
under `share/construct`. Existing review files need no content migration.

Alongside legacy JSONC reviews, a Canvas is a real `*.canvas.ts` or `*.canvas.cs` document and optional sibling
`*.canvas.layout.json`, identified by its canonical worktree-relative path (rejecting sibling `<Name>.canvas.ts` and
`<Name>.canvas.cs` basename collisions). For `*.canvas.ts`, Sections/Frames and literal Variant/Flow membership are semantic
code (req-cp1006); for `*.canvas.cs`, Sections and Frames are declared once in C# via `[ConstructCanvas]`/`[ConstructScene]`
and projected by the Roslyn source generator (req-av0001). Layout positions are separate committed data. Use the safe
consuming CLI resolver and bounded diagnostics (req-cp2001/3), not service execution of adopter code or a second mutable
review manifest. Legacy schema/example and review id rules are unchanged.

- Verified-by: `test:tests/reviewConfig.test.ts::resolves titles, files, variant order, and notes; drafts first when omitted`
- Verified-by: `test:tests/reviewConfig.test.ts::gives AI-repairable errors: paths, unknown keys with suggestions, and hints`
- Verified-by: `test:tests/example.test.ts::the JSON schema parses and lists the same top-level keys`
- Verified-by: `check:verify`

### MODIFIED req-5bc008 @ sha256:62d2c10479f5: Separate reviewer and agent surfaces

The reviewer uses the same-origin HTTP API and event stream; enforce origin,
fetch metadata and CSRF checks. Agent registration, unregistration and
navigation use the Unix socket with kernel-attested peer uid admission,
not a client-supplied identity. The `construct` CLI exposes check,
register, list, show, open and unregister; open returns a shareable HTTPS
URL and a `construct://` deep link and can navigate already-open Hosts.
Keep validation failures machine-readable.

The default agent socket is `/run/construct/agent.sock`.
`CONSTRUCT_SOCKET` overrides this path, with `STORYBOOK_CANVAS_SOCKET`
honored as a fallback.

P2 adds closed dev-register/dev-renew/dev-unregister and dev-authorize-layout-commit agent-socket operations with
peer-uid/session authorization (req-cp2002/3); commit authorization does not write files.
`construct dev` runs as the owning user. `construct check <canvas.ts|canvas.cs> --offline --json` reports separate static
AST/path/type/authoring (or C# compile/Roslyn analyzer/manifest under `avalonia-build.lock` for `.canvas.cs`) status and
runtime `not_run`; a successful static-only check may exit 0 but is explicitly static-only, never fully valid.
Without offline, check requires actual matching ready/idle/document-dispose receipts from the T3b verified renderer client for
each checked member, bound to current source/graph (including the canonical Avalonia runtime-asset `graphDigest`) and
complete normalized assignment/boot digest (req-5bc009, req-cp2006).
Report runtime pass/fail/unavailable separately; online success/fully valid requires static pass AND current runtime pass for
every checked member, absent/stale/failed receipt cannot yield success.
Runtime unavailable/timeout (including missing pinned `dotnet` / `wasm-tools` toolchain on the project's resolved SDK) is
operational failure (exit 1); invalid checked input/graph or C# compiler/analyzer error is invalid (exit 2), with typed
diagnostics. This is mount validity, not a P3 interaction/visual verdict. Service static metadata and typecheck/build alone
never count as render evidence.
Use explicit `construct list --canvas`, `show --canvas <id-or-path>` and `open --canvas <id-or-path>` source selectors
(accepting `.canvas.ts` or `.canvas.cs` paths locally and sending only registered ids). Legacy invocations/output remain
unchanged; dev unregisters only its current owner session. New links carry opaque Canvas/Frame ids, never arbitrary origin/path (req-5bc004).
`construct layout <canvas.ts|canvas.cs> --edit --json` submits a bounded revisioned JSON edit from stdin to that serving dev's
owner-only local control endpoint; Host drag edits go directly to its authorized HTTP endpoint.
`construct layout <canvas.ts|canvas.cs> --repair --confirm --json` is explicit invalid-sidecar repair via the same writer:
stdin gives expected semantic revision, exact raw-byte SHA-256 and complete valid replacement document (req-cp2003). No offline repair.
`construct promote <variant>` plans and explicitly applies chosen source replacement (req-cp2005; TS Variants only in v1).
Machine-readable JSON diagnostics, 0 success / 1 operational error / 2 invalid input or usage, including missing/offline/conflict;
preserve legacy commands and exit codes.
The service is neither writer nor relay for layout, interactive commands or promotion; no live dev means no layout mutation.

- Verified-by: `test:tests/service.test.ts::refuses cross-origin, cross-site, and token-less requests`
- Verified-by: `test:tests/service.test.ts::rejects peers outside the uid allowlist`
- Verified-by: `test:tests/service.test.ts::CLI: check, register, list, show, open (navigates), unregister`
- Verified-by: `check:verify`

### MODIFIED req-5bc009 @ sha256:df0b44818511: Device and build consistency

Use per-variant explicit device choices, then story declarations, then
board defaults. Snapshot capture and canvas layout use the same device
selection. Cache snapshots by build, story, device and appearance, and report
source changes (including index changes without a new build id) so the Host
can refresh in place.

New-format named Frames use their declared catalogue device unless explicitly changed by the reviewer (restricted to desktop
devices, portrait orientation, and browser shell for `avalonia-wasm` across URL/storage/picker/admission/dev/verifier in v1);
comparison members use one group device (req-cp2007), with shared orientation/shell/theme controls. The actual renderer, Host
geometry and bounded preview capture use the shared T1a closed normalization of the **entire** assignment and boot
environment. Digest canonical JSON (sorted keys, normalized defaults/finite values) including Story/Scene export, Variant,
effective args, globals, selected Fixture slots/presets, play mode and full supported boot options: catalogue
device/orientation/shell, actual viewport/DPR, locale, timezone, theme, mode, epoch and animation policy. Source/graph
revision identifies nonserialized seeds/Layer code or compiled Avalonia WASM runtime-asset digests, not raw runtime objects.
Pin or reject any environment/assignment field not supported by that schema; never silently omit variation.
Preview key is session/member source/graph revision + SHA-256 of full normalized assignment and capture boot environment +
per-mode preview policy version (`1` for `overviewMode: "live"` web Frames so existing offline TS caches remain valid across
upgrade/rollback; `2` for crisp 1× `overviewMode: "thumbnail"` captures up to 1920 px / 1 MiB). Runtime receipts use the same
complete normalization for their actual mode. Match the actual reported effective inputs and boot digest on ready; where
defaults can only resolve in the renderer, do not infer a valid effective key from static metadata or hit a different prior
cache entry. Publish only under the verified effective identity and current revision. Never reuse an image or live assignment
as current for a different identity; a prior image may remain explicitly stale. Invalidate affected caches on source/draft/index
change without losing navigation or unrelated last-good views. These are internal preview thumbnails only, not P3 Snapshot
artifacts or verification verdicts.

- Verified-by: `test:tests/canvas.test.ts::canvas cells follow each variant`
- Verified-by: `test:tests/service.test.ts::pollStorybooks detects /index.json changes even when buildId stays constant`
- Verified-by: `check:verify`

### MODIFIED req-5bc00f @ sha256:89269dedfabf: Canvas and staged views

Canvas provides a pannable/zoomable overview of variant/device snapshots, with selected live frames on desktop for
`overviewMode: "live"` web Frames and static crisp screenshots only for `overviewMode: "thumbnail"` Frames (`avalonia-wasm`,
req-av0004). Focus stages the chosen device below the controls and mounts the live Frame on demand (including WebAssembly);
leaving Focus immediately disposes `overviewMode: "thumbnail"` live Frames. Page mode fills desktop tabs in review mode and
emulates mobile device geometry for web Frames. Raw-story links open without review mode. Keep navigation and appearance
stable through republish; live and snapshot schemes match the Host unless overridden by the app.

Phones and tablets support touch navigation, bounded live frame budgets and a compact phone dock for web Frames. Use real
input on touch hosts, rather than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom. Legacy
device emulation uses addon geometry and applied keyboard overlap, not competing layout rules. Support orientation, safe areas
and browser/PWA/native shell modes. The legacy virtual keyboard follows editable focus or the reviewer's explicit mode; draw
bridge-applied overlap, with native shell geometry resizing the frame. New-format web stages use the shared catalogue and live
focus/keyboard/applied overlap (req-cp1007); `avalonia-wasm` stages in v1 enforce desktop catalogue devices, portrait
orientation, browser shell, and Light/Dark appearance across URL/storage restoration and controls.

Open registered Canvas documents in the existing dotted/glass Host, with semantic Sections/Frames, committed positions and
local Variant/build status tiles; drag persists only at gesture end via the serving dev, offline is last-good read-only (req-cp2003).
Every new-format live Frame is an iframe; use the bounded pool, thumbnails, off-gesture admission/swaps and explicit teardown
(req-cp2006/8). Keep focus/page navigation and selected appearance/device stable across revisions; use explicit comparison and
Flow controls (req-cp2007) where supported, not a new design surface or another feedback tool.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/keyboard.ts`, `host/src/capability.ts`,
`host/src/canvas/CanvasDocument.tsx`, `host/src/canvas/view.ts`, `host/src/canvas/previews.tsx`.
- Verified-by: `check:verify`

## Verification

- `nix flake check` passes including `checks.x86_64-linux.avalonia-wasm` (offline sandboxed build of the conformance app
  verifying `libSkiaSharp.a`/`libHarfBuzzSharp.a` native relinking into `dotnet.native.*.wasm`, `/nix/store` ELF
  interpreters + direct `emcc`/`clang`/`node`/`mono-aot-cross` smoke tests with zero host `nix-ld`, and a headless Skia
  render producing non-blank pixels).
- `just verify` and `just verify-avalonia` pass:
  - Roslyn source generator & `CONSTRUCT001..CONSTRUCT013` analyzer passing/failing tests: enum `ConstructThemes.LightAndDark`,
    `CustomAdditionalCompileOutputs` recovery when generated files are deleted, removing the last scene, no-op rebuild,
    missing `private` copy constructor, external derivation, adding a new nested case, guarded `when` arm, partial property
    pattern, `x:CompileBindings="False"`, and `ReflectionBinding`.
  - `knowledge/avalonia/README.md` snippet/link extraction check.
  - Pure-C# and mixed-worktree `construct dev` tests: sibling `Foo.canvas.ts`/`Foo.canvas.cs` collision refusal, Vite
    refusal of direct `bin/`/`obj/`/`_framework/`/`*.canvas.cs` reads in mixed worktrees, MSBuild-evaluated worktree
    containment (rejecting ancestor `Directory.Build.props` or symlink escapes), immutable blob-store resilience against
    MSBuild in-place `O_TRUNC` overwrites and failed rebuilds, `.br`/`.gz` decompressed-byte integrity, HTTP 410 on evicted
    `/g/<gen>/*`, `Vary: Accept-Encoding, Sec-Fetch-Dest` and `frame-ancestors 'none'` on asset responses, persistent
    `NUGET_PACKAGES` across dev restart and alternating `dev`/`check` runs, `avalonia-build.lock` coordination, early
    SIGTERM/SIGINT cleanup during initial build, independent `*.canvas.layout.json` watching without C# rebuild, and C#
    pre-commit layout staleness rejection (`409`).
  - Service tests: independent positive projection from supplied Avalonia manifest, rejection of mismatched members/source
    hashes, closed Avalonia assignment (`playMode: "auto"` only) and desktop-only enforcement across admission/dev/verifier,
    mid-`mounting` `dispose(scope: "document")` cancellation, finite `ReadyAsync`/`ctx.Track` + delayed/non-settling scene
    failure + repeated-capture determinism tests, crisp 1× `CanvasVerifier` preview capture (policy version `2`), and
    upgrade/rollback backward compatibility for persisted TS `canvases.sqlite` rows and policy version `1` offline previews.
  - Host tests: zero live WASM iframes in overview, progressive preview scheduling with >64 simultaneously visible frames,
    immediate `disposeDocument` on leaving Focus, desktop-only restoration from phone URL/localStorage preferences, and
    absence of default `clipboard-read` delegation.
- Zero orphan `dotnet` / MSBuild / Roslyn compiler processes remain after `construct dev` exits (including interruption
  during initial restore/build, SIGTERM, SIGINT, or lease loss).
- Independent design reviews ran on 2026-12-22 (`call-mhhf5j7y` Astra 6.3 Medium; `call-vwqrkr6w` Astra 6.3 Max,
  user-requested); this revision addresses all concrete findings from both rounds.
- End-to-end conformance acceptance in Construct (`T7`) against `packages/conformance/avalonia/`: `construct dev` starts
  in one command; `construct check` passes online with verified runtime receipts; overview renders crisp 1× screenshots
  with zero live WASM iframes; opening Focus mounts live interactive WASM (typing, button/command state transitions,
  ThemeVariant switching); warm XAML/C# edit-to-pixels completes in <= 10 s on a quiet Hawk with unchanged native WASM
  blobs hitting browser cache (`force-cache`) on reload; leaving Focus disposes the WASM iframe cleanly.
- Verified-by: `check:verify`
