# Story Bar: declarative, AI-writable story controls (design)

Status: proposed (2026-12-04). Owner decisions: business controls leave the
Host chrome entirely; the bar spec travels with the published Storybook
artifacts; rendering uses json-render.

## Problem

The floating **Controls** panel mixes three sources in Host chrome:

- the app's review runtime (`registerReviewRuntime`: settings such as
  Scenario / Run state / Connection, actions such as Inject approval /
  Disconnect),
- the story's args (`surface`, `scenario`),
- Host actions (Reload story — duplicated by the top bar).

Host chrome must never carry business vocabulary. The top bar has an empty
centre between the Host's left group (back, review, variant) and right group
(device, rotate, shell, keyboard, touch, reload, theme).

## Decision

1. **Story Bar** = the top bar's centre. It renders only what the current
   story declares, through a small fixed component catalog. The Host's left
   and right groups stay generic. The Controls panel is removed.
2. **Spec format** = json-render flat spec (`{ root, elements }`), rendered
   with `@json-render/react` (same library as Cowboy widgets) against a
   Storybook Canvas catalog defined with `defineCatalog` + zod. No code, HTML,
   URLs or arbitrary actions: only catalog components and three bindings.
3. **Spec source** = the story itself: `parameters.review.bar` (meta or
   story). It is therefore built, published and versioned with the Storybook
   artifacts (per `buildId`), exactly like `parameters.review.devices`. AI
   agents write it in the CSF file they already author. Review files only
   reference boards; they carry no bar.
4. **Values and option lists** come live from the story over the existing
   bridge (`story` args/argTypes, `runtime` schema + applied settings); no
   new protocol message types.
5. **Fallback**: a story without `review.bar` gets a generated default bar
   (runtime settings + argTypes + actions) so nothing regresses and old
   Storybooks keep working.

## Catalog (v1)

All props are zod-validated; `priority` 1 (most important) … 5 decides what
stays in the bar when space runs out (`pin: "bar" | "menu"` forces it).

| Component | Props | Notes |
|---|---|---|
| `Bar` | — | root; children in display order |
| `Select` | `label`, `value`, `options` | standard anchored dropdown; `options` literal `[{value,label}]` or `{ $state: "/options/<setting>" }` |
| `Segmented` | `label?`, `value`, `options` (2–4) | compact choice, falls back to Select in the overflow menu |
| `Toggle` | `label`, `value` | boolean |
| `Stepper` | `label`, `value`, `min`, `max`, `step` | numbers |
| `Action` | `label`, `icon?` (fixed enum), `tone?: default\|danger`, `confirm?` | emits `press` |
| `ActionMenu` | `label` | dropdown of child `Action`s |
| `Divider` | — | group separator |

Value props use json-render two-way binding to the Host state model:

- `{ "$bindState": "/args/<name>" }` → Storybook args (bridge `args` patch),
- `{ "$bindState": "/settings/<key>" }` → review runtime settings
  (bridge `runtime-settings` patch),
- read-only `/options/<key>` (runtime setting options) and `/applied/...`.

Actions: `{ "on": { "press": { "action": "runtime", "params": { "key": "<action>" } } } }`
→ bridge `runtime-action`. `visible` uses json-render conditions on the same
state (e.g. show "Inject approval" only when `/settings/connection` is
`online`).

Example (Cowboy live app):

