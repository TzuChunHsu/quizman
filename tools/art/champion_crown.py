"""Cut the champion's crown out of the Owner's delivered ranked-win badge (docs/ASSET_RIGHTS.md, Round 8).

The crown stands on a shield there. It is cut along its own lower rim, which is an arch, so it sits on a round avatar
frame. Nothing is painted.

  python3 tools/art/champion_crown.py <badge-emblem-ranked-win.png, 512 x 512>          (needs Pillow)
"""
import pathlib
import sys

from PIL import Image, ImageChops, ImageDraw

OUT = pathlib.Path(__file__).resolve().parents[2] / "apps/mobile/assets/r8/champion-crown.webp"
# the picture's box in the badge, and the underside of the rim from left to right, in 1/6.107 px of that box
BOX = (125, 40, 387, 234)
UNIT = 1600 / (BOX[2] - BOX[0])
RIM = [(0, 940), (222, 940), (236, 975), (262, 1000), (290, 1003), (300, 985), (286, 962), (300, 948), (360, 932),
       (440, 918), (540, 906), (660, 899), (800, 896), (940, 899), (1060, 906), (1160, 918), (1240, 932), (1300, 948),
       (1318, 962), (1302, 985), (1312, 1003), (1340, 1000), (1364, 975), (1380, 940), (1600, 940)]


def main(source: str) -> None:
    crown = Image.open(source).convert("RGBA").crop(BOX)
    big = 8
    mask = Image.new("L", (crown.width * big, crown.height * big))
    line = [(x / UNIT * big, y / UNIT * big) for x, y in RIM]
    ImageDraw.Draw(mask).polygon([(0, 0), *line, (mask.width, 0)], fill=255)
    crown.putalpha(ImageChops.multiply(crown.getchannel("A"), mask.resize(crown.size, Image.Resampling.LANCZOS)))
    crown = crown.crop(crown.getchannel("A").point(lambda a: 255 if a > 12 else 0).getbbox())
    crown.save(OUT, quality=92, method=6)
    print(OUT, crown.size, OUT.stat().st_size)


if __name__ == "__main__":
    main(sys.argv[1])
