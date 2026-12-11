# P2 local execution evidence

The approved contract is [chg-m95s0k](../../specs/changes/chg-m95s0k-construct-p2-canvas/spec.md),
digest `sha256:637c6a3937b46b717be5f3502d91ed8d6f145045906bc8aec24697867c8faed8`.
Approval checkpoint: `94f765d3c04ff4a21a7633752f185c0ffc136360`.
This directory records local execution evidence, not changes to the approved
contract or an admission/closure receipt.

## T1a — shared contracts (completed)

Commit `4a52c101849c8edb7dab7caab6456329edbbfd98`.

- Native CSF 4 compile-only Canvas/Flow/Variant cases:
  [typing.case.tsx](../tests/typing.case.tsx).
- Static AST parity and source locations, closed grammar negatives, compiled
  indexer non-execution sentinel, complete assignment/boot identities,
  bounded source/index, route/lease/fence/layout/repair contracts, v2
  base/extension compatibility and malformed messages:
  [contracts.test.ts](../../tests/canvas-p2/contracts.test.ts).
- Reproduction: `nix develop -c just verify-canvas` (11 tests, 173 assertions,
  zero failures; strict package lint, typecheck, compiled offline indexer).
- Required checkpoints: all commands exit 0. The root gate ran 86 Bun tests
  (75 pre-existing plus 11 P2), 26 P1 unit tests, 17 browser tests and two
  independent strict-reference reruns; native/portable and AST parity,
  immutable references, Nix build and flake checks passed. Biome emitted no
  warnings. Vasco reports the existing parent/child overlap warning, not a
  spec error.

| Command | Result | SHA-256 of execution log (in /tmp in the task environment) |
|---|---|---|
| `nix develop -c vasco spec check --require-specs` | 0 | `d02f7a1d363612d9e917fca33376b996186518e173e1004d69b98111a04765a9` (`construct-p2-t1a-spec.log`) |
| `nix develop -c just verify-canvas` | 0 | `cd82ff688cde3e25fd7f6ff2b811bbe608df0580c21cc5f75754ddc274b3ca15` (`construct-p2-t1a-canvas.log`) |
| `nix develop -c just verify` | 0 | `1602a96c6a18135fb51fc5145be3a4adfd5fdd9c063b3568c2ba6ec6fccef4ca` (`construct-p2-t1a-verify.log`) |

These are data contracts, not evidence of registration, isolation of a live
Variant graph, applied renderer state or pool behavior.

## T1b — blocking contract feasibility finding (not implemented)

See [counterexample and interpretation](t1b-deadline/README.md) and the
[raw receipt](t1b-deadline/receipt.txt). This probe is not a conformance test:
its successful exit confirms the counterexample to the literal hard deadline
requirement. It is intentionally not part of the automatic gate.

No serving writer, registry, dev integration or subsequent task is reported
as completed. The current approved spec remains unchanged; resolving the
deadline contract requires the planner and owner rather than an implicit
weakening by an implementation.
