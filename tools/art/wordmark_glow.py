#!/usr/bin/env python3
"""Build apps/mobile/assets/stage/wordmark-light-glow.webp from the Owner's wordmark-light.webp.

The loading scene shows the 考考你 wordmark straight on its illustrated background instead of on a blue panel
(Owner request 2026-12-25). A soft dark-navy glow is baked behind the letters so they stay readable on bright scenes
without any runtime blur. Nothing is redrawn: the letters are the Owner's art, and the glow is a blurred copy of
their alpha channel.

Output: 1600 × 800 RGBA WebP. The wordmark sits centred at its original 1200 × 400 with 200 px of room on every side
for the glow, so at a display width of W the letters are 0.75 W wide.

    python3 tools/art/wordmark_glow.py && node apps/mobile/scripts/bundled-manifest.mjs
"""
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'apps/mobile/assets/stage/wordmark-light.webp'
OUT = ROOT / 'apps/mobile/assets/stage/wordmark-light-glow.webp'

PAD = 200  # px of room for the glow on each side
SIGMA = 46  # glow softness in px (about 9 pt at the 228 pt letter width used on screen)
DROP = 16  # glow sits slightly below the letters, like a stage light from above
GLOW_RGB = (8, 18, 50)  # deep navy, the stage shell's shadow tone
GLOW_ALPHA = 0.85


def main() -> None:
    mark = Image.open(SRC).convert('RGBA')
    w, h = mark.size
    if (w, h) != (1200, 400):
        raise SystemExit(f'expected a 1200 × 400 wordmark, got {w} × {h}')
    cw, ch = w + 2 * PAD, h + 2 * PAD
    alpha = np.zeros((ch, cw), np.uint8)
    alpha[PAD + DROP : PAD + DROP + h, PAD : PAD + w] = np.array(mark)[:, :, 3]
    glow = cv2.GaussianBlur(alpha, (0, 0), SIGMA).astype(np.float32) * GLOW_ALPHA
    canvas = np.zeros((ch, cw, 4), np.uint8)
    canvas[:, :, :3] = GLOW_RGB
    canvas[:, :, 3] = np.clip(glow, 0, 255).astype(np.uint8)
    out = Image.fromarray(canvas, 'RGBA')
    out.alpha_composite(mark, (PAD, PAD))
    out.save(OUT, 'WEBP', quality=90, method=6, exact=False)
    print(f'wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size} bytes)')


if __name__ == '__main__':
    main()
