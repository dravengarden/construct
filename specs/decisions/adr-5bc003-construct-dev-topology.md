---
description: Read before changing the owner-run Construct dev process, Canvas registry, routing, or Host admission topology.
---

# ADR: Construct dev topology

## Status

Accepted target topology in approved P2 `chg-m95s0k` (re-approval
checkpoint `9a06bad`). Supersedes only the new-format renderer topology
and routing decisions of [ADR-5bc001](adr-5bc001-review-boundaries.md)
and [ADR-5bc002](adr-5bc002-construct-format.md). Use
`vasco spec history chg-m95s0k` for the approval and eventual closure
lineage.

The local implementation through T11 uses the approved X1 route contract
via a test adapter. X1 was delivered by Columbus `chg-d943yt` at
`58b8dccb`; the real adapter has isolated CLI conformance. Separate
G-route authorization and T12/T13 target-device acceptance remain
pending. This ADR records the decision, not approval of activation or
completion of P2.

## Context

Legacy reviews render published or externally served Storybooks. P1
established the new typed format and portable renderer without changing
that delivery topology. P2 needs a live worktree Canvas without making
the Host or service an adopter build or execution system.

## Decision

- The owner runs one `construct dev` process per canonical worktree,
  using the pinned loopback Vite renderer. Only the owner-run renderer
  evaluates the actual Story/Variant graph. The Host and hardened
  service never spawn adopter builds or dev servers, evaluate adopter
  code, relay interactive commands, or write adopter worktrees.
- The service owns its bounded registry, AST metadata, previews and
  Host assets. The existing agent socket registers the attested owner
  session and fresh incarnation. Live admission requires independent
  verification of the current route and renderer identity. Route or
  lease loss leaves last-good Canvas data read-only; stale sessions
  cannot revive admission.
- The approved X1 target contract (a separate Columbus change) binds
  an exact HTTPS origin and loopback endpoint to the current owner/incarnation.
  Conditional create requires an absent host or idempotent retry of
  the same binding and receipt; compare-delete requires the exact
  receipt and incarnation, so stale cleanup cannot remove a successor.
  Read back the current mapping and revocation independently. There is
  no hostname-only fallback; production admission remains disabled
  until separately authorized route configuration.
- Keep the fixed Host at
  `https://construct.columbus.stormbird.xyz`. A distinct Canvas document
  has an immutable response CSP admitting only its verified dev origin,
  or no renderer origin when offline. Switching or revoking an
  incarnation blocks admission and writes, retires the old documents
  with awaited ACKs (or explicitly failed/discarded slots), then loads
  a fresh same-Host document; never widen an existing CSP.
- Host layout edits use the narrow authorized direct dev endpoint;
  owner-local CLI edits use the same serving writer. The registry
  authorizes current lease/fence/revision admission but never mutates
  adopter files. The worktree-wide mutation lock orders writes and
  successor fence installation.

## Preserved boundaries

Legacy publications, addon identity, JSONC reviews, legacy framing
policy, redirects and the v1 bridge remain unchanged through their
applicable migration phases. The desktop shell remains fixed to the
Host. Agent chat owns design choices and feedback; Construct owns no
worktrees, publication or build orchestration. Columbus owns publisher,
addon, external route contract and activation; Cowboy owns its adoption.
No external route activation or physical-device acceptance is
implied by the local gate. P2 closure still requires the authorized real
route and target-device receipts specified by the approved change.
