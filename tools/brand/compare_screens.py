"""Before/after contact sheet for the UI redesign review.

  python3 tools/brand/compare_screens.py reports/screens/before reports/screens/after reports/screens/before-after.png

Pairs screenshots that share a file name (00-welcome.png ...) and lays them out two by two at half size, before on
the left and after on the right, with the screen name above each pair. Only names present in both folders are paired
(the old build had no tutorial screen). Labels use characters the display font subset carries. Needs Pillow.
"""
import pathlib
import sys

from PIL import Image, ImageDraw, ImageFont

before_dir, after_dir, out = map(pathlib.Path, sys.argv[1:4])
names = sorted(p.stem for p in before_dir.glob("*.png") if (after_dir / p.name).exists())
if not names:
    sys.exit("no pairs")
scale = 0.32
sample = Image.open(before_dir / f"{names[0]}.png")
w, h = int(sample.width * scale), int(sample.height * scale)
label_h, gap, cols = 34, 16, 2
cell_w = 2 * w + gap
rows = (len(names) + cols - 1) // cols
sheet = Image.new("RGB", (cols * cell_w + (cols + 1) * gap * 2, rows * (h + label_h + gap) + gap), "white")
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("apps/mobile/assets/fonts/QuizManRound.ttf", 22)
except OSError:
    font = ImageFont.load_default()
for i, name in enumerate(names):
    x = gap * 2 + (i % cols) * (cell_w + gap * 2)
    y = gap + (i // cols) * (h + label_h + gap)
    draw.text((x, y + 4), f"{name}　改版前　改版後", fill=(23, 33, 58), font=font)
    for j, d in enumerate((before_dir, after_dir)):
        im = Image.open(d / f"{name}.png").convert("RGB").resize((w, h))
        sheet.paste(im, (x + j * (w + gap), y + label_h))
sheet.save(out, optimize=True)
print(f"{out}: {len(names)} pairs, {sheet.width}x{sheet.height}")
