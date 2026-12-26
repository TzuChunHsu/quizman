"""Builds the art pack the CMS imports (docs/COSMETIC_ASSETS.md, Many pictures at once).

    python3 tools/cosmetics/art_pack.py <folder> <out.zip> <rights_ref>

The folder holds one PNG per picture, named by asset id: `<asset_id>.png`, or `<asset_id>-still.png` with
`<asset_id>-sprite.png` for an effect. Names come from the shop rows in infra/directus/schema/seed-items.json, or from
an optional names.json (`{asset_id: name}`) in the folder. Light that ends in a straight line at the edge of an effect's
cell is faded out, so the cell never shows as a square. Needs Pillow and numpy.
"""

import io
import json
import pathlib
import sys
import zipfile

import numpy as np
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
CELL = {"answer_effect": 256, "victory_animation": 384}
# the shop's item ids shorten these types
SHOP = {
    "battle-bg-": "battle_background-",
    "profile-bg-": "profile_background-",
    "vs-banner-": "vs_banner-",
    "answer-effect-": "answer_effect-",
    "victory-": "victory_animation-",
}
SPRITE_BYTES = 620_000  # the CMS takes a sheet as it is, and its hard limit is 900 KB


def soften(a: np.ndarray, cell: int) -> None:
    n = int(cell * 0.11)
    d = np.minimum(np.arange(cell), np.arange(cell)[::-1]).clip(0, n) / n
    d = d * d * (3 - 2 * d)
    fade = np.minimum.outer(d, d)
    for y in range(0, a.shape[0], cell):
        for x in range(0, a.shape[1], cell):
            c = a[y : y + cell, x : x + cell, 3]
            if max(c[:2].max(), c[-2:].max(), c[:, :2].max(), c[:, -2:].max()) > 6:
                a[y : y + cell, x : x + cell, 3] = (c * fade).astype(np.uint8)


def webp(im: Image.Image, quality: int, limit: int | None = None) -> bytes:
    while True:
        out = io.BytesIO()
        im.save(out, "WEBP", quality=quality, method=4)
        if limit is None or out.tell() < limit or quality < 60:
            return out.getvalue()
        quality -= 6


def effect(path: pathlib.Path, kind: str, sheet: bool) -> bytes:
    a = np.array(Image.open(path).convert("RGBA"))
    a[..., 3][a[..., 3] < 4] = 0
    soften(a, CELL[kind] if sheet else a.shape[0])
    return webp(Image.fromarray(a), 90, SPRITE_BYTES if sheet else None)


def shop_names() -> dict[str, str]:
    rows = json.loads((ROOT / "infra/directus/schema/seed-items.json").read_text("utf8"))["items"]
    out = {}
    for r in (x["item"] for x in rows if x["collection"] == "ka_shop_items"):
        out[r["asset_id"]] = r["name"]
        for short, full in SHOP.items():
            if r["id"].startswith(short):
                out[full + r["id"][len(short) :]] = r["name"]
    return out


def main(folder: str, out: str, rights: str) -> None:
    src = pathlib.Path(folder)
    names = shop_names()
    if (src / "names.json").exists():
        names |= json.loads((src / "names.json").read_text("utf8"))
    items, files = [], {}
    for p in sorted(src.glob("*.png")):
        if p.stem.endswith("-sprite"):
            continue
        asset = p.stem.removesuffix("-still")
        kind = asset.split("-")[0]
        if asset not in names:
            raise SystemExit(f"{asset} is not a shop item and has no name in names.json")
        item = {"asset_id": asset, "type": kind, "name": names[asset], "source": f"{asset}.webp"}
        if kind in CELL:
            files[item["source"]] = effect(p, kind, False)
            files[f"{asset}.sprite.webp"] = effect(p.with_name(f"{asset}-sprite.png"), kind, True)
            item["extras"] = [{"id": "sprite", "file": f"{asset}.sprite.webp"}]
        else:
            files[item["source"]] = webp(Image.open(p).convert("RGB"), 92)
        items.append(item)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as z:
        z.writestr("manifest.json", json.dumps({"rights_ref": rights, "items": items}, ensure_ascii=False, indent=1))
        for name, data in files.items():
            z.writestr(name, data)
    print(f"{out}: {len(items)} items, {sum(map(len, files.values())) // 1000} KB")


if __name__ == "__main__":
    main(*sys.argv[1:4])
