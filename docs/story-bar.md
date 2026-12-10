---
description: Historical Story Bar design, authoring example and implementation record.
status: historical
---

# Story Bar: declarative, AI-writable story controls (design)

> **Historical record.** The canonical requirements are [Story Bar](../specs/domains/story-bar.md)
> and [Host experience](../specs/ui/host-experience.md). This original design
> is retained for context and authoring examples; consult the shared schema
> and `storybook-canvas bar-catalog` for the current accepted fields.

Status: implemented in the Host, service, and CLI (2026-12-04). Owner decisions: business
controls leave the Host chrome entirely; the bar travels with the published
Storybook artifacts; rendering uses json-render (`@json-render/react` and
`@json-render/core`, pinned `0.23.2`, the version Cowboy uses).

## Problem

The floating **Controls** panel mixes, in Host chrome, the app's review
runtime (settings such as Scenario / Run state / Connection, actions such as
Inject approval / Disconnect), the story's args (`surface`, `scenario`) and a
Host action (Reload story, duplicated by the top bar). Host chrome must never
carry business vocabulary. The top bar centre (between the Host's left and
right groups) is empty.

## Decisions

1. **Story Bar** = the top bar's centre, in its own capsule visually marked as
   story content. The floating Controls panel is removed.
2. **Authoring format** (`parameters.review.bar`) is a JSON **array** of
   elements, so Storybook's parameter merge replaces it atomically (objects
   deep-merge, arrays replace): a story-level `bar` never inherits meta-level
   elements, bindings or actions. `bar: false` disables the bar for a story.
   The value must be static JSON (no dependence on `sbr`, device, theme).
3. The Host converts a validated array into a json-render flat spec
   (`{ root, elements }`, every element with `children`, leaves `[]`) and
   renders it with `Renderer` + `JSONUIProvider` in **controlled mode**
   (`store`), with our own MUI implementations of the catalog components.
4. **Validation is ours**, strict and per type (zod), done in the service at
   extraction and again in the Host before rendering; only the rebuilt,
   sanitized spec reaches json-render. We do not use `catalog.validate()`.
5. **v1 scope**: focus (full screen) and page modes only. Canvas mode shows no
   Story Bar (canvas frames are not bridged).

## Authoring format (v1)

```jsonc
// parameters.review.bar — first element is the root Bar
[
  { "id": "bar", "type": "Bar", "children": ["scenario", "conn", "d1", "play", "inject", "disconnect"] },
  { "id": "scenario", "type": "Select", "label": "Scenario", "bind": "settings.scenario", "priority": 1 },
  { "id": "conn", "type": "Segmented", "label": "Connection", "bind": "settings.connection", "priority": 2 },
  { "id": "d1", "type": "Divider" },
  { "id": "play", "type": "Action", "label": "Play", "icon": "play", "action": "play", "priority": 1 },
  { "id": "inject", "type": "ActionMenu", "label": "Inject", "priority": 2, "children": ["inj-approval", "inj-tool", "inj-error"] },
  { "id": "inj-approval", "type": "Action", "label": "Approval request", "action": "injectApproval" },
  { "id": "inj-tool", "type": "Action", "label": "Tool call", "action": "injectToolCall" },
  { "id": "inj-error", "type": "Action", "label": "Tool error", "action": "injectToolError" },
  { "id": "disconnect", "type": "Action", "label": "Disconnect", "action": "disconnect", "tone": "danger", "confirm": "Disconnect the live socket?" }
]
```

Fields per type (anything else is rejected):

| Type | Fields | Notes |
|---|---|---|
| `Bar` | `id`, `children` | exactly one, first element |
| `Select` | `label`, `bind`, `priority?`, `pin?`, `visibleWhen?` | options come from the bound source |
| `Segmented` | same as Select | becomes Select when the live option count is < 2 or > 4, and in the overflow panel |
| `Toggle` | same, bound value must be boolean | |
| `Stepper` | same + `min`, `max`, `step` (required) | bound value must be a number; Host clamps |
| `Action` | `label`, `action`, `icon?` (enum: play, pause, step, refresh, send, stop, bolt, plug, unplug), `tone?` (`default`/`danger`), `confirm?` (string), `priority?`, `pin?`, `visibleWhen?` | |
| `ActionMenu` | `label`, `children` (Action ids only), `priority?`, `pin?`, `visibleWhen?` | |
| `Divider` | — | |

