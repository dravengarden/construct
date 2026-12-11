---
description: Read before revisiting the original publication-only architecture, review ownership, feedback, or routing decisions.
---

# ADR: Review architecture boundaries

## Status

Accepted; records the surviving decisions in the original plan §15 and
their explicit amendments in revisions §18, §20, §22 and §25.
The publication-only format decision is superseded for new-format
authoring by [ADR-5bc002](adr-5bc002-construct-format.md) in P1; retain
the original publication, chat, service and routing boundaries and
legacy review behavior through their applicable migration phases.
[ADR-5bc003](adr-5bc003-construct-dev-topology.md) records the approved P2
supersession of new-format renderer topology and routing only; its
external integration and acceptance remain pending.

## Context

The tool supplements the existing Storybook and agent workflow with a
device review surface, rather than becoming another build or chat system.

## Decision

- Variants are stories; tweaks are args. No separate variant manifest.
  The later review JSONC file and addon build manifest select and identify
  those stories, rather than defining a new story authoring format.
- Render supplied Storybook documents; the Host and service do not spawn
  build/dev processes or provide a relay. The service never executes
  adopter code or writes adopter worktrees. The later review registry
  permits externally served Storybooks as well as static publications.
  New-format rendering uses the separately owner-run dev topology in
  ADR-5bc003, not a service-owned process.
- Host-to-story interaction uses a per-load MessageChannel, not the service.
  Service-side metadata extraction and snapshot capture are separate.
- The original SQLite feedback and Unix-socket resolve decisions are
  superseded: the agent chat owns all feedback and verdicts. SQLite remains
  the service-owned registry, never a worktree database; agent registry
  operations remain on the Unix socket.
- Keep the full reserved Host name construct.columbus.stormbird.xyz.
  For legacy publications, relax framing only for iframe.html on static
  preview sites, and only for that Host. New-format dev routes follow
  the separate exact-origin admission policy in ADR-5bc003.

## Consequences

The Host and service remain narrow review tooling. Changes to these
boundaries require a new architecture change and explicit decision lineage.
See [Review system](../architecture/review-system.md) and
[Review registry](../domains/reviews.md). The historical
[build plan](../../docs/plan.md#15-decisions-not-to-revisit-during-implementation)
retains the original wording and rationale.
