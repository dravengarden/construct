"""Crop the wide render to the final square: the screen and its visible
reflection are measured from the image and centred as a group (owner
decision: "C · group centred", screen width 56% of the tile).

usage: crop.py WIDE.png OUT.png SIZE
"""
import sys

import numpy as np
from PIL import Image

src, out, size = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = np.asarray(Image.open(src).convert("RGB")).astype(float) / 255
lum = im.mean(axis=2)
ys, xs = np.nonzero(lum > 0.82)  # the lit screen
top, bottom, left, right = ys.min(), ys.max(), xs.min(), xs.max()
width = right - left
band = lum[bottom + 2 :, int(left + width * 0.3) : int(right - width * 0.3)].mean(axis=1)
floor = np.median(lum[-20:, :])
peak = band[:20].max()
fade = np.nonzero(band - floor < 0.3 * (peak - floor))[0]
refl_end = bottom + 2 + (fade[0] if len(fade) else 0)
side = int(width / 0.56)
cx, cy = (left + right) / 2, (top + refl_end) / 2
x0, y0 = int(cx - side / 2), int(cy - side / 2)
crop = (im[y0 : y0 + side, x0 : x0 + side] * 255).astype(np.uint8)
Image.fromarray(crop).resize((size, size), Image.LANCZOS).save(out)
print(f"screen {left}-{right} x {top}-{bottom}, reflection to {refl_end}, crop {side}px")