- `bind`: `args.<name>` or `settings.<key>` (single key, `[A-Za-z0-9_-]{1,64}`).
- `action`: a runtime action key (same charset). The only event is press.
- `visibleWhen`: `{ "bind": "settings.<key>" | "args.<name>", "eq"|"neq": <scalar> }`
  evaluated on **applied** values.
- `priority` 1 (most important) … 5, default 3; `pin`: `"bar"` | `"menu"`.
- Strings ≤ 64 chars (`confirm` ≤ 160). No `$`-keys, no `watch`, no `on`, no
  action chains, no built-in json-render actions, no expressions: the Host
  generates the json-render elements itself (`$bindState` only on value
  props it creates, `on.press` only on Actions it creates).

Tree rules: unique ids, exactly one `Bar` root, every referenced child exists
and is mounted exactly once, no cycles, `ActionMenu` children are `Action`s,
leaves have no children, ≤ 64 elements, depth ≤ 3, serialized ≤ 16 KiB.

## State and bridge contract

- One controlled json-render store per bridge generation, shared by the inline
  bar and the overflow panel. Paths: `/applied/args/<name>`,
  `/applied/settings/<key>` (from `story.appliedArgs` / `runtime
  .appliedSettings`), `/options/args/<name>`, `/options/settings/<key>`
  (normalized `{ value, label }`, original typed value preserved), and
  `/pending/...` (user value awaiting confirmation). Bridge reports write
  `/applied` without echoing; only component writes (user input) produce
  patches.
- A control is enabled only when the bridge is `ready` **and** the `story` and
  `runtime` messages for that generation arrived **and** its target exists:
  `args.<name>` in `argTypes` with a compatible control, `settings.<key>` in
  the runtime schema, `action` in the runtime actions. Missing targets render
  disabled with a tooltip ("not provided by this build") and are reported as
  bar warnings.
- Every outgoing value is re-validated against the current schema (option
  membership, type, min/max/step) before `args` / `runtime-settings` is sent.
  Settings patches are serialized per control (next waits for the `runtime`
  reply). `/options` and `/applied` are never written by components.
- Dispatch requires the spec's `(storybook origin, buildId, storyId)` to equal
  the bridge's `ready` (`buildId`, `storyId`) and the current generation; on
  frame reload, story or build change, pending writes and confirmations are
  dropped and controls disable until the new generation is ready.
- Addon change: after `runAction`, the bridge re-sends `runtime` so values and
  `visibleWhen` reflect state changed by actions.

## Extraction (service)

- A dedicated job (not tied to snapshot scheduling) per `(origin, buildId)`:
  open `iframe.html` headless; read the page's `meta[name=sbr-build]`; if it
  differs from the manifest's `buildId`, abort (republish race) and retry
  later. Never carry bars across builds.
- In the page: `cacheAllCSFFiles()` + `extract()`, then per story take
  `parameters.review.bar`, serialize, enforce 16 KiB per story and 512 KiB per
  build **inside the page** (over-limit entries become `{ state: "invalid",
  reason: "too large" }`), return only that.
- Every CDP call has an abortable hard timeout (`Runtime.evaluate` with
  `timeout`, plus a socket-level deadline that closes the target).
- Result cache per build, versioned: `ok` (validated spec), `absent`,
  `invalid` (diagnostics with storyId + JSON path), `false` (disabled).
  Transient failures (timeout, navigation error, build mismatch) are not
  cached and retry with backoff (30 s, 2 min, 10 min). On completion, notify
  (SSE `review_updated`) every review that references the build.
