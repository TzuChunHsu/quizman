"""Shared helpers for QuizMan original launch art.

Everything here is drawn from code: hand-written SVG shapes, rendered locally with CairoSVG and saved with Pillow.
No third-party images, no image-generation model, no remote SVG. See docs/GAME_ART_CATALOG.md.
"""

from __future__ import annotations

import hashlib
import io
import math
import random
from pathlib import Path

import cairosvg
from PIL import Image

REPO = Path(__file__).resolve().parents[2]
ART = REPO / "art"
SRC = ART / "source"
DIST = ART / "output"  # not "dist": the root .gitignore ignores every dist/ folder

# Palette: UI_REBRAND_GUIDE.md tokens first, then a small set of art-only accents.
FLOOR = "#F6F4EF"
PLASTER = "#FFFFFF"
INK = "#16181D"
INK_SOFT = "#555B66"
BUZZER = "#C8401F"
CHALK = "#F5C451"
BOARD = "#141824"
BOARD_DEEP = "#0B0D12"
NAVY = "#1F2A44"
NAVY_SOFT = "#C7D1EC"

FUR = "#D9822B"
FUR_DEEP = "#B5651D"
CREAM = "#FFF4E2"
PINK = "#F2A6A0"
SILVER = "#B9BEC8"
SILVER_DEEP = "#7D8494"
TEAL = "#2F7F86"
JADE = "#3F7D5C"
SKY = "#6FA8DC"
CYAN = "#4FD1E8"
MAGENTA = "#E0559B"
VIOLET = "#6B4FB8"
AMBER = "#E8A33D"
BROWN = "#7A4E2D"
LEAF = "#5E9E4A"
MINT = "#BFE3D0"
BLUSH = "#F7C8B8"

FONT = "jf-openhuninn-2.1"


def svg(w: int, h: int, body: str, defs: str = "") -> str:
    d = f"<defs>{defs}</defs>" if defs else ""
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">' f"{d}{body}</svg>"
    )


def text(x, y, s, size, fill=INK, anchor="middle", weight="normal", extra="") -> str:
    s = s.replace("&", "&amp;").replace("<", "&lt;")
    return (
        f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" '
        f'fill="{fill}" text-anchor="{anchor}" {extra}>{s}</text>'
    )


def radial(id_, stops, cx="50%", cy="50%", r="50%", fx=None, fy=None) -> str:
    f = f' fx="{fx}" fy="{fy}"' if fx else ""
    st = "".join(f'<stop offset="{o}" stop-color="{c}" stop-opacity="{a}"/>' for o, c, a in stops)
    return f'<radialGradient id="{id_}" cx="{cx}" cy="{cy}" r="{r}"{f}>{st}</radialGradient>'


def linear(id_, stops, x1=0, y1=0, x2=0, y2=1) -> str:
    st = "".join(f'<stop offset="{o}" stop-color="{c}" stop-opacity="{a}"/>' for o, c, a in stops)
    return f'<linearGradient id="{id_}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">{st}</linearGradient>'


def star(cx, cy, r_out, r_in, n=5, rot=-90) -> str:
    pts = []
    for i in range(n * 2):
        r = r_out if i % 2 == 0 else r_in
        a = math.radians(rot + i * 180 / n)
        pts.append(f"{cx + r * math.cos(a):.1f},{cy + r * math.sin(a):.1f}")
    return " ".join(pts)


def poly(cx, cy, r, n, rot=-90) -> str:
    return " ".join(
        f"{cx + r * math.cos(math.radians(rot + i * 360 / n)):.1f},{cy + r * math.sin(math.radians(rot + i * 360 / n)):.1f}"
        for i in range(n)
    )


def arc_path(cx, cy, r, a0, a1) -> str:
    x0, y0 = cx + r * math.cos(math.radians(a0)), cy + r * math.sin(math.radians(a0))
    x1, y1 = cx + r * math.cos(math.radians(a1)), cy + r * math.sin(math.radians(a1))
    large = 1 if (a1 - a0) % 360 > 180 else 0
    return f"M{x0:.1f},{y0:.1f} A{r},{r} 0 {large} 1 {x1:.1f},{y1:.1f}"


def ring(cx, cy, r_out, r_in, fill, extra="") -> str:
    """Annulus as one path with an even-odd hole, so the centre stays transparent."""
    return (
        f'<path fill-rule="evenodd" fill="{fill}" {extra} d="M{cx - r_out},{cy} a{r_out},{r_out} 0 1 0 {2 * r_out},0 '
        f"a{r_out},{r_out} 0 1 0 {-2 * r_out},0 Z M{cx - r_in},{cy} a{r_in},{r_in} 0 1 0 {2 * r_in},0 "
        f'a{r_in},{r_in} 0 1 0 {-2 * r_in},0 Z"/>'
    )


def rasterize(svg_str: str, w: int, h: int) -> Image.Image:
    png = cairosvg.svg2png(bytestring=svg_str.encode("utf-8"), output_width=w, output_height=h)
    return Image.open(io.BytesIO(png)).convert("RGBA")


def rng(seed: str) -> random.Random:
    return random.Random(int(hashlib.sha256(seed.encode()).hexdigest()[:16], 16))


class Writer:
    """Saves the SVG master under art/source and app-ready WebP/PNG under art/output, and records each file."""

    def __init__(self) -> None:
        self.records: list[dict] = []

    def _save_img(self, im: Image.Image, path: Path, fmt: str) -> dict:
        path.parent.mkdir(parents=True, exist_ok=True)
        buf = io.BytesIO()
        if fmt == "webp":
            im.save(buf, "WEBP", quality=88, method=6)
        else:
            im.save(buf, "PNG", optimize=True)
        data = buf.getvalue()
        path.write_bytes(data)
        return {
            "path": str(path.relative_to(REPO)),
            "width": im.width,
            "height": im.height,
            "bytes": len(data),
            "sha256": hashlib.sha256(data).hexdigest(),
        }

    def master(self, family: str, name: str, svg_str: str) -> dict:
        p = SRC / family / f"{name}.svg"
        p.parent.mkdir(parents=True, exist_ok=True)
        data = svg_str.encode("utf-8")
        p.write_bytes(data)
        return {"path": str(p.relative_to(REPO)), "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}

    def render(self, family: str, name: str, svg_str: str, sizes: dict[str, tuple[int, int]], fmt="webp",
               keep_master=True) -> dict:
        """sizes: variant -> (w, h). Renders the master at each size (vector, so each size is sharp)."""
        out = {"master": self.master(family, name, svg_str) if keep_master else None, "files": {}}
        for variant, (w, h) in sizes.items():
            im = rasterize(svg_str, w, h)
            out["files"][variant] = self._save_img(im, DIST / family / f"{name}.{variant}.{fmt}", fmt)
        return out

    def image(self, family: str, name: str, im: Image.Image, variant: str, fmt="webp") -> dict:
        return self._save_img(im, DIST / family / f"{name}.{variant}.{fmt}", fmt)
