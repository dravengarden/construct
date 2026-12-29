---
description: Historical Host visual design reference and brand guidelines.
status: historical
---

# Construct design language

> **Historical record.** The canonical UI contract is [Host experience](../specs/ui/host-experience.md).
> This document records the original design language and detailed visual
> reference; current token values are owned by the Host source.

The rules behind the Host UI. Code lives in `host/src/` (`theme.ts`,
`tokens.ts`, `Chrome.tsx`, `Backdrop.tsx`, `Dock.tsx`); this document was the
reference for the original implementation.

## 1. Principles

1. **The app is the hero.** Construct exists to show someone else's UI.
   Our chrome is quiet, floats, and can always get out of the way: it never
   reshapes the app, and the app never needs code for us (review mode is a URL
   parameter and an addon, nothing more).
2. **One surface.** The canvas, full screen, and standalone pages share the
   same dotted backdrop, glass chrome, and captions, so moving between them
   feels like zooming, not navigating.
3. **Visible controls, no memorised keys.** Every action is a labelled button
   with a tooltip. The only key is Esc (leave full screen). The Host never
   competes with the app for the keyboard.
4. **Calm by default, alive on contact.** Nothing moves on its own. Motion
   answers the pointer (spotlight, hover) or a state change (expand, fade in)
   and then settles.
5. **The reviewer tunes the chrome.** Floating controls can move, collapse,
   and change opacity and shadow; the choice persists.
6. **Both themes are first class.** Every colour is a token with a light and a
   dark value; Match system is the default.

## 2. Surfaces and layers

From back to front:

| Layer | What | Notes |
|---|---|---|
| Canvas | `--construct-canvas` fill, dot grid (`--construct-dot`), pointer spotlight (`--construct-dot-hot`) | Dots are 24 px apart (scaled with zoom on the canvas). The spotlight is a 110 px radial mask that fades 450 ms after the pointer rests. |
| Ambient glow | Radial light behind a staged frame | Tinted by the story's snapshot accent (saturation-weighted, lifted to a mid-tone); theme fallback `--construct-glow`. Also a `0 0 140px 36px` halo on the frame so large frames do not hide it. |
| Frames | The app, in the Host's appearance (emulated `prefers-color-scheme`; snapshots captured per scheme): desktop windows (radius 8) and devices (radius 18 on the canvas; real bezel and corner radius when staged) | Selected frame: 2 px `--construct-primary` outline. Canvas frames are static snapshots, so drag and wheel pan. |
| Labels and captions | Device icon + variant name above canvas frames and below staged frames | 12.5 px, secondary text. Board titles drop the `Drafts/` prefix. |
| Glass chrome | Pills, panels, menus, the dock, the frame toolbar | `glassSx`: `--construct-glass` fill, 22 px blur + 150 % saturation, 1 px `--construct-glass-border`, `--construct-shadow`. The dock instead derives fill, blur, and shadow from its opacity/shadow settings. |
| Overlays | Menus, popovers, dialogs, toasts | Menus and popovers are glass with radius 16. |

## 3. Colour tokens

All Host colours are CSS variables set on `:root` by `useThemeChoice()`;
components use `tokens.*` and never hard-code theme colours.

| Token | Dark | Light | Use |
|---|---|---|---|
| `canvas` | `#1e1f22` | `#eceef1` | Backdrop fill |
| `dot` / `dot-hot` | white 10 % / 55 % | black 12 % / 45 % | Dot grid / spotlight |
| `glow` | `rgba(138,180,248,.22)` | `rgba(26,115,232,.16)` | Fallback ambient glow |
| `paper` / `raised` | `#26272b` / `#2c2d31` | `#ffffff` / `#f6f7f9` | Solid surfaces; the dock mixes `paper` with transparency |
| `glass` / `glass-border` | `rgba(38,39,43,.62)` / white 8 % | `rgba(255,255,255,.68)` / black 8 % | Floating chrome |
| `text` / `text-2` / `text-3` | `#ececf1` / `#b4b5bd` / `#86878f` | `#1f1f22` / `#4a4b52` / `#7a7b83` | Primary / secondary / muted text |
| `divider`, `hover`, `selected` | white 10 / 6 / 10 % | black 10 / 5 / 8 % | Hairlines and states |
| `primary` | `#a8c7fa` | `#0b57d0` | Selection outline, active controls, focus |
| `frame-bg` | `#2a2b2f` | `#ffffff` | Empty frame before the app paints |

