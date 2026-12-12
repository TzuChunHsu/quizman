"""Write the item tables of docs/GAME_ART_CATALOG.md from art/manifest.json.

    python3 tools/art/make_catalog.py

Only the part between the two CATALOG markers is replaced, so the hand-written sections stay as they are.
"""

from __future__ import annotations

import json
from pathlib import Path

from prettier_style import align_tables

REPO = Path(__file__).resolve().parents[2]
DOC = REPO / "docs" / "GAME_ART_CATALOG.md"
START, END = "<!-- CATALOG:START -->", "<!-- CATALOG:END -->"

SECTIONS = [
    ("avatar", "Avatars (18)"),
    ("frame", "Avatar frames (12)"),
    ("nameplate", "Nameplates (10)"),
    ("title", "Titles (12)"),
    ("emote_pack", "Emote packs (4 packs, 24 stickers)"),
    ("bundle", "Bundles (2)"),
    ("profile_background", "Profile backgrounds (6)"),
    ("battle_background", "Battle backgrounds (4)"),
    ("vs_banner", "VS banners (6)"),
    ("answer_effect", "Answer effects (6)"),
    ("victory_animation", "Victory animations (4)"),
    ("topic_cover", "Topic covers (15)"),
    ("survival_mode_art", "Category Survival mode art (7)"),
    ("survival_category_cover", "Category Survival category covers (40 + default, drafts)"),
    ("survival_category_icon", "Category Survival category icons (40 + default, drafts)"),
    ("achievement_badge", "Category Survival achievement badges (8, drafts)"),
]


def kb(n):
    return f"{n / 1000:.1f} kB"


def row(it):
    files = it["files"]
    sizes = ", ".join(f'{k} {v["width"]}×{v["height"]}' for k, v in files.items() if not k.startswith("preview") and k != "chip_preview")
    note = it.get("rarity", it.get("status", ""))
    if it["type"] == "title":
        note = "shop" if it.get("sellable") else "achievement only, " + it.get("unlock_condition_draft", "").replace("Draft: ", "draft condition: ")
    if it["type"] == "bundle":
        note += "; contains " + ", ".join(f"`{c}`" for c in it["contents"])
    if it["type"] == "achievement_badge":
        note = "draft: " + it["condition_draft_en"]
    if it["id"] == "frame-geo-neon-corgi":
        note += "; first top-up exclusive, never sold"
    name = f'{it.get("name_zh", "")} / {it.get("name_en", it.get("category_slug", ""))}'
    return f'| `{it["id"]}` | {name} | {note} | {sizes} | {kb(it["total_bytes"])} |'


def main():
    m = json.loads((REPO / "art" / "manifest.json").read_text(encoding="utf-8"))
    t = m["totals"]
    out = [START, "", f'Manifest version `{m["manifest_version"]}`: {t["items"]} items, '
           f'{kb(t["files_bytes"])} of rendered files ({kb(t["bundle_bytes"])} suggested for the app bundle, '
           f'{kb(t["cdn_bytes"])} for the CDN), plus {kb(t["svg_master_bytes"])} of SVG masters.', ""]
    out += ["| Type | Items | Rendered size |", "| --- | --- | --- |"]
    for typ, title in SECTIONS:
        b = t["by_type"][typ]
        out.append(f'| {title} | {b["count"]} | {kb(b["bytes"])} |')
    for typ, title in SECTIONS:
        out += ["", f"### {title}", "", "| ID | Name | Rarity / unlock / status | Files | Size |", "| --- | --- | --- | --- | --- |"]
        out += [row(it) for it in m["items"] if it["type"] == typ]
        if typ == "emote_pack":
            out += ["", "Stickers: " + "; ".join(
                f'{it["name_zh"]}: ' + ", ".join(s["label_zh"] for s in it["stickers"]) for it in m["items"] if it["type"] == typ) + "."]
    out += ["", END]
    doc = DOC.read_text(encoding="utf-8")
    a, b = doc.index(START), doc.index(END) + len(END)
    DOC.write_text(align_tables(doc[:a] + "\n".join(out) + doc[b:]), encoding="utf-8")
    print("updated", DOC.relative_to(REPO))


if __name__ == "__main__":
    main()
