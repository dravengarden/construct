# Construct

Desktop-first review tool for Storybooks. Agents register a review file; the
reviewer sees every design variant on a canvas of emulated devices (with a
virtual keyboard and story-owned controls) and answers in the agent
chat.

The canonical contract is the [Living Specs map](specs/README.md). See the
[documentation index](docs/INDEX.md) for historical design records.

Components: Web Host, review service, `construct` CLI, macOS desktop
shell, and a NixOS module consumed by the Hawk machine configuration in
Columbus. The project repository is
[dravengarden/construct](https://github.com/dravengarden/construct); the Host
origin is `https://construct.columbus.stormbird.xyz`.

## Using it (agents)

```bash
construct example > construct.jsonc   # edit: id, title, storybook, boards
construct check construct.jsonc
construct register construct.jsonc
construct open <id>                 # URL for the reviewer; switches an open Host
construct unregister <id>
```

See [the Construct skill](skills/construct/SKILL.md).

The former `storybook-canvas` CLI is a deprecated compatibility wrapper
until P1. The agent socket is `/run/construct/agent.sock`; use
`CONSTRUCT_SOCKET` to override it (`STORYBOOK_CANVAS_SOCKET` is the legacy
fallback). The NixOS module is `services.construct`.

## License

MIT. See [LICENSE](LICENSE).
