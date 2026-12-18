"""Operations-ready original art: achievement badges and the new title emblems (operations-ready §1, §2, §5).

    pip install cairosvg pillow   # local tools only, not app dependencies
    pnpm catalog:seed             # keeps infra/directus/schema/seed-items.json current (the source of ids and names)
    python3 tools/art/ops_art.py  # writes art/ops/ (git-ignored) and art/ops/manifest.json

Everything is drawn from code (shapes only, no fonts, no third-party images, no image model), so the licence is
"QuizMan 原創". Output goes to a git-ignored folder: art reaches the game only through the CMS (ka_cosmetic_assets,
`node tools/cosmetics/import.mjs art/ops/manifest.json`), never through git. Rights approval stays with the Owner
(docs/ASSET_RIGHTS.md). Size limits: static files ≤ 3 MB, animated ≤ 10 MB (this script makes static files only).
"""

from __future__ import annotations

import hashlib
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from lib import (AMBER, BUZZER, CHALK, CREAM, CYAN, INK, JADE, MAGENTA, NAVY, PLASTER, REPO, SILVER, SILVER_DEEP,  # noqa: E402
                 SKY, TEAL, VIOLET, poly, rasterize, ring, rng, star, svg)

OUT = REPO / "art" / "ops"
LICENCE = "QuizMan 原創"
STATIC_LIMIT = 3 * 1024 * 1024
RARITY = {
    "common": (SILVER, SILVER_DEEP),
    "rare": (SKY, NAVY),
    "epic": (VIOLET, CHALK),
    "legendary": (AMBER, BUZZER),
    "limited": (MAGENTA, CHALK),
}


# Category glyphs, drawn in a 512 box around (256, 256).
def g_spark(c):
    return f'<polygon points="{star(256, 256, 110, 44, 4)}" fill="{c}"/>'


def g_book(c):
    return (f'<path d="M136,180 Q196,150 256,180 Q316,150 376,180 L376,350 Q316,320 256,350 Q196,320 136,350 Z" fill="{c}"/>'
            f'<path d="M256,180 L256,350" stroke="{INK}" stroke-width="8"/>')


def g_ladder(c):
    return "".join(f'<rect x="{176 + i * 44}" y="{340 - i * 44}" width="40" height="{40 + i * 44}" rx="6" fill="{c}"/>' for i in range(4))


def g_target(c):
    return ring(256, 256, 120, 90, c) + ring(256, 256, 62, 34, c) + f'<circle cx="256" cy="256" r="18" fill="{c}"/>'


def g_sword(c):
    return (f'<path d="M256,120 L284,300 L228,300 Z" fill="{c}"/><rect x="196" y="300" width="120" height="22" rx="8" fill="{c}"/>'
            f'<rect x="244" y="322" width="24" height="60" rx="6" fill="{c}"/>')


def g_people(c):
    return "".join(f'<circle cx="{x}" cy="210" r="34" fill="{c}"/><path d="M{x - 52},350 Q{x - 52},270 {x},270 Q{x + 52},270 {x + 52},350 Z" fill="{c}"/>'
                   for x in (196, 316))


def g_sprout(c):
    return (f'<path d="M256,370 L256,230" stroke="{c}" stroke-width="20" stroke-linecap="round"/>'
            f'<path d="M256,250 Q180,250 170,170 Q246,170 256,250 Z" fill="{c}"/><path d="M256,230 Q332,230 342,150 Q266,150 256,230 Z" fill="{c}"/>')


def g_chest(c):
    return (f'<rect x="150" y="220" width="212" height="140" rx="14" fill="{c}"/><path d="M150,220 Q150,150 256,150 Q362,150 362,220 Z" fill="{c}"/>'
            f'<rect x="236" y="236" width="40" height="44" rx="8" fill="{INK}"/>')


GLYPH = {
    "NEWCOMER": g_spark,
    "KNOWLEDGE": g_book,
    "CLASSIC": g_ladder,
    "TOPIC": g_target,
    "RANKED": g_sword,
    "SOCIAL": g_people,
    "GROWTH": g_sprout,
    "COLLECTION": g_chest,
}


def badge(category: str, rarity: str, seed: str) -> str:
    fill, rim = RARITY[rarity]
    r = rng(seed)
    sides = {"common": 6, "rare": 8, "epic": 10, "legendary": 12}.get(rarity, 8)
    tilt = r.choice([0, 15, 30])
    stars = {"common": 0, "rare": 1, "epic": 2, "legendary": 3}.get(rarity, 0)
    body = (f'<polygon points="{poly(256, 256, 236, sides, tilt)}" fill="{rim}"/>'
            f'<polygon points="{poly(256, 256, 206, sides, tilt)}" fill="{fill}"/>'
            f'<circle cx="256" cy="256" r="160" fill="{PLASTER}" opacity="0.18"/>'
            + GLYPH[category](CREAM if rarity != "common" else INK))
    for i in range(stars):
        x = 256 + (i - (stars - 1) / 2) * 70
        body += f'<polygon points="{star(x, 452, 26, 11)}" fill="{CHALK}" stroke="{INK}" stroke-width="4"/>'
    return svg(512, 512, body)


