#!/usr/bin/env python3
"""Write a CycloneDX 1.5 SBOM for QuizMan from the two lockfiles.

Sources: pnpm-lock.yaml (workspace: services, packages, tools, invite web) and
apps/mobile/package-lock.json (Expo app). Standard library only, so it needs no new dependency.

Usage:
  python3 tools/sbom/sbom.py                   # writes sbom/quizman.cdx.json
  python3 tools/sbom/sbom.py --out path.json
  python3 tools/sbom/sbom.py --summary         # also prints counts (CI step summary)
"""
from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PNPM_KEY = re.compile(r"^  '?(?P<key>(?:@[^/'\s]+/)?[^@'\s][^@'\s]*@[^'\s:]+)'?:\s*$")
INTEGRITY = re.compile(r"integrity:\s*(sha\d+)-([A-Za-z0-9+/=]+)")


def purl(name: str, version: str) -> str:
    if name.startswith("@"):
        scope, pkg = name[1:].split("/", 1)
        return f"pkg:npm/%40{scope}/{pkg}@{version}"
    return f"pkg:npm/{name}@{version}"


def hashes(integrity: str | None) -> list[dict]:
    if not integrity:
        return []
    m = INTEGRITY.search(f"integrity: {integrity}")
    if not m:
        return []
    alg = {"sha512": "SHA-512", "sha384": "SHA-384", "sha256": "SHA-256", "sha1": "SHA-1"}.get(m.group(1))
    if not alg:
        return []
    return [{"alg": alg, "content": base64.b64decode(m.group(2)).hex()}]


def split_key(key: str) -> tuple[str, str]:
    # "@scope/name@1.2.3(peer@x)" -> ("@scope/name", "1.2.3")
    key = key.split("(", 1)[0]
    at = key.rindex("@")
    return key[:at], key[at + 1 :]


def pnpm_components() -> list[dict]:
    lines = (ROOT / "pnpm-lock.yaml").read_text(encoding="utf-8").splitlines()
    try:
        start = lines.index("packages:")
    except ValueError:
        sys.exit("pnpm-lock.yaml has no packages section")
    out: dict[str, dict] = {}
    current: dict | None = None
    for line in lines[start + 1 :]:
        if line and not line.startswith(" "):
            break  # next top-level section (snapshots)
        m = PNPM_KEY.match(line)
        if m:
            name, version = split_key(m.group("key"))
            current = {"name": name, "version": version, "integrity": None}
            out[f"{name}@{version}"] = current
            continue
        if current is not None and "integrity:" in line:
            im = re.search(r"integrity:\s*([^,}\s]+)", line)
            current["integrity"] = im.group(1) if im else None
    return [component(v["name"], v["version"], v["integrity"], "workspace") for v in out.values()]


def npm_components() -> list[dict]:
    lock = json.loads((ROOT / "apps/mobile/package-lock.json").read_text(encoding="utf-8"))
    out: dict[str, dict] = {}
    for path, meta in lock.get("packages", {}).items():
        if not path or meta.get("link") or "version" not in meta:
            continue
        name = meta.get("name") or path.rsplit("node_modules/", 1)[-1]
        key = f"{name}@{meta['version']}"
        if key in out:
            continue
        c = component(name, meta["version"], meta.get("integrity"), "mobile")
        if meta.get("license"):
            c["licenses"] = [{"expression": meta["license"]}]
        if meta.get("dev"):
            c["scope"] = "optional"
        out[key] = c
    return list(out.values())


def component(name: str, version: str, integrity: str | None, source: str) -> dict:
    c = {
        "type": "library",
        "bom-ref": f"{source}:{purl(name, version)}",
        "name": name,
        "version": version,
        "purl": purl(name, version),
        "properties": [{"name": "quizman:lockfile", "value": source}],
    }
    h = hashes(integrity)
    if h:
        c["hashes"] = h
    return c


def git_sha() -> str:
    try:
        return subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "sbom" / "quizman.cdx.json"))
    ap.add_argument("--summary", action="store_true")
    args = ap.parse_args()

    workspace = pnpm_components()
    mobile = npm_components()
    if not workspace or not mobile:
        sys.exit(f"empty SBOM part: workspace={len(workspace)} mobile={len(mobile)}")
    sha = git_sha()
    bom = {
        "bomFormat": "CycloneDX",
        "specVersion": "1.5",
        "serialNumber": f"urn:uuid:{uuid.uuid5(uuid.NAMESPACE_URL, 'quizman:' + sha)}",
        "version": 1,
        "metadata": {
            "component": {"type": "application", "name": "quizman", "version": sha},
            "tools": {"components": [{"type": "application", "name": "tools/sbom/sbom.py"}]},
        },
        "components": sorted(workspace + mobile, key=lambda c: c["bom-ref"]),
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(bom, indent=1) + "\n", encoding="utf-8")
    without_hash = sum(1 for c in bom["components"] if "hashes" not in c)
    print(f"SBOM {out}: {len(workspace)} workspace + {len(mobile)} mobile components, {without_hash} without a hash")
    if args.summary:
        print(f"| Lockfile | Components |\n| --- | --- |\n| pnpm-lock.yaml | {len(workspace)} |\n| apps/mobile/package-lock.json | {len(mobile)} |")


if __name__ == "__main__":
    main()
