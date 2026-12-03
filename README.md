# Storybook Review

Desktop-first review tool for published worktree Storybooks. A reviewer picks
a publication, steps through design-variant stories on emulated devices (with
a virtual keyboard and a floating app-state widget), and leaves comments that
coding agents read through a CLI.

Status: planned. The build contract is [`docs/plan.md`](docs/plan.md).

Components: Web Host, feedback service, `storybook-review` CLI, macOS desktop
shell, and a NixOS module consumed by the Hawk machine configuration in
Columbus.
