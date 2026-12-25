"""Bake the arena UI surfaces (docs/DESIGN_SYSTEM.md) from the Owner's delivered art into apps/mobile/assets/block.

A phone draws each of these as one texture: the graded stage behind every page, the slanted band of the home page, the
three mode posters, the red and blue clash behind a match and the shop's item plates. Nothing is painted here; the
script grades, crops and frames pictures that are already in the app.

  python3 tools/art/block_ui.py          (needs playwright with Chrome, and Pillow)
"""
import pathlib
import tempfile

from PIL import Image
from playwright.sync_api import sync_playwright

REPO = pathlib.Path(__file__).resolve().parents[2]
ROOT = REPO / "apps/mobile/assets"
OUT = ROOT / "block"
A = ROOT.as_uri() + "/"
ART = (REPO / "art").as_uri() + "/"
GOLD = "linear-gradient(#fff3bd,#ffd454 18%,#f7b02a 60%,#d98a10)"
LIP = "#7f4905"
RARITY = {
    "common": ("#4f8bff", "#2659d8"),
    "rare": ("#25bfb0", "#0b7a70"),
    "epic": ("#ad63ff", "#7635cf"),
    "legendary": ("#ff8f45", "#c2410c"),
}


def cut(px: int) -> str:
    return f"polygon({px}px 0,100% 0,100% calc(100% - {px}px),calc(100% - {px}px) 100%,0 100%,0 {px}px)"


def stage(src: str, wash: str, filt: str) -> str:
    return (
        f'<img src="{src}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:{filt}">'
        f'<div style="position:absolute;inset:0;background:{wash}"></div>'
    )


def clash(seam: str) -> str:
    # 507 x 640 pt for a 390 pt screen. The line crosses the exact middle and leans 0.182 pt per pt: the app lays the
    # picture by that point (apps/mobile/src/lib/seam.logic.ts), so change both together.
    return f"""<div style="position:absolute;inset:0;background:linear-gradient(#3f97ff 32%,#1c55d6 66%)"></div>
<div style="position:absolute;inset:0;background:linear-gradient(#ff655f 32%,#d8243c 66%);clip-path:polygon(0 0,61.49% 0,38.51% 100%,0 100%)"></div>
<img src="{A}topics/arena.webp" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;mix-blend-mode:soft-light;filter:brightness(1.6)">
<div style="position:absolute;inset:0;background:{seam};clip-path:polygon(60.72% 0,62.26% 0,39.28% 100%,37.74% 100%)"></div>"""


def clash_rise(seam: str) -> str:
    # the VS page: the rival's blue above, my red below. The line passes the middle at 48.1% of the height and rises
    # 9 degrees to the right (apps/mobile/src/lib/versus-page.logic.ts); a VS banner lies on it
    return f"""<div style="position:absolute;inset:0;background:linear-gradient(#ff655f 45%,#c81c36)"></div>
<div style="position:absolute;inset:0;background:linear-gradient(#3f97ff,#1c55d6 58%);clip-path:polygon(0 0,100% 0,100% 44.44%,0 51.76%)"></div>
<img src="{A}topics/arena.webp" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;mix-blend-mode:soft-light;filter:brightness(1.6)">
<div style="position:absolute;inset:0;background:{seam};clip-path:polygon(0 51.3%,100% 43.98%,100% 44.9%,0 52.22%)"></div>"""


def solo() -> str:
    return f"""<div style="position:absolute;inset:0;background:linear-gradient(#3f97ff,#1c55d6)"></div>
<img src="{A}topics/arena.webp" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 30%;mix-blend-mode:soft-light;filter:brightness(1.6)">"""


def band() -> str:
    # 390 x 290 pt: the band leans 4 degrees with gold on both edges. The two colours and the white seam are the ones of a
    # match (docs/DESIGN_SYSTEM.md, Battle); the dots and streaks are plain shapes that keep the red from being empty.
    import random

    r = random.Random(4)
    streaks = "".join(
        f'<i style="position:absolute;left:{r.uniform(-12, 88):.0f}%;top:{r.uniform(4, 94):.0f}%;width:{r.uniform(50, 170):.0f}px;'
        f'height:{r.choice([2, 3, 5])}px;background:linear-gradient(90deg,transparent,rgba(255,255,255,.26));transform:rotate(-10deg)"></i>'
        for _ in range(20)
    )
    red = "polygon(0 0,51% 0,40% 100%,0 100%)"
    seam = "polygon(51% 0,53% 0,42% 100%,40% 100%)"
    return f"""<div style="position:absolute;left:-24px;right:-24px;top:20px;height:244px;transform:skewY(-4deg);background:{GOLD};box-shadow:0 5px 0 {LIP}">
<div style="position:absolute;left:0;right:0;top:5px;bottom:5px;overflow:hidden">
<div style="position:absolute;inset:-30px 0;transform:skewY(4deg)"><img src="{A}topics/arena.webp" style="width:100%;height:100%;object-fit:cover;filter:brightness(1.75) saturate(1.5)"></div>
<div style="position:absolute;inset:0;background:linear-gradient(rgba(63,151,255,.55),rgba(28,85,214,.6))"></div>
<div style="position:absolute;inset:0;background:repeating-conic-gradient(from 4deg at 71% 60%,rgba(255,255,255,.17) 0 12deg,transparent 12deg 24deg);-webkit-mask:radial-gradient(circle at 71% 60%,#000 10%,transparent 74%)"></div>
<div style="position:absolute;inset:0;background:linear-gradient(#ff4a55,#cf1d38);clip-path:{red}">
<div style="position:absolute;inset:0;background:radial-gradient(rgba(120,0,24,.34) 32%,transparent 34%) 0 0/11px 11px;-webkit-mask:linear-gradient(200deg,transparent 30%,#000 95%)"></div></div>
{streaks}
<div style="position:absolute;inset:0;background:#fff;clip-path:{seam}"></div>
</div></div>"""


