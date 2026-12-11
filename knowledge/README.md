# Construct knowledge

These notes accompany the P1 format packages. Start with the
[authoring practice](practice/README.md), then use the current major-version
references for [Effect 4](effect/README.md) and [CSF 4](csf4/README.md).

The repository ships the [construct-author skill](../skills/construct-author/SKILL.md)
alongside the existing review skill. P1 examples are real Stories and Scenes
rendered both in Storybook and by the Construct adapter. The format gate
checks the links, types, layered examples, lifecycle and small immutable
browser conformance references. This is not the P3 Snapshot product.

The pinned dependency workspace is [packages](../packages/package.json).
From the Construct checkout, run:

```sh
nix develop -c just verify-format
```
