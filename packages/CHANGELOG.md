# Authoring packages

Changes of `@construct/runtime`, `@construct/core`, `@construct/react` and
`@construct/device-catalogue`, which move together. Earlier versions are described
in their GitHub releases.

## 0.3.1

`construct-stories` can check a story that starts many pages, such as a board of
40 same-origin `iframe` pages. Move all four packages together; verify downloads
with SHA256SUMS. The code of `@construct/runtime` is unchanged since 0.2.0.

- `--idle-timeout <s>` sets how much real time a page may take to become idle,
  also a page in an `iframe`. The default stays 6 seconds. It must be less than
  `--timeout`. A page that never becomes idle still fails after this time.
- The `IdleTimeout` in a report names this option and `--jobs`.

**Migrating from 0.3.0**
- Nothing changes without the option, except the added text in the report of an
  `IdleTimeout`.
- Build the Storybook again with this version before you use the option: the limit
  is applied by the code in the preview.

## 0.3.0

`construct-stories` covers more of what a Canvas Frame shows. Move all four
packages together; verify downloads with SHA256SUMS. The code of
`@construct/runtime` is unchanged since 0.2.0.

- A Canvas Frame can declare `orientation`, `shell` (`browser`, `pwa`, `native`),
  `textScale` and `reducedMotion` beside its `theme`, and `--canvas` applies them.
- Such a Frame has the safe area of its device in standard
  `env(safe-area-inset-*)`, also in same-origin pages in an `iframe`, and in the
  `--construct-safe-area-*` variables.
- `--pictures <dir>` writes one PNG per rendering, named after story, device and
  settings. The same build, browser and fonts give the same bytes.
- Results of `--json` have `settings` and `picture` when there are any.

**Migrating from 0.2.1**
- `--canvas` now applies the `theme` of a Frame. A story with a dark Frame is
  rendered once more, and must pass in dark as well. If your environment prelude
  passes a fixed `theme`, read `prefers-color-scheme` there.
- Nothing else changes without the new fields and option.
- A Construct service or `construct dev` from before this version rejects a Canvas
  that uses the new fields. The interactive Canvas accepts them after an update,
  but applies only `theme`.
