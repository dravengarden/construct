---
description: Read before changing Construct's story, Fixture, Canvas, runtime, or renderer format boundaries.
---

# ADR: Construct format

## Status

Accepted for P1 by `chg-nsbkf8` (approval checkpoint `a57f28d`),
implementing the approved redesign proposal `chg-r4vyjb`
and S1 evidence `chg-t5w5eb` ([results](../../spike/s1/RESULTS.md)).
Use `vasco spec history chg-nsbkf8` for the approval and closure lineage.
This supersedes only the
format decision in [ADR-5bc001](adr-5bc001-review-boundaries.md); the existing
publication and operational contracts remain in force through their
applicable migration phases.

## Decision

- Story, Fixture, Scene, Script, Canvas, Section, Frame, Variant and
  Snapshot form the authoring vocabulary. Stories and Scenes remain real
  CSF 4 exports; Construct's typed extensions and static Canvas references
  replace the publication-only format decision, not Storybook itself.
- Own one app runtime with explicit Live or Frame seeding. Bind Layers and
  their provenance at construction; validate the complete selected Fixture
  graph before acquisition. Named alternatives replace before acquisition.
  Each Frame has a Registry and acquisition Scope; each evaluation has a
  separate cancellation lifetime. Missing services never fall back to Live.
- Share the real CSF 4 annotations and lifecycle in the native and React
  portable consumers. Give each mount a new generation; distinguish
  Frame teardown from beforeAll's document release. P1 resets via remount,
  and a fresh capture document installs its clock before adopter evaluation.
- Source AST indexing is non-executing. The closed literal Canvas and Bar
  grammars yield references and metadata, not loaded adopter modules.
  Only a renderer evaluates stories and the value DSL.
- Keep the framework-neutral core and authoring graph separate from the
  React adapter. Gate the locked packages, examples, lifecycle and strict
  browser references before accepting dependency changes.

## Preserved boundaries and later phases

The legacy review JSONC, external Storybook publications, addon build
identity and v1 behavior remain intact. The agent chat owns decisions and
feedback; Construct owns neither worktrees nor publication/build orchestration.
Host-to-story interaction stays direct, not a service relay, and the
service never executes adopter code or writes adopter worktrees. The
existing registry/socket, reserved Host and activation ownership remain
in force. [ADR-5bc003](adr-5bc003-construct-dev-topology.md) supersedes
only the new-format renderer topology and routing, not the P1 format.

The P2 topology and its real route integration are delivered. The Hawk
desktop performance trial did not meet its envelope and awaits a retest
in a future change. P3 adds the product
Snapshot and interaction-test workflows;
P1 conformance references do not certify that product. P4 covers adoption
and legacy retirement.

## Consequences

The verified P1 requirements are integrated into [Construct format](../architecture/construct-format.md)
and the existing Living Specs at closure of the approved change package. Author using
the [Construct practice](../../knowledge/practice/README.md) and
[construct-author skill](../../skills/construct-author/SKILL.md).
