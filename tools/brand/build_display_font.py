"""Build the app's display font "QuizMan Block" from Chiron Hei HK (SIL OFL 1.1), weight 900.

Every heading, key, number, question and answer is set in this face, so it has to hold whatever the question bank and
the CMS send: the script keeps the characters of the app and the API, of Big5 level 1 and 2 that the source has, and
of the question files given on the command line. A character outside the set falls back to the system CJK font. The
subset is renamed, because the OFL asks for a new name on a modified font.

  npm pack @fontsource-variable/chiron-hei-hk@5.3.3 && tar xf fontsource-variable-chiron-hei-hk-5.3.3.tgz
  python3 tools/brand/build_display_font.py package/files [questions.json ...]

Needs fonttools and brotli.
"""
import json
import pathlib
import sys
import tempfile

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT = REPO / "apps/mobile/assets/fonts/QuizManBlock.ttf"
FAMILY = "QuizMan Block"
LAYOUT = ["GSUB", "GPOS", "GDEF", "STAT", "HVAR", "MVAR", "gvar", "avar", "fvar", "BASE", "VORG", "vhea", "vmtx", "meta"]


def wanted(files: list[str]) -> set[int]:
    chars = set(map(chr, range(0x20, 0x7F))) | set("，。、！？：；「」『』（）《》〈〉…—～・＋－×÷％＃／◯✕✓★☆♥‹›▶")
    for folder in ("apps/mobile/app", "apps/mobile/src", "packages/shared/src", "services/api/src"):
        for f in (REPO / folder).rglob("*.ts*"):
            chars.update(f.read_text(encoding="utf-8"))
    for f in files:
        chars.update(json.dumps(json.loads(pathlib.Path(f).read_text(encoding="utf-8")), ensure_ascii=False))
    for hi in range(0xA1, 0xC7):  # symbols and level 1: every common Traditional Chinese character
        for lo in [*range(0x40, 0x7F), *range(0xA1, 0xFF)]:
            try:
                chars.add(bytes([hi, lo]).decode("big5"))
            except UnicodeDecodeError:
                pass
    chars.update(map(chr, range(0x3041, 0x3100)))  # kana
    chars.update(map(chr, range(0x3105, 0x312A)))  # bopomofo
    return {ord(c) for c in chars}


def main(folder: str, files: list[str]) -> None:
    want, have, parts = wanted(files), set(), []
    options = subset.Options()
    options.layout_features = []
    options.notdef_outline = True
    options.hinting = False
    options.name_IDs = ["*"]
    options.drop_tables += LAYOUT
    with tempfile.TemporaryDirectory() as tmp:
        for i, path in enumerate(sorted(pathlib.Path(folder).glob("*-wght-normal.woff2"))):
            font = TTFont(path)
            chars = (set(font.getBestCmap()) & want) - have
            if not chars:
                continue
            have |= chars
            font = instantiateVariableFont(font, {"wght": 900})
            s = subset.Subsetter(options)
            s.populate(unicodes=chars)
            s.subset(font)
            font.flavor = None
            part = pathlib.Path(tmp) / f"{i:03d}.ttf"
            font.save(part)
            parts.append(str(part))
        font = Merger().merge(parts)
    for rec in font["name"].names:
        if rec.nameID in (1, 4, 16, 21):
            rec.string = FAMILY
        elif rec.nameID in (2, 17, 22):
            rec.string = "Regular"
        elif rec.nameID == 6:
            rec.string = "QuizManBlock-Regular"
        elif rec.nameID == 3:
            rec.string = "QuizManBlock-Regular;subset-of-Chiron-Hei-HK-5.3.3"
    # one weight under one name: the app never asks for bold, which would be drawn on top of this
    font["OS/2"].usWeightClass = 400
    font["OS/2"].fsSelection = (font["OS/2"].fsSelection & ~0x21) | 0x40
    font["head"].macStyle = 0
    # a CJK character is centred in its line, with no extra space above it
    em = font["head"].unitsPerEm
    up, down = round(em * 0.97), round(em * 0.21)
    font["hhea"].ascent = font["OS/2"].sTypoAscender = font["OS/2"].usWinAscent = up
    font["hhea"].descent = font["OS/2"].sTypoDescender = -down
    font["OS/2"].usWinDescent = down
    font["hhea"].lineGap = font["OS/2"].sTypoLineGap = 0
    OUT.parent.mkdir(parents=True, exist_ok=True)
    font.save(OUT)
    print(f"{OUT.relative_to(REPO)}: {len(have)} of {len(want)} characters, {OUT.stat().st_size // 1024} KiB")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
