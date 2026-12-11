#!/usr/bin/env python3
"""Draw original 16:9 topic covers for the LOCAL synthetic release (development only).

Each cover is flat geometric art made here (no third-party images), saved as WebP under content-hash names, the same
shape production media has (`<sha256>.webp`). A covers.json next to them lists width, height, bytes, sha256 and alt
text, which scripts/seed-dev.ts attaches to the synthetic topics. Production covers come from Directus (ka_media),
never from this script.

    python3 tools/brand/dev_covers.py <outDir>
"""
import hashlib
import io
import json
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

NAVY = (27, 42, 92)
NAVY_DEEP = (17, 26, 58)
SIGN = (255, 200, 61)
RED = (200, 40, 58)
BLUE = (31, 95, 184)
GREEN = (31, 122, 85)
ORANGE = (184, 91, 15)
BROWN = (138, 90, 43)
PURPLE = (106, 63, 160)
CREAM = (246, 244, 236)
W, H = 1280, 720


def night_market(rng: random.Random) -> Image.Image:
    """夜市: a row of stall awnings under a string of bulbs."""
    im = Image.new("RGB", (W, H), NAVY_DEEP)
    d = ImageDraw.Draw(im)
    # string of lights in two sagging curves
    for row, (y0, sag) in enumerate([(70, 60), (150, 40)]):
        pts = [(x, y0 + sag * math.sin(math.pi * x / W)) for x in range(-20, W + 40, 8)]
        d.line(pts, fill=(60, 70, 110), width=3)
        for x in range(30 + row * 40, W, 80):
            y = y0 + sag * math.sin(math.pi * x / W) + 14
            glow = Image.new("RGBA", (90, 90), (0, 0, 0, 0))
            ImageDraw.Draw(glow).ellipse((20, 20, 70, 70), fill=SIGN + (110,))
            im.paste(glow.filter(ImageFilter.GaussianBlur(10)), (int(x - 45), int(y - 45)), glow.filter(ImageFilter.GaussianBlur(10)))
            d.ellipse((x - 11, y - 11, x + 11, y + 11), fill=SIGN)
    # stalls
    colours = [RED, BLUE, GREEN, ORANGE, PURPLE]
    x = -40
    while x < W:
        w = rng.randint(220, 300)
        c = colours[rng.randrange(len(colours))]
        top = rng.randint(330, 380)
        # awning stripes
        for i in range(0, w, 40):
            d.rectangle((x + i, top, x + i + 20, top + 70), fill=c)
            d.rectangle((x + i + 20, top, x + i + 40, top + 70), fill=CREAM)
        # scalloped edge
        for i in range(0, w, 40):
            d.pieslice((x + i, top + 50, x + i + 40, top + 90), 0, 180, fill=c)
        d.rectangle((x + 10, top + 90, x + w - 10, H), fill=(36, 48, 96))
        # counter with steam bowls
        d.rectangle((x + 10, H - 170, x + w - 10, H - 150), fill=(230, 214, 180))
        for i in range(x + 40, x + w - 40, 70):
            d.ellipse((i, H - 200, i + 44, H - 160), fill=CREAM)
            for k in range(3):
                d.arc((i + 8 + k * 9, H - 250, i + 22 + k * 9, H - 205), 260, 100, fill=(200, 205, 225), width=3)
        x += w + 16
    return im


