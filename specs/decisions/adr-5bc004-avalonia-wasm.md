---
description: Read before changing Construct's Avalonia WebAssembly toolchain, C# Scene SDK, thumbnail-only overview, or Bridge v2 WASM admission.
---

# ADR: Avalonia WebAssembly support

## Status

Accepted and delivered by `chg-nrs8f1` (approval checkpoint `4e1d280`).
Use `vasco spec history chg-nrs8f1` for the approval and closure lineage.
This extends the web-only format and dev-topology clauses of
[ADR-5bc002](adr-5bc002-construct-format.md) and
[ADR-5bc003](adr-5bc003-construct-dev-topology.md) so Construct supports
Avalonia WebAssembly (`*.canvas.cs`) alongside TypeScript/React Canvases
(`*.canvas.ts`) while keeping all existing web Canvas and legacy review
boundaries unchanged.

## Context

Desktop Avalonia applications need the same live Canvas review workflow as
web applications without maintaining parallel TypeScript wrappers or paying
frame-streaming latency. On 2026-12-22 a local Hawk evaluation compared
`Avalonia.Browser` WebAssembly against headless `.NET` frame streaming:
WebAssembly delivered 13–19 ms clicks, steady 60 fps scrolling, zero
network round-trip latency after load, and public Avalonia APIs only.

## Decision

- **Single-declaration C# Scenes via Roslyn (`Construct.Avalonia`).**
  Adopters declare an Avalonia Canvas and its Scenes once in `*.canvas.cs`
  using `[ConstructCanvas]` and `[ConstructScene]`. A Roslyn incremental
  source generator emits an AOT/trim-safe static dispatch registry and a
  project-level JSON manifest atomically copied to
  `wwwroot/_construct/manifest.json` by MSBuild (`WriteConstructManifest`).
  The service never runs `dotnet` or executes adopter C# code; it
  independently projects sections, `LightAndDark` frame expansion, keys,
  closed assignments, and revisions from the bounded supplied manifest and
  relies on `CanvasVerifier` receipts for runtime semantics.
- **Unified owner-run `construct dev` with immutable generation serving.**
  `construct dev` serves pure-C# worktrees without starting Vite and serves
  mixed TS+C# worktrees on the same single X1 loopback listener and origin
  (denying Vite access to `bin/`, `obj/`, `_framework/`, and `*.canvas.cs`).
  Builds serialize under a dedicated worktree-wide `avalonia-build.lock`
  separate from `WorktreeMutationLock`, validate MSBuild-evaluated inputs
  inside the canonical worktree (rejecting symlinks and ancestor escapes),
  and ingest outputs into an immutable SHA-256 blob store. Entry/runtime JS
  modules stay under generation-bound `/g/<gen>/*` (`no-store`, HTTP 410 on
  eviction); verified binary blobs (`.wasm`, `.dat`, `.icu`, `.pdb`, fonts)
  serve under `/b/<sha256>/<filename>` (`immutable`, verified `.br`/`.gz`,
  fetched via `dotnet.withResourceLoader` with `cache: "force-cache"` + SRI).
- **Bridge Protocol v2 with thumbnail-only overview and on-demand Focus WASM.**
  Avalonia Frames speak exact `BRIDGE_PROTOCOL = 2` (`features: []`, closed
  `playMode: "auto"` assignment, desktop portrait browser boot only, no
  default `clipboard-read`). Overview (`view.mode === "canvas"`) renders
  crisp 1× PNG screenshots captured in `Software2D` mode under isolated
  preview policy version `2` (up to 1920 px / 1 MiB; web stays policy `1`
  at 512 px / 512 KiB) with zero live WASM iframes. Focus/Page mounts one
  live WebGL2 WASM iframe on demand and immediately disposes it on leave.
- **Pinned Nix toolchain separated from `construct.service`.**
  `packages.x86_64-linux.dotnet-wasm` and `devShells.x86_64-linux.avalonia`
  pin `.NET 10` + `wasm-tools` with patched `/nix/store` ELF binaries proven
  offline in `checks.x86_64-linux.avalonia-wasm` (including `libSkiaSharp.a`
  and `libHarfBuzzSharp.a` relinking and a headless Skia render). The main
  `packages.x86_64-linux.construct` package builds only the pure-managed
  `Construct.Avalonia` `.nupkg` using `dotnetCorePackages.sdk_10_0` so
  `construct.service` never pulls Emscripten.
- **Honest C# 14 authoring guideline (`knowledge/avalonia/README.md`).**
  Rules `A1`–`A8` distinguish official Avalonia conventions from Construct
  opinions and mechanical checks from review-only rules. During
  implementation on `.NET 10 / C# 14`, compiler error `CS8878` confirmed
  that `private T(T original)` copy constructors are illegal on non-sealed
  `abstract record` types; `[ConstructClosed]` therefore requires
  `private T()`, forbids `public T(T)`, and uses `CONSTRUCT013` to reject
  external derivations (including copy-constructor derivations) within the
  compilation, documenting C# 15 `closed record` as the cross-assembly fix.

## Preserved boundaries and deferred work

Existing TypeScript `*.canvas.ts` schemas, persisted `canvases.sqlite` rows,
policy version `1` offline preview caches, legacy JSONC reviews,
`hawk-routes` / X1 routing contracts, and `chg-59y4vh` React runtime remain
untouched and rollback-compatible. F#/FuncUI, multi-window popups, mobile
devices, Safari/WKWebView, Avalonia Variants/Flows, Story Bar/runtime
controls, AOT WASM, Hawk deployment (`columbus`), and downstream adopter
migrations (`nexadesk`) remain separate future changes.

## Consequences

Requirements `req-av0001`–`req-av0006` live in
[Avalonia WebAssembly](../domains/avalonia-wasm.md), alongside updated
requirements in [Construct Canvas](../domains/construct-canvas.md),
[Review registry and delivery](../domains/reviews.md),
[Host experience](../ui/host-experience.md), and
[Review system](../architecture/review-system.md). Author C# Avalonia
Canvases using the [Avalonia guideline](../../knowledge/avalonia/README.md)
and [construct-author skill](../../skills/construct-author/SKILL.md).
