"""12 avatar frames. 1024 x 1024, transparent, with a clear centre of radius 400 for the avatar (safe radius 392)."""

from __future__ import annotations

import math

from lib import (AMBER, BOARD, BOARD_DEEP, BUZZER, CHALK, CREAM, CYAN, FLOOR, INK, JADE, MAGENTA, NAVY, NAVY_SOFT,
                 PLASTER, SILVER, SILVER_DEEP, SKY, VIOLET, arc_path, poly, radial, ring, star, svg)

C = 512
HOLE = 400


def pol(r, a):
    return C + r * math.cos(math.radians(a)), C + r * math.sin(math.radians(a))


def classic_silver():
    b = ring(C, C, 460, HOLE, SILVER) + ring(C, C, 412, HOLE, SILVER_DEEP)
    for a in range(0, 360, 6):
        r0 = 432 if a % 30 else 424
        x0, y0 = pol(r0, a)
        x1, y1 = pol(452, a)
        b += f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" stroke="{PLASTER}" stroke-width="{6 if a % 30 == 0 else 3}"/>'
    b += ring(C, C, 466, 460, SILVER_DEEP)
    return "", b


def matte_black():
    b = ring(C, C, 476, HOLE, "#1B1D22") + ring(C, C, 410, HOLE, "#2A2D34")
    b += f'<circle cx="{C}" cy="{C - 438}" r="16" fill="{BUZZER}"/>'
    for a in (150, 30):
        x, y = pol(438, a)
        b += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="7" fill="#3A3E47"/>'
    return "", b


def warm_geometric():
    b = ring(C, C, 470, HOLE, FLOOR) + ring(C, C, 470, 462, "#E3DDD1")
    shapes = [CHALK, BUZZER, NAVY, JADE]
    for i, a in enumerate(range(0, 360, 20)):
        x, y = pol(435, a)
        col = shapes[i % 4]
        k = i % 3
        if k == 0:
            b += f'<polygon points="{poly(x, y, 24, 3, a + 90)}" fill="{col}"/>'
        elif k == 1:
            b += f'<rect x="{x - 15:.1f}" y="{y - 15:.1f}" width="30" height="30" fill="{col}" transform="rotate({a} {x:.1f} {y:.1f})"/>'
        else:
            b += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="15" fill="{col}"/>'
    return "", b


