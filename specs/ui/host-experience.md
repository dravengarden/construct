---
description: Read before changing Host interaction, device presentation, chrome, appearance, or Story Bar layout.
---

# Host experience

### req-5bc00e: App-first visual language

The app is the hero. Keep chrome quiet, floating, content-sized and
dismissible; do not inject review UI into the reviewed app or shrink it
with fixed sidebars. Canvas, focus and page modes share a dotted backdrop,
glass chrome and device captions. Make every action visible and labelled;
Esc leaves focus, and app keyboard shortcuts take precedence.

Use semantic theme tokens (light and dark, match system by default) from
host/src/theme.ts and host/src/tokens.ts; use sentence case, consistent
pill/panel shapes, and secondary captions. Do not hard-code variant-specific
colours or business vocabulary in Host chrome. Motion responds to pointer
or state and settles; never sacrifice stability for flourish.

### req-5bc00f: Canvas and staged views

Canvas provides a pannable/zoomable overview of variant/device snapshots, with selected live frames on desktop. Focus stages the chosen
device below the controls; page mode fills desktop tabs in review mode and emulates mobile device geometry. Raw-story links open without
review mode. Keep navigation and appearance stable through republish; live and snapshot schemes match the Host unless overridden by the
app.

Phones and tablets support touch navigation, bounded live frame budgets and a compact phone dock. Use real input on touch hosts, rather
than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom. Legacy device emulation uses addon geometry
and applied keyboard overlap, not competing layout rules. Support orientation, safe areas and browser/PWA/native shell modes. The
legacy virtual keyboard follows editable focus or the reviewer's explicit mode; draw bridge-applied overlap, with native shell
geometry resizing the frame. P1 provides new-format catalogue geometry and keyboard calculations (req-cp1007), not new Host UI;
new-format focus, keyboard dispatch and applied-overlap behavior remain P2.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/keyboard.ts`, `host/src/capability.ts`.
- Verified-by: `check:verify`

### req-5bc00g: Unified Story Bar and dock

Show story controls only in bridged focus/page views. Focus uses a separate
top-centre capsule; desktop/tablet page mode attaches an inline bar to the
single draggable dock. Both dock rows share persisted position, collapse,
opacity and shadow. Compact phones and stories with only overflow controls
use a Story button, not a second surface.

Reserve overflow width first; choose visible non-danger controls by pin
and priority, then render in declaration order. Collapse below 160 px.
Overflow presents full labels and confirmation for confirmed actions;
danger actions stay menu-only. Anchored pickers close on outside press,
including the iframe; the frame is inert while a picker is open.
Absent declarations retain up to two compatible runtime settings inline
and the full legacy editor; false disables the bar.

- Verified-by: `test:tests/story-bar.test.ts::layout reserves overflow and admits visible pinned controls before priority`
- Verified-by: `test:tests/story-bar.test.ts::default bar uses two compatible settings and the inline renderer mounts`

### req-5bc00h: Resilient rendering

Show last good views with clear missing/invalid/unreachable notices and
loading placeholders, not blank screens. Scale device corners with the
screen, match placeholder surfaces across shell insets, and keep status
labels legible within safe bounds. Reserve spinners for pending work.
Show offline sources in pickers and explain how to restart `construct dev`
while keeping last-good previews visibly stale and read-only.

Coalesce initial render errors
and retry with bounded backoff on source changes; enforce a sliding cap
of four automatic reloads per frame per minute. Persistent errors use a
compact bottom-right card with summary, expandable details and reload;
dismiss on successful rendering. Never obscure the stage centre.

- Verified-by: `test:tests/frame-resilience.test.ts::retries with bounded backoff on HMR and index updates, and enforces per-minute hard cap`
- Verified-by: `test:tests/frame-resilience.test.ts::surfaces compact deduplicated toast when error persists after retry, and auto-dismisses on recovery`

### req-5bc00j: Brand

The Construct mark is the ray-traced glowing lavender-tinted screen
on a satin floor, with a physically rendered reflection, not a hand-drawn
approximation. See the brand asset guide (`brand/README.md`).
Use Construct for all Host product labels, titles and install metadata.
