# Storybook Review

Desktop-first review tool for Storybooks. Agents register a review file; the
reviewer sees every design variant on a canvas of emulated devices (with a
virtual keyboard and a floating app-state widget) and answers in the agent
chat.

Status: planned. The build contract is [`docs/plan.md`](docs/plan.md).

Components: Web Host, review service, `storybook-review` CLI, macOS desktop
shell, and a NixOS module consumed by the Hawk machine configuration in
Columbus.

## Using it (agents)

```bash
storybook-review example > storybook-review.jsonc   # edit: id, title, storybook, boards
storybook-review check storybook-review.jsonc
storybook-review register storybook-review.jsonc
storybook-review open <id>                          # URL for the reviewer; switches an open Host
storybook-review unregister <id>
```

See `skills/storybook-review/SKILL.md`.