Fixed semantic colours: `warn #f5a524` (review state badges).

## 4. Typography

Font stack: `"Google Sans Text", "Google Sans", system-ui, -apple-system,
"Segoe UI", sans-serif`; code `ui-monospace, "SF Mono", Menlo, monospace`.

| Role | Size / weight |
|---|---|
| Review title (pill) | 13.5 / 600 |
| Controls, menu items, rows | 13 / 400–500 |
| Frame labels, captions | 12.5 / 400, secondary |
| Section headings in panels | 11 / 600, muted, letter-spacing 0.4 |
| Hints and empty states | 12 / 400, muted |

Sentence case everywhere ("Open in a new tab", "Match system"). Names come
from the stories; we never rewrite them except dropping `Drafts/`.

## 5. Shape, size, and spacing

- Radii: pills 999; dock half its single-row height (22 px desktop, 26 px
  touch — a full pill for one row, a rounded capsule with an attached Story Bar
  row, and a circle when collapsed); panels 20; menus and popovers 16; list
  rows 10; canvas frames 18 (phones/tablets) and 8 (desktop).
- Control height 36 px (pills, dock buttons, handle); frame-toolbar actions
  32 px. Icons 18 px (20 px for chevrons and full screen, 16 px for copy).
- Window inset 16 px; 8 px between pills; floating panels start 64 px from the
  top (below the pill row) and keep 16 px from edges.
- Full screen reserves the 64 px top band so pills never cover the app; the
  stage fits the device with 24 px side padding (44 px vertical with a
  caption).
- Panels size to their content (`maxHeight`), never to the full window.

## 6. Elevation

- Glass chrome: `--construct-shadow` (dark `0 10px 40px rgba(0,0,0,.35)`, light
  `0 10px 40px rgba(0,0,0,.10)`).
- Dock: shadow strength `s ∈ [0, 1]` → `0 (2+10s)px (6+34s)px rgba(0,0,0,0.06+0.34s)`;
  `s = 0` is flat. Opacity `o ∈ [0.15, 1]` → fill `paper` at `o`, blur
  `22 × (o − 0.15) / 0.85` px.
- Staged frames: device `0 30px 80px rgba(0,0,0,.6)`, desktop
  `0 20px 60px rgba(0,0,0,.5)`, plus the glow halo.

## 7. Motion

| What | Timing |
|---|---|
| Spotlight | opacity 500 ms ease; hides 450 ms after the pointer rests |
| Dock expand/collapse/move | width, height, left, top 260 ms `cubic-bezier(0.2, 0.8, 0.2, 1)`; content fades out 120 ms, in 220 ms after 60 ms; no position easing while dragging |
| Glow colour, frame halo | 600 ms ease |
| Surface style changes | 160 ms |

Never animate while the user is dragging the canvas, and never reload a frame
mid-drag. Respect stability over flourish: if an effect flickers, remove it.

## 8. Components

- **Pill** (`Chrome.tsx`): glass, 36 px, icon or text; tooltip title doubles as
  `aria-label`. `active` uses `primary`.
- **Glass panel**: boards list (left, 268 px) on the canvas. Rows: 13 px name,
  muted count, `selected` fill for the current board.
- **FloatingMenu**: glass menu anchored to a pill; `align` left or right.
- **ThemePill**: Light (sun), Dark (moon), Match system (half-filled circle).
- **ZoomPill**: percentage; menu with zoom in/out, 100 %, fit, selection.
- **FrameToolbar**: floats above the selected frame's top-right: Full screen,
  Open in a new tab.
- **Variant pill**: in full screen, next to the review title; menu of the
  board's variants.
