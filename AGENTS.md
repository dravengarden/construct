# Storybook Canvas guidance

Private repository registered in Columbus as an `external` project. Read
[`docs/plan.md`](docs/plan.md) before changing anything; it is the build
contract and lists decisions not to revisit (§15). New design changes belong under
[specs/](specs/README.md), not new dated plans in docs/.

- Communicate with the user in Chinese; code, comments, docs, and commit
  messages in English.
- Enter the pinned dev shell (`nix develop`) for builds, lints, and tests.
- `just verify` (typecheck, lint, unit tests, Host build, `nix build`,
  `nix flake check`) must pass before every commit.
- Work in a task worktree, never in the stable checkout under
  `~/columbus/projects/storybook-canvas`.
- This repository owns only the Host, service, CLI, desktop shell, and Nix
  packaging. Publisher, addon, `hawk-routes`, Hawk service enablement, and the
  skill change in Columbus; adoption changes in Cowboy. Follow each
  repository's own `AGENTS.md` there.
- Build Hawk artifacts on Hawk; build and sign the desktop shell only on the
  Mac; never build on OVH.
- Activating Hawk routing changes requires explicit user approval.
- Host UI work follows [`docs/design-language.md`](docs/design-language.md);
  update it in the same change when the UI language changes.
