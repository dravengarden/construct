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

Canvas provides a pannable/zoomable overview of crisp static renders for every Frame and renderer. Select highlights a Frame and
warms it; double-click or Enter opens it live; Compare live is an explicit action on a Variant group (req-vw0001, req-vw0002). Focus stages the chosen device below the controls and mounts the live Frame on demand (including WebAssembly);
leaving Focus immediately disposes `overviewMode: "thumbnail"` live Frames. Page mode fills desktop tabs and
emulates mobile device geometry for web Frames. Raw-story links open the page of the story alone. Keep navigation and appearance
stable through republish; live and snapshot schemes match the Host unless overridden by the app.

The overview of a published review follows the same rules: static snapshots only, no iframe and no endless animation,
frames mounted within one viewport of the screen, and pan and zoom outside React (req-vw0003). A frame without a snapshot shows a
static placeholder that says whether it is waiting or has no preview; one status line reports the overall progress. Double-click,
Enter or Full screen runs the app. There is no warm slot or Compare live for these reviews.

Phones and tablets support touch navigation, static overview without warming and a compact phone dock for web Frames. Use real
input on touch hosts, rather than emulating a keyboard or finger. Keep the reviewed app responsive during pan and zoom.
An installed Host starts below the status bar, which has the colour of the canvas in both schemes and is never blurred by the
system; the overview fades out under it. The Host reaches every other edge of the screen, also when it was installed with the
earlier translucent status bar.
Desktop browsers cannot show that case; `tools/ios-gate/gate.py` checks it on the Home Screen of iOS Simulators.
A review stage is the plain size of a device in either orientation: a page of another origin cannot be told safe areas, a shell
or a keyboard, so none is drawn. Canvas stages support them all with the shared catalogue: safe areas, browser/PWA/native shell
modes, and a virtual keyboard that follows editable focus or the reviewer's explicit mode, drawn with the applied overlap
(req-cp1007), with native shell geometry resizing the frame. `avalonia-wasm` stages in v1 enforce desktop catalogue devices, portrait
orientation, browser shell, and Light/Dark appearance across URL/storage restoration and controls.

Open registered Canvas documents in the existing dotted/glass Host, with semantic Sections/Frames, committed positions and
local Variant/build status tiles; drag persists only at gesture end via the serving dev, offline is last-good read-only (req-cp2003).
Every new-format live Frame is an iframe; use the bounded pool, renders, off-gesture admission/swaps and explicit teardown
(req-cp2006/8). Keep focus/page navigation and selected appearance/device stable across revisions; use explicit comparison and
Flow controls (req-cp2007) where supported, not a new design surface or another feedback tool.

Source: `host/src/Canvas.tsx`, `host/src/DeviceStage.tsx`, `host/src/canvas/device-controls.tsx`, `host/src/capability.ts`,
`host/src/canvas/CanvasDocument.tsx`, `host/src/canvas/view.ts`, `host/src/canvas/previews.tsx`.
- Verified-by: `check:verify`

### req-5bc00g: Unified Story Bar and dock

Show story controls only in the focus/page views of a Canvas; a review has none. Focus uses a separate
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
and the full control list; false disables the bar.

The Bar is joined to live targets (req-5bc00b/c). False disables the story-owned business Bar and the control list. Construct-owned Frame controls (Fixture/preset/device, Script/Flow progress and run/step/reset) remain
available when supported, in the same existing chrome/dock/overflow, not a competing bar. Expose only valid reported fixture slot
choices and typed Script state; pending/mixed/failed values are explicit, not optimistic applied controls. Preserve overflow
priority, danger confirmation, inert frame during anchored picker, compact touch dock and false/absence semantics.

- Verified-by: `test:tests/story-bar.test.ts::layout reserves overflow and admits visible pinned controls before priority`
- Verified-by: `test:tests/story-bar.test.ts::the inline renderer mounts, alone and inside a dock`
- Verified-by: `check:verify`

### req-5bc00h: Resilient rendering

Show last good views with clear missing/invalid/unreachable notices and
loading placeholders, not blank screens. Scale device corners with the
screen, match placeholder surfaces across shell insets, and keep status
labels legible within safe bounds. Reserve spinners for pending work, one per view, never one per overview frame.
Show offline sources in pickers and explain how to restart `construct dev`
while keeping last-good previews visibly stale and read-only.

A review reloads the open frame when another build is published. In a Canvas, coalesce initial render errors
and retry with bounded backoff on source changes; enforce a sliding cap
of four automatic reloads per frame per minute. Persistent errors use a
compact bottom-right card with summary, expandable details and reload;
dismiss on successful rendering. Never obscure the stage centre.

- Verified-by: `test:tests/frame-resilience.test.ts::retries with bounded backoff on HMR errors, and enforces per-minute hard cap`
- Verified-by: `test:tests/frame-resilience.test.ts::surfaces compact deduplicated toast when error persists after retry, and auto-dismisses on recovery`

### req-5bc00j: Brand

The Construct mark is the ray-traced glowing lavender-tinted screen
on a satin floor, with a physically rendered reflection, not a hand-drawn
approximation. See the brand asset guide (`brand/README.md`).
Use Construct for all Host product labels, titles and install metadata.
