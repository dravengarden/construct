#!/usr/bin/env bash
# Regenerate the Storybook Canvas mark and every icon the Host ships.
# Needs Nix (python3 with numpy + pillow, ImageMagick). Takes a few minutes.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
pub="$here/../host/public"
tmp=$(mktemp -d -p "${TMPDIR:-/tmp}")
trap 'rm -rf "$tmp"' EXIT
py() { nix shell --impure --expr 'let p = import (builtins.getFlake "nixpkgs") { }; in p.python3.withPackages (ps: [ ps.numpy ps.pillow ])' -c python3 "$@"; }
im() { nix shell nixpkgs#imagemagick -c magick "$@"; }

py "$here/render.py" 2048 "$tmp/wide.png" 1.35 0.02 0.0 34 tint
py "$here/crop.py" "$tmp/wide.png" "$here/mark-square.png" 1024

# Rounded tile (macOS/web style): radius 15/64 of the side, faint rim.
im -size 1024x1024 xc:none -fill white -draw "roundrectangle 0,0,1023,1023,240,240" "$tmp/mask.png"
im "$here/mark-square.png" "$tmp/mask.png" -alpha off -compose CopyOpacity -composite \
  \( -size 1024x1024 xc:none -fill none -stroke "rgba(255,255,255,0.13)" -strokewidth 24 \
     -draw "roundrectangle 12,12,1011,1011,228,228" \) -compose over -composite "$here/logo.png"

im "$here/logo.png" -filter Lanczos -resize 512x512 "$pub/icon-512.png"
im "$here/logo.png" -filter Lanczos -resize 192x192 "$pub/icon-192.png"
im "$here/logo.png" -filter Lanczos -resize 32x32 "$pub/favicon-32.png"
im "$here/logo.png" -filter Lanczos \( -clone 0 -resize 16x16 \) \( -clone 0 -resize 32x32 \) \
  \( -clone 0 -resize 48x48 \) -delete 0 "$pub/favicon.ico"
# Full-bleed squares: iOS and maskable icons are masked by the platform.
im "$here/mark-square.png" -filter Lanczos -resize 180x180 "$pub/apple-touch-icon.png"
im "$here/mark-square.png" -filter Lanczos -resize 512x512 "$pub/icon-maskable-512.png"
echo "wrote $here/logo.png, $here/mark-square.png, and icons in $pub"