```json
{
  "root": "bar",
  "elements": {
    "bar": { "type": "Bar", "props": {}, "children": ["scenario", "conn", "speed", "d1", "play", "pause", "inject", "disconnect"] },
    "scenario": { "type": "Select", "props": { "label": "Scenario", "value": { "$bindState": "/settings/scenario" }, "options": { "$state": "/options/scenario" }, "priority": 1 } },
    "conn": { "type": "Segmented", "props": { "label": "Connection", "value": { "$bindState": "/settings/connection" }, "options": { "$state": "/options/connection" }, "priority": 2 } },
    "speed": { "type": "Select", "props": { "label": "Speed", "value": { "$bindState": "/settings/streamSpeed" }, "options": { "$state": "/options/streamSpeed" }, "priority": 4 } },
    "d1": { "type": "Divider", "props": {} },
    "play": { "type": "Action", "props": { "label": "Play", "icon": "play", "priority": 1 }, "on": { "press": { "action": "runtime", "params": { "key": "play" } } } },
    "pause": { "type": "Action", "props": { "label": "Pause", "icon": "pause", "priority": 2 }, "on": { "press": { "action": "runtime", "params": { "key": "pause" } } } },
    "inject": { "type": "ActionMenu", "props": { "label": "Inject", "priority": 2 }, "children": ["inj-approval", "inj-tool", "inj-error"] },
    "disconnect": { "type": "Action", "props": { "label": "Disconnect", "tone": "danger", "pin": "menu" }, "on": { "press": { "action": "runtime", "params": { "key": "disconnect" } } } }
  }
}
```

## Pipeline

1. **Author**: the story (`parameters.review.bar`). `storybook-canvas
   bar-catalog` prints the catalog prompt (json-render `catalog.prompt()`)
   plus our rules for agents.
2. **Publish**: the Storybook is built and published as today.
3. **Extract**: during `prepare()` the service reads `parameters.review.bar`
   through the preview store (`cacheAllCSFFiles` + `extract()`, the same pass
   as declared devices), validates it against the catalog (size ≤ 32 KiB,
   ≤ 64 elements, known types, bindings only to `/args|/settings|/options|
   /applied`, actions only `runtime`), caches it per build, and attaches it to
   the review detail per story. Invalid specs become review warnings with the
   JSON path (also reported by `storybook-canvas check`).
4. **Render**: the Host renders the spec as soon as the review loads (canvas
   selection and full screen alike); controls are disabled until the bridge
   is ready, then values/options flow from `story` / `runtime` messages.

## Layout and UX

- Top bar: `[left Host group] [Story Bar …… ⋯] [right Host group]`. The bar
  measures its width; items are laid out by priority (pinned `menu` items
  never inline); whatever does not fit goes into `⋯`.
- `⋯` opens a standard anchored dropdown (closes on outside press) that
  renders **the whole spec vertically** — every control, grouped by
  dividers, with full labels. This replaces the Controls panel for stories
  with many controls.
- Visual separation: the Story Bar sits in its own glass capsule with a
  subtle "story" tint/label so it reads as content, not Host.
- Page dock and phones: the dock gains one "Story" button that opens the same
  vertical dropdown; the phone More menu links to it.
- Canvas mode: the bar shows for the selected frame only when it is live and
  bridged; otherwise hidden (canvas frames have no bridge).
- Danger actions (`tone: danger`) never inline; `confirm` shows a confirm
  step inside the dropdown.

## Default bar (no spec)

Generated in the Host from what the story reports: runtime settings (≤ 4
options → Segmented, else Select; priority by declaration order), runtime
actions (first two inline, rest in an ActionMenu "Actions"), args with
controls (Select/Toggle/Stepper; text args menu-only). Matches today's
Controls content without the Host-owned Reload.

## Out of scope (v1)

- Free text inputs inline (menu only), colour pickers, layout containers
  beyond Bar/ActionMenu.
- Specs supplied at runtime over the bridge (static spec + live data covers
  the use cases; revisit if an app needs spec changes per state beyond
  `visible`).

## Validation and tests

- Catalog unit tests: valid/invalid specs, binding and action allow-lists,
  size limits.
- Layout unit tests: priority/pin overflow at given widths.
- Default-bar generation tests from sample runtime schemas / argTypes.
- Acceptance: Cowboy live-app story with a hand-written bar; desktop top bar
  shows Scenario/Connection/Play/Inject inline, the rest in `⋯`; changing a
  setting reaches the app; phone dock Story dropdown works.
