---
description: Original implementation plan and chronological decision record.
status: historical
---

# Storybook Canvas — design and build plan

> **Historical record.** The [Living Specs](../specs/README.md) are now the canonical contract. This
> plan is retained as a historical implementation and decision record; later
> sections supersede earlier ones. The surviving §15 decisions and their
> explicit amendments are recorded in the [review architecture ADR](../specs/decisions/adr-5bc001-review-boundaries.md).

Status: **Implemented. Revision 4 (§18) supersedes the worktree/publication model of §3, §7.2, and §8; see §17 for earlier deviations.**
Revision 2 addressed the first high-risk design review (§16). Revision 3 moves
the tool into this private repository (`dravengarden/storybook-canvas`,
registered in Columbus as an `external` project). Work in this repository is
the tool itself. Changes in Columbus (publisher, addon, `hawk-routes`, Hawk
service enablement, skill) and in Cowboy (§11) are made in those repositories'
own task worktrees, following their own `AGENTS.md`.

Storybook Canvas is a desktop-first review tool for a worktree's published
Storybook.

- A person picks a publication and steps through design variants on real
  device sizes. They drive app state and story args from a floating widget,
  emulate the mobile keyboard, and leave comments.
- An agent reads the comments through a CLI and iterates.
- Design decisions happen in chat. The tool renders what the worktree
  published and collects feedback.

Storybook Canvas builds on the per-worktree Storybook pipeline in
Columbus’s `docs/storybook-worktree-previews.md`:
`project-defs/<id>/storybook.json`, `storybook-preview publish` with its
isolated CDP QA, `hawk route` static sites, and the `storybook-ui-review`
skill. It adds the review surface and a feedback store, and nothing else.

## 1. Goals and non-goals

Goals:

1. Select a publication and render exactly what it contains: design-variant
   stories in `draftRoots`, and every other story, including full-app
   stories.
2. Review on Desktop, iPhone, iPad, Android, and custom sizes, with
   orientation, safe areas, shell mode, and a virtual keyboard.
3. Drive runtime state and story args from a floating widget.
4. Record comments (optionally pinned to an element) and verdicts that agents
   read through a CLI.
5. Keep the tool keyboard-first: the app keeps its shortcuts, and only one
   leader chord is reserved.
6. Ship a CLI, a Web Host, a macOS desktop shell, and an updated skill.

Non-goals:

- No take/snapshot store. A publication generation is the only rendered
  state.
- No live dev servers or HMR, no process spawning, and no WebSocket relay.
  Iteration means republishing (Cowboy builds in about 14 s).
- One variant at a time; no comparison grid.
- No Review-owned theme or font switches. App Settings own them.
- No physical-device remote control. A phone opens the publication URL
  standalone.
- No native notifications or remote IPC in the desktop shell.
- Only projects whose Storybook uses `@columbus/storybook-addon-apple-device`.

## 2. Ownership boundary (CR-2)

1. **Existing owners.**

   | Owner | What it covers | Gap for this tool |
   |---|---|---|
   | Codex, Claude Code, Antigravity, Grok | Agent sessions, worktrees, chat | No device review surface or reviewer feedback store |
   | Cowboy | Sessions, managed calls, and widgets for in-chat review | Widgets do not host a worktree's real app on emulated devices with keyboard geometry |
   | Matrix | Memory | — |
   | Storybook | Story rendering and args | Its manager captures keys and has no persistent, agent-readable feedback |
   | Apple-device addon | Device presets and a standalone device panel inside the Storybook manager | Same manager limits; no cross-publication navigation |
   | `storybook-preview` + `artifacts.stormbird.xyz` | Publications, the publication catalog, and QA | Link-out only; no review interaction |

2. **Narrowest surfaces.**
   - The existing addon gains a review mode: early shims plus a
     `MessageChannel` bridge.
   - `scripts/storybook-preview.ts` exports its publication projection and
     story normalization so Review reuses them instead of rediscovering
     publications.
   - The publisher adds a build manifest (§5.4).
   - `hawk-routes` gets one narrowly scoped header exception and one reserved
     host.
   - This repository holds the Host, the feedback service, the CLI, and the
     desktop shell. Hawk consumes it as a flake input, like Argus.
   - The existing skill is extended.
3. **Residual gap.**
   - Embedding a publication in a keyboard-first, device-accurate Host with
     app-state controls.
   - Feedback scoped to a publication that an agent can read.
   - Task decisions and conversation stay in Cowboy and chat.
4. **Deletion trigger.** If Storybook, Cowboy, or the addon's standalone mode
   gains an embedded multi-publication review surface with persistent,
   agent-readable comments, retire the Host and service. Keep the addon review
   mode only while used.
5. **Claude follower.** Shared: the plugin skill and CLI are runtime-neutral.

## 3. Concepts and identifiers

