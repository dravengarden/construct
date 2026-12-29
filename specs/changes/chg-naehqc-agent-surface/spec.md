# Agent capture, diff, baselines and lazy MCP

Starts after `chg-zayqe4` closes; it uses the render store and lanes defined there. The owner asked for an MCP modelled on Matrix MCP, with minimal
token use and lazy integration into Matrix.

## Context

An agent can write Variants and run `construct check`, but it cannot see the result without driving a browser. No check catches a
change in appearance after promotion. `chg-r4vyjb` decided "CLI + skills, no MCP" (decision 7); the owner now replaces that decision. An
ordinary MCP server with one tool per operation would put several thousand schema tokens in every session, used or not.

### Non-goals

Raw click, selector or script input; video; an approval store or winner selection; remote or HTTP MCP; review JSONC operations over
MCP; cross-machine pixel equality; changes in the Matrix repository (separate change there, see Matrix integration).

## Options & Trade-offs

| Question | Choice | Reason |
| --- | --- | --- |
| Tool shape | Two tools, `construct_read` and `construct_act`, with scoped `help` | Constant small schema; read and write permissions stay separable |
| Code Mode program | No | Operations already accept batches; a sandbox is unjustified weight |
| Looking at N designs | One labelled contact sheet | One image instead of N |
| Interaction | One stateless call: mount, steps, image, dispose | No session to leak or resume; interactions stay in Scripts |
| Baseline storage | Opt-in PNG files beside the Canvas | A real diff needs pixels, and Git gives history and review |
| Matrix | Lazy topic under the existing `matrix_read`/`matrix_execute` | Zero additional tools in a session that does not use Construct |

## Decision & Invariants

1. CLI and MCP call one operation module. Every MCP operation has a CLI equivalent with the same JSON.
2. Agent and reviewer see the same render: capture returns the stored render for the current key.
3. Default answers are the smallest useful ones: no image unless requested, no receipt, no repeated unchanged data.
4. Baselines change only by an explicit accept that names the expected digest. A failing diff never updates them.
5. The service writes no worktree files. The CLI process of the owner writes baselines.

## Matrix integration

Normative for Construct: `construct mcp` is a self-contained stdio server whose complete tool list is available from
`construct mcp --describe` without a running service. Matrix work is a later change in its repository with this shape: `help:'construct'`
returns the Construct help topic; the read and act operations go through the existing Matrix tools; the server process starts on
the execution Machine at the first call, for that session, and stops after 5 idle minutes; the `help` index grows by one word.

## Migration / Compatibility

Additive CLI commands and socket operations. `construct check` without `--visual` keeps its output and exit codes. Worktrees without
baselines behave as before. Decision 7 of `chg-r4vyjb` is superseded by this change; that proposal gets a one-line note.

## Task breakdown

| Task | Outcome | Owns | Depends on |
| --- | --- | --- | --- |
| B1 operations | req-ag0001 to req-ag0003 as CLI and socket operations | `service/**`, `cli/main.ts`, new `cli/agent/**`, new `packages/construct-core/src/agent-contract.ts`, `cli/canvas/{commands,promotion,candidate}.ts`, `host/src/canvas/job-entry.ts`, `packages/construct-core/src/{verification-job,canvas-client}.ts`, `tests/canvas-p2/{run-verifier,run-promotion}.ts`, new `tests/agent/**` except `mcp.test.ts`, `package.json`, `bun.lock`, `nix/**`, `justfile` | `chg-zayqe4` closed |
| B2 MCP and skill | req-ag0004 | new `cli/mcp/**`, the `mcp` case in `cli/main.ts`, `skills/**`, `README.md`, `docs/**`, new `tests/agent/mcp.test.ts` | B1 |
| B3 Matrix lazy topic | Matrix integration above, under a Matrix change | Matrix repository | B2 released |

## Delta

### ADDED req-ag0001: Agent read operations

Operations use the agent socket with kernel peer uid. Every operation of this document, read or write and including MCP `open`,
first requires that uid to own the Canvas worktree and answers `not_found` otherwise. Existing CLI operations keep their admission.
The client socket timeout is the operation's own deadline plus 15 s, and the service connection deadline covers it.

| Operation | Input | Result |
| --- | --- | --- |
| `canvases` | none | `id, title, status, frames` for each |
| `frames` | canvas, optional section, status or text filter | `id, title, section, variant, status, render, baseline` |
| `capture` | 1 to 12 frames, optional device, theme, fixture, tier | state per frame, and images only when `image` is set |
| `sheet` | 1 to 12 frames or one Variant group | one labelled WebP contact sheet, max edge 1568, at most 400 KiB |
| `errors` | canvas or frames | tag, message and source location, first 5 per frame |

