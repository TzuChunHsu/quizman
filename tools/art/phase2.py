#!/usr/bin/env python3
"""Audit the owner-supplied Phase 2 archives and prepare Directus catalog rows offline."""
from __future__ import annotations

import argparse
import collections
import hashlib
import io
import json
import os
import re
import stat
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[2]
TYPES = ("avatar", "frame", "nameplate")
ARCHIVE_TYPES = {"avatars": "avatar", "frames": "frame", "nameplates": "nameplate", "stickers": "sticker"}
RARITIES = {"common", "rare", "epic", "legendary", "limited"}
REQUIRED_FILES = {
    "avatar": {"full": (".full.webp", 1024, 1024), "thumb": (".thumb.webp", 256, 256), "icon": (".icon.webp", 96, 96)},
    "frame": {"full": (".full.webp", 1024, 1024), "thumb": (".thumb.webp", 256, 256), "icon": (".icon.webp", 96, 96)},
    "nameplate": {"full": (".full.png", 1200, 240), "slice_left": (".left.png", 280, 240),
                  "slice_mid": (".mid.png", 8, 240), "slice_right": (".right.png", 160, 240),
                  "preview_long": (".preview_long.webp", 582, 120), "preview_short": (".preview_short.webp", 294, 120)},
}
STARTER = "frame-geo-neon-corgi"


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def manifest_files(manifest: dict, *, strict: bool = False) -> dict[tuple[str, str], dict]:
    items = manifest["items"]
    if collections.Counter(i["type"] for i in items) != {kind: 200 for kind in TYPES}:
        raise ValueError("expected 200 items of each Phase 2 cosmetic type")
    ids = {i["id"] for i in items}
    if len(ids) != len(items):
        raise ValueError("the Phase 2 manifest repeats an item identifier")
    legacy = {i["id"] for i in read(ROOT / "art/manifest.json")["items"] if i["type"] in TYPES}
    if legacy - ids:
        raise ValueError(f"missing existing asset identifiers: {sorted(legacy - ids)}")

    result = {}
    for item in items:
        kind, item_id = item["type"], item["id"]
        if not re.fullmatch(rf"{kind}-[a-z0-9-]{{1,60}}", item_id):
            raise ValueError(f"invalid asset identifier: {item_id}")
        if kind == "frame" and item.get("hole_radius_ratio") != 0.390625:
            raise ValueError(f"frame opening differs: {item_id}")
        if strict and set(item["files"]) != set(REQUIRED_FILES[kind]):
            raise ValueError(f"unexpected derivative keys: {item_id}")
        for key, (suffix, width, height) in REQUIRED_FILES[kind].items():
            file = item["files"][key]
            name = item_id + suffix
            if (file["path"] != f"art/output/{kind}/{name}" or
                (file["width"], file["height"]) != (width, height)):
                raise ValueError(f"unexpected derivative metadata: {file['path']}")
            result[(kind, name)] = file
    return result


def verify_dimensions(data: bytes, extension: str, reference: dict | None) -> None:
    from PIL import Image

    with Image.open(io.BytesIO(data)) as image:
        expected_format = "PNG" if extension == ".png" else "WEBP"
        if image.format != expected_format or getattr(image, "n_frames", 1) != 1:
            raise ValueError("unexpected decoded image format or animation")
        if image.width * image.height > 1024 * 1024:
            raise ValueError("decoded image exceeds the Phase 2 pixel limit")
        if reference and image.size != (reference["width"], reference["height"]):
            raise ValueError(f"unexpected decoded dimensions: {reference['path']}")
        image.verify()
    # Pillow verification alone does not completely decode every format.
    with Image.open(io.BytesIO(data)) as image:
        image.load()


