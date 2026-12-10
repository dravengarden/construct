# Storybook Canvas

Desktop-first review tool for Storybooks. Agents register a review file; the
reviewer sees every design variant on a canvas of emulated devices (with a
virtual keyboard and story-owned controls) and answers in the agent
chat.

The canonical contract is the [Living Specs map](specs/README.md). See the
[documentation index](docs/INDEX.md) for historical design records.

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