| Term | Identifier |
|---|---|
| Publication | The site host label, e.g. `storybook-cowboy-12-ab12cd34ef` (opaque, unique; from the publisher projection). Links and CLI arguments use it. |
| Build | `buildId` from the build manifest (§5.4). Every rendered document reports its own `buildId`. |
| Board | One CSF file: `boardKey = <project>:<normalized importPath>` (the publisher's normalization). A draft board is one whose file is under `draftRoots`. Every file, draft or not, is a board for feedback. |
| Variant | One story ID within a board. |
| Feedback | Comments and verdicts keyed by `(project, worktreeKey, boardKey)`, so they survive republishing and preview expiry. |

### 3.1 Board authoring convention (CSF 4, in `draftRoots`)

```tsx
const meta = preview.meta({
  title: "Drafts/Prompt Composer",
  parameters: { review: { question: "How should Plan, Draft and Queue relate?", devices: ["desktop-1512", "iphone-18-pro"] } },
  argTypes: { density: { control: "select", options: ["compact", "cozy"] } },
  args: { density: "compact" },
});
export const AUnified = meta.story({ name: "A · Unified canvas", parameters: { review: { summary: "One frameless editor; tabs above." } } });
export const Live = meta.story({ name: "Live · production", render: () => <CowboyLiveApp /> });
```

- One file per board; the order of stories is the order of variants.
- `parameters.review` is optional. The bridge reports it after render; the
  Host shows summaries only when reported.
- Variant tweaks are args. Never add switches the real app lacks.

## 4. Architecture

```text
MacBook: Storybook Canvas desktop shell (Tauri) or overlay browser
  Host  https://storybook-canvas.columbus.stormbird.xyz
   └─ <iframe sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-pointer-lock">
        https://storybook-<…>.columbus.stormbird.xyz/iframe.html?id=<story>&viewMode=story&sbr=<view-params>
        ↕ MessageChannel (fresh per load; origin-checked handshake)

Review service (Bun; Hawk NixOS service, DynamicUser)
  · serves Host + read API over HTTPS route; CLI over a Unix socket
  · publications: publisher projection + build manifest + index.json (bounded)
  · feedback: SQLite in StateDirectory
  · SSE /api/events: publication-changed
```

- No relay. The service never talks to story documents. All Host↔story
  traffic stays in the browser on a per-load `MessageChannel`.
- The service spawns only `hawk route sites --json`, or reads the site
  registry through the projection.

## 5. Addon review mode (`@columbus/storybook-addon-apple-device`)

### 5.1 Activation and early shims

- **Injection.** The addon preset adds a synchronous inline `previewHead`
  script, generated at build from `src/review/early.ts`. It runs before any
  preview module evaluates.
- **Activation.** The script reads `sbr` from the URL (a compact encoded
  device, orientation, shell, and keyboard spec). Without it, nothing is
  installed, so normal Storybook use and `storybook-preview` QA are
  unchanged.
- **Installed synchronously:**
  - A `matchMedia` wrapper. `pointer`, `any-pointer`, `hover`, `any-hover`,
    and `display-mode` clauses evaluate against the device; other features
    stay native.
  - Overrides for `navigator.maxTouchPoints`, `navigator.platform`, and
    `navigator.standalone`.
  - The native-shell flag, whose name is a build-time preset option, e.g.
    `nativeShellFlag: "__cowboyNativeShell"` in Cowboy's `main.ts`.
  - `:root` attributes `data-sbr-surface`, `data-sbr-display-mode`, and
    `data-sbr-shell`. Projects can match CSS-only rules with them (§11).
  - `--sbr-safe-{top,right,bottom,left}` and the existing
    `--apple-safe-area-*` variables.
  - A `VisualViewport` wrapper that preserves every native field and reduces
    `height` by the applied overlap. It fires `resize` each frame while the
    keyboard animates.
- **Device table.** `src/devices.ts` adds desktop presets (`desktop-1280`,
  `desktop-1470`, `desktop-1512`, `desktop-1728`, `desktop-1920`,
  `desktop-2560`), `android-medium` (412×915), and `custom:<w>x<h>:<kind>`.
  It stays the single table. The Host does not import it across
  repositories: the publisher embeds the table in each build manifest
  (§5.4), so the Host always uses exactly the table that the publication's
  bridge was built with.
- **Safe-area transform.** The preset's Vite plugin rewrites
  `env(safe-area-inset-X[, fallback])` (fallback without parentheses) to
  `var(--sbr-safe-X, env(…))`. With the variable unset, the output is
  identical. Unmatched occurrences are logged.
- **Cold-render test.** A Cowboy story's first render under `sbr` reads the
  emulated pointer, platform, and touch values, including module-level caches
  such as `web/src/theme.ts` `osBaseFontSize`.

### 5.2 Review mode yields to the Host

When review mode is active:

- The addon decorator writes no safe-area, color-scheme, font, or frame-size
  values, and does not shrink the story. The Host owns geometry.
- The addon preview disables its console-evaluation (`onEval`) handler and its
  style or DOM mutation handlers, and ignores every manager channel event.
  Review mode has no manager.
- **Keyboard overlap.** The Host requests a keyboard height. The bridge
  computes the applied overlap: in `safari`/`pwa`, below the project's
  detection ratio (build-time option `keyboardDetectRatio`; Cowboy `0.55`,
  pinned by a test to `web/src/keyboardGeometry.ts`); in `native`, 0 with
  the iframe resized. The bridge returns the applied overlap, and the Host
  draws exactly that. App-side caps, such as Cowboy's `0.52` inset clamp,
  remain app behavior and are visible as such.

### 5.3 Bridge (`MessageChannel`, `protocol: 1`)

**Handshake** (fresh for every iframe load):

1. On the iframe `load` event, the Host creates a `MessageChannel`. It posts
   `{type:"sbr-init", protocol, nonce}` with `port2` to
   `iframe.contentWindow` with `targetOrigin` set to the exact publication
   origin.
2. The bridge accepts `sbr-init` only when `event.source === window.parent`
   and `event.origin` equals the Host origin. The Host origin is a build-time
   preset option, default `https://storybook-canvas.columbus.stormbird.xyz`.
3. The bridge accepts only the first init. After that it uses only the port.
4. Reloading or navigating the iframe creates a new channel. The Host closes
   the old port and ignores anything from it.

**Messages.** Every message is schema-checked: known type, size ≤ 64 KiB, and
string limits. Unknown messages are dropped.

- Story → Host:
  - `ready { buildId, storyId, protocol }`, sent after the story's first
    render
  - `story { review params, argTypes, appliedArgs }`
  - `runtime { schema, appliedSettings }`
  - `focus { editable }`
  - `scheme`
  - `keyboard-applied { overlap }`
  - `error { kind, message }`
  - `pick-result { pickId, selector, component, text, rect }`
  - `leader`
- Host → Story:
  - `args { patch }`. A review decorator applies it through `useArgs()`
    after `ready` and answers with `story { appliedArgs }`. Before `ready`,
    patches are queued in the Host, not sent.
  - `runtime-settings { patch }` → `runtime { appliedSettings }`
  - `runtime-action { action }`
  - `keyboard { height, accessory, animating }`
  - `pick-start { pickId }`, `pick-cancel`
  - `flash { selector }`

The widget shows only applied values reported by the story. The leader chord
is captured in the capture phase and forwarded as `leader`. The picker reuses
the addon inspector: outline, click, and the React fiber component stack.

### 5.4 Runtime registration and build manifest

- **Runtime registration.** `registerReviewRuntime({ describe, applySettings,
  runAction })` is exported for project preview code.
  - **Settings** are replayable; the Host re-sends them after each `ready`.
  - **Actions** are one-shot and never replayed.
- **Build manifest.** `storybook-preview publish` writes
  `sbr-build.json { buildId, project, worktreeKey, branch, head, dirty,
  publishedAt, addonVersion, bridgeProtocol, devices }` into the build output
  before
  staging. It also injects `<meta name="sbr-build" content="<buildId>">` into
  `iframe.html`.
  - The bridge reports the `buildId` of its own document, so a comment's
    revision label comes from the bytes that were actually rendered. Live
    `git` reads are never used.
  - If the Host's cached manifest has a different `buildId`, it refetches the
    publication and index and re-labels the view.
  - The publisher builds the addon from the current Columbus commit
    (`npm run build` in the addon project) and records `addonVersion`, so
    the bridge in the served bytes is reproducible.
  - A publication without the bridge renders in plain mode: no shims,
    widget, or pins. The Host shows a banner instead of failing.

## 6. Host UI (`host/`)

Same stack as Cowboy web: Vite, React, and MUI. Dark desktop tokens are copied
into `host/src/tokens.ts` with a source comment.

### 6.1 Layout and behavior

```text
┌ publication ▾ (project · branch · head · built 2m ago) │ board ▾ │ ◀ 2/4 A · Unified ▶ │ device ▾ ⟲ │ shell │ ⌨ │ ● ┐
├ Boards (drafts first, then all files) ├──── device frame (fit / 100%) ────┤ Comments ┤
└ always-visible key hints ───────────────────────────────────────────────────────────────────────────┘
  floating widget: runtime settings · actions · args · reload (draggable, edge-snap, opacity 30–100%, collapsible)
```

- **Publication picker.**
  - Shows active publications from the shared projection, grouped by project
    and worktree, newest first. `/` filters.
  - Shows open-comment counts, including feedback from expired publications
    of the same worktree.
- **Publication updates.** On `publication-changed` (SSE), the Host reloads
  the iframe and keeps the board, variant, device, and settings. Args and
  settings are replayed after `ready`.
- **Device frame.**
  - The frame draws the bezel, status bar, cutout, and home indicator for
    mobile devices, or a thin border for desktop.
  - The keyboard overlay draws the applied overlap. Layouts are `ios-en`,
    `ios-zh`, `ipad-docked`, `ipad-floating`, `hardware`, and `none`, with an
    accessory bar and a height override.
  - Keyboard modes are `auto` (on editable focus), `pinned`, and `off`.
    Animation takes 250 ms.
- **Known limits** are listed in the device menu:
  - stylesheet `@media (hover)` follows the desktop browser unless the
    project matches `data-sbr-*` attributes;
  - touch gestures arrive as mouse events.
- **URL.** Encodes publication, board, variant, device, orientation, shell,
  and keyboard.

### 6.2 Keyboard

The leader is `Ctrl+\`` by default. Audit each adopting project's bindings
(Cowboy: `web/src/desktop/commands/workspaceShortcuts.ts`, the composer, and
Vim) and choose a non-colliding chord. It is a build-time preset option, so
the story side and the Host agree.

| Key | Action |
|---|---|
| `]` / `[` | next / previous variant |
| `}` / `{` | next / previous board |
| `w` | publication picker (`j/k`, `l`/Enter, Esc, `/`) |
| `d` · `r` · `1`–`9` | device picker · rotate · board devices |
| `e` | shell picker |
| `v` / `V` | keyboard toggle / settings |
| `s` / `S` | toggle widget / focus widget (`j/k`, `h/l`) |
| `c` / `C` | comment / pin mode |
| `y` / `n` | verdict up / down (repeat clears) |
| `x` | copy open feedback as Markdown |
| `u` | copy standalone URL |
| `R` · `i` · `?` | reload · focus app · help |

### 6.3 Comments

- **Context is captured when commenting starts** (`c` or an accepted pin):
  - publication, `buildId`, board, variant;
  - device, orientation, shell, keyboard;
  - applied args and runtime settings;
  - and, for a pin, the target.
- **Draft persistence.** The draft and its captured context persist in Host
  storage across iframe reloads and variant switches, and are saved against
  that captured context.
- **Stale picks.** A pin is accepted only for the outstanding `pickId` on the
  current channel. A late pick is discarded.
- **`x` export.** Produces Markdown: the question, then for each variant its
  verdict and its open comments with context.

## 7. Hawk integration and service

### 7.1 Hawk changes

Follow `machines/hawk/nixos/AGENTS.md` and
`machines/docs/nixos-deployment.md`.

1. **Framing.**
   - A `hawk-routes` config option `previewFrameAncestors` (an exact-origin
     list, here `https://storybook-canvas.columbus.stormbird.xyz`).
   - It applies only to `GET`/`HEAD` of `/iframe.html` on `storybook-*`
     preview sites, sending
     `Content-Security-Policy: frame-ancestors 'self' <origins>`.
   - Every other path, including the manager `index.html`, keeps
     `frame-ancestors 'self'`.
   - The same-site cookie and CSRF gate from
     `storybook-worktree-previews.md` §2.1 still applies: no `Cookie`,
     `Authorization`, or `Set-Cookie` on preview responses.
   - Tests cover path scoping and header values.
2. **Reserved host.**
   - `storybook-canvas.columbus.stormbird.xyz` is declared in the routes
     config as a reserved port route to the service's loopback port, so it
     can never be claimed by a `storybook-*` preview site (publisher labels
     always carry a project, suffix, and hash).
   - The CLI rejects `add`/`publish`/`rm` for this host, and DNS and HTTP
     always serve it.
   - Tests cover reservation.
3. **Service.** This repository's flake exports
   `nixosModules.default` (options: `enable`, `port`, `hostOrigin`,
   `agentGroup`) and `packages.<system>.default`, which contains the service,
   the CLI, and the built Host. Hawk adds the flake input
   `git+ssh://git@github.com/dravengarden/storybook-canvas.git?ref=refs/heads/main`
   (same pattern as `argus` in `machines/hawk/nixos/flake.nix`) and enables
   it in `services/storybook-canvas`. The module provides:
   - `DynamicUser=yes`, `StateDirectory=storybook-canvas`,
     `RuntimeDirectory=storybook-canvas`, `ProtectSystem=strict`,
     `ProtectHome=yes`.
   - Read access to the site registry through a `hawk-routes`-provided reader
     group. Verify the registry permissions and add the group in the
     `hawk-routes` module if needed.
   - The agent socket `/run/storybook-canvas/agent.sock` is mode `0660`,
     owned by group `storybook-canvas-agents`, which includes `draven`.
4. **Rollout.**
   - Build the exact commit and run `just verify-full`.
   - Before activation, test the candidate in a disposable VM or loopback
     instance. The Host must embed a test publication's `iframe.html`, and the
     manager page must refuse to embed.
   - Add Review route and framing checks to the activation health checks, so
     a broken route fails the transaction and rolls back.
   - **Ask the user for explicit approval** of the routing change before
     activating, then activate through the host-owned transactional
     activator.

### 7.2 Service (`service/`, Bun standard library + `bun:sqlite`)

- **Publications.**
  - Use the exported publisher projection: host label, project, worktree
    key, expiry, and the active generation from the registry.
  - Fetch `sbr-build.json` and `index.json` over loopback HTTPS with the
    site `Host` header:
    - ≤ 5 MiB each, 5 s timeout;
    - retry once if the manifest `buildId` changed between the two reads;
    - cache by `buildId`.
  - Boards come from the exported story normalization (`importPath` relative
    to the Storybook dir, mapped against `draftRoots`).
  - The service polls the registry every 5 s and emits `publication-changed`
    on SSE.
- **Feedback store** (SQLite, WAL, `synchronous=FULL`; a write is
  acknowledged only after its transaction commits).
  - **Tables.**
    - `comments(id, project, worktree_key, board_key, story_id, build_id,
      body, context_json, target_json, created_at, author)`: immutable after
      insert.
    - `comment_status(comment_id, status open|resolved, note, actor,
      updated_at)`: status history; the latest row wins.
    - `verdicts(project, worktree_key, board_key, story_id, value, actor,
      updated_at)`.
  - **Identifiers.** All IDs are server-resolved from the publication
    projection. Clients send a publication label, a story ID, and text; they
    never send paths.
  - **Limits.**
    - body ≤ 8 KiB; context and target ≤ 16 KiB each;
    - ≤ 5000 comments per worktree;
    - request bodies ≤ 64 KiB;
    - ≤ 64 concurrent connections and ≤ 8 SSE clients.
  - **Retention.** Open comments never expire. Resolved comments and verdicts
    are deleted 180 days after the last publication of their worktree
    disappears.
- **Access.**
  - **Reviewer (HTTPS).** The route is reachable only on the Stormbird overlay
    (Caddy's overlay gate), whose members are the owner's devices. That
    membership is the reviewer trust boundary, the same as
    `artifacts.stormbird.xyz`. In addition:
    - every `/api/*` request must carry the exact Host `Origin`
      (`Sec-Fetch-Site: same-origin`) and the CSRF token embedded in the Host
      HTML;
    - recorded actor: `reviewer`.
  - **Agent (Unix socket only).** Agents read feedback and append `resolve`
    with a note. HTTPS cannot resolve comments. Recorded actor:
    `agent:<uid>` from `SO_PEERCRED`.

## 8. CLI (`storybook-canvas`)

The CLI is the same Bun program as the service, compiled with
`bun build --compile` for linux-x64. The NixOS module installs it on the
system `PATH` as `storybook-canvas`. It talks to the agent socket.

| Command | Effect |
|---|---|
| `open [--pub LABEL] [--board FILE\|KEY] [--variant STORY] [--device D]` | Print the Host URL. Without `--pub`, infer the publication from `cwd`, only when exactly one active publication matches (project and realpath, as the publisher keys them). Otherwise list candidates and exit 2. Without any publication, print the exact `storybook-preview publish` command. |
| `boards [--pub LABEL] [--json]` | Boards and variants. |
| `feedback [--pub LABEL\|--worktree PATH] [--board …] [--all] [--json]` | Folded feedback, open first, with context. Works after the publication expires. |
| `resolve <comment-id> --note …` | Append a status row as `agent:<uid>`. |

Self-check stays in `storybook-preview publish` QA. On a Mac, the desktop
shell handles `storybook-canvas://open?pub=…&…` links that the CLI prints
alongside the HTTPS URL.

## 9. Desktop shell (`desktop/`, Tauri 2, macOS)

- One window loads only the Host origin. Navigation to any other origin opens
  in the default browser.
- A custom menu removes the browser-like defaults that would steal keys:
  Close Window (`Cmd+W`), Reload (`Cmd+R`), history, and zoom keys. It keeps
  Quit and the edit menu (copy and paste). A test checks the menu
  definition.
- Deep link `storybook-canvas://open?…` maps to Host URL parameters on the
  fixed origin. Unknown parameters are dropped.
- No remote IPC capabilities. Notifications are deferred.
- Built and signed only on the Mac (`machines/macbook-air` `access.sshAlias`),
  never on OVH; installed manually.

## 10. Skill

Extend `plugins/columbus-harness/skills/storybook-ui-review/SKILL.md` with a
**Review loop**:

1. **Explore wide.** Create one draft board per question with 3–5 variants
   that take genuinely different directions. Use args for tweaks within a
   direction. Add a `Live` variant when production already has the surface.
2. **Publish.** For draft-only worktrees, run `storybook-preview publish
   --project <id> --pre-plan --base origin/main`. When production files also
   changed, use the regular publish. QA must pass.
3. **Hand off.** Run `storybook-canvas open --board <file>` and send the URL
   with one line of rationale per variant.
4. **Iterate.**
   - When the user says they reviewed, read `storybook-canvas feedback`
     together with the chat.
   - Revise or fork variants, then republish.
   - `resolve` each addressed comment with a note.
5. **Converge.** After the user decides in chat, implement in production code
   and verify through `Live`. Clear `Drafts/` before `main` (`check-drafts`).
   Feedback remains in the service; nothing to prune.

## 11. Cowboy adoption (Cowboy repository, own task worktree)

1. **Repair Storybook.** `storybook/.storybook/main.ts` imports
   `web/appRuntimePlugin.mjs` and `web/domRuntimePlugin.mjs`, which are absent
   on `main`. Fix the imports and the stale type declarations, then prove
   `npm run verify` in `storybook/`.
2. **Layout hooks only.**
   - Extract from `web/src/main.tsx` a `useAppLayoutHooks()` hook (reading
     font faces, global font scale, keyboard inset, sheet focus reveal) and
     call it from `Root`, with no behavior change.
   - Production boot, auth, update, and service-worker code stay untouched.
3. **One full-app harness.** Adapt the existing `CowboyLiveApp` story
   instead of adding another:
   - When review mode is active, its inner `SurfaceScope` takes the profile
     from the review device (`data-sbr-surface` plus the addon's
     `getReviewDevice()`), so a landscape iPhone stays `mobile`.
   - It calls `useAppLayoutHooks()`.
   - **Scenario has one owner.** The story arg supplies the default, and the
     review runtime setting `scenario` sets that same arg through the
     bridge's `args` path. A separate scenario control is not added.
4. **Runtime controls.** Extract the activation sequence into
   `storybook/src/runtime/activateScenario.ts` and register
   `registerReviewRuntime`.
   - **Settings:** active-session run state (`idle`, `running`,
     `awaiting-approval`, `error`, `interrupted`), connection, stream speed,
     queued items, drafts, plan steps.
   - **Actions:** play, pause, or step a stream event; inject an approval
     request, tool call, tool error, turn error, or disconnect.
   - Each emits real protocol events from the mock server. Add missing events
     to the mock, never app switches.
5. **App-owned settings in review mode.** `preview.tsx` skips the
   toolbar-global bridges for theme, font, scale, padding, and line height,
   so the app's persisted Settings apply.
6. **CSS geometry.** In `storybook/.storybook/preview-head.html`:
   - Write the top-clearance variables as
     `var(--sbr-safe-top, env(safe-area-inset-top, 0px))`.
   - Mirror each CSS rule keyed on `display-mode: standalone` or `hover` with
     a `:root[data-sbr-display-mode=standalone]` /
     `:root[data-sbr-surface=…]` variant.
   - A test asserts that every safe-area custom property and standalone rule
     in `web/index.html` has a review counterpart.
   - Computed-geometry tests cover iPad standalone and landscape iPhone.
7. **Preset options** in `main.ts`: `nativeShellFlag: "__cowboyNativeShell"`,
   `keyboardDetectRatio: 0.55` (pinned by a test), and the chosen leader
   chord.
8. **First publication.** Use the regular `storybook-preview publish`, not
   `--pre-plan`, because adoption changes files outside `draftRoots`. Draft
   iterations afterwards use `--pre-plan`.

## 12. Repository layout and toolchain

```text
storybook-canvas/                   # this repository (Columbus external project)
  AGENTS.md CLAUDE.md README.md
  flake.nix flake.lock              # devShell, packages.default, nixosModules.default
  justfile                          # verify = typecheck + lint + test + build + nix build
  package.json bun.lock             # one package: host + service + cli
  shared/{protocol.ts,feedback.ts,limits.ts}
  service/{main.ts,publications.ts,store.ts,http.ts,socket.ts}
  cli/main.ts                       # `storybook-canvas serve|open|boards|feedback|resolve`
  host/{index.html,vite.config.ts,src/…}
  desktop/                          # Tauri 2 macOS shell (built only on the Mac)
  nix/{package.nix,module.nix}
  tools/acceptance.ts
  docs/{INDEX.md,plan.md}
```

- **Nix package.** Install dependencies in a fixed-output derivation keyed
  by `bun.lock` (`bun install --frozen-lockfile`). Then run
  `bun build --compile` for the service and CLI, and `vite build` for the
  Host.
- **Gate.** `just verify` must pass before every commit. It includes
  `nix build .#default` and `nix flake check`.

Changes made outside this repository, each in its own task worktree:

```text
Columbus  scripts/storybook-preview.ts      exported projection/normalization, build manifest (+ devices)
Columbus  projects/storybook-addon-apple-device/src/review/{early.ts,bridge.ts,runtime.ts,picker.ts}
Columbus  machines/hawk/nixos/{flake.nix,internal/routes/*,services/storybook-canvas}
Columbus  plugins/columbus-harness/skills/storybook-ui-review/SKILL.md
Cowboy    §11
```

## 13. Build order (single pass)

1. Publisher: export the projection and normalization, and write the build
   manifest. Tests.
2. Addon: review mode (early shims, yielding decorator, disabled eval,
   bridge, runtime registration, presets, Vite plugin). The addon's
   `npm run verify` passes.
3. Service and CLI: projection, manifest and index reads, SQLite store,
   limits, HTTPS API, SSE, and agent socket. Tests.
4. Host UI.
5. Cowboy adoption (§11) in a Cowboy task worktree, then a regular publish.
   QA passes.
6. Hawk changes (§7.1). Build, `verify-full`, and the candidate test, then
   **stop and ask the user to approve activation**.
7. Skill update and Columbus `docs/INDEX.md` entries.
8. Desktop shell on the Mac.
9. Acceptance (§14).

## 14. Acceptance

**Automated.**

- Unit tests:
  - early-shim activation only with `sbr`
  - matchMedia evaluation and the `VisualViewport` wrapper
  - safe-area transform identity when the variable is unset
  - handshake rejection: wrong origin, wrong source, second init, oversized
    or unknown message
  - eval handler disabled in review mode
  - args applied only after `ready`, with applied values echoed back
  - board normalization against Cowboy's `./src/stories/…` paths
  - store: immutable comments, status history, limits, retention keeps open
    comments
  - socket actor from `SO_PEERCRED`; HTTPS cannot resolve
  - `previewFrameAncestors` scoping; reserved host
  - desktop menu has no `Cmd+W`/`Cmd+R`
- `tools/acceptance.ts` (CDP, Hawk Chrome,
  disposable context), against a regular Cowboy publication with an example
  draft board:
  1. The Host embeds the iframe, and the manager page refuses to embed.
     `]` moves to variant 2.
  2. Choose `CowboyLiveApp` and select `iphone-18-pro` with the leader.
     The cold render reports `mobile` and 16px base font. Rotate: still
     `mobile`.
  3. With `safari` shell, focus the composer. The keyboard opens, the Host
     draws exactly `keyboard-applied.overlap`, and the composer's bottom is
     above the keyboard top. Repeat in landscape with the accessory bar.
  4. With `native` shell, the iframe shrinks and `--kb-inset` is 0.
  5. Set `running` in the widget, and the transcript shows it. Change an arg,
     and the widget shows the echoed applied value.
  6. Start a pinned comment, then republish mid-draft. The draft survives,
     saves with the original `buildId` and variant, and a late pick is
     discarded.
  7. `storybook-canvas feedback --json` over the socket returns it.
     `resolve` records `agent:<uid>`. The original comment is intact.
- Existing gates:
  - `storybook-preview publish` QA with the bridge present.
  - The addon's `npm run verify`.
  - Cowboy web tests, typecheck, lint, Storybook verify, and production
    build.
  - In Columbus: `just verify-full`, `just docs-index-check`, and Hawk
    `just sys-build`.

**Manual** (record in the PR or work item):

- The MacBook desktop shell switches between two publications, and app
  Settings persist per publication origin.
- An iPhone opens the standalone URL.
- Vim keys, `Cmd+K`, and `Cmd+W` inside the app reach the app, and only the
  leader is intercepted.

## 15. Decisions not to revisit during implementation

- Variants are stories; tweaks are args; no manifest format.
- Rendering uses published snapshots only: no dev servers, spawned builds, or
  relay.
- Host↔story traffic uses a per-load `MessageChannel`; the service never
  talks to stories.
- Feedback lives in the service's SQLite store, keyed by worktree and board,
  never in worktrees.
- The Host name is `storybook-canvas.columbus.stormbird.xyz` (full name, owner decision 2026-12-04; originally `sb-review`). It is a reserved port route, so it can never be published as a `storybook-*` preview site, and the framing exception applies only to static preview sites.
- Framing is relaxed only for `/iframe.html` on preview sites, only for the
  Host.
- Agents resolve only through the Unix socket.

## 16. Review record

**Round 1** (Codex Sol Max, high risk) raised 19 High findings. This revision
addresses them:

| # | Finding | Resolution |
|---|---|---|
| 1 | Reviewer and agent credentials | Overlay trust boundary + Origin/CSRF; agent writes only on the socket (§7.2) |
| 2 | Framing scope | `/iframe.html` only, exact Host, sandboxed iframe, cookie gate kept (§4, §7.1) |
| 3 | Channel eval bypass | Manager handlers disabled in review mode (§5.2) |
| 4 | Per-document channel | Fresh `MessageChannel` per load; relay removed (§5.3) |
| 5 | Storage confinement and limits | SQLite with server-resolved IDs, explicit limits (§7.2) |
| 6 | Reserved host name | `storybook-canvas` reserved declaratively (§7.1) |
| 7 | Revision labeling | Build manifest; the rendered document reports `buildId` (§5.4) |
| 8 | Comment context drift | Context captured at start; draft persisted (§6.3) |
| 9 | Resolution and expiry data loss | Immutable comments, status history, open comments retained (§7.2) |
| 10 | Publication selection | Opaque publication label; unique-only cwd inference (§3, §8) |
| 11 | Board discovery | Publisher normalization; every file is a board (§3) |
| 12 | Shim timing | Synchronous `previewHead`; build-time options (§5.1) |
| 13 | Geometry conflicts | Decorator yields; `data-sbr-*` CSS; single applied overlap (§5.2, §11.6) |
| 14 | Args readiness | Queued until `ready`; `useArgs`; echoed applied args (§5.3) |
| 15 | Duplicate app harness | Adapt `CowboyLiveApp`; one scenario owner (§11.3) |
| 16 | Reproducible bridge | Addon built and recorded by the publisher; plain-mode fallback; regular first publish (§5.4, §11.8) |
| 17 | Desktop shortcuts and IPC | Custom menu; no remote IPC; notifications deferred (§9) |
| 18 | Rollout and rollback | Checks inside activation, candidate test, `verify-full`, user approval (§7.1) |
| 19 | CR-2 audit | Completed; the publication projection is reused (§2) |

## 17. Implementation notes and deviations

Recorded during the single implementation pass. Each replaces the plan text
it names; everything else was built as written.

| Plan text | Implemented | Why |
|---|---|---|
| §7.1.3 agent socket mode `0660`, group `storybook-canvas-agents` with `draven` | Socket mode `0666`; authorization by the SO_PEERCRED uid allowlist (`services.storybook-canvas.agentUids`, Hawk: `[ 1000 ]`); actor `agent:<uid>` unchanged | Group membership reaches only processes started after a re-login; already-running agent sessions (Cowboy user units) would be locked out. The kernel-attested uid is the same trust anchor and applies immediately. |
| §7.2 fetch `sbr-build.json` / `index.json` over loopback HTTPS with the site `Host` header | Read from the confined site tree (`/var/lib/hawk-routes/sites/<host>/<activeGen>/`) with `O_NOFOLLOW`, regular-file and 5 MiB checks; cached by `<host>/<gen>` | The registry and generations are world-readable and immutable; reading the exact served bytes needs no network hop. The service still never talks to story documents. |
| §2.2 / §7.2 the service uses the publisher's exported projection and normalization | The publisher embeds the normalized boards (`boardsFromIndex`) and the device table with per-orientation/shell geometry in `sbr-build.json`; the service projects `sites.json` itself | No cross-repository import at runtime: the manifest carries the publisher's normalization, so there is still one implementation. Plain-mode publications fall back to `index.json` with `Drafts/` titles. |
| §5.1 device ids such as `iphone-18-pro` | Existing addon ids (`iphone18Pro`, `ipadPro11`, …) plus `desktop-<w>`, `android-medium`, `custom:<w>x<h>:<kind>` | Keeps one table and existing Storybook globals stable. |
| §5.3 handshake on iframe `load` | The early script buffers the first candidate `sbr-init` (origin-checked) until the bridge exists; the bridge validates it as specified | `load` can precede the first story render, where the bridge is created. |
| §5.3 `ready { buildId, storyId, protocol }` | Also carries `leader` | The Host shows the project's build-time leader chord. |
| §6.1 SSE via `/api/events` | The Host reads the stream with `fetch` (custom CSRF header) instead of `EventSource` | `EventSource` cannot send the CSRF header the API gate requires. Same-origin `GET`s may omit `Origin` (browsers do); every other method must carry it. |
| §6.2 keys | Adds `z` (fit / 100%) | Scale toggle from §6.1 needed a key. |

Acceptance (§14) is automated in `tools/acceptance.ts`; with `--loopback` it
serves `*.columbus.stormbird.xyz` from a candidate router through CDP Fetch
interception, so it runs before routing activation. Result on 2026-12-03
against a regular Cowboy publication (`codex/sbr-adoption`) with an example
draft board, including a real republish: 17/17 checks passed.

## 18. Revision 4: agent-driven reviews (supersedes §3 publications, §7.2 projection, §8 CLI)

Owner decision (2026-12-04): the tool does not own worktrees or publications.
It provides a CLI and a skill (no MCP in this version); agents operate it,
like a browser tool. Reviews are registered by config file; a deleted file is
shown with a friendly notice.

- **Review file** (JSONC, anywhere; `schema/review.schema.json`, printed by
  `storybook-canvas example`): `id` (permanent; feedback key), `title`,
  `storybook` (https origin), optional `description` and `boards`
  (`title` or `file`, `question`, `devices`, ordered `variants` with notes).
  Omitted boards = every board, drafts first.
- **Validation** for AI repair: JSON path, message, and hint (did-you-mean on
  unknown keys, boards, and stories); syntax errors carry line/column.
  `check` resolves boards and stories against the Storybook's `index.json`.
- **Registry.** `register <file>` stores the absolute path. The service stats
  registered files every 2 s and re-reads each Storybook's `/sbr-build.json`
  every 5 s; it keeps the last good resolution. States: `ok`, `invalid`
  (last good keeps rendering), `missing` (file deleted; feedback kept),
  `unreachable` (Storybook down). A second file claiming a registered id is
  refused; changing the id inside a registered file is an error.
- **Build manifest** now comes from the addon itself (preset staticDir +
  `sbr-build` meta), so any Storybook built or served with the addon works;
  `storybook-preview` only builds the addon and passes `SBR_ADDON_VERSION`.
- **Feedback** is keyed by `(review id, board key = CSF path, story id)`.
  Retention starts when a review is unregistered.
- **CLI**: `example`, `check [--offline]`, `register`, `unregister`, `list`,
  `show`, `open` (prints URL and deep link and switches open Hosts via a
  replayable `navigate` event), `feedback`, `resolve`, `serve`; `--json`
  everywhere; exit 2 for usage or invalid files.
- **Host**: review picker with state badges; banner (last good version) or
  full-stage panel per state with "copy note for the agent", comment export,
  and hiding of reviews whose file is gone.
- **Service** runs as a configured user (`services.storybook-canvas.user`)
  so it can read review files; Storybooks under routed zones are fetched via
  the local router with the site Host header.
- **Skill**: `skills/storybook-canvas/SKILL.md`, installed on Hawk from the
  package; MCP (lazy, Cowboy-style) can wrap the CLI's JSON later.

Acceptance 2026-12-04 (`tools/acceptance.ts --storybook <origin>`): 21/21,
including registration, a real republish, `open` navigation, and file
deletion and recovery.

## 19. Canvas (2026-12-04)

Owner feedback: the single-frame Host was too close to Storybook's manager.
The default view is now a canvas (Stitch-like): one row per board with its
question, one group per variant, one frame per device (board `devices`, else
desktop + iPhone; phones and tablets as installed web apps). Pan by dragging
or scrolling, zoom with pinch / ⌘-wheel / `+ − 1`, `f` fits all, `h j k l` and
`] [ } {` move the selection, `y`/`n` set verdicts, Enter or double-click opens
the frame in focus mode (the former single-frame view with device controls,
keyboard, widget, pins); Esc returns.

Frames nearest the middle that are at least 240 px on screen run the real
app (up to 6, view-only: `inert`, so autofocusing apps cannot take keys or
scroll the canvas). All others show a snapshot the service captures per
(story, device) for the current build with headless Chrome over CDP
(`services.storybook-canvas.cdpUrl`, Hawk's anonymous chrome-debug), served
same-origin from `/api/snapshots/<review>/<build>/<file>` and refreshed via
`snapshot-ready` events. Labels are drawn in screen space so they stay
readable at any zoom. The Mac desktop shell and the phone (QR) page are
deferred.

Acceptance adds C1–C3 (canvas, snapshots, open/return): 24/24 twice.

## 20. Verdicts removed; smooth panning (2026-12-04)

- Owner decision: no 👍/👎 verdicts. Removed from the Host (canvas, focus
  panel, `y`/`n`), the API (`PUT /api/verdicts` is gone), the store (the
  `verdicts` table is dropped), Markdown export, the CLI, and the skill.
  Feedback is comments (optionally pinned) only.
- Panning no longer flickers: the live-frame set is recomputed only after the
  camera settles (150 ms) and never while the pointer is down; live frames
  stay mounted while visible; a frame becoming live fades in over its
  snapshot after loading; text selection is disabled on the canvas.
  Acceptance C4 asserts zero iframe mounts/unmounts during a drag.

## 21. Stitch-style canvas, appearance, and display modes (2026-12-04)

- Owner decision: no keyboard shortcuts. The leader chord, `]`/`[`, `d`, `r`,
  `C`, `y`/`n`, the help dialog, and the key hints are gone; the only key the
  Host handles is Esc (cancel a pin pick, or leave full screen). Every action
  is a visible control.
- Layout follows Google Stitch: a full-bleed dotted canvas; floating
  frosted-glass panels (boards on the left, comments on the right, sized to
  content); pills top-left (boards toggle, review title) and top-right
  (appearance, and in full screen device/rotate/shell/keyboard/controls/pin/
  new tab); a zoom pill bottom-right (zoom in/out, 100%, fit, selection).
  Frames are plain rounded rectangles with a device icon and variant name
  above; the selection has a thin accent outline and a floating toolbar
  (Full screen, Open in a new tab, Comment). Dots brighten in a radius around
  the pointer and fade when it stops.
- Appearance: Light, Dark, or Match system (persisted as `sbr-theme`); all
  Host colours are CSS variables (`--sbr-*`). The story keeps following the
  review-mode colour scheme passed in its spec.
- The selected frame is interactive on the canvas; other frames stay inert so
  wheel and drag pan the canvas.
- Two display modes, neither requiring app changes (only URL parameters and
  the outer page):
  - Full screen (`mode=focus`): the selected frame fills the window with the
    device stage, keyboard emulation, controls widget (closed by default), and
    pins.
  - Standalone page (`mode=page`, opened in a new tab): desktop variants load
    the plain story URL (no review mode) across the whole window; phone and
    tablet variants keep the emulated device size and review-mode spec,
    centred on the canvas, with a back pill.
- Acceptance drives the visible controls instead of keys and adds C5 (page
  mode) and C6 (appearance). `--host-loopback <url>` serves only the Host
  origin from a candidate service and relays other routes to the live router,
  so a new Host build is checked against live previews.

## 22. Comments removed (2026-12-04)

- Owner decision: no comments or pins. Feedback and decisions happen in the
  agent chat (as for verdicts in §20). This supersedes the comment, pin,
  draft, and resolve parts of §7, §8, and §14.
- Removed: the Host comments panel, composer, drafts, pins, and per-frame
  open counts; the canvas Comment action; `POST /api/comments`,
  `GET /api/feedback[.md]`, the `feedback-changed` event; the agent socket's
  `feedback` and `resolve` ops and the CLI commands; the `comments` and
  `comment_status` tables (dropped at start-up) and retention. The SQLite file
  keeps its name (`feedback.sqlite`) and now holds only the review registry.
- Full screen has no side panel: the stage uses the whole window, and a
  variant pill next to the review title switches variants of the board.
- The bridge protocol is unchanged (byte-identical copy in the addon); the
  Host ignores `pick-result` and never sends `pick-start`/`flash`.
- Acceptance replaces the pin/comment checks with 6a (variant pill) and 6b
  (a republish reloads the Host in place, keeps the view, and reconnects).

## 23. Standalone page dock (2026-12-04)

- The standalone page (`mode=page`) runs inside the Host App instead of a
  separate view, so it shares the bridge, pickers, keyboard model, and
  controls widget with full screen.
- Desktop variants now load in review mode and fill the tab. The addon's
  desktop shims emulate only pointer/hover and leave widths native, so the
  app still sees the real window. "Open the raw story" opens the plain
  story URL when a completely untouched page is wanted.
- A floating dock replaces the page chrome: back to the canvas; previous /
  next variant and a variant menu; device (desktop shows "Desktop", since
  the app fills the tab), and for phones/tablets rotate, shell, keyboard;
  reload, controls, open the raw story, copy link, appearance. Drag the
  grip to move it anywhere; click the grip to collapse it into a small
  handle. Position (fractions of the free space, so it survives resizes)
  and collapsed state persist (`sbr-dock`).
- Acceptance C5 checks the full-tab review-mode page, collapsing and
  reopening the dock with real mouse input, and the emulated phone page.

## 24. Backdrop and dock style (2026-12-04)

- Full screen and phone/tablet standalone pages share the canvas backdrop:
  the dot grid with the pointer spotlight, an ambient glow, and a caption
  (device icon and variant name) under the frame. The glow takes the
  story's accent from its same-origin snapshot (saturation-weighted average,
  lifted to a visible mid-tone so dark UIs still glow) and falls back to the
  theme's `--sbr-glow`; it is drawn both as a soft backdrop gradient and as
  a box-shadow halo on the frame so large desktop frames do not hide it.
- The dock has an opacity (15–100%) and shadow (0–100%) control on the bar;
  both apply to the bar and the collapsed handle and persist with the dock
  state. Blur scales with opacity so a nearly clear dock shows the app.

## 25. Renamed to Storybook Canvas (2026-12-04)

- Owner decision: the product is **Storybook Canvas** (formerly Storybook
  Review). Repository `dravengarden/storybook-canvas` (GitHub redirects the
  old name), CLI and package `storybook-canvas`, skill `storybook-canvas`,
  service/state/runtime `storybook-canvas`, Host
  `https://storybook-canvas.columbus.stormbird.xyz`, deep links
  `storybook-canvas://`, socket override `STORYBOOK_CANVAS_SOCKET`.
- Earlier sections keep their text with the new name substituted; the
  concepts (review files, review ids, boards, variants) are unchanged.
- Migration: the NixOS module copies `/var/lib/storybook-review` into the new
  state directory once (the old one stays for rollback); the service renames
  `feedback.sqlite` to `registry.sqlite`. `legacyOrigins` redirects the old
  Host origin (308) so existing links keep working.
- Internal identifiers stay: the `sbr` URL parameter and protocol prefix,
  `SBR_*` environment variables, and `sbr-*` local storage keys.

## 26. Logo (2026-12-04)

- Owner choice after nine rounds: the ray-traced glowing screen on a satin
  floor (lavender tint, slightly high camera), with the screen and its
  reflection centred as a group. Hand-drawn reflections were rejected as
  physically wrong, so the mark is rendered (`brand/`), and the Host ships the
  favicon, Apple touch icon, 192/512 and maskable icons, and a web manifest.

## 27. Devices per variant; republish after the rename (2026-12-04)

- Each variant is shown on its own devices: a variant's `devices` in the
  review file, else the devices its story declares
  (`parameters.review.devices`, else `parameters.appleDevice.defaults.device`;
  kebab-case Apple ids such as `ipad-pro-13` map to manifest ids, `desktop`
  means the board's desktop devices), else the board's `devices`, else
  desktop + iPhone. The service reads every story's declaration once per
  build from the Storybook preview (`store.extract()` in the headless
  Chrome it already uses for snapshots) and merges it into the review
  detail; canvas layout and snapshots share `storyDevices()`. In full screen
  and the standalone page, switching to a variant that declares another
  device switches the device too.
- Fixes an iPad story drawn in an iPhone frame (and duplicating the iPhone
  variant, since in review mode the frame owns the device).
- The addon pins the Host origin it accepts. Storybooks built before the
  rename still accept only the old origin and fall back to plain mode in the
  new Host ("did not answer the review handshake"); republish them with the
  current addon.

## 28. Frames follow the Host's appearance (2026-12-04)

- Bug: panning swapped dark snapshots for light live frames (or the other
  way round) because snapshots were captured in a fresh headless browser and
  live frames used the reviewer's browser preference, so the theme seemed to
  change while scrolling.
- The view spec gains an optional fifth field, the colour scheme (`d`/`l`).
  The Host sends its resolved appearance to every frame; the addon's early
  shims answer `prefers-color-scheme` with it and set `color-scheme` on the
  root, so apps that follow the system scheme (Cowboy's default) match the
  Host. Specs without the field behave as before; addons older than this
  reject five-field specs, so republish Storybooks before deploying a Host
  that sends them.
- Snapshots are captured per scheme (`<story>@<device>@<scheme>.png`, CDP
  media emulation covers CSS too) and the Host shows the one for its
  appearance. Switching appearance reloads frames in the new scheme.
- Declared devices are cached on disk per build and per Storybook; a new
  build first shows the Storybook's previous declarations, so the canvas
  moves only when they really change (acceptance C4 stays stable across
  restarts and republishes).
- An app's own explicit theme choice (persisted in that browser) still wins
  in live frames; snapshots cannot know it.

## 29. Error and performance telemetry (2026-12-04)

- Modelled on Cowboy's observability and Clio (Hawk has no Clio collector;
  apps own a Clio LogFs directory registered in `/etc/clio/sources.json`).
- Service: `Telemetry` writes Clio-format records (`clio_def` resource lines
  for `storybook-canvas` and `storybook-canvas-host`, then records with
  `time_unix_nano`, `severity_number`, `event_name`, `body`, `attributes`) to
  `active-<n>.jsonl` under `<state>/telemetry`, with `policy.json` (14 days,
  4 MiB segments, 64 MiB). It rotates at half the policy limits so `clio
  maintain` (every 10 minutes, `clioPackage`) only compresses finished files;
  without Clio it prunes raw files itself.
- Server events: request failures, 5xx, slow requests, API latency
  (`perf.http`), snapshot capture time and failures, declared-device reads,
  review state transitions, uncaught exceptions.
- Host: `host/src/telemetry.ts` (after Cowboy's PerformanceMonitor) records
  window errors, unhandled rejections, render errors (error boundary), story
  errors, API failures, SSE reconnects, bridge readiness and timeouts, boot,
  navigation, LCP/INP/CLS, long tasks, live-frame load time, and pan
  smoothness. Batches of at most 64 go to same-origin `POST /api/telemetry`
  (CSRF gate, 120 batches/min, closed event names, secret-looking keys
  dropped, bounded text) every 30 s when idle and on page hide; the queue
  holds 200 and losing records is acceptable. No story content or full URLs.
- Analysis: agent op `telemetry` / `storybook-canvas telemetry [--from 7d]
  [--json]` summarises error and warning groups and perf percentiles; raw
  records via `clio query --dir /var/lib/storybook-canvas/telemetry`. The
  skill documents the workflow.

## 30. Integration checks, loading states, reload (2026-12-04)

- Every snapshot capture is an integration check: the service records
  Storybook's error display (`server.story_render_error`), uncaught
  exceptions (`server.story_exception`), and console errors/warnings
  (`server.story_console`) per story, device, and scheme, so each new build
  is swept across every variant without a reviewer clicking through it.
- Cowboy adoption: the Storybook mock answered every unmocked `/api/*` with
  `{ok:true}`, which crashed components expecting other shapes (opening New
  Session: `reading 'hawk'`; Settings on phones: `e is not iterable`). The
  mock now implements project policies/placements, drafts, presence,
  extensions, delivery options, cache metrics, provider-account usage, usage
  executors, the `context_rollover` preference path, the current About and
  session-maintenance shapes, and dataset user ids; unmocked routes are
  reported as `[cowboy storybook] unmocked API …` (picked up by the sweep).
- Loading: frames without a snapshot or live render show `FrameSkeleton` (the
  frame surface, a slow light sweep, and a spinner that keeps its on-screen
  size at any zoom) instead of scaled text; the stage and the desktop page
  show it until the iframe loads.
- Full screen gains a Reload pill. SSE aborts during navigation are no longer
  reported as reconnects.

## 31. Touch input (2026-12-04)

Phone and tablet frames turn the reviewer's mouse into a finger. Research:
the iOS Simulator (click = tap, Option shows two fingers mirrored about the
screen centre, Option-drag pinches/rotates, Option+Shift pans the pair, "Show
touches" draws fingertips) and Chrome DevTools device mode (mouse emitted as
touch, round cursor, Shift-drag pinch, mouse-only events suppressed). Scroll
physics follow UIScrollView: v(t) = v0·0.998^t, rubber band
f(x) = (1 − 1/(x·0.55/d + 1))·d, critically damped spring back.

- **Where it runs.** Inside the story document (addon early shims), not in the
  Host: trusted mouse/pointer events are hidden from the app at window
  capture; the app receives touch `PointerEvent`s and `TouchEvent`s in mobile
  order and, after a tap, compatibility mouse events and the browser's own
  trusted `click` (links, labels, user activation keep working). Focus and
  caret placement (snapped to word boundaries) happen on release, like iOS.
- **Scrolling.** An unclaimed drag (no `preventDefault`, `touch-action`
  allows it) scrolls the nearest scroller that can move, with fling, rubber
  band and bounce (Android: stretch), honouring `overscroll-behavior` and
  scroll snapping (the fling is projected and the engine picks the snap
  point). The app gets `pointercancel` when scrolling takes over, like a
  phone. Transient scroll indicators replace classic scrollbars.
- **More gestures.** Long press (iOS selects a word; Android `contextmenu`),
  Option-drag pinch/rotate, Option+Shift two-finger pan, trackpad pinch
  (ctrl+wheel) around the cursor, iOS `gesturestart/change/end`, the edge back
  swipe (Safari left edge with a sliding page; Android either edge with the
  arrow) when the frame has its own history (`navigation.canGoBack`).
- **Realism details.** `:hover` is rewritten to an attribute so hover is iOS
  sticky hover; stylesheet `@media (hover|pointer|prefers-color-scheme|
  display-mode)` are rewritten in the CSSOM too (previously only
  `matchMedia`); `-webkit-tap-highlight-color` is drawn; fingertip circles and
  the Option preview are drawn in a closed shadow root on `<html>`; Android
  `navigator.vibrate` buzzes the device frame in the Host, iOS has no
  `vibrate`.
- **Controls.** A Touch menu (top bar and page dock) toggles *Touch input* and
  *Show touches* (stored per browser) and lists the gestures; with an older
  addon it explains that a republish is needed. Protocol additions are
  backwards compatible: `ready.features`, `haptic`, `touch`.
- **Not emulated.** Browser pinch-zoom of non-zoomable app content.
- The addon's `Review/Touch Lab` story exercises every gesture.

## 32. Phones and tablets as the Host (2026-12-04)

The Host itself runs on recent phones and iPads (iPhone 17 class and newer;
weaker devices are not a goal). `host/src/capability.ts` picks a tier:

| Tier | When | Live frames | Glass |
|---|---|---|---|
| `full` | mouse/trackpad desktop | 6 | blur |
| `balanced` | tablet, or one penalty | 3 | blur |
| `lite` | phone, `Save-Data`, or two penalties | 2 | opaque, no blur |

`deviceMemory ≤ 4` (where exposed) also steps down. The tier degrades at
runtime (persisted a week): two janky pans in a session (p95 frame gap
> 34 ms or ≥ 4 frames > 50 ms), or a previous page lifetime that never
reached `pagehide` (iOS discarding the tab under memory pressure; tracked per
tab in `sessionStorage`). Telemetry: `host.profile`, `host.tier_degraded`,
`host.killed_previous_run`.

On touch screens the canvas is an overview: one finger pans anywhere (with
momentum), two fingers pinch-zoom around their midpoint, a tap selects, a tap
on the selected frame opens it; frames are view-only there so gestures never
fight an app. Phones (short side < 600 px) get a compact layout: the boards
panel is a sheet that closes after a pick, full screen becomes the page view,
and a phone story fills the screen without a bezel (browser shell spec:
Safari already applies the real safe areas). The phone dock keeps back,
previous/next variant, reload and a More menu (device, controls, raw story,
copy link, appearance) at 44 px targets. Touch hosts hide the software
keyboard and touch-input emulation (real keyboard, real fingers); the addon
gives real taps sticky hover and keeps real Android vibration. The Host page
itself never rubber-bands or double-tap-zooms.

Follow-up from iPhone telemetry (pan p95 52–97 ms with no live frames):
the dot grid moved by `background-position` (two full-screen repaints per
frame) and camera values went through MUI `sx` (emotion inserted a CSS rule
per frame: a document-wide style recalc and an ever-growing stylesheet). The
grid now moves an oversized layer by transform, camera-dependent values are
inline styles, camera updates are coalesced per animation frame, cells do
not re-render while panning, and the world layer is composited during
gestures. Measured on the Cowboy review (6× CPU throttle, three drags): paint
1207 → 177 ms, style recalcs 991 → 265. Installed as a PWA the Host covers
the screen (`viewport-fit=cover`); chrome respects the safe areas; a phone
story then runs with the PWA shell. The phone dock opens when shown, folds
after 4 s idle, and the folded handle rests on a side edge at 60 % opacity
(AssistiveTouch). Backgrounded-page SSE drops and opaque "Script error." no
longer count as warnings/errors.

## 33. Explore sweep (2026-12-04)

Before handing off a review, run the interaction sweep from the Storybook
Canvas checkout on Hawk and fix its findings. Use the published Storybook
origin and the board's Storybook title prefix.

```bash
bun tools/explore.ts --storybook <url> --title <board>
```

Use `--story <id,...>` to select exact story IDs. The default devices are
`iphone17,desktop`, and `--max-actions` defaults to 120 activations per story
and device, including replay. The sweep uses Hawk's anonymous Chrome and
tests visible, enabled, in-viewport controls with real CDP touch or mouse
input. It skips destructive labels by default. `--include-destructive`
enables those labels for stories with disposable mock state.

The summary reports unique controls exercised, pending paths when the budget
is exhausted, and the shortest observed path for each error message.
`--json <file>` includes per-device counts, exercised signatures, and all
recorded findings. The command exits 1 for findings, 0 for a run without
findings, and 2 if the sweep cannot run. A clean sweep covers the controls
it reached within its viewport and action budget.

## 34. Story Bar (2026-12-04)

The [Story Bar contract](story-bar.md) supersedes the floating widget in
§5.3 and §6. Focus and page views render the published story's declared
controls in a separate capsule. The page dock also opens the Story panel.
Bridged builds without a declaration use a default bar with the full editor
in its panel.

The service extracts static declarations into a versioned build cache,
independently of canvas snapshots. The Host validates the extracted array
again and enables controls when the bridge has reported matching build and
story identities, applied values, and compatible targets. Agents validate
published bars with `storybook-canvas check` and read the authoring schema
with `storybook-canvas bar-catalog`.

## 35. Integrated page dock and frame resilience (2026-12-06)

- **Integrated page dock.** In standalone page mode (`mode=page`) on desktop
  and tablet hosts, the Story Bar no longer floats as a second top-centre
  capsule: it attaches as a second row inside the floating `Dock` capsule,
  sharing drag, collapse/expand, persisted `sbr-dock` state, and opacity/shadow
  settings while reusing the width-based compaction and `⋯` overflow rules.
  Stories with no inline controls keep a single-row dock with a `Story` button;
  compact phones keep the `Story` button inside the auto-collapsing phone dock.
  Full-screen (`mode=focus`) top-bar layout is unchanged. Inline pickers keep
  the story frame `inert` while open and close on outside press (including
  presses inside the iframe).
- **Frame error resilience.** Render and uncaught frame errors (`render`,
  `exception`) are no longer surfaced immediately in a stage-covering red
  toast. `FrameRecoveryController` (`host/src/frameResilience.ts`) coalesces
  bursts, remounts the frame automatically after a 1.5 s debounce, and retries
  with bounded backoff (`1.5 s → 3 s → 6 s → 12 s`) on observable source
  updates (static `/sbr-build.json` generation changes, `/index.json` board
  changes polled by the service, or new Vite `?t=` HMR error signatures),
  enforcing a hard sliding-window cap of 4 automatic reloads per frame per
  minute so the Host can never loop. Persistent errors surface in a compact
  bottom-right `FrameErrorToast` (story title, first error line, expandable
  stack details, deduplicated per frame, auto-dismissed on clean render). Live
  Canvas iframes also remount automatically when `/sbr-build.json` changes
  `buildId`. Retries, failures, caps, source reloads, and recoveries are
  recorded in Host telemetry (`host.frame_retry`, `host.frame_recovered`,
  `host.frame_retry_failed`, `host.frame_retry_capped`,
  `host.frame_source_reload`).