- Review detail carries per story only `bar: { state, warnings? }`; the Host
  fetches the spec from `GET /api/bars/<reviewId>/<buildId>/<storyId>`
  (immutable, cacheable).
- The same extraction is exposed over the agent socket (`bars` op, by
  `storybook` URL, works for unregistered reviews) so `storybook-canvas check`
  can validate bars before registering; `--offline` or CDP unavailable reports
  "bars not checked" (distinct from "valid").

## Layout and UX

- Full-screen (`mode=focus`) top bar: `[left Host group] [Story Bar …… ⋯] [right Host group]`.
- Standalone page (`mode=page`) floating dock:
  - Desktop and tablet hosts (`!compact`): the Story Bar lives inside the
    floating dock as an attached second row separated by a hairline divider and
    marked with a primary accent dot. Both rows drag together, collapse and
    expand together with the dock handle, share the persisted `sbr-dock`
    position/collapsed state, and follow the dock's opacity and shadow settings
    (no nested glass surface or second floating capsule). When a story has no
    inline-eligible controls (e.g., args-only legacy fallback or menu-only
    items), the dock stays single-row and shows a `Story` button in the main
    row instead.
  - Compact phone hosts (`compact`): a persistent `Story` button inside the
    auto-collapsing phone dock (and its More menu, anchored to the dock button)
    opens the full-width, scrollable panel sized to `visualViewport` minus safe
    areas, avoiding a second floating control on small screens; auto-collapse
    pauses while the panel or any picker is open.
- Layout algorithm (shared by focus top bar and desktop/tablet dock row 2):
  reserve the `⋯` width first; consider visible items (`visibleWhen`) not
  pinned to `menu` and not `tone: danger`; select by priority (ties:
  declaration order) while they fit; render the selected ones in declaration
  order. `pin: "bar"` items are selected first but still need room. If the
  available width is narrower than 160 px, the Story Bar collapses to a single
  "Story ▾" button.
- `⋯` (and "Story ▾") and every inline Select/ActionMenu open standard anchored
  dropdowns (outside press closes, including presses inside the story iframe;
  the frame becomes `inert` while any picker or panel is open; nested Selects
  are child popovers that close first). The `⋯` panel renders the whole bar
  vertically: every control with full labels, groups split by Divider,
  ActionMenus expanded as sections, danger actions last. `confirm` shows an
  inline confirm step inside the panel.

## Builds without a bar (compatibility)

- Bridged build, no `bar` (or older addon): **default bar** = up to two
  runtime settings inline (Segmented when ≤ 4 options, else Select), and `⋯`
  opens the **legacy controls editor** (today's Widget content minus Reload:
  runtime text/boolean/number/select settings, runtime actions, args with
  text/color/JSON/select/boolean/number editors) as the overflow panel. No
  capability is lost.
- No bridge (plain mode): no Story Bar; the existing republish hint stays.

## Agent workflow

- `storybook-canvas bar-catalog` prints the authoring rules above (generated
  from the same zod schema) for agents.
- Agents write `parameters.review.bar` in the stories they author, publish,
  then `storybook-canvas check` (now also validating bars) before handing the
  review over. The skill documents good bars: 3–6 inline items, the most
  reviewed state switches first, destructive actions menu-only.

## Tests

- Schema: valid/invalid arrays per rule above (unknown keys, `$` keys, cycles,
  duplicate mount, menu children, limits, binding/action charsets).
- Conversion: array → json-render spec equality; leaves have `children: []`.
- Store: bridge reports do not echo; user writes validated and serialized;
  generation change drops pending.
- Layout: priority/pin/danger/visibility at several widths; collapse < 160 px.
- Default bar: generated from sample runtime schemas / argTypes.
- Extraction: build mismatch retry, timeout not cached, size limits.
- Acceptance (CDP): Cowboy live-app story with a declared bar — desktop top bar
  shows its inline items, the rest in `⋯`, a setting change reaches the app,
  an action runs and refreshes runtime; phone dock Story panel works; a story
  without a bar shows the default bar + legacy editor.
