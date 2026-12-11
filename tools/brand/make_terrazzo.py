"""Generate the 磨石子 (terrazzo) background tile used behind every screen. Original artwork, deterministic seed.

  python3 tools/brand/make_terrazzo.py
"""
import pathlib
import random

from PIL import Image, ImageDraw

OUT = pathlib.Path(__file__).resolve().parents[2] / "apps/mobile/assets/textures/terrazzo.png"
SIZE = 256
BASE = (236, 238, 232)
CHIPS = [(218, 222, 214), (226, 220, 208), (210, 217, 224), (234, 216, 200), (212, 226, 214), (202, 206, 200)]

rnd = random.Random(20261211)
img = Image.new("RGB", (SIZE, SIZE), BASE)
d = ImageDraw.Draw(img)
for _ in range(170):
    x, y = rnd.uniform(0, SIZE), rnd.uniform(0, SIZE)
    r = rnd.choice([0.8, 1.0, 1.2, 1.6, 2.2, 3.0])
    c = rnd.choice(CHIPS)
    pts = []
    n = rnd.randint(4, 6)
    for i in range(n):
        a = i / n * 6.283 + rnd.uniform(-0.4, 0.4)
        rr = r * rnd.uniform(0.6, 1.3)
        pts.append((x + rr * __import__("math").cos(a), y + rr * __import__("math").sin(a)))
    for dx in (-SIZE, 0, SIZE):  # wrap so the tile repeats seamlessly
        for dy in (-SIZE, 0, SIZE):
            d.polygon([(px + dx, py + dy) for px, py in pts], fill=c)
img.save(OUT, optimize=True)
print(OUT, OUT.stat().st_size)
