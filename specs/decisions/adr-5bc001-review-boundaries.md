---
description: Read before revisiting the original publication-only architecture, review ownership, feedback, or routing decisions.
---

# ADR: Review architecture boundaries

## Status

Accepted; records the surviving decisions of the original plan and
their explicit amendments. The plan itself is in the Git history.
The publication-only format decision is superseded for new-format
authoring by [ADR-5bc002](adr-5bc002-construct-format.md) in P1; retain
the original publication, chat, service and routing boundaries and
legacy review behavior through their applicable migration phases.
[ADR-5bc003](adr-5bc003-construct-dev-topology.md) records the approved P2
supersession of new-format renderer topology and routing only. Its
route integration is delivered.

## Context

The tool supplements the existing Stories and agent workflow with a
device review surface, rather than becoming another build or chat system.

## Decision

- Variants are stories; tweaks are args. No separate variant manifest.
  The review JSONC file and the manifest of a built site select and identify
  those stories, rather than defining a new story authoring format.
- Render supplied story documents; the Host and service do not spawn
  build/dev processes or provide a relay. The service never executes
  adopter code or writes adopter worktrees.   New-format rendering uses the separately owner-run dev topology in
  ADR-5bc003, not a service-owned process.
- Interaction with a Canvas Frame uses a per-load MessageChannel, not the
  service. A review page gets no message. Snapshot capture is separate.
- The original SQLite feedback and Unix-socket resolve decisions are
  superseded: the agent chat owns all feedback and verdicts. SQLite remains
  the service-owned registry, never a worktree database; agent registry
  operations remain on the Unix socket.
- Keep the full reserved Host name construct.columbus.stormbird.xyz.
  For published sites, relax framing only for iframe.html on static
  preview sites, and only for that Host. New-format dev routes follow
  the separate exact-origin admission policy in ADR-5bc003.

## Consequences

The Host and service remain narrow review tooling. Changes to these
boundaries require a new architecture change and explicit decision lineage.
See [Review system](../architecture/review-system.md) and
[Review registry](../domains/reviews.md).
