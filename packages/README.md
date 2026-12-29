# Construct P1 format workspace

These local packages are the approved P1 format and conformance harness.
They are deliberately separate from the legacy review dependency lock.
The package entry points are `@construct/runtime` (production modules),
`@construct/core`, `@construct/react`, and `@construct/device-catalogue`. This is not a product renderer service,
registration workflow, Host Canvas UI, or Snapshot CLI.

Start with the [authoring knowledge](../knowledge/README.md) and
[construct-author skill](../skills/construct-author/SKILL.md). The
`conformance/example` directory contains the real layered View,
async Model/Connector, Scene, Fixtures and Canvas; the same
exports run in the renderer and in a built site.

## Verification

From the repository root on Hawk:

```sh
nix develop -c just verify-format
nix develop -c just verify
```

The format gate installs the frozen Bun lock, checks Biome with warnings
as errors within the P1 workspace, typechecks (including compile-only
negative tests), compiles the indexer, runs Node tests, checks the
authoring graph and Biome overrides (also warnings as errors), then runs
browser tests and two additional fresh strict-reference runs. It builds
the renderer and a site, compares both lifecycles with the
[recorded CSF reference](evidence/csf-reference.json), runs seven static metadata/render cases, and checks the
knowledge links.
Generated traces are in `artifacts/`; reviewed receipts and reference
hashes are in `evidence/`.

The Nix package separately builds the locked workspace in the ordinary
offline derivation with its fixed-output dependency tree. It ships the
format sources and built harnesses alongside the knowledge and both
skills. There is no browser or external HTTP access in that derivation;
browser and link conformance run in the pinned dev shell.

## Adopter tarballs

```sh
nix develop -c just pack            # packages/dist/packages
nix develop -c just pack /some/dir
```

The command compiles the four packages to ESM with declarations, packs them
twice and fails unless both runs match byte for byte, then writes
`SHA256SUMS`. It publishes nothing. Adopter installation and
the `construct-build`, `construct-authoring` and `construct-stories` commands are described in the
[practice](../knowledge/practice/README.md#adopt-in-another-repository).

`tests/consumer.node.case.ts` installs those tarballs outside the workspace,
builds the adopter's site and checks its stories, so it needs
`CONSTRUCT_CHROMIUM`; `just verify-format` sets it.
At version 0.4.0 with Effect 4.2.1 its production bundle is 142,115 bytes raw
and 47,171 bytes gzip with React external (about 360 KB and 115 KB when React
DOM is bundled too). The test enforces 95 KiB gzip with React external.

Release notes are in the [changelog](CHANGELOG.md).

## Reference policy

The two committed images are 540 x 500 capture-mode Frames, one full
Scene after normal Script play and one async story after data settles.
They use the flake's Hawk Chromium 158.0.8127.88, DPR 1, UTC, en-GB,
bundled Roboto and the raster flags in `scripts/chromium.ts`.
The matcher requires zero differing pixels, threshold 0, including AA.
Readiness followed by the freeze ACK precedes each screenshot.

Normal runs set the snapshot update mode to none and check the committed
SHA-256 list before and after each run. A missing reference fails.
Recording new references is a separate intentional operation:
`CONSTRUCT_RECORD_BASELINES=1` with the pinned Nix Chromium executable
and `bun run test:browser -- -t 'strict screenshot'` in this workspace.
It creates only missing references and fails the recording run for
inspection. Inspect the actual rendered images before committing any
intentional reference change and refresh the hash list separately.
Other browsers/platforms cannot record references through this operation.
