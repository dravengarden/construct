---
description: Read before changing repository ownership, publication delivery, the Host bridge, or release boundaries.
---

# Review system

### req-5bc001: Product and ownership boundary

Construct reviews published stories and owns its typed Story format and runtime, Canvas format (supporting both TypeScript
`*.canvas.ts` and C# Avalonia `*.canvas.cs` WebAssembly Canvases), renderer libraries, `Construct.Avalonia` SDK/analyzers,
and indexer. Agent chat owns design decisions and feedback; Construct owns no worktrees, publication or build orchestration.
Repo owns Host, review service, CLI, desktop, format packages, `Construct.Avalonia`, and Nix packaging (including
`packages.dotnet-wasm`); Columbus owns publisher, Apple-device addon, Hawk routing/activation; Cowboy its adoption.

- Legacy Variants are stories; tweaks are args. The review file selects existing stories. New Canvases reference real
  Stories/Scenes and Variant globs (`*.canvas.ts`) or single-declaration C# Avalonia Scenes (`*.canvas.cs`, req-av0001),
  not a parallel story or mockup format.
- Host/service do not spawn builds, `dotnet`, or dev servers or relay Host-to-story interaction; the service never executes
  adopter code. A review shows the static site that an adopter built with `construct-build` and published. The owner-run per-worktree `construct dev` is the
  new-format renderer process, not a service-owned build system; register it over the agent socket and frame only its
  verified route (req-cp2002).
- Verified-by: `check:verify`

### req-5bc002: Per-document bridge

The Host embeds the story document in a sandboxed iframe. Each load starts a fresh MessageChannel addressed to the exact
renderer/Storybook origin. Ignore stale ports and validate against the source's shared protocol. Legacy v1 waits for compatible ready
before state patches; settings/args are replayable, one-shot actions are not. Show applied values; unbridged publications remain
viewable in plain mode with a republish hint. Keep `shared/protocol.ts` v1 byte-identical to the addon, never send v2 to v1.

New-format frames use the explicit versioned `BRIDGE_PROTOCOL = 2` module: `updateArgs`, `setFixture`, `setLatency`, `injectFailure`,
`runScript`, `stepScript`, `resetScript`, `awaitIdle`, `freeze`, structured render/Effect Cause errors and `dispose`. Closed bounded
JSON schemas validate both directions (retain the 64 KiB message bound), exact origin/source, document identity, request correlation
and Frame generation; reject unknown/malformed/oversized messages. Causes are bounded data, not live Layer/service/atom objects.
The real Host verifies the current registered session/Canvas/member source and graph revisions and assignment identity before
creating a channel.
The renderer accepts init only from the configured exact Host origin and its parent window (not a same-origin harness assumption);
the iframe is sandboxed, reads its own renderer origin, and has no Host DOM/IPC or top-navigation privilege. P2 hello reports
`identity: { sessionId, canvasId, sourceRevision, graphId, graphRevision, bootId }` and a closed features list
(mountFrame, runtimeControls, keyboard, scrollSync); bootId identifies the validated document environment. Match the registered
entry before ready and admit only reported features; ready also matches the actual assignment. The internal headless parent
uses the same admission client at the configured Host origin, never an alternate accepted renderer parent (req-cp2006).
A new index/layout revision alone
does not retire an unchanged member source/graph assignment. The local P1 harness still
exercises the base protocol; no new-format traffic to v1 and no implicit fallback to unbridged live Canvas controls.

P2 adds correlated generation-scoped commands `setSetting { key, value }` (validated scalar), `invokeAction { action }` (one-shot,
no arbitrary payload), `setKeyboard { layout, heightOverride }` (catalogue layout, null or bounded CSS px), and
`setScroll { surface, x, y }` (named surface, finite fractions in [0,1]). Extend P1 ready/applied state with `argTargets`,
`runtime: { settings, actions, appliedSettings }` (req-5bc00b), `focus: { editable }`,
`keyboard: { layout, height, overlap, viewport: { width, height } }` (CSS px); scroll command ACK includes actual
`scroll: { surface, x, y }`. Keep existing args/Fixture/Script/clock fields. Observational reports are
`runtimeState { state }`, `focus { editable }`, `outsidePress {}` and `scroll { surface, x, y, cause, requestId? }`,
each with matching document/generation and positive monotone per-generation seq. Scroll cause is user or applied; requestId is
required only for applied. Reject invalid descriptor/value combinations or unknown fields on both endpoints. No input text,
selectors, DOM handles or executable bindings on the wire. Serialize commands, acknowledge actual normalized state after
bounded completion/idle; reports never echo or satisfy a pending request instead of its correlated ACK (req-5bc00b/c, req-cp1007/2007).

For same-graph interactive reuse only, `mountFrame { assignment }` with the last announced generation and request id is a special
admitted command after its successful frame-dispose ACK and no closing/replacement work. Validate the new assignment against the
same document graph and boot environment, announce a fresh generation before loaders; applied ACK refers to the successor ready.
Any different graph/revision or unresettable environment requires document close then a new document (req-cp1005/2006).

After compatible v2 handshake, allocate a Frame generation from a separate monotonic per-document counter on every mount, including
same-document remounts; announce before loaders, never reuse. Ready requires lifecycle completion and observed idle. Ordinary commands require matching ready generation
and at most one in-flight command; reject stale/not-ready/busy requests with typed results, without queueing across generations.
Validate replacement inputs first, then atomically retire admission to the old generation, cancel/await its work and unmount before
starting the successor. Only the correlated transition can acknowledge applied inputs with the successor's ready generation; other
late replies/events cannot publish; failed successor has no applied ACK. For a fresh document, retire admission and return
remount-required with requested inputs (not applied); admit only dispose, no successor in the old document. The Host awaits document
close, mounts the registered fresh document, and reports applied inputs only on its matching ready (one correlated transition).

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
maintained Host table. The service reads the bounded site manifest and captures previews through headless Chrome, not as a relay for
interactive frames.

The reserved Host is `construct.columbus.stormbird.xyz`, with HTTPS origin `https://construct.columbus.stormbird.xyz`. By default, the
two former origins, `https://storybook-canvas.columbus.stormbird.xyz` and `https://storybook-review.columbus.stormbird.xyz`, are
legacyOrigins that redirect to the reserved Host, preserving the request path and query. The legacy external routing contract permits framing
only the static preview's iframe.html by this Host. The P2 dev route is separately bound to an active registered owner process
and fixed renderer/index/layout endpoints; permit framing the renderer only by this Host and only required direct layout traffic.
X1 is a prerequisite Columbus contract change: today's Add replaces by hostname and Remove deletes by hostname, neither is safe
for P2. Conditional create requires current owner/incarnation authority and expected absent host or idempotent retry of the same
binding/receipt; retired authority or conflicting mapping rejects. Conditional delete compares exact host, route receipt and incarnation, stale receipt
cannot remove a successor; retries return the prior result. Independently read back the exact origin/endpoint/incarnation and
revocation. T2/T3a fake adapters model these semantics, not the current hostname-only API; no production fallback.

Serve a distinct Canvas Host document on the same fixed origin (GET with opaque canvas id), with response CSP snapshot of its
verified active dev origin: exact `frame-src <that origin>` and `connect-src 'self' <that origin>`, or
`frame-src 'none'; connect-src 'self'` when offline.
Keep the existing legacy review/home CSP and behavior (legacy wildcard frame-src and connect-src self); never apply that wildcard
to Canvas admission. An already-loaded document cannot widen response CSP on a registry event. Home open before dev registration
can receive metadata but cannot admit new-format frames even if legacy wildcard would allow loading. Selecting a Canvas/new origin
requires a fresh same-Host document response, not dynamic CSP mutation. On switching Canvas/origin, incarnation replacement
(even same hostname) or revocation, block admissions/writes and discard capabilities immediately; await all retiring v2
document ACKs (or mark failed/unreachable slots and discard without claiming cleanup) before the same-Host navigation. Revoked
source reloads a read-only document with no old dev origin; successor uses new policy/identity. No adopter top navigation.
Unrelated index/layout change with the same origin/session/graph does not force teardown. Legacy v1 navigation is unchanged.
Routing activation and the X1 external change require separate explicit owner authorization, not local gate actions.
- Verified-by: `check:verify`

### req-5bc004: Thin desktop shell

The macOS shell is Construct, with Tauri identifier
`xyz.stormbird.construct`. It hosts the remote Host on its fixed origin
`https://construct.columbus.stormbird.xyz`, opens other destinations
externally, maps supported `construct://` deep links to the Host, and grants
no remote IPC. Continue accepting `storybook-canvas://` deep links through
the same mapping and parameter allowlist. Keep native menus from taking
app shortcuts unnecessarily. Build and sign only on the Mac.

For new-format open links, extend the same bounded allowlist with the opaque `canvas` id and optional `frame` id and existing
device/orientation/shell fields. Both schemes map only to the fixed Host; no dev origin, filesystem path, arbitrary redirect, action,
or credential in a deep link. Preserve legacy query mappings and external navigation policy; no new desktop renderer or IPC.
- Verified-by: `check:verify`

### req-5bc005: Reproducible delivery

Use the pinned Nix shell and locked dependencies. The Linux package ships Host assets, compiled CLI/service, schema, skills,
`Construct.Avalonia` local NuGet/bootstrapper assets, and Construct knowledge. Verify the local gate before committing; Hawk
deployment builds run on Hawk, never OVH. Native desktop acceptance is separate from the Linux gate.

- The package.json name and Nix pname are `construct`. Flake outputs `packages.x86_64-linux.construct` and
  `packages.x86_64-linux.default` designate the same package. Install Host assets, schema, skills, knowledge (`knowledge/avalonia/`
  alongside existing trees), `share/construct/dotnet/nuget/Construct.Avalonia.*.nupkg`, and
  `share/construct/avalonia/frame-bootstrap.js` under `share/construct`; ship `skills/construct/SKILL.md`, name `construct`,
  `skills/construct-author/SKILL.md`, name `construct-author`, and `skills/construct-design/SKILL.md`, name `construct-design`.
- Export `packages.x86_64-linux.dotnet-wasm` and `devShells.x86_64-linux.avalonia` separately (req-av0005) so `construct.service`
  does not pull the Emscripten/WASM SDK closure, while offline `checks.x86_64-linux.avalonia-wasm` proves pure Nix sandbox
  compilation with verified native SkiaSharp relinking (`libSkiaSharp.a`/`libHarfBuzzSharp.a`), `/nix/store` ELF tool smoke
  checks, and a headless Skia render check without host `nix-ld`.
- The canonical binary is `construct`. Also ship a `storybook-canvas` compatibility wrapper (retained in P2) that prints one deprecation
  line to stderr and execs Construct with the original arguments.
- Keep `nixosModules.default`. The NixOS module uses `services.construct` with the same option set, with a renamed-option module from
  `services.storybook-canvas` to `services.construct`. The systemd unit is `construct.service`; StateDirectory and RuntimeDirectory are
  both `construct`.
- Before service start, copy prior state from `/var/lib/storybook-canvas` into an empty `/var/lib/construct` as in the previous
  migration. Preserve migration from `/var/lib/storybook-review` when there is no Canvas state to copy. Never overwrite nonempty
  destination state; retain the old directories for rollback.
- Verify the locked format packages, builds, lint/import graph, native and portable conformance, deterministic browser references and
  knowledge gate in `just verify`; retain `verify-format`, `verify-canvas`, and add `verify-avalonia` for `Construct.Avalonia`,
  C# conformance, and Avalonia dev/bridge/overview integration. Ship the locked P2 dev/renderer/index/CLI assets and check
  installed layout; keep Nix package builds reproducible/offline.
- `construct-design` teaches brief -> parallel private drafts -> check/dev Canvas -> feedback/selection in chat -> explicit promote
  plan/apply -> recheck, alongside `construct-author` (covering both TS/React and C# Avalonia) and official Storybook skills.
  Gate its links and executable examples. No automatic winner, external route activation, adoption, product Snapshot or
  recording workflow.
- Verified-by: `check:verify`
