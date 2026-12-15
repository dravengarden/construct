# Controlled removal of offline Canvas registrations

## Goal

Let an owner forget one offline Canvas in Construct without altering its project. Keep P2 last-good retention
(req-5bc007 in chg-m95s0k) until explicit removal. The Canvas domain target is reserved for P2 closure.
No bulk selectors, automatic expiry, browser delete control or live override.

## Owner decisions

- Require an owner-only preview and confirmed revision for each id. Titles repeat on Hawk and even an offline
  record can belong to an active worktree. An open browser alone should not block cleanup.
- Make removal final. The service holds derived data. A new verified dev registration can republish surviving
  sources under the same id, but cannot restore a discarded last-good view if the tree is gone.
- Approve this contract separately from the later Hawk cleanup checkpoint below.

## Delta

### ADDED req-cr0001: Exact owner-confirmed Canvas removal

Discover with existing `construct list --canvas --json`. Accept only
`construct canvas remove <id> --dry-run [--json]` or
`construct canvas remove <id> --confirm --revision <digest> [--json]`.
Use shared/canvasNavigation.ts canvasIdSchema (literal `canvas:` plus 64 lowercase hex digits).
Reject paths, names, prefixes, wildcards, extra arguments, duplicate, unknown or mixed flags before dispatch.

In service/socket.ts accept only strict shapes `{op:"canvas-remove",id,dryRun:true}` and
`{op:"canvas-remove",id,confirm:true,revision}`. Use the existing admitted Unix peer and match its kernel uid
to canvas_worktrees.owner_uid for either mode on an existing row. No body identity, reviewer mutation API or prompt.
Return the existing socket envelope and expose result or error code/message via CLI JSON. Exit zero for success,
2 for usage and 1 for service failures. Use invalid for malformed requests, forbidden for wrong owner,
not_found for absent preview, unavailable for unreadable state or storage failure. A well-formed apply against
an absent id succeeds as `{id,outcome:"absent"}` with no effects, including after a lost reply.

Preview returns the list summary plus `eligible`, nullable `blocker`, `revision` and the final loss of registration,
last-good data and thumbnails. Compute `sha256:<64 lowercase hex>` over canonical JSON of [persisted Canvas,
worktree write_fence]. The fence advances even when re-registration repeats identical content and indexRevision.
Under CanvasRegistry.exclusive, inspect the current worktree lease and row for both modes. Any unexpired session,
including pending write readiness or degraded source, blocks as live. Otherwise require offline status (blocker
not_offline). Preview never mutates state. Apply rechecks immediately before mutation, fails with the blocker
or stale on digest mismatch and requires a fresh preview after change. Never stop dev or alter a lease.
- Verified-by: check:verify

### ADDED req-cr0002: Final registry and preview retirement

Within that serialized operation, first purge only matching canvas_id rows in canvas-previews.sqlite
(requests cascade), then delete exactly that canvas_records row including saved index and layout projection
in canvases.sqlite. These are separate WAL databases. On purge failure keep the registration. On interruption
between commits only disposable previews may be lost. Retry with the same revision if unchanged. Fence pending
capture, cache reads and stale fallback against retirement and successor registration, including asynchronous
receipt validation. An absent Canvas cannot serve or repopulate a thumbnail.

Preserve siblings, worktree fences and incarnation history. Never touch worktree files (including *.canvas.ts,
*.canvas.layout.json, Stories and drafts), Git, routes, telemetry or legacy snapshots. P1/S1 examples indexed
as Canvas records use the same rules, including spike/s1/review.canvas.ts. Actual JSONC reviews remain separate
under req-5bc007 and req-5bc008. Only existing `construct unregister <review-id>` hides those registrations.
Never fall through to review lookup.

After commit return `{id,outcome:"removed"}` and emit one `canvas-removed` SSE invalidation with id
(no synthetic dev session). List omits it, show/open and HTTP detail report not_found (HTTP 404).
App and CanvasDocument refresh lists and revalidate on event or reconnect. On confirmed absence stop admission,
discard retained content and late results, follow existing document disposal ACK/failure rules and show the
unavailable state. Preserve other selections and re-fetch a successor instead of applying a late removal to it.
No wait for browser acknowledgements or promise to erase already downloaded copies.
- Verified-by: check:verify

## Task breakdown and verification

1. Add shared schemas, CLI parsing, socket and serialized registry/cache operation. Test real temporary socket,
   SQLite and CLI with duplicate titles, malformed selectors, missing confirmation, wrong uid, blocked leases,
   read-only preview, stale row, identical re-registration, racing renew/register, concurrent retries and restart.
2. Wire Host invalidation. Test open tab, reconnect after missed event, delayed preview, cache purge failure,
   crash between commits and same-id republish. Assert sibling and legacy access, unchanged sidecar/source bytes,
   fences, routes and telemetry. Run `nix develop -c vasco spec check --require-specs` and `nix develop -c just verify`.
3. After delivery only, perform the separate owner checkpoint below. No production mutation in verification.

## Hawk cleanup checkpoint

Read-only inventory from `construct list --canvas --json` on 2026-12-15. All eight reported offline.
The review.canvas.ts entries are S1. Titles are labels only.

| Title | Exact id |
| --- | --- |
| T12 intentional loader timeout | `canvas:780ac68317007752e6d55254bf44c34eab58cf9b721541a8cc3bb6377b13c711` |
| T12 queue workload | `canvas:90828d6d4683a466b153c5517a12ddc9eb5d893e07b8ac5905c95887aaed866c` |
| Example states | `canvas:37480be5831ec1864091da735f99581b4555a013381f6f80272221236dc0d814` |
| review.canvas.ts | `canvas:10d35c31786a1fdfb63e91f2b1812ba08cdb0b341811d7b030a71a81a3b9f0d8` |
| T12 intentional loader timeout | `canvas:0b26a606e7589b6f19ce2151f08f7fa0c807385c4a2bcfdb96d23e75474d78b4` |
| T12 queue workload | `canvas:ca1209ee1ab1c41b9d4650322f47b255e6183ae518dc58d878be335674ca28f7` |
| Example states | `canvas:5a46468ef7ada04f68123564f8081ed1f6bc89a3fdc9842e4d7b6f6c758d743c` |
| review.canvas.ts | `canvas:942b9cbf64c321405ae07dd7362ff2a7de136222335ad349f0da6782da27e93a` |

Re-list and dry-run each exact id as its owner. Present all eight ids, worktrees, paths, titles, eligibility,
revisions and final loss together. Require explicit owner approval of that exact set and those revisions before
the first deletion. Stop on any discrepancy, refusal or changed revision and obtain a new checkpoint for remaining
work. Apply individually with the approved revisions, retain each outcome and compare before/after lists for
only those removals and unchanged reviews. Never substitute a matching title or newly discovered id.