Canvas accepts an id or a contained path; frames accept ids, unique id prefixes of at least 6 characters or exact titles. Ambiguity is an
error listing at most 5 candidates. `capture` waits up to `wait_ms` (default 20000, max 45000) for current renders, then returns
`pending` for the rest; it never returns a stale image without `stale: true`. Lists return at most 50 rows and `next`.
Every result has `rev`; passing it back as `if_rev` returns `{ "unchanged": true, "rev": … }`.

- Verified-by: `check:verify`

### ADDED req-ag0002: Interact and diff

`interact` takes one frame, optional `inputs` and 0 to 16 ordered `steps`. `inputs` (args, Fixture, latency and failure selections)
are merged into the assignment before the only mount, because changing them later remounts a capture document. `steps` are
`setSetting`, `invokeAction`, `runScript` and `stepScript`; input changes are not steps. The mount is `controlled` when a Script step is
present, else the declared play mode. A frame without a Script rejects Script steps before mounting. It mounts one new
capture document in a render lane, sends the steps through Bridge Protocol v2 with idle after each, optionally captures, and
disposes. A step answering `remount-required` or an error ends the call; nothing is replayed or retried. This is a new closed
verification job mode `interact` whose job carries the steps and whose result carries one outcome per step; the internal
Host parent executes it. `avalonia-wasm` frames accept neither inputs nor steps. The result names the first failed step and its typed error. Its
image is returned, never stored as a render or baseline. It is bounded at 45 s and never touches a reviewer's Frame.

`diff` compares two `l` tiers: a frame with its baseline, with another frame, or a Variant with its base. It returns `equal`,
`changed` with changed-pixel count, ratio and at most 8 bounding boxes, `size`, `incomparable` or `missing`. Compare decoded RGBA
with a per-pixel threshold of 0.1 (`pixelmatch`, antialiasing ignored). With `image` it also returns one side-by-side image of
before, after and difference, cropped to the changed region with 32 px margin, max edge 1568.

- Verified-by: `check:verify`

### ADDED req-ag0003: Visual baselines

`construct baseline accept <canvas> <frame>... --expect <sha256>...` writes the current `l` PNG to
`<name>.canvas.baseline/<hash>.png` beside the Canvas and updates `index.json` there: version, and per
Frame its semantic `member.key`, image SHA-256, normalized assignment and boot, and the `environmentDigest` stored with that render
(req-rs0001). `<hash>` is SHA-256 of canonical JSON of `member.key`. Never use registered Canvas or Frame ids, which contain the
worktree path and uid. `--expect` is the SHA-256 the
caller inspected; a different current image refuses. `construct baseline remove` deletes named entries. Writes use the worktree
mutation lock, containment checks and atomic replacement of req-cp2003. Limits: 128 Frames per Canvas and 1 MiB per image. Frames without a
baseline are reported as `missing`, not as failures. An index entry without a matching Frame or image file is `orphaned` and exits 2.

`construct check <canvas> --visual --json` renders and compares every Frame that has a baseline. `equal` passes; `changed` or `size`
exits 2; `incomparable` (another environment digest) and unavailable rendering exit 1. It needs no registered dev session: without one
it uses the existing owner-private local parent and renderer of promotion, so CI can run it with the packaged Chromium.
For a `*.canvas.cs` Canvas this version requires a registered dev session and otherwise exits 1 with code `dev_required`.

`construct promote --apply` obtains and holds the winner's `l` image for the reviewed plan's source and graph before the first
write; if it cannot, it applies nothing. After commit it waits for the base render of the new source revision, compares and reports
the diff. A failed or timed-out comparison is reported as `diff: "unavailable"` beside the completed promotion, never as a failed one. When the base has a
baseline, promotion states that it is outdated and leaves acceptance to an explicit command.

- Verified-by: `check:verify`

### ADDED req-ag0004: Two-tool lazy MCP

`construct mcp` serves stdio MCP with exactly two tools, `construct_read { op?, args?, help? }` and
`construct_act { op, args }`. `construct_act` covers `interact`, `open`, `baseline.accept` and `baseline.remove`; everything else is a read. The process
connects to the socket at the first operation, holds no state between calls and exits on stdin close.

- `tools/list` serializes to at most 1600 bytes. `help: "index"` is at most 600 bytes; `help: "<op>[,<op>]"` returns a compact
  TypeScript stub and one example of at most 700 bytes per operation. Tool descriptions name `help` and list no operations' schemas.
