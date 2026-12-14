#!/usr/bin/env python3
"""Draft shop rows for the launch cosmetics (spec section 9).

Reads art/manifest.json and writes one draft `ka_shop_items` seed row per cosmetic into
infra/directus/schema/seed-items.json. The CMS creates each row once when it is missing and never changes it again,
so editors own the rows after that.

Commercial settings are left out on purpose: no currency, no price, no sale window, no default item. A release cannot
approve a row until the Owner sets its price (validateRelease refuses an approved, non-default item without one), so
nothing reaches players by accident.

Left out of the seed:
- achievement titles (`sellable: false`): they are unlocked, never sold, and need an unlock path first (KI-SHOP-01);
- rows that already exist in the seed file (for example `frame-geo-neon-corgi`, the first top-up exclusive), which
  keep their hand-written values.

Usage: python3 tools/art/shop_seed.py [--check]
       python3 tools/art/shop_seed.py --phase2 MANIFEST PRICING ARCHIVES [--draft-output FILE]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "art" / "manifest.json"
SEEDS = ROOT / "infra" / "directus" / "schema" / "seed-items.json"

# content.release_shop_items.item_type, in the order the shop shows its tabs
SHOP_TYPES = [
    "avatar",
    "frame",
    "nameplate",
    "title",
    "emote_pack",
    "bundle",
    "profile_background",
    "battle_background",
    "vs_banner",
    "answer_effect",
    "victory_animation",
]
RARITIES = {"common", "rare", "epic", "legendary", "limited"}
GENERATED_NOTE = "art-manifest"  # marks rows this script owns, so a rerun replaces them and nothing else


def rows(manifest: dict, keep: set[str]) -> list[dict]:
    out = []
    counters = {t: 0 for t in SHOP_TYPES}
    ids = {i["id"] for i in manifest["items"]}
    for item in manifest["items"]:
        t = item["type"]
        if t not in SHOP_TYPES:
            continue
        if item.get("sellable") is False or item.get("unlock") == "achievement":
            continue
        counters[t] += 1
        if item["id"] in keep:
            continue
        name = item["name_zh"]
        desc = item.get("desc_zh", "")
        if not (1 <= len(name) <= 40) or len(desc) > 200:
            raise SystemExit(f"{item['id']}: name or description too long for ShopItemZ")
        if item["rarity"] not in RARITIES:
            raise SystemExit(f"{item['id']}: unknown rarity {item['rarity']}")
        body = {
            "id": item["id"],
            "type": t,
            "name": name,
            "description": desc,
            "rarity": item["rarity"],
            "asset_id": item["id"],
            "sort": (SHOP_TYPES.index(t) + 1) * 100 + counters[t],
            "status": "draft",
        }
        if t == "bundle":
            missing = [c for c in item["contents"] if c not in ids]
            if missing:
                raise SystemExit(f"{item['id']}: bundle contents not in the manifest: {missing}")
            body["bundle_items"] = item["contents"]
        out.append({"collection": "ka_shop_items", "source": GENERATED_NOTE, "item": body})
    return out


def build() -> str:
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
    seeds = json.loads(SEEDS.read_text(encoding="utf-8"))
    hand = [s for s in seeds["items"] if s.get("source") != GENERATED_NOTE]
    keep = {s["item"]["id"] for s in hand if s["collection"] == "ka_shop_items"}
    seeds["items"] = hand + rows(manifest, keep)
    return json.dumps(seeds, ensure_ascii=False, indent=2) + "\n"


def main() -> None:
    if sys.argv[1:2] == ["--phase2"]:
        from phase2 import main as phase2_main
        raise SystemExit(phase2_main(sys.argv[2:]))
    text = build()
    if "--check" in sys.argv:
        current = SEEDS.read_text(encoding="utf-8")
        if json.loads(current) != json.loads(text):
            raise SystemExit("seed-items.json is out of date: run python3 tools/art/shop_seed.py")
        print("shop seed rows are current")
        return
    SEEDS.write_text(text, encoding="utf-8")
    n = sum(1 for s in json.loads(text)["items"] if s.get("source") == GENERATED_NOTE)
    print(f"wrote {n} draft shop rows")


if __name__ == "__main__":
    main()
