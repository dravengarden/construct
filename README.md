# Storybook Canvas

Desktop-first review tool for Storybooks. Agents register a review file; the
reviewer sees every design variant on a canvas of emulated devices (with a
virtual keyboard and a floating app-state widget) and answers in the agent
chat.

Status: planned. The build contract is [`docs/plan.md`](docs/plan.md).

Components: Web Host, review service, `storybook-canvas` CLI, macOS desktop
shell, and a NixOS module consumed by the Hawk machine configuration in
Columbus.

## Using it (agents)

```bash
storybook-canvas example > storybook-canvas.jsonc   # edit: id, title, storybook, boards
storybook-canvas check storybook-canvas.jsonc
storybook-canvas register storybook-canvas.jsonc
storybook-canvas open <id>                          # URL for the reviewer; switches an open Host
storybook-canvas unregister <id>
```

See `skills/storybook-canvas/SKILL.md`.
