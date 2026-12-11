---
description: Read before changing repository ownership, publication delivery, the Host bridge, or release boundaries.
---

# Review system

### req-5bc001: Product and ownership boundary

Construct reviews published stories and owns a typed CSF 4 extension, Canvas format, renderer libraries and indexer. Agent chat owns
design decisions and feedback; Construct owns no worktrees, publication or build orchestration. Repo owns Host, review service, CLI,
desktop, format packages and Nix packaging; Columbus owns publisher, Apple-device addon, Hawk routing/activation; Cowboy its adoption.

- Legacy Variants are stories; tweaks are args. The review file selects existing stories. New Canvases reference real CSF 4
  Stories/Scenes and Variant globs, not a parallel story or mockup format.
- Host/service do not spawn builds or dev servers or relay Host-to-story interaction; the service never executes adopter code.
  Published/external Storybook delivery is unchanged; new-format isolated frames are exercised in the local harness only.
- Verified-by: `check:verify`

### req-5bc002: Per-document bridge

The Host embeds the story document in a sandboxed iframe. Each load starts a fresh MessageChannel addressed to the exact
renderer/Storybook origin. Ignore stale ports and validate against the source's shared protocol. Legacy v1 waits for compatible ready
before state patches; settings/args are replayable, one-shot actions are not. Show applied values; unbridged publications remain
viewable in plain mode with a republish hint. Keep `shared/protocol.ts` v1 byte-identical to the addon, never send v2 to v1.

New-format P1 frames use an explicit versioned `BRIDGE_PROTOCOL = 2` module: `updateArgs`, `setFixture`, `setLatency`, `injectFailure`,
`runScript`, `stepScript`, `resetScript`, `awaitIdle`, `freeze`, structured render/Effect Cause errors and `dispose`. Closed bounded
JSON schemas validate both directions, exact origin/source, document identity, request correlation and Frame generation; reject
unknown/malformed/oversized messages. Causes are bounded data, not live Layer/service/atom objects. New-format generic settings/action
bindings, focus/keyboard messages and applied overlap reports are not P1 v2 commands; defer to P2.

After compatible v2 handshake, allocate a Frame generation from a separate monotonic per-document counter on every mount, including
same-document remounts; announce before loaders, never reuse. Ready requires lifecycle completion and observed idle. Ordinary commands require matching ready generation
and at most one in-flight command; reject stale/not-ready/busy requests with typed results, without queueing across generations.
Validate replacement inputs first, then atomically retire admission to the old generation, cancel/await its work and unmount before
starting the successor. Only the correlated transition can acknowledge applied inputs with the successor's ready generation; other
late replies/events cannot publish; failed successor has no applied ACK. For a fresh document, retire admission and return
remount-required with requested inputs (not applied); admit only dispose, no successor in the old document. The P1 harness awaits
document close, mounts the fresh document, and reports applied inputs only on its matching ready.

`dispose(scope: "frame" | "document")` is admitted even during loading, command execution or replacement. Frame scope targets the
last announced generation (stale once a successor is announced); document scope targets exact document identity independent of
generation. Dispose supersedes in-flight work/cancels pending successor mounts and awaits teardown (req-cp1005). Frame ACK covers only
that generation's story/Frame cleanup; document ACK also covers beforeAll's async release and document cleanup. Only document ACK
permits clean navigation/removal. Repeated disposal of the same scope/identity joins/returns its result, never disposes a successor.
Keep the port until document ACK is sent; deadline/failure means failed slot, not successful cleanup or safe reuse.
- Verified-by: `test:tests/host-logic.test.ts::posts init to the exact publication origin and queues args until ready`
- Verified-by: `test:tests/host-logic.test.ts::a reload creates a new channel, closes the old port, and ignores it`
- Verified-by: `check:verify`

### req-5bc003: Publication identity and routing

The addon supplies the manifest and document build identity for legacy publications. The Host uses that build's device geometry.
New-format Frame geometry comes from the shared Construct device catalogue, also used by the renderer and tests, not a separately
maintained Host table. The service reads bounded Storybook metadata and captures previews through headless Chrome, not as a relay for
interactive frames.

The reserved Host is `construct.columbus.stormbird.xyz`, with HTTPS origin `https://construct.columbus.stormbird.xyz`. By default, the
two former origins, `https://storybook-canvas.columbus.stormbird.xyz` and `https://storybook-review.columbus.stormbird.xyz`, are
legacyOrigins that redirect to the reserved Host, preserving the request path and query. The external routing contract permits framing
only the static preview's iframe.html by this Host. Routing activation requires explicit owner approval.
- Verified-by: `check:verify`

### req-5bc004: Thin desktop shell

The macOS shell is Construct, with Tauri identifier
`xyz.stormbird.construct`. It hosts the remote Host on its fixed origin
`https://construct.columbus.stormbird.xyz`, opens other destinations
externally, maps supported `construct://` deep links to the Host, and grants
no remote IPC. Continue accepting `storybook-canvas://` deep links through
the same mapping and parameter allowlist. Keep native menus from taking
app shortcuts unnecessarily. Build and sign only on the Mac.

### req-5bc005: Reproducible delivery

Use the pinned Nix shell and locked dependencies. The Linux package ships Host assets, compiled CLI/service, schema, skills and
Construct knowledge. Verify the local gate before committing; Hawk deployment builds run on Hawk, never OVH. Native desktop acceptance
is separate from the Linux gate.

- The package.json name and Nix pname are `construct`. Flake outputs `packages.x86_64-linux.construct` and
  `packages.x86_64-linux.default` designate the same package. Install Host assets, schema, skills and knowledge under `share/construct`;
  ship `skills/construct/SKILL.md`, name `construct`, and `skills/construct-author/SKILL.md`, name `construct-author`.
- The canonical binary is `construct`. Also ship a `storybook-canvas` compatibility wrapper (retained in P1) that prints one deprecation
  line to stderr and execs Construct with the original arguments.
- Keep `nixosModules.default`. The NixOS module uses `services.construct` with the same option set, with a renamed-option module from
  `services.storybook-canvas` to `services.construct`. The systemd unit is `construct.service`; StateDirectory and RuntimeDirectory are
  both `construct`.
- Before service start, copy prior state from `/var/lib/storybook-canvas` into an empty `/var/lib/construct` as in the previous
  migration. Preserve migration from `/var/lib/storybook-review` when there is no Canvas state to copy. Never overwrite nonempty
  destination state; retain the old directories for rollback.
- Verify the locked format packages, builds, lint/import graph, native and portable conformance, deterministic browser references and
  knowledge gate in `just verify`; keep Nix package builds reproducible/offline.
- Verified-by: `check:verify`