def mrt_map(rng: random.Random) -> Image.Image:
    """捷運: coloured lines crossing at transfer stations."""
    im = Image.new("RGB", (W, H), (238, 240, 244))
    d = ImageDraw.Draw(im)
    for gx in range(0, W, 64):
        d.line((gx, 0, gx, H), fill=(226, 230, 238), width=1)
    for gy in range(0, H, 64):
        d.line((0, gy, W, gy), fill=(226, 230, 238), width=1)
    lines = [
        (RED, [(-20, 200), (420, 200), (620, 400), (1300, 400)]),
        (BLUE, [(160, -20), (160, 300), (460, 600), (460, 740)]),
        (GREEN, [(-20, 560), (300, 560), (700, 160), (1300, 160)]),
        (ORANGE, [(900, -20), (900, 740)]),
        (BROWN, [(1060, -20), (1060, 300), (1300, 540)]),
    ]
    for colour, pts in lines:
        d.line(pts, fill=colour, width=26, joint="curve")
    stations = [(160, 200), (620, 400), (900, 400), (900, 160), (300, 560), (1060, 160), (420, 200), (460, 600)]
    for x, y in stations:
        d.ellipse((x - 24, y - 24, x + 24, y + 24), fill=(255, 255, 255), outline=NAVY_DEEP, width=8)
    for _ in range(14):
        x, y = rng.randrange(80, W - 80), rng.randrange(80, H - 80)
        d.ellipse((x - 7, y - 7, x + 7, y + 7), fill=(255, 255, 255), outline=(120, 130, 150), width=3)
    return im


def lab_bench(rng: random.Random) -> Image.Image:
    """自然科: flasks and orbit rings on a blackboard-free blue stage."""
    im = Image.new("RGB", (W, H), BLUE)
    d = ImageDraw.Draw(im)
    for r in (520, 400, 280):
        d.ellipse((W - 330 - r, 340 - r // 2, W - 330 + r, 340 + r // 2), outline=(90, 140, 210), width=6)
    d.ellipse((W - 380, 290, W - 280, 390), fill=SIGN)
    for (cx, cy, rr, c) in [(W - 330 + 400, 340, 22, CREAM), (W - 330 - 280, 340, 18, (255, 150, 120)), (W - 330, 340 - 260, 16, CREAM)]:
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=c)
    # bench
    d.rectangle((0, 560, W, H), fill=NAVY)
    d.rectangle((0, 552, W, 568), fill=(60, 80, 140))
    flasks = [(150, 340, GREEN), (330, 300, RED), (520, 360, ORANGE)]
    for x, top, liquid in flasks:
        d.rectangle((x - 22, top, x + 22, top + 90), fill=(220, 232, 250))
        d.polygon([(x - 22, top + 90), (x + 22, top + 90), (x + 100, 556), (x - 100, 556)], fill=(220, 232, 250))
        level = top + 150
        frac = (level - (top + 90)) / (556 - (top + 90))
        d.polygon([(x - 22 - 78 * frac, level), (x + 22 + 78 * frac, level), (x + 100, 556), (x - 100, 556)], fill=liquid)
        for _ in range(5):
            bx, by = x + rng.randint(-50, 50), rng.randint(level + 10, 530)
            rr = rng.randint(5, 11)
            d.ellipse((bx - rr, by - rr, bx + rr, by + rr), outline=CREAM, width=3)
        d.rectangle((x - 30, top - 14, x + 30, top), fill=CREAM)
    return im


COVERS = [
    ("night-market", night_market, "夜市攤位與一串燈泡的插畫"),
    ("mrt", mrt_map, "彩色捷運路線交會的插畫"),
    ("lab", lab_bench, "燒瓶與星球軌道的插畫"),
]


def save(im: Image.Image, out: Path, size: tuple[int, int], alt: str) -> dict:
    buf = io.BytesIO()
    im.resize(size, Image.LANCZOS).save(buf, "WEBP", quality=82, method=6)
    data = buf.getvalue()
    sha = hashlib.sha256(data).hexdigest()
    (out / f"{sha}.webp").write_bytes(data)
    return {"objectKey": f"{sha}.webp", "sha256": sha, "mime": "image/webp", "width": size[0], "height": size[1],
            "bytes": len(data), "alt": alt, "rightsRef": "quizman-original-dev-art"}


def main() -> None:
    out = Path(sys.argv[1])
    out.mkdir(parents=True, exist_ok=True)
    manifest = []
    for i, (slug, draw, alt) in enumerate(COVERS):
        im = draw(random.Random(slug))
        manifest.append({"slug": slug, "cover": save(im, out, (W, H), alt), "thumb": save(im, out, (480, 270), alt)})
    (out / "covers.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    print(f"{len(manifest)} covers in {out}")


if __name__ == "__main__":
    main()
