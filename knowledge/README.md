# Construct knowledge

These notes accompany the Construct format and worktree Canvas. Start with the
[authoring practice](practice/README.md), then use the current major-version
references for [Effect 4](effect/README.md), [the CSF 4 shape](csf4/README.md), and
[Avalonia WebAssembly (C#)](avalonia/README.md).

The repository ships the [construct-author skill](../skills/construct-author/SKILL.md)
alongside the [legacy review skill](../skills/construct/SKILL.md).
P1 examples are real Stories and Scenes rendered both in an interactive
Frame and in a built site. The format gate
checks the links, types, layered examples, lifecycle and small immutable
browser conformance references. This is not the P3 Snapshot product.

For worktree Canvas design briefs, use the
[construct-design skill](../skills/construct-design/SKILL.md).
Its local P2 conformance covers literal Canvas/Variant authoring,
static and renderer checks, comparison and explicit promotion.
Real route delivery and the Hawk desktop trial are recorded in the
[Canvas evidence](../packages/canvas-evidence/README.md). That trial did
not meet the performance envelope; its retest and physical-device
acceptance belong to future changes.

The pinned dependency workspace is [packages](../packages/package.json).
From the Construct checkout, run:

```sh
nix develop -c just verify-format
nix develop -c just verify-canvas
nix develop .#avalonia -c just verify-avalonia
```
