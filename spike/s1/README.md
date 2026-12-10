# Construct S1 — isolated feasibility experiment

This is the experiment for [chg-r4vyjb](../../specs/changes/chg-r4vyjb-construct-redesign/spec.md), not a production renderer or a Matrix migration. The approved S1 package is `chg-t5w5eb`; see [RESULTS.md](RESULTS.md) for the six decisions, evidence, and proposed edits to the parent. No production Host/service/CLI/desktop module or Cowboy checkout is imported at runtime; no production or external repository files are modified.

## Reproduce (Hawk, pinned flake)

From the Construct repository root:

```sh
nix develop -c bash spike/s1/scripts/verify.sh
```

The script resolves Chromium from the root flake's **locked** Nixpkgs (not a downloaded Playwright browser), installs the standalone Bun lockfile, runs both typechecks, Biome, Vitest Node cases, Vite base build, real Storybook build, compiled AST indexer, all Vitest browser cases, two additional independent strict screenshot comparisons, a Playwright native Storybook/portable lifecycle comparison, and the real iframe pool benchmark (2/3/6 live documents, and a six-document run with two concurrent admissions). It does not update screenshot references. All servers listen on loopback/ephemeral ports, run in the worktree, and are closed by the scripts. Generated reports go to `artifacts/`; committed samples go to `evidence/`.

The root project has its own unchanged dependency lock. For the root gate:

```sh
nix develop -c bun install --frozen-lockfile
nix develop -c just verify
```

### Selective iteration

Inside `nix develop`, from `spike/s1/`:

```sh
bun install --frozen-lockfile --registry=https://registry.npmjs.org
bun run typecheck
bun run typecheck:variants
bun run lint
bun run test:unit
bun run build
bun run build:storybook
bun scripts/index-cli.ts review.canvas.ts
# S1_CHROMIUM must name the locked Nix Chromium executable. Use the
# resolution in scripts/verify.sh (run from the repo root).
bun run test:browser
bun run test:browser -- -t screenshot
node --experimental-transform-types scripts/compare-storybook.ts
node --experimental-transform-types scripts/measure.ts
```

For local interactive experimentation, run `bun run dev` and open the
printed loopback URL. The pool document is a test page; create a pool from
its browser console (or see `scripts/measure.ts` for the automated driver):

```js
const pool = window.__s1Pool.pool(3);
await pool.show([
  { id: 'base', story: 'SeededPatch' },
  { id: 'amber', story: 'SeededPatch', variant: 'amber' },
  { id: 'blue', story: 'SeededPatch', variant: 'blue' },
]);
await pool.dispose();
```

Only the child renderer imports the app/story graph. Vitest browser mode
uses an independent Vite middleware pipeline at the same origin under
`/s1/` because instrumenting the adopter frame with Vitest's dynamic-import
wrapper requires the test-runner globals in the child realm. This is the
same Vite configuration used outside Vitest; no test-only DOM renderer.

## Source ports

All UI copies are from Cowboy commit
`0261ae9a5a7f2a88078fabf751d809fe47a7cf92`. The spike is self-contained;
it does not link into the Cowboy checkout, contact a Matrix API, or need
credentials. Service implementations return Schema-checked synthetic data.

| Original under Cowboy `web/src/` | Spike path under `src/matrix/` | Boundary |
|---|---|---|
| `mobile/review/DocumentLoadErrorView.tsx` | `document/DocumentLoadError.view.tsx` | Pure error state; copied MUI markup, message branches and retry callback. The unrelated pending-update banner is outside this port. |
| `mobile/review/ReviewSearchResults.tsx` (including `useReviewSearch`) | `search/ReviewSearchResults.view.tsx`, `review-search.model.ts`, `ReviewSearch.connector.tsx` | Real file/text result lists, failure/empty/stopped/loading presentation, selection, debounce and cancellation. The spike uses a small pure search control around the results, not the entire Review navigator. |
| `mobile/review/ReviewCommit.tsx` | `commit/ReviewCommit.view.tsx`, `CommitPatch.view.tsx`, `ReviewCommit.connector.tsx`, `review-commit.model.ts` | Full main reader: summary card, changed files, patch rendering, selection/back, loading/error, line cap, scroll restore. Minimal parent chrome instead of the product's tab shell; one session per Frame; scroll-edge decoration and parent onFiles integration not ported. |
| `review/codeApi.ts`, `ui/themes/{matrixTheme,resolve,muiPalette,variables}.ts` | `review.domain.ts`, `review.service.ts`, `review.fixtures.ts`, `theme/matrix-palette.json` | Schema projection of the relevant wire types; resolved Matrix Operator light/dark palettes from the original pure resolver and a small set of mobile overrides. Bundled Roboto and JetBrains Mono replace OS-dependent font selection. Not full product theme or iOS conformance. |

No production Live implementation is attempted in S1. The typed layer
binding is the same at the root app entry and the frame boundary; this
experiment only seeds Fixtures, deliberately not the real service.

## Structure and isolation

- `src/matrix/`: layered ports; one `AppRuntime`, tagged services,
  independent atom seeds and scoped fixture acquisition.
- `src/construct/`: React/Effect frame experiment, typed loader
  annotations, clock/idle barrier, iframe pool, local protocol and Canvas DSL.
- `.storybook/`, `src/stories/`: actual CSF4 factories, a single
  decorator, `.extend()`, play and all supported lifecycle hooks.
- `review.canvas.ts`, `scripts/index-canvas.ts`: evaluated only by the
  renderer vs parsed from text by the compiled, non-executing indexer.
- `drafts/commit/`, `scripts/variant-modules.ts`: two nested View
  replacements, missing and failing examples, query-scoped Vite graph
  resolution with no global alias. Dev-only, separate typecheck.
- `tests/`: Vitest Node/browser cases plus compile-only type failures.
  `tests/__screenshots__/` contains strict pixel references, not mocks.

Root `tsconfig.json` already explicitly includes only production areas.
The spike uses `*.case.ts` rather than Bun's root `*.test.ts` discovery
because these cases need Vitest's browser runner (and its Node runner);
both suites are run by the dedicated recipe. The root Host/CLI and Nix
package do not bundle/install spike dependencies. Biome still checks all
spike source and committed evidence JSON; only generated `artifacts/` and
`.vitest/` are excluded. The base Vite build tree-shakes the dev-only draft
glob; the separate draft typecheck checks each example's props.

## Canonical snapshots

Reference environment: Linux on Hawk; Nixpkgs revision
`02c2b5b48355961ddce5bb2b7d5dd1a56449ed65`, Chromium
`158.0.8127.88`, DPR 1, locale en-GB, UTC, sRGB/software raster with
LCD text/subpixel positioning disabled (see `scripts/chromium.ts`).
No system fonts, network images, Matrix live services, or browser profile.
The matcher uses `threshold: 0`, `includeAA: true`,
`allowedMismatchedPixels: 0`. Updating baselines is a separate explicit
operation, never part of `verify.sh`.

Inspect the two committed PNGs before changing a visual state. The evidence
includes their SHA-256 hashes and repeat-run receipt. Re-run on the canonical
environment; other platforms have no baseline-update authority.