def city_night():
    b = ring(C, C, 470, HOLE, NAVY)
    # skyline: towers standing on the ring, pointing outward, across the lower half
    for i, a in enumerate(range(30, 151, 8)):
        h = [40, 70, 52, 90, 60, 44, 84, 66, 48, 76, 58, 92, 50, 70, 46, 62][i % 16]
        w = 9
        pts = [pol(450, a - w / 2 * 0.9), pol(450 + h, a - w / 2 * 0.9), pol(450 + h, a + w / 2 * 0.9), pol(450, a + w / 2 * 0.9)]
        b += f'<polygon points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in pts)}" fill="#2B3A5C"/>'
        for j in range(1, h // 18):
            x, y = pol(450 + j * 18, a + (1.6 if j % 2 else -1.6))
            if (i + j) % 3:
                b += f'<rect x="{x - 4:.1f}" y="{y - 4:.1f}" width="8" height="8" fill="{CHALK}" opacity="0.85"/>'
    for a in range(200, 341, 12):
        x, y = pol(436, a)
        b += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{3 + (a % 3)}" fill="{PLASTER}" opacity="0.7"/>'
    b += ring(C, C, 410, HOLE, "#34446B")
    return "", b


def taipei_streetlight():
    defs = radial("lampGlow", [(0, CHALK, 0.55), (1, CHALK, 0)])
    b = ring(C, C, 462, HOLE, "#24412F") + ring(C, C, 408, HOLE, "#335B43")
    for a in (210, 270, 330, 30, 150):
        x0, y0 = pol(462, a)
        x1, y1 = pol(486, a)
        b += f'<circle cx="{x1:.1f}" cy="{y1:.1f}" r="60" fill="url(#lampGlow)"/>'
        b += f'<line x1="{x0:.1f}" y1="{y0:.1f}" x2="{x1:.1f}" y2="{y1:.1f}" stroke="#1B2E22" stroke-width="12" stroke-linecap="round"/>'
        b += f'<circle cx="{x1:.1f}" cy="{y1:.1f}" r="20" fill="{CHALK}" stroke="#1B2E22" stroke-width="8"/>'
    for a in range(0, 360, 10):
        x, y = pol(435, a)
        b += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="4" fill="{CREAM}" opacity="0.45"/>'
    return defs, b


def amber_glow():
    defs = radial("amberHalo", [(0.78, AMBER, 0), (0.8, AMBER, 0.45), (1, AMBER, 0)])
    b = f'<circle cx="{C}" cy="{C}" r="512" fill="url(#amberHalo)"/>'
    b += ring(C, C, 452, HOLE, AMBER) + ring(C, C, 452, 440, "#F3C77A") + ring(C, C, 410, HOLE, "#C9822A")
    for a in range(0, 360, 45):
        x, y = pol(426, a + 22.5)
        b += f'<polygon points="{star(x, y, 14, 5, 4)}" fill="{CREAM}"/>'
    return defs, b


def spotlight_ring():
    defs = radial("beam", [(0, CHALK, 0.6), (1, CHALK, 0)], cx="50%", cy="0%", r="100%")
    b = ring(C, C, 466, HOLE, BOARD) + ring(C, C, 470, 462, CHALK)
    for a in (230, 270, 310):
        x, y = pol(470, a)
        b += f'<rect x="{x - 30:.1f}" y="{y - 22:.1f}" width="60" height="44" rx="10" fill="{SILVER_DEEP}" transform="rotate({a + 90} {x:.1f} {y:.1f})"/>'
        b += f'<circle cx="{x:.1f}" cy="{y:.1f}" r="16" fill="{CHALK}"/>'
    for a in range(60, 121, 15):
        x, y = pol(434, a)
        b += f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="10" ry="6" fill="{CHALK}" opacity="0.7"/>'
    return defs, b


def electric_pulse():
    b = ring(C, C, 466, HOLE, NAVY)
    pts = []
    for i in range(0, 361, 3):
        k = i % 30
        r = 433 + (24 if k == 12 else -22 if k == 15 else 10 if k == 18 else 0)
        x, y = pol(r, i)
        pts.append(f"{x:.1f},{y:.1f}")
    path = "M" + " L".join(pts)
    b += f'<path d="{path}" fill="none" stroke="{CYAN}" stroke-width="16" opacity="0.22" stroke-linejoin="round"/>'
    b += f'<path d="{path}" fill="none" stroke="{CYAN}" stroke-width="6" stroke-linejoin="round"/>'
    b += ring(C, C, 466, 460, SKY)
    return "", b


def arena_blue():
    b = ring(C, C, 468, HOLE, "#16305C")
    for a in range(0, 360, 15):
        p = [pol(418, a - 4), pol(452, a), pol(418, a + 4), pol(430, a)]
        b += f'<polygon points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in p)}" fill="{SKY if a % 45 else PLASTER}"/>'
    b += ring(C, C, 474, 468, SKY) + ring(C, C, 406, HOLE, SKY)
    return "", b


def midnight_black_gold():
    b = ring(C, C, 476, HOLE, "#111216")
    for a in range(0, 360, 30):
        x, y = pol(440, a)
        # flat art-deco fan: three concentric arcs, no metallic gradient
        for k, r in enumerate((30, 20, 10)):
            b += f'<path d="{arc_path(x, y, r, a + 90, a + 270)}" fill="none" stroke="{CHALK}" stroke-width="4" opacity="{1 - k * 0.2}"/>'
        xd, yd = pol(440, a + 15)
        b += f'<polygon points="{poly(xd, yd, 9, 4, a)}" fill="{CHALK}"/>'
    b += ring(C, C, 476, 470, CHALK) + ring(C, C, 406, HOLE, CHALK)
    return "", b


def geo_neon_corgi():
    b = ""
    for k, (col, r, w, op) in enumerate([(MAGENTA, 450, 26, 0.18), (MAGENTA, 450, 8, 1), (CYAN, 424, 14, 0.2), (CYAN, 424, 5, 1)]):
        b += f'<polygon points="{poly(C, C, r / math.cos(math.radians(15)), 12, -90)}" fill="none" stroke="{col}" stroke-width="{w}" opacity="{op}" stroke-linejoin="round"/>'
    b = ring(C, C, 470, HOLE, BOARD_DEEP) + b
    # corgi ears on the top of the frame, drawn as neon triangles
    for s in (-1, 1):
        x0 = C + s * 120
        tri = f"{x0 - s * 40},{C - 420} {x0 + s * 70},{C - 500} {x0 + s * 120},{C - 400}"
        b += f'<polygon points="{tri}" fill="{BOARD_DEEP}" stroke="{MAGENTA}" stroke-width="22" opacity="0.2" stroke-linejoin="round"/>'
        b += f'<polygon points="{tri}" fill="{BOARD_DEEP}" stroke="{MAGENTA}" stroke-width="8" stroke-linejoin="round"/>'
        inner = f"{x0 - s * 4},{C - 425} {x0 + s * 62},{C - 470} {x0 + s * 90},{C - 412}"
        b += f'<polygon points="{inner}" fill="none" stroke="{CYAN}" stroke-width="5" stroke-linejoin="round"/>'
    for a in (150, 30):
        x, y = pol(438, a)
        b += f'<polygon points="{poly(x, y, 16, 6)}" fill="none" stroke="{CYAN}" stroke-width="5"/>'
    return "", b


def glory_crown():
    b = ring(C, C, 456, HOLE, NAVY)
    for side in (1, -1):
        for i in range(12):
            a = 100 + i * 14 if side == 1 else 80 - i * 14
            x, y = pol(440, a)
            rot = a + (0 if side == 1 else 180)
            b += f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="16" ry="34" fill="{CHALK}" transform="rotate({rot} {x:.1f} {y:.1f})"/>'
            xi, yi = pol(470, a + 6 * side)
            b += f'<ellipse cx="{xi:.1f}" cy="{yi:.1f}" rx="10" ry="22" fill="#D9A73A" transform="rotate({rot + 30 * side} {xi:.1f} {yi:.1f})"/>'
    crown = f"{C - 90},{C - 400} {C - 110},{C - 490} {C - 50},{C - 445} {C},{C - 505} {C + 50},{C - 445} {C + 110},{C - 490} {C + 90},{C - 400}"
    b += f'<polygon points="{crown}" fill="{CHALK}" stroke="{INK}" stroke-width="8" stroke-linejoin="round"/>'
    for x, y in [(C - 110, C - 490), (C, C - 505), (C + 110, C - 490)]:
        b += f'<circle cx="{x}" cy="{y}" r="13" fill="{BUZZER}" stroke="{INK}" stroke-width="6"/>'
    b += f'<path d="M{C - 70},{C + 448} L{C + 70},{C + 448} L{C + 50},{C + 490} L{C},{C + 470} L{C - 50},{C + 490} Z" fill="{BUZZER}"/>'
    return "", b


FRAMES = [
    ("frame-classic-silver", classic_silver, "經典銀環", "Classic Silver Ring", "common", "細刻度的銀色圓環。", "A silver ring with fine ticks."),
    ("frame-matte-black", matte_black, "霧黑圓環", "Matte Black Ring", "common", "霧面黑環，頂端一點搶答紅。", "Matte black with one buzzer-red dot."),
    ("frame-warm-geometric", warm_geometric, "暖白幾何", "Warm Geometric", "rare", "暖白底上的小幾何圖形。", "Small shapes on warm white."),
    ("frame-city-night", city_night, "都會夜景", "City Night", "rare", "沿著框長出的夜間天際線。", "A night skyline growing around the ring."),
    ("frame-taipei-streetlight", taipei_streetlight, "台北街燈", "Taipei Streetlights", "rare", "五盞暖黃路燈照著你。", "Five warm streetlights shine on you."),
    ("frame-amber-glow", amber_glow, "琥珀微光", "Amber Glow", "rare", "琥珀色的柔和光暈。", "A soft amber halo."),
    ("frame-spotlight-ring", spotlight_ring, "聚光之環", "Spotlight Ring", "epic", "三盞舞台燈對準你。", "Three stage lamps aimed at you."),
    ("frame-electric-pulse", electric_pulse, "電光脈衝", "Electric Pulse", "epic", "繞著頭像跳動的脈衝線。", "A pulse line circling your avatar."),
    ("frame-arena-blue", arena_blue, "競技藍光", "Arena Blue", "epic", "競技場風格的藍色箭頭環。", "Arena-style blue chevrons."),
    ("frame-midnight-black-gold", midnight_black_gold, "午夜黑金", "Midnight Black and Gold", "epic", "黑底配裝飾藝術風扇形紋。", "Black with art-deco fans."),
    ("frame-geo-neon-corgi", geo_neon_corgi, "幾何霓虹柯基", "Geometric Neon Corgi", "legendary", "霓虹多邊形加上柯基耳朵。首儲專屬。", "Neon polygon with corgi ears. First top-up exclusive."),
    ("frame-glory-crown", glory_crown, "榮耀冠冕", "Crown of Glory", "legendary", "桂冠與小皇冠。", "A laurel wreath and a small crown."),
]


def build(writer):
    out = []
    for item_id, fn, zh, en, rarity, dzh, den in FRAMES:
        defs, body = fn()
        doc = svg(1024, 1024, body, defs)
        files = writer.render("frame", item_id, doc, {"full": (1024, 1024), "thumb": (256, 256), "icon": (96, 96)})
        out.append({"id": item_id, "type": "frame", "name_zh": zh, "name_en": en, "rarity": rarity, "desc_zh": dzh,
                    "desc_en": den, "hole_radius_ratio": HOLE / 1024, **files})
    return out
