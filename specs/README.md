# Construct Living Specs

This directory is the canonical English source of truth for Construct
specifications managed by Vasco SDD (`vasco spec`).

## Structure

- `specs/vasco-spec.ts` — repository area map and bloat limits
- `specs/architecture/` — system boundaries and runtime invariants
- `specs/domains/` — domain behavior and interface contracts
- `specs/ui/` — Host UX and visual language
- `specs/decisions/` — durable architecture decision records
- `specs/changes/` — active change packages; closed history lives in Git
  (`vasco spec history <chg-id>`)

New design work belongs in change packages, not dated plans under docs/.
Living Specs take precedence over legacy design notes in the
[documentation index](../docs/INDEX.md). Host, service, CLI and shared
contracts have area coverage warnings enabled; packaging, desktop and
tooling remain opt-in during initial adoption.

For scoped or architectural changes, use `vasco spec new`, obtain approval
of the canonical change digest, commit the approval checkpoint, implement
and verify, then `vasco spec close` and commit with its emitted trailer.
For an existing-contract fix, update the affected requirements and use
`Vasco-Sync:` where applicable. Use `vasco spec context <paths...>` to find
the owning specs.

## Living Spec index

<!-- vasco:auto-index:start -->

## specs/architecture

- [Construct format](architecture/construct-format.md) — Read before changing Construct's typed story annotations, Fixtures, Scripts, Frame runtime, Canvas format, renderer, or authoring rules.
- [Review system](architecture/review-system.md) — Read before changing repository ownership, publication delivery, the Host bridge, or release boundaries.

## specs/decisions

- [ADR: Review architecture boundaries](decisions/adr-5bc001-review-boundaries.md) — Read before revisiting the original publication-only architecture, review ownership, feedback, or routing decisions.
- [ADR: Construct format](decisions/adr-5bc002-construct-format.md) — Read before changing Construct's story, Fixture, Canvas, runtime, or renderer format boundaries.
- [ADR: Construct dev topology](decisions/adr-5bc003-construct-dev-topology.md) — Read before changing the owner-run Construct dev process, Canvas registry, routing, or Host admission topology.
- [ADR: Avalonia WebAssembly support](decisions/adr-5bc004-avalonia-wasm.md) — Read before changing Construct's Avalonia WebAssembly toolchain, C\# Scene SDK, thumbnail-only overview, or Bridge v2 WASM admission.

## specs/domains

- [Avalonia WebAssembly](domains/avalonia-wasm.md) — Read before changing Construct's Avalonia WebAssembly Scene SDK, Roslyn manifest/analyzers, owner-run dotnet WASM dev server, Bridge v2 WASM bootstrapper, thumbnail-only overview, or Nix dotnet-wasm toolchain.
- [Canvas rendering](domains/canvas-rendering.md) — Read before changing Construct's render store, capture lanes, prerender, render APIs, renderer prebundles, static Canvas overview, warm selection, gesture path, or fluency acceptance.
- [Construct Canvas](domains/construct-canvas.md) — Read before changing worktree Canvases, construct dev, layout sidecars, Variants, promotion, the Host Frame pool, or Canvas removal.
- [Review registry and delivery](domains/reviews.md) — Read before changing review files, registration, validation, service APIs, preview capture, or CLI operations.
- [Story Bar](domains/story-bar.md) — Read before changing the story-owned control declaration, validation, extraction cache, or runtime dispatch.

## specs/ui

- [Host experience](ui/host-experience.md) — Read before changing Host interaction, device presentation, chrome, appearance, or Story Bar layout.

<!-- vasco:auto-index:end -->