def emblem(channel: str, rarity: str, seed: str) -> str:
    fill, rim = RARITY[rarity]
    r = rng(seed)
    glyph = {
        "SHOP": lambda: f'<path d="M34,52 L94,52 L86,98 L42,98 Z" fill="{CREAM}"/><path d="M48,52 Q48,30 64,30 Q80,30 80,52" fill="none" stroke="{CREAM}" stroke-width="6"/>',
        "ACHIEVEMENT": lambda: f'<polygon points="{star(64, 66, 34, 15)}" fill="{CHALK}" stroke="{INK}" stroke-width="3"/>',
        "MISSION": lambda: f'<rect x="36" y="30" width="56" height="70" rx="8" fill="{CREAM}"/><path d="M48,64 L60,76 L82,50" fill="none" stroke="{JADE}" stroke-width="8" stroke-linecap="round"/>',
        "EVENT": lambda: "".join(f'<circle cx="{40 + i * 24}" cy="{50 + (i % 2) * 22}" r="10" fill="{c}"/>' for i, c in enumerate([CHALK, CYAN, MAGENTA]))
        + f'<path d="M32,100 L96,100" stroke="{CREAM}" stroke-width="6"/>',
        "REDEEM": lambda: f'<rect x="26" y="44" width="76" height="44" rx="8" fill="{CREAM}"/><path d="M50,44 L50,88" stroke="{TEAL}" stroke-width="5" stroke-dasharray="6 5"/>',
        "MAIL": lambda: f'<rect x="26" y="40" width="76" height="52" rx="6" fill="{CREAM}"/><path d="M26,42 L64,70 L102,42" fill="none" stroke="{BUZZER}" stroke-width="6"/>',
        "REFERRAL": lambda: f'<circle cx="48" cy="56" r="16" fill="{CREAM}"/><circle cx="82" cy="56" r="16" fill="{CREAM}"/><path d="M24,100 Q48,74 64,96 Q80,74 104,100 Z" fill="{CREAM}"/>',
        "STARTER_PACK": lambda: f'<rect x="30" y="50" width="68" height="50" rx="6" fill="{CREAM}"/><rect x="58" y="50" width="12" height="50" fill="{BUZZER}"/><path d="M64,50 Q40,24 44,48 M64,50 Q88,24 84,48" fill="none" stroke="{BUZZER}" stroke-width="6"/>',
    }[channel]
    rot = r.choice([-8, 0, 8])
    return svg(128, 128, f'<circle cx="64" cy="64" r="60" fill="{rim}"/><circle cx="64" cy="64" r="52" fill="{fill}"/>'
                         f'<g transform="rotate({rot} 64 64)">{glyph()}</g>')


def save(rel: str, svg_str: str, w: int, h: int) -> dict:
    im = rasterize(svg_str, w, h)
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    data = buf.getvalue()
    if len(data) > STATIC_LIMIT:
        raise SystemExit(f"{rel}: {len(data)} bytes is over the 3 MB static limit")
    p = OUT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return {"path": str(p.relative_to(REPO)), "width": w, "height": h, "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(), "delivery": "cdn" if w > 128 else "bundle"}


def master(rel: str, svg_str: str) -> dict:
    p = OUT / "source" / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    data = svg_str.encode("utf-8")
    p.write_bytes(data)
    return {"path": str(p.relative_to(REPO)), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}


def main() -> None:
    seed = json.loads((REPO / "infra/directus/schema/seed-items.json").read_text(encoding="utf-8"))
    rows = [x["item"] for x in seed["items"]]
    old_titles = {"title-quiz-you", "title-studied-today", "title-almost-there", "title-i-know-this"}
    items = []
    for a in (x["item"] for x in seed["items"] if x["collection"] == "ka_achievements"):
        doc = badge(a["category"], a["rarity"], a["id"])
        items.append({"id": a["icon_asset_id"], "type": "achievement_badge", "name_zh": a["title"], "rarity": a["rarity"],
                      "licence": LICENCE, "status": "draft", "master": master(f'badge/{a["icon_asset_id"]}.svg', doc),
                      "files": {"full": save(f'badge/{a["icon_asset_id"]}.full.png', doc, 512, 512),
                                "thumb": save(f'badge/{a["icon_asset_id"]}.thumb.png', doc, 128, 128)}})
    for t in (r for r in rows if r.get("type") == "title" and r["id"] not in old_titles):
        channel = (t.get("acquisition") or ["SHOP"])[0]
        doc = emblem(channel, t["rarity"], t["id"])
        items.append({"id": t["id"], "type": "title", "name_zh": t["name"], "rarity": t["rarity"], "licence": LICENCE,
                      "sellable": not t.get("unlock_only"), "status": "draft",
                      "master": master(f'title/{t["id"]}.svg', doc),
                      "files": {"icon": save(f'title/{t["id"]}.icon.png', doc, 128, 128),
                                "icon_small": save(f'title/{t["id"]}.icon_small.png', doc, 48, 48)}})
    manifest = {"manifest_version": "ops-2026.12.18-1", "generator": "tools/art/ops_art.py", "licence": LICENCE,
                "status": "draft art for Owner rights review", "items": items}
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    total = sum(f["bytes"] for it in items for f in it["files"].values())
    print(f"items {len(items)}  files {total / 1e6:.2f} MB  -> {OUT.relative_to(REPO)}")


if __name__ == "__main__":
    main()
