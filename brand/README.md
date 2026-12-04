# Storybook Canvas brand

The mark is a **ray-traced** scene, not a drawing: a self-lit 16:10 screen
with a faint lavender tint stands on a dark satin floor, seen from slightly
above. Every light effect follows from the physics:

- The reflection is the screen mirrored about the floor line (touching its
  bottom edge, rounded corners and colour gradient flipped), weighted by
  Fresnel (Schlick, F0 = 0.04), so it dims downward, and blurred by floor
  roughness, so it softens with distance.
- The floor's own light is the panel's one-sided emission integrated over
  the floor; it is faint on a dark floor (no painted light line).
- Bloom is the screen's own colour; the violet comes from the screen tint,
  not an added glow.
- Composition: the screen and its visible reflection are measured from the
  render and centred as a group; the screen is 56% of the tile width.

Files:

| File | Use |
|---|---|
| `render.py` | The ray tracer (`SIZE OUT CAM_HEIGHT ROUGHNESS LIFT FOV [tint]`) |
| `crop.py` | Measures the screen and reflection and crops the square |
| `build.sh` | Renders, crops, and writes every icon |
| `mark-square.png` | 1024 px full-bleed square (source for platform-masked icons) |
| `logo.png` | 1024 px rounded tile (radius 15/64) with a faint rim |
| `../host/public/*` | favicon (16/32/48), 192/512 icons, maskable 512, Apple touch 180, manifest |

Regenerate with `brand/build.sh` (needs Nix; a few minutes). Do not retouch
the PNGs by hand: change the scene parameters and re-render.
