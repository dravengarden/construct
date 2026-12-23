# Construct guidance

Public MIT-licensed repository registered in Columbus as an `external` project. Read
[Living Specs](specs/README.md) before changing anything; they are the
canonical contract. [Documentation](docs/INDEX.md) preserves historical design
records and guides.

- Use the Vasco `spec` workflow: discover requirements with
  `vasco spec context <paths...>`; put new scoped or architecture designs in
  `specs/changes/`. Obtain approval of the exact change digest and commit
  the approval checkpoint before implementing; verify and close the change
  with the emitted trailer. For existing-contract fixes use `Vasco-Sync:`
  where applicable. Do not add new dated plans under docs/.
- Communicate with the user in Chinese; code, comments, docs, and commit
  messages in English.
- Enter the pinned dev shell (`nix develop`) for builds, lints, and tests.
- `just verify` (typecheck, lint, unit tests, Host build, `nix build`,
  `nix flake check`, Vasco spec and documentation checks) must pass before every commit.
- Work in a task worktree, never in the stable checkout under
  `~/columbus/projects/construct` (or its pre-rename
  `~/columbus/projects/storybook-canvas` path).
- This repository owns the Host, service, CLI, desktop shell, Nix packaging,
  and the shipped skill. Publisher, addon, `hawk-routes`, Hawk service
  enablement, and skill installation belong in Columbus; adoption changes
  in Matrix. Follow each repository's own `AGENTS.md` there.
- Build Hawk artifacts on Hawk; build and sign the desktop shell only on the
  Mac; never build on OVH.
- Activating Hawk routing changes requires explicit user approval.
- Host UI work follows [Host experience](specs/ui/host-experience.md);
  update it in the same change when the UI language changes.
