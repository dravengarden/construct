---
description: Read before changing repository ownership, publication delivery, the Host bridge, or release boundaries.
---

# Review system

### req-5bc001: Product and ownership boundary

Construct presents published Storybook stories for review; design
decisions and feedback belong in agent chat. It does not own worktrees,
publication or build orchestration. This repository owns Host, review
service, CLI, desktop shell and Nix packaging. Columbus owns the publisher,
Apple-device addon, Hawk routing and activation; Cowboy owns its adoption.

- Variants are stories; tweaks are args. The review file selects existing
  stories, not a parallel story format.
- Do not spawn dev servers or builds, or relay Host-to-story interaction.
  Republishing or an externally managed Storybook supplies new content.

### req-5bc002: Per-document bridge

The Host embeds the story document in a sandboxed iframe. Each load starts a
fresh MessageChannel addressed to the exact Storybook origin. Ignore stale
ports, validate messages against the shared protocol and wait for compatible
ready before sending state patches. Settings and args can be replayed;
one-shot actions must not be replayed. Display applied values, not guesses.
An unbridged build remains viewable in plain mode with a republish hint.

- Verified-by: `test:tests/host-logic.test.ts::posts init to the exact publication origin and queues args until ready`
- Verified-by: `test:tests/host-logic.test.ts::a reload creates a new channel, closes the old port, and ignores it`

### req-5bc003: Publication identity and routing

The addon supplies the manifest and document build identity. The Host uses
that build's device geometry, not a separately maintained preset table.
The service reads bounded Storybook metadata and captures previews through
headless Chrome, not as a relay for interactive frames.

The reserved Host is `construct.columbus.stormbird.xyz`, with HTTPS origin
`https://construct.columbus.stormbird.xyz`. By default, the two former
origins, `https://storybook-canvas.columbus.stormbird.xyz` and
`https://storybook-review.columbus.stormbird.xyz`, are legacyOrigins that
redirect to the reserved Host, preserving the request path and query.
The external routing contract permits framing only the static preview's
iframe.html by this Host. Routing activation requires explicit owner approval.

### req-5bc004: Thin desktop shell

The macOS shell is Construct, with Tauri identifier
`xyz.stormbird.construct`. It hosts the remote Host on its fixed origin
`https://construct.columbus.stormbird.xyz`, opens other destinations
externally, maps supported `construct://` deep links to the Host, and grants
no remote IPC. Continue accepting `storybook-canvas://` deep links through
the same mapping and parameter allowlist. Keep native menus from taking
app shortcuts unnecessarily. Build and sign only on the Mac.

### req-5bc005: Reproducible delivery

Use the pinned Nix shell and locked dependencies. The Linux package ships
Host assets, compiled CLI/service, schema and skill. Verify the local gate
before committing; Hawk deployment builds run on Hawk, never OVH. Native
desktop acceptance is separate from the Linux gate.

- The package.json name and Nix pname are `construct`. Flake outputs
  `packages.x86_64-linux.construct` and `packages.x86_64-linux.default`
  designate the same package. Install Host assets, schema and skill under
  `share/construct`; the shipped skill is `skills/construct/SKILL.md`, with
  name `construct`.
- The canonical binary is `construct`. Also ship a `storybook-canvas`
  compatibility wrapper (until P1) that prints one deprecation line to
  stderr and execs Construct with the original arguments.
- Keep `nixosModules.default`. The NixOS module uses `services.construct`
  with the same option set, with a renamed-option module from
  `services.storybook-canvas` to `services.construct`. The systemd unit is
  `construct.service`; StateDirectory and RuntimeDirectory are both
  `construct`.
- Before service start, copy prior state from `/var/lib/storybook-canvas`
  into an empty `/var/lib/construct` as in the previous migration. Preserve
  migration from `/var/lib/storybook-review` when there is no Canvas state
  to copy. Never overwrite nonempty destination state; retain the old
  directories for rollback.

- Verified-by: `check:verify`
