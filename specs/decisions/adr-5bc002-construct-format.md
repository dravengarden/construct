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

Amended on 2026-12-29: Construct keeps the shape of CSF 4 and drops Storybook.
Running its factories, `composeStory` and its build as the second consumer had
no use of its own: Construct already owned the runtime, the devices, the Host and
the checks. It cost adopters hundreds of packages, a slower build, a pinned
workaround for cleanups that Storybook keeps per document, and a second lifecycle
to compare with. The lifecycle it had is recorded and still gated.

## Decision

- Story, Fixture, Scene, Script, Canvas, Section, Frame, Variant and
  Snapshot form the authoring vocabulary. Stories and Scenes are
  exports of the CSF 4 shape, from factories that Construct owns. No Storybook
  package is installed, built or run, by Construct or by an adopter.
- Own one app runtime with explicit Live or Frame seeding. Bind Layers and
  their provenance at construction; validate the complete selected Fixture
  graph before acquisition. Named alternatives replace before acquisition.
  Each Frame has a Registry and acquisition Scope; each evaluation has a
  separate cancellation lifetime. Missing services never fall back to Live.
- Share one Story runtime between the interactive Frame and the built static
  site. The site carries a manifest, so no reader runs it to know its content. Give each mount a new generation; distinguish
  Frame teardown from beforeAll's document release. P1 resets via remount,
  and a fresh capture document installs its clock before adopter evaluation.
- Source AST indexing is non-executing. The closed literal Canvas and Bar
  grammars yield references and metadata, not loaded adopter modules.
  Only a renderer evaluates stories and the value DSL.
- Keep the framework-neutral core and authoring graph separate from the
  React adapter. Gate the locked packages, examples, lifecycle and strict
  browser references before accepting dependency changes.

## Preserved boundaries and later phases

The review JSONC remains intact. The agent chat owns decisions and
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