def poster(src: pathlib.Path, colour: str, pos: str) -> str:
    # 134 x 185 pt, the card itself 104 x 176 and leaning 9 degrees
    return f"""<div style="position:absolute;left:15px;top:0;width:104px;height:176px;transform:skewX(-9deg);border-radius:11px;background:{GOLD};padding:4px;box-shadow:0 7px 0 {LIP}">
<div style="height:100%;border-radius:8px;overflow:hidden;position:relative;background:{colour}">
<div style="position:absolute;left:-32px;right:-32px;top:0;height:119px;transform:skewX(9deg)"><img src="{src.as_uri()}" style="width:100%;height:100%;object-fit:cover;object-position:{pos};filter:brightness(1.18) saturate(1.2)"></div>
</div></div>"""


def plate(rarity: str) -> str:
    # 174 x 168 pt with its 7 pt lip
    a, b = RARITY[rarity]
    c = cut(20)
    return f"""<div style="position:absolute;left:0;right:0;top:7px;height:161px;background:{LIP};clip-path:{c}"></div>
<div style="position:absolute;left:0;right:0;top:0;height:161px;background:{GOLD};clip-path:{c}"></div>
<div style="position:absolute;left:4px;right:4px;top:4px;height:153px;background:linear-gradient(152deg,{a} 0 55%,{b} 55.4%);clip-path:{c}"></div>"""


GRADE = "brightness(1.3) saturate(1.5)"
# the page header above the picture has this colour, so the two meet without a line
TOP = "linear-gradient(#142a82,rgba(20,42,130,0) 9%)"
ITEMS = {
    # name: (width pt, height pt, scale, html, quality)
    "arena": (360, 640, 3, stage(ART + "stage/arena-main.webp", TOP + ",linear-gradient(rgba(20,48,150,.4),rgba(15,36,120,.72))", GRADE), 82),
    "arena-battle": (
        360,
        640,
        3,
        stage(
            ART + "stage/stage-default.webp",
            "radial-gradient(ellipse at 50% 52%,rgba(8,22,82,.8),rgba(12,32,112,.45) 70%),linear-gradient(rgba(20,48,150,.35),rgba(15,36,120,.6))",
            GRADE,
        ),
        82,
    ),
    "clash": (507, 640, 2, clash("#fff"), 84),
    "solo": (390, 180, 3, solo(), 84),
    "clash-rise": (390, 844, 2, clash_rise("#fff"), 80),
    "home-band": (390, 290, 3, band(), 86),
    "mode-topics": (134, 185, 3, poster(REPO / "art/block/mode-topic.webp", "#0b7a62", "50% 20%"), 88),
    "mode-ranked": (134, 185, 3, poster(ROOT / "p0/mode-duel.webp", "#b81f35", "50% 20%"), 88),
    "mode-room": (134, 185, 3, poster(REPO / "art/block/mode-friends.webp", "#c25a0c", "50% 20%"), 88),
    **{f"item-{r}": (174, 168, 3, plate(r), 90) for r in RARITY},
}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(channel="chrome", args=["--no-sandbox", "--allow-file-access-from-files"])
        for name, (w, h, scale, html, quality) in ITEMS.items():
            page = browser.new_page(viewport={"width": w, "height": h}, device_scale_factor=scale)
            doc = pathlib.Path(tmp) / f"{name}.html"
            doc.write_text(f'<style>*{{box-sizing:border-box}}</style><body style="margin:0;background:transparent;overflow:hidden">{html}</body>', encoding="utf-8")
            page.goto(doc.as_uri())
            page.wait_for_load_state("networkidle")
            shot = pathlib.Path(tmp) / f"{name}.png"
            page.screenshot(path=shot, omit_background=True)
            Image.open(shot).save(OUT / f"{name}.webp", quality=quality, method=6)
            page.close()
            print(name, (OUT / f"{name}.webp").stat().st_size // 1024, "KiB")
        browser.close()


if __name__ == "__main__":
    main()
