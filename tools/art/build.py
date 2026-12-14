"""Regenerate every launch art asset and write art/manifest.json.

    pip install cairosvg pillow   # local tools only, not app dependencies
    # install the jf open 粉圓 2.1 font (family "jf-openhuninn-2.1", SIL OFL 1.1) so baked labels render
    python3 tools/art/build.py

The script deletes and rebuilds art/source and art/output, so the manifest always matches the files on disk.
Output is deterministic for a given font and library version (seeded randomness only).
"""

from __future__ import annotations

import hashlib
import json
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import avatars  # noqa: E402
import covers  # noqa: E402
import emotes  # noqa: E402
import frames  # noqa: E402
import motion  # noqa: E402
import nameplates  # noqa: E402
import scenes  # noqa: E402
import survival  # noqa: E402
import titles  # noqa: E402
from lib import ART, DIST, REPO, SRC, Writer  # noqa: E402
from prettier_style import dump_json  # noqa: E402

MANIFEST_VERSION = "2026.12.12-1"
ASSET_VERSION = "1.0.0"

# What the app should ship inside the binary (small, needed offline or on first paint) versus fetch from the CDN.
BUNDLE_VARIANTS = {"icon", "small", "thumb", "static", "left", "mid", "right"}

FALLBACK = {
    "avatar": "avatar-corgi-classic",
    "frame": None,
    "nameplate": "nameplate-classic-editorial",
    "title": None,
    "emote_pack": None,
    "profile_background": "profile-bg-editorial-morning",
    "battle_background": "battle-bg-midnight-stage",
    "vs_banner": "vs-banner-classic-duel",
    "answer_effect": "answer-effect-ring-bloom",
    "victory_animation": "victory-spotlight-champion",
    "bundle": None,
    "topic_cover": "existing app fallback cover",
    "survival_category_cover": "cs-cover-default",
    "survival_category_icon": "cs-icon-default",
    "survival_mode_art": None,
    "achievement_badge": None,
}


def all_files(entry):
    files = dict(entry.get("files", {}))
    for s in entry.get("stickers", []):
        for k, v in s["files"].items():
            files[f'{s["id"]}:{k}'] = v
    return files


def protect_supplied_cosmetics() -> None:
    manifest_path = ART / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8")) if manifest_path.exists() else {}
    if manifest.get("build_protected"):
        raise SystemExit("This manifest protects supplied artwork from regeneration.")
    known = {
        f["path"]: f["sha256"]
        for item in manifest.get("items", [])
        for f in all_files(item).values()
        if f.get("sha256")
    }
    # The launch renderer clears its output directory. Refuse to delete or overwrite external cosmetics
    # staged there by an editor, including replacements that reuse a legacy filename.
    for kind in ("avatar", "frame", "nameplate", "sticker"):
        for path in (DIST / kind).glob("**/*"):
            if not path.is_file():
                continue
            rel = path.relative_to(REPO).as_posix()
            if known.get(rel) != hashlib.sha256(path.read_bytes()).hexdigest():
                raise SystemExit(f"Supplied cosmetic must be preserved: {rel}. Run Phase 2 intake from a separate folder.")


def main() -> None:
    protect_supplied_cosmetics()
    for d in (SRC, DIST):
        if d.exists():
            shutil.rmtree(d)
    w = Writer()
    items = []
    for mod in (avatars, frames, nameplates, titles, emotes, scenes, motion, covers, survival):
        items += mod.build(w)

    total = bundle_total = cdn_total = master_total = 0
    by_type: dict[str, dict] = {}
    for it in items:
        it["version"] = ASSET_VERSION
        it.setdefault("fallback", FALLBACK.get(it["type"]))
        files = all_files(it)
        size = 0
        for key, f in files.items():
            variant = key.split(":")[-1]
            if variant.startswith("preview") or variant == "chip_preview":
                f["delivery"] = "docs_only"
            else:
                f["delivery"] = "bundle" if variant in BUNDLE_VARIANTS else "cdn"
            size += f["bytes"]
            if f["delivery"] == "bundle":
                bundle_total += f["bytes"]
            elif f["delivery"] == "cdn":
                cdn_total += f["bytes"]
        masters = [it["master"]] if it.get("master") else []
        masters += [s["master"] for s in it.get("stickers", []) if s.get("master")]
        master_total += sum(m["bytes"] for m in masters)
        it["total_bytes"] = size
        total += size
        t = by_type.setdefault(it["type"], {"count": 0, "bytes": 0})
        t["count"] += 1
        t["bytes"] += size

    manifest = {
        "manifest_version": MANIFEST_VERSION,
        "generator": "tools/art/build.py",
        "status": "draft art for Owner review; commercial settings (price, rarity, availability) are not set here",
        "cache": {
            "recommendation": "Upload CDN files under their sha256 (<sha256>.<ext>, the ka_media pattern) and serve with "
                              "Cache-Control: public, max-age=31536000, immutable. A new version gets a new hash.",
        },
        "delivery": {
            "bundle": "Ship inside the app binary: thumbs, icons, static fallbacks and nameplate slices.",
            "cdn": "Fetch on demand and cache: full-size art, sprite sheets, covers and backgrounds.",
            "docs_only": "Review previews, not for the app.",
        },
        "totals": {
            "items": len(items),
            "files_bytes": total,
            "bundle_bytes": bundle_total,
            "cdn_bytes": cdn_total,
            "svg_master_bytes": master_total,
            "by_type": by_type,
        },
        "items": items,
    }
    (ART / "manifest.json").write_text(dump_json(manifest), encoding="utf-8")
    print(f"items {len(items)}  files {total / 1e6:.2f} MB  bundle {bundle_total / 1e6:.2f} MB  "
          f"cdn {cdn_total / 1e6:.2f} MB  svg masters {master_total / 1e6:.2f} MB")
    for k, v in sorted(by_type.items()):
        print(f"  {k:26s} {v['count']:3d}  {v['bytes'] / 1e3:9.1f} kB")
    print("manifest:", (ART / "manifest.json").relative_to(REPO))


if __name__ == "__main__":
    main()
