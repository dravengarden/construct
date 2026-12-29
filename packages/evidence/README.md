# Construct P1 verification receipts

[csf-reference.json](csf-reference.json) is newer than the rest: the lifecycle
that Storybook 11.0.4 had for the first and the next Story, recorded before its
packages were removed. [lifecycle-reference.ts](../scripts/lifecycle-reference.ts)
compares the interactive Frame and the built site with it. Storybook's own
toolbar globals are left out. The receipts below describe December 2026, when
the native consumer was a Storybook; its harness is in the Git history.

The approved change is `chg-nsbkf8`. This is the implementation evidence,
not closure of the change. [gates.txt](gates.txt) records the approval
checkpoint, each task's gate result, cumulative test totals, captured log
hashes, locked versions, device-data provenance and offline package build.
The final gate is repeated after staging these receipts.

## Reproduce

From the Construct checkout on Hawk, use the pinned shell and complete gate:

```sh
nix develop -c vasco spec check --require-specs
nix develop -c just verify-format
nix develop -c just verify
```

The format gate installs the frozen workspace lock, builds the compiled
indexer and invokes all the cases named below. To isolate Node cases
after installation, run `bun run test:unit -- <case-file>` from
`packages/` in the pinned shell. For browser tests and the native
Storybook harness use `just verify-format`, which selects the locked
Chromium and builds both consumers. No live adopter service is needed.

| Task | Evidence and focused reproduction |
|---|---|
| T1 | [typing.case.tsx](../tests/typing.case.tsx) (`bun run typecheck`); [format.node.case.ts](../tests/format.node.case.ts) (5 tests, actual CSF 4 loaders, typed slots/alternatives, seed ordering, Bar and Script). |
| T2 | [runtime.node.case.ts](../tests/runtime.node.case.ts) (7 tests: independent Scopes, cancel isolation, zero acquisitions for invalid proofs, scoped replacement, typed errors, finite/persistent work, async finalizers); [clock.browser.case.ts](../tests/clock.browser.case.ts) (5 tests: clocks, task/channel scheduling, idle/timeout/freeze, environment, assets/animations, dispose). Native and portable timer lifecycle traces below. |
| T3 | [bridge.browser.case.ts](../tests/bridge.browser.case.ts) (two real endpoints: frame vs document ACK, double-play prevention, reset/update, selected provider, loading/Script/replacement races, freeze, isolation, invalid/stale commands, failed cleanup); `native-parity.ts`, now [lifecycle-reference.ts](../scripts/lifecycle-reference.ts) (real Manager switch and composeStory, awaited beforeAll cleanup). |
| T4 | [index.node.case.ts](../tests/index.node.case.ts) (5 tests, including compiled sentinel that must not execute or resolve); `bun run build:index`; [ast-parity.ts](../scripts/ast-parity.ts) (native, portable and AST names/Bar plus evaluated Canvas). |
| T5 | [device.node.case.ts](../tests/device.node.case.ts) (2 tests, read-only source receipt, all 84 geometries, invalid ids, keyboard overlap); actual renderer viewport/safe area in bridge browser case. Legacy compatibility remains in the root gate. |
| T6 | [authoring.node.case.ts](../tests/authoring.node.case.ts) (5 positive/negative tests); `bun scripts/check-authoring.ts`; `../node_modules/.bin/biome lint --config-path biome.authoring.json conformance/example`. |
| T7 | [knowledge.node.case.ts](../tests/knowledge.node.case.ts) (2 tests including broken links); `bun scripts/check-knowledge.ts`; `bun run build:renderer` / `bun run build:storybook`; pure View/async Connector/full Scene DOM parity in AST harness, three strict screenshot runs in browser gate, locked offline build and [installed package checks](../../nix/installed-check.nix). |

## Recorded artifacts

These are observations from the successful pre-receipt full gate, not
expected byte-for-byte output of time-varying traces.

- [lifecycle.json](lifecycle.json): real native and portable lifecycle,
  args/globals/DOM, acquisition/release and capture clock observations.
- [ast-parity.json](ast-parity.json): seven metadata and real DOM parity
  cases in both consumers; Canvas projection comparison.
- [canvas-index.json](canvas-index.json): compiled AST references with
  source locations, not executed stories.
- [knowledge-links.json](knowledge-links.json): every local and remote
  link checked; the HTTP statuses describe the recorded execution.
- [trace-hashes.txt](trace-hashes.txt): SHA-256 of the retained JSON receipts.
- [snapshot-hashes.txt](snapshot-hashes.txt):
  immutable pixel reference hashes for the
  [full Scene](../tests/__screenshots__/bridge.browser.case.ts/p1-overview-chromium-linux.png)
  and [async Connector](../tests/__screenshots__/bridge.browser.case.ts/p1-async-chromium-linux.png).

Verify the retained hashes from `packages/`:
```sh
sha256sum -c evidence/trace-hashes.txt
sha256sum -c evidence/snapshot-hashes.txt
```

Frame updates are remount/reset, generic new-format control dispatch and
focus/keyboard messages are deferred, and this is not P3 product Snapshot
acceptance. No parent spec rewrite, external repository change, deployment,
or legacy v1 bridge change is needed for these receipts.