- Results are compact JSON with semantic key order, `false` and `0` kept, and no duplicate `structuredContent`. Ids are shown as unique
  prefixes. Lists accept `encoding: "rows"`. A result over 4 KiB is cut at a row boundary with `next`.
- Images are image content blocks, never base64 in JSON, at most one per call, default tier `s`. Several frames require `sheet`.
- Errors are `{ code, message, fix }` of at most 400 bytes; an unknown operation answers with the closest name.

A test records the serialized size of each budget above. The Construct skill teaches this loop: write Variants, `sheet`, fix `errors`, inspect
one Frame at `m`, hand the link to the user, and after selection promote, `diff` and accept the baseline.

- Verified-by: `check:verify`

### MODIFIED req-5bc001 @ sha256:b04e64c84866: Product and ownership boundary

Construct reviews published stories and owns its typed Story format and runtime, Canvas format (supporting both TypeScript
`*.canvas.ts` and C# Avalonia `*.canvas.cs` WebAssembly Canvases), renderer libraries, `Construct.Avalonia` SDK/analyzers,
and indexer. Agent chat owns design decisions and feedback; Construct owns no worktrees, publication or build orchestration. It offers agents
capture, interaction, diff and baselines over its own renders through the CLI and a two-tool MCP server (req-ag0001, req-ag0004).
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

### MODIFIED req-5bc008 @ sha256:4e72b9fda048: Separate reviewer and agent surfaces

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

P2 adds closed dev-register/dev-renew/dev-unregister and dev-authorize-layout-commit agent-socket operations with
peer-uid/session authorization (req-cp2002/3); commit authorization does not write files.
`construct dev` runs as the owning user. `construct check <canvas.ts|canvas.cs> --offline --json` reports separate static
AST/path/type/authoring (or C# compile/Roslyn analyzer/manifest under `avalonia-build.lock` for `.canvas.cs`) status and
runtime `not_run`; a successful static-only check may exit 0 but is explicitly static-only, never fully valid.
Without offline, check requires actual matching ready/idle/document-dispose receipts from the T3b verified renderer client for
each checked member, bound to current source/graph (including the canonical Avalonia runtime-asset `graphDigest`) and
complete normalized assignment/boot digest (req-5bc009, req-cp2006).
Report runtime pass/fail/unavailable separately; online success/fully valid requires static pass AND current runtime pass for
every checked member, absent/stale/failed receipt cannot yield success.
Runtime unavailable/timeout (including missing pinned `dotnet` / `wasm-tools` toolchain on the project's resolved SDK) is
operational failure (exit 1); invalid checked input/graph or C# compiler/analyzer error is invalid (exit 2), with typed
diagnostics. This is mount validity, not a visual verdict; visual comparison is `construct diff` and `construct check --visual` (req-ag0002, req-ag0003). Service static metadata and typecheck/build alone
never count as render evidence.
Use explicit `construct list --canvas`, `show --canvas <id-or-path>` and `open --canvas <id-or-path>` source selectors
(accepting `.canvas.ts` or `.canvas.cs` paths locally and sending only registered ids). Legacy invocations/output remain
unchanged; dev unregisters only its current owner session. New links carry opaque Canvas/Frame ids, never arbitrary origin/path (req-5bc004).
`construct layout <canvas.ts|canvas.cs> --edit --json` submits a bounded revisioned JSON edit from stdin to that serving dev's
owner-only local control endpoint; Host drag edits go directly to its authorized HTTP endpoint.
`construct layout <canvas.ts|canvas.cs> --repair --confirm --json` is explicit invalid-sidecar repair via the same writer:
stdin gives expected semantic revision, exact raw-byte SHA-256 and complete valid replacement document (req-cp2003). No offline repair.
`construct promote <variant>` plans and explicitly applies chosen source replacement (req-cp2005; TS Variants only in v1).
Machine-readable JSON diagnostics, 0 success / 1 operational error / 2 invalid input or usage, including missing/offline/conflict;
preserve legacy commands and exit codes.
The service is neither writer nor relay for layout, promotion or commands to a reviewer's live Frame; no live dev means no
layout mutation. Agent interaction runs only in a disposable capture document (req-ag0002).

- Verified-by: `test:tests/service.test.ts::refuses cross-origin, cross-site, and token-less requests`
- Verified-by: `test:tests/service.test.ts::rejects peers outside the uid allowlist`
- Verified-by: `test:tests/service.test.ts::CLI: check, register, list, show, open (navigates), unregister`
- Verified-by: `check:verify`

## Verification

- Verified-by: `check:verify`
