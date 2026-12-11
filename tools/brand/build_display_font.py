"""Build the app's display font "QuizMan Round" from jf open huninn 2.1 (SIL OFL 1.1).

The OFL lets us subset (modify) the font only under a new name, because "open huninn" and "huninn" are Reserved
Font Names. This script keeps the glyphs the app's own strings use (plus ASCII, digits and CJK punctuation), renames
the family and writes apps/mobile/assets/fonts/QuizManRound.ttf. Text the server sends (topic names, nicknames)
falls back glyph by glyph to the system CJK font on iOS and Android, which is why only display text uses this face.

  python3 tools/brand/build_display_font.py <path-to-jf-openhuninn-2.1.ttf>

Source: https://github.com/justfont/open-huninn-font at f240f9071a78298f379bc087cae2010df11cf477, font/jf-openhuninn-2.1.ttf
"""
import pathlib
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

REPO = pathlib.Path(__file__).resolve().parents[2]
OUT = REPO / "apps/mobile/assets/fonts/QuizManRound.ttf"
FAMILY = "QuizMan Round"

def app_text() -> str:
    chars = set()
    for folder in ("apps/mobile/app", "apps/mobile/src"):
        for f in (REPO / folder).rglob("*.ts*"):
            chars.update(f.read_text(encoding="utf-8"))
    return "".join(c for c in chars if ord(c) > 0x2E7F)

BASE = "".join(chr(c) for c in range(0x20, 0x7F)) + "，。、！？：；「」『』（）《》〈〉…—～・＋－×÷％＃／０１２３４５６７８９◯✕★☆♥"

def main(src: str) -> None:
    text = BASE + app_text()
    options = subset.Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.drop_tables += ["DSIG"]
    font = TTFont(src)
    s = subset.Subsetter(options)
    s.populate(text=text)
    s.subset(font)
    name = font["name"]
    for rec in list(name.names):
        if rec.nameID in (1, 4, 16, 21):
            rec.string = FAMILY
        elif rec.nameID == 6:
            rec.string = "QuizManRound-Regular"
        elif rec.nameID == 3:
            rec.string = "QuizManRound-Regular;subset-of-jf-openhuninn-2.1"
        elif rec.nameID in (5,):
            rec.string = re.sub(r"\s+", " ", str(rec)) + "; QuizMan subset"
    OUT.parent.mkdir(parents=True, exist_ok=True)
    font.save(OUT)
    print(f"{OUT.relative_to(REPO)}: {len(text)} chars requested, {OUT.stat().st_size // 1024} KiB")

if __name__ == "__main__":
    main(sys.argv[1])
