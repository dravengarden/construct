# P0: Rename Storybook Canvas to Construct

## Background / Goal

P0 of the Construct redesign proposal (chg-r4vyjb) changes the product
identity only. Review behavior, existing JSONC files, published Storybooks,
the addon bridge protocol, and repository ownership remain unchanged.
The later redesign phases are outside this change.

## Done Criteria

- Use Construct for product and brand text, CLI diagnostics, logs, docs,
  and desktop/Host titles. Keep the existing mark and visual language.
  Current guidance and repository metadata refer to dravengarden/construct;
  historical design records may retain their original names. Align the
  routing wording in ADR-5bc001 with the renamed reserved Host without
  revisiting its architectural decisions.
- Ship the renamed package, module, CLI, paths, schema, skill, origin,
  and desktop identity as specified by the deltas below.
- Preserve compatibility as specified below. Keep the existing non-socket
  service configuration environment variables and Storybook wire names.
- This repository change does not rename the GitHub repository, edit
  Columbus or Cowboy, deploy or activate routing, or build/sign the
  desktop application.

## Delta

### MODIFIED req-5bc001 @ sha256:94ec675bad0e: Product and ownership boundary

Construct presents published Storybook stories for review; design
decisions and feedback belong in agent chat. It does not own worktrees,
publication or build orchestration. This repository owns Host, review
service, CLI, desktop shell and Nix packaging. Columbus owns the publisher,
Apple-device addon, Hawk routing and activation; Cowboy owns its adoption.

- Variants are stories; tweaks are args. The review file selects existing
  stories, not a parallel story format.
- Do not spawn dev servers or builds, or relay Host-to-story interaction.
  Republishing or an externally managed Storybook supplies new content.

### MODIFIED req-5bc003 @ sha256:8f59977b37db: Publication identity and routing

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

### MODIFIED req-5bc004 @ sha256:29a3e28d751c: Thin desktop shell

The macOS shell is Construct, with Tauri identifier
`xyz.stormbird.construct`. It hosts the remote Host on its fixed origin
`https://construct.columbus.stormbird.xyz`, opens other destinations
externally, maps supported `construct://` deep links to the Host, and grants
no remote IPC. Continue accepting `storybook-canvas://` deep links through
the same mapping and parameter allowlist. Keep native menus from taking
app shortcuts unnecessarily. Build and sign only on the Mac.

### MODIFIED req-5bc005 @ sha256:2f5b28097426: Reproducible delivery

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

### MODIFIED req-5bc006 @ sha256:6f45f8f6cda8: Agent-owned review definition

A JSONC file at an agent-chosen path defines a review with stable id, title,
bare HTTPS Storybook origin, and optional description and boards. Boards
select CSF files or titles, variants select stories in author order; omitted
boards include all boards, drafts first. Validate syntax and shape with
repairable line/column or JSON-path diagnostics and resolve references
against the Storybook index. The published schema and CLI example must agree.
The schema id is `construct/review.schema.json`, with the installed schema
under `share/construct`. Existing review files need no content migration.

- Verified-by: `test:tests/reviewConfig.test.ts::resolves titles, files, variant order, and notes; drafts first when omitted`
- Verified-by: `test:tests/reviewConfig.test.ts::gives AI-repairable errors: paths, unknown keys with suggestions, and hints`
- Verified-by: `test:tests/example.test.ts::the JSON schema parses and lists the same top-level keys`

### MODIFIED req-5bc008 @ sha256:8399b45909f2: Separate reviewer and agent surfaces

The reviewer uses the same-origin HTTP API and event stream; enforce origin,
fetch metadata and CSRF checks. Agent registration, unregistration and
navigation use the Unix socket with kernel-attested peer uid admission,
not a client-supplied identity. The `construct` CLI exposes check,
register, list, show, open and unregister; open returns a shareable HTTPS
URL and a `construct://` deep link and can navigate already-open Hosts.
Keep validation failures machine-readable.

The default agent socket is `/run/construct/agent.sock`.
`CONSTRUCT_SOCKET` overrides this path, with `STORYBOOK_CANVAS_SOCKET`
honored as a fallback.

- Verified-by: `test:tests/service.test.ts::refuses cross-origin, cross-site, and token-less requests`
- Verified-by: `test:tests/service.test.ts::rejects peers outside the uid allowlist`
- Verified-by: `test:tests/service.test.ts::CLI: check, register, list, show, open (navigates), unregister`

### MODIFIED req-5bc00a @ sha256:9a74b00f1950: Review diagnostics

Capture story render failures and console diagnostics during preview
capture. Host and service telemetry is bounded, local and best-effort;
do not include story contents or sensitive fields. Agents can inspect
summaries via the CLI. Store telemetry by default at
`/var/lib/construct/telemetry`, with service names `construct-host` and
`construct` respectively. The interaction sweep in tools/explore.ts
exercises visible controls within a finite action budget; a clean sweep
does not prove unvisited states correct.

- Verified-by: `test:tests/telemetry.test.ts::host batches are validated: closed event names, no secret keys, bounded text`
- Verified-by: `test:tests/explore.test.ts::findings group by message and preserve the shortest path with its context`

### MODIFIED req-5bc00j @ sha256:75da56ce6464: Brand

The Construct mark is the ray-traced glowing lavender-tinted screen
on a satin floor, with a physically rendered reflection, not a hand-drawn
approximation. See the brand asset guide (`brand/README.md`).
Use Construct for all Host product labels, titles and install metadata.

## Verification

- Test CLI socket override precedence, canonical and legacy origin
  behavior, emitted deep links and telemetry labels in the Linux gate.
- Check the built package layout, wrapper stdout/stderr and exit behavior,
  both NixOS option names and state migration from either old directory,
  including preservation of nonempty destination state. Exercise migration
  only against test directories, never real service state.
- Test the desktop link and navigation policy with both schemes when the
  Rust tests are runnable; otherwise report the limitation. Native build,
  signing and on-device acceptance remain separate Mac work.
- Run `just verify` before every commit and again after integrating main.
  Audit remaining old-name references; retain only compatibility,
  historical or unchanged protocol/internal contract references.