def audit_archives(directory: Path, expected: dict[tuple[str, str], dict], *, regenerate: bool = False) -> dict:
    seen = set()
    statuses = {kind: collections.Counter() for kind in (*TYPES, "sticker")}
    for archive in sorted(directory.glob("*.zip")):
        kind = ARCHIVE_TYPES.get(archive.name.split("_", 1)[0])
        if kind is None:
            raise ValueError(f"unknown archive name: {archive.name}")
        with zipfile.ZipFile(archive) as z:
            for member in z.infolist():
                if member.is_dir():
                    continue
                path = PurePosixPath(member.filename)
                if (path.is_absolute() or ".." in path.parts or "\\" in member.filename or
                    stat.S_ISLNK(member.external_attr >> 16) or member.file_size > 5_000_000):
                    raise ValueError(f"invalid archive entry: {member.filename}")
                if path.suffix not in {".png", ".webp"}:
                    raise ValueError(f"unexpected derivative extension: {path.name}")
                identity = kind, path.name
                if identity in seen:
                    raise ValueError(f"duplicate archive derivative: {identity}")
                seen.add(identity)
                data = z.read(member)  # zipfile checks the archive CRC as the entry is read.
                if not (data.startswith(b"\x89PNG\r\n\x1a\n") if path.suffix == ".png"
                        else data.startswith(b"RIFF") and data[8:12] == b"WEBP"):
                    raise ValueError(f"invalid image signature: {path.name}")
                reference = expected.get(identity)
                if regenerate:
                    if reference is None and kind != "sticker":
                        raise ValueError(f"unlisted archive derivative: {identity}")
                    verify_dimensions(data, path.suffix, reference)
                    if reference is not None and kind in {"frame", "nameplate"}:
                        reference["bytes"] = len(data)
                        reference["sha256"] = hashlib.sha256(data).hexdigest()
                if not reference:
                    statuses[kind]["unlisted"] += 1
                elif len(data) != reference["bytes"]:
                    statuses[kind]["mismatch"] += 1
                elif not re.fullmatch(r"[a-f0-9]{64}", reference.get("sha256", "")):
                    statuses[kind]["missing_reference_sha256"] += 1
                elif hashlib.sha256(data).hexdigest() != reference["sha256"]:
                    statuses[kind]["mismatch"] += 1
                else:
                    statuses[kind]["verified"] += 1
    for kind, _ in expected.keys() - seen:
        statuses[kind]["missing"] += 1
    return {kind: dict(counts) for kind, counts in statuses.items()}


def seed_rows(art: list[dict], pricing: list[dict], ready: bool) -> list[dict]:
    art_types = {item["id"]: item["type"] for item in art}
    if len(pricing) != len(art_types) or {x["id"] for x in pricing} != set(art_types):
        raise ValueError("commercial pricing must cover each asset exactly once")
    out = []
    for sort, row in enumerate(pricing, 1):
        item_id, kind = row["id"], row["type"]
        price = row["price"]
        source_status = "draft" if item_id == STARTER else "published"
        if (kind != art_types[item_id] or row["status"] != source_status or row["rarity"] not in RARITIES
            or row["currency"] not in {"coins", "gems"} or type(price) is not int or not (0 <= price <= 100_000)
            or not (1 <= len(row["name"]) <= 40) or len(row["description"]) > 200):
            raise ValueError(f"invalid commercial row: {item_id}")
        body = dict(id=item_id, type=kind, name=row["name"], description=row["description"],
                    rarity=row["rarity"], asset_id=item_id, sort=sort,
                    status="approved" if ready and source_status == "published" else "draft")
        if source_status == "published":
            if price:
                body.update(price=price, currency=row["currency"])
            else:
                # The approved sheet labels these variants free. The release schema uses defaults instead of
                # accepting zero-value purchase quotes.
                body["is_default"] = True
        out.append(dict(collection="ka_shop_items", source="phase2-owner-catalog", item=body))
    return out


def write_new_manifest(path: Path, manifest: dict) -> None:
    """Publish a complete offline manifest atomically, without overwriting anything."""
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
        staged = Path(file.name)
        try:
            json.dump(manifest, file, ensure_ascii=False, indent=2)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        except BaseException:
            staged.unlink(missing_ok=True)
            raise
    try:
        os.link(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("pricing", type=Path)
    cli.add_argument("archives", type=Path)
    output = cli.add_mutually_exclusive_group()
    output.add_argument("--draft-output", type=Path, help="write draft import rows to a new local file")
    output.add_argument("--approved-output", type=Path, help="write approval-ready rows only when every referenced file verifies")
    output.add_argument("--owner-approved-reference-output", type=Path,
                        help="write a new local manifest from owner-approved frames and nameplates")
    args = cli.parse_args(argv)
    manifest = read(args.manifest)
    expected = manifest_files(manifest, strict=bool(args.owner_approved_reference_output))
    statuses = audit_archives(args.archives, expected, regenerate=bool(args.owner_approved_reference_output))
    verified = sum(statuses[k].get("verified", 0) for k in TYPES)
    eligible = verified == len(expected)
    rows = seed_rows(manifest["items"], read(args.pricing), ready=eligible and bool(args.approved_output))
    print(json.dumps({"items": len(rows), "expected_files": len(expected),
                      "verified_files": verified, "approval_ready": eligible, "files": statuses}, indent=2))
    if args.owner_approved_reference_output:
        if not eligible:
            print("Reference output requires complete derivatives and matching original avatar references.", file=sys.stderr)
            return 1
        write_new_manifest(args.owner_approved_reference_output, manifest)
        return 0
    if args.approved_output and not eligible:
        print("Approval-ready output requires reference hashes for every Phase 2 derivative.", file=sys.stderr)
        return 1
    path = args.draft_output or args.approved_output
    if path:
        with path.open("x", encoding="utf-8") as file:
            json.dump({"items": rows}, file, ensure_ascii=False, indent=2)
            file.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