- **Dock** (`Dock.tsx`): standalone-page controls in a single floating capsule.
  Row 1 holds the grip (drag to move, click to collapse into a 44 px / 52 px
  handle), back to canvas, previous/next variant and variant menu, device
  (desktop reads "Desktop"; phones add rotate, shell, keyboard), reload,
  open the raw story, copy link, appearance, and the opacity/shadow popover.
  On desktop and tablet hosts, when the story has inline Story Bar controls,
  the Story Bar attaches as Row 2 inside the same capsule (separated by a
  hairline divider and marked with a `--construct-primary` dot), dragging,
  collapsing, and following the dock's opacity and shadow together. When a
  story has only overflow controls, Row 1 shows a `Story` button
  instead of an empty second row. Position is stored as fractions of free space
  so it survives resizes.
- **Backdrop** (`Backdrop.tsx`): canvas fill + dots + spotlight + glow; used by
  full screen and phone/tablet pages; the canvas reuses its `DotLayers`.
- **Story Bar**: in full screen (`mode=focus`), a distinct glass capsule in the
  top-bar centre. In standalone page mode (`mode=page`), integrated into the
  floating dock as its second row on desktop/tablet (inheriting dock opacity
  and shadow and reusing the same compaction / `⋯` overflow rules), and
  triggered from the `Story` button inside the phone dock on compact phones
  (opening a scrollable panel sized to the visual viewport inside the safe
  areas) so there is never a second floating control. Compact controls reflect
  the story's applied state, and anchored dropdowns close on outside press
  (including presses inside the story iframe).
- **State notices and error toasts**: review file missing/invalid/unreachable
  as an inline banner over the last good render, never a blank page. Persistent
  story render errors (after an automatic debounced retry) appear as a compact
  bottom-right glass card (`FrameErrorToast`, max width 380 px, never covering
  the stage centre) with the story title, first error line, an expandable stack
  details section, and a reload action; at most one toast per frame,
  auto-dismissed as soon as the frame renders cleanly again.

## 9. Modes and layout

| Mode | Layout |
|---|---|
| Canvas | Top-left: boards toggle + review title. Top-right: appearance. Left: boards panel. Bottom-right: zoom. Static snapshots on the dotted canvas; double-click or Full screen runs the app. Bottom centre: preview progress while snapshots are missing. |
| Full screen (`mode=focus`) | Top-left: back, review title, variant pill. Top-right: device, (rotate, shell, keyboard), new tab, appearance. Story Bar in the centre. Stage below the 64 px band on the backdrop with glow and caption. |
| Standalone page (`mode=page`) | Desktop: the app fills the tab in review mode. Phone/tablet: emulated device on the backdrop. One floating dock carries both Host controls and (as an attached second row on desktop/tablet) the Story Bar, dragging, collapsing, and sharing opacity/shadow together; stories without inline controls show a `Story` button in the dock row. Compact phones keep the `Story` button in the auto-collapsing phone dock to open the full-width panel. |

## 10. Do and don't

- Do float chrome over the canvas; don't add fixed headers or sidebars that
  shrink the app.
- Do keep the app's own pixels untouched; don't inject UI into the iframe.
- Do use tokens; don't hard-code colours, shadows, or radii in components.
- Do label every icon button; don't rely on shortcuts or hover-only actions.
- Do keep panels content-sized; don't show empty chrome (no empty comment
  cards, no placeholder sidebars).
- Don't decorate with dot patterns outside the canvas backdrop (the logo has
  none).

## 11. Brand

- Name: **Construct**.
- Mark: a self-lit 16:10 screen with a faint lavender tint, standing on a dark
  satin floor, seen from slightly above; its reflection is physically correct
  (mirrored about the floor, Fresnel-dimmed downward, blurred by roughness).
  It is ray-traced by `brand/render.py`, never hand-drawn; see
  [`../brand/README.md`](../brand/README.md).
- Tile: rounded square (radius 15/64 of the side) on a near-black studio
  backdrop with a 1.3 % white rim; the screen and reflection are centred as a
  group, screen width 56 % of the tile.
- Colour comes from light: violet appears only as the screen's tint carried
  by its bloom and reflection. No dots, no painted glows, no outlines.
- Sizes: the full render down to 32 px; at 16 px the favicon keeps the same
  image (screen plus a dimmer reflection). Platform-masked icons (Apple touch,
  maskable) use the full-bleed square.
