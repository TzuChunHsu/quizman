"""Profile backgrounds (6), battle backgrounds (4) and VS banners (6).

Backgrounds are 1080 x 1920 masters. Safe area for key shapes: x 100-980, y 200-1720, which survives cover-cropping on
phones from 9:16 to 9:19.5. Battle backgrounds keep the middle band (y 520-1400) quiet so the question card stays
readable. VS banners are 1200 x 480; the app places avatars at x 210 and x 990 (radius 150), the VS mark is in the art.
"""

from __future__ import annotations

import math

from corgi import FLAT, corgi
from lib import (AMBER, BOARD, BOARD_DEEP, BROWN, BUZZER, CHALK, CREAM, CYAN, FLOOR, FUR, INK, JADE, LEAF, MAGENTA,
                 MINT, NAVY, NAVY_SOFT, PLASTER, SILVER, SILVER_DEEP, SKY, TEAL, VIOLET, linear, poly, radial, rng,
                 star, svg, text)

W, H = 1080, 1920


# ---------- profile backgrounds ----------


def editorial_morning():
    r = rng("terrazzo-pb")
    b = f'<rect width="{W}" height="{H}" fill="{FLOOR}"/>'
    b += "".join(f'<circle cx="{r.randint(0, W)}" cy="{r.randint(0, H)}" r="{r.randint(3, 9)}" fill="{r.choice([BUZZER, NAVY, CHALK, JADE])}" opacity="0.18"/>' for _ in range(260))
    b += f'<circle cx="860" cy="360" r="300" fill="{CHALK}"/><path d="M0,1920 L0,1380 A540,540 0 0 1 540,1920 Z" fill="{BUZZER}"/>'
    b += f'<rect x="120" y="260" width="24" height="560" fill="{NAVY}"/><rect x="170" y="260" width="8" height="560" fill="{NAVY}"/>'
    b += f'<rect x="700" y="1500" width="260" height="260" fill="none" stroke="{INK}" stroke-width="10"/><rect x="740" y="1540" width="80" height="80" fill="{NAVY}"/>'
    return "", b


def taipei_dusk():
    defs = linear("dusk", [(0, "#1F2A44", 1), (0.55, "#7A4B6A", 1), (0.8, AMBER, 1), (1, "#F3C77A", 1)])
    b = f'<rect width="{W}" height="{H}" fill="url(#dusk)"/>'
    b += f'<circle cx="760" cy="1180" r="120" fill="#FBE3A6" opacity="0.9"/>'
    r = rng("dusk")
    b += "".join(f'<circle cx="{r.randint(0, W)}" cy="{r.randint(0, 700)}" r="{r.choice([2, 3])}" fill="{PLASTER}" opacity="0.7"/>' for _ in range(60))
    # generic TV tower (not a specific landmark): slim shaft, round pod, antenna
    b += (f'<rect x="522" y="760" width="8" height="140" fill="#24203A"/><polygon points="506,1920 546,1920 536,980 516,980" fill="#24203A"/>'
          f'<ellipse cx="526" cy="960" rx="70" ry="34" fill="#24203A"/><rect x="480" y="920" width="92" height="20" rx="10" fill="#24203A"/>'
          f'<rect x="500" y="944" width="52" height="8" fill="{CHALK}" opacity="0.8"/><circle cx="526" cy="756" r="6" fill="{BUZZER}"/>')
    x = 0
    while x < W:
        w = r.randint(60, 130)
        h = r.randint(220, 520)
        b += f'<rect x="{x}" y="{H - h}" width="{w}" height="{h}" fill="#1A1729"/>'
        for yy in range(H - h + 30, H - 20, 46):
            for xx in range(x + 14, x + w - 14, 30):
                if r.random() < 0.35:
                    b += f'<rect x="{xx}" y="{yy}" width="12" height="18" fill="{CHALK}" opacity="0.8"/>'
        x += w + r.randint(0, 10)
    return defs, b


def library_afternoon():
    b = f'<rect width="{W}" height="{H}" fill="#EFE6D8"/>'
    defs = linear("sunbeam", [(0, "#FFF6DD", 0.9), (1, "#FFF6DD", 0)], 0, 0, 1, 1)
    r = rng("library")
    cols = [NAVY, BUZZER, JADE, AMBER, TEAL, BROWN, "#8C6BB1"]
    for sy in range(140, H, 380):
        x = 0
        while x < W:
            w = r.randint(40, 80)
            h = r.randint(240, 330)
            b += f'<rect x="{x}" y="{sy + 340 - h}" width="{w - 6}" height="{h}" rx="5" fill="{r.choice(cols)}" opacity="0.55"/>'
            b += f'<rect x="{x + 8}" y="{sy + 340 - h + 30}" width="{w - 22}" height="8" fill="{CREAM}" opacity="0.6"/>'
            x += w
        b += f'<rect x="0" y="{sy + 340}" width="{W}" height="26" fill="{BROWN}"/>'
    b += f'<polygon points="0,0 520,0 1080,1300 1080,1900" fill="url(#sunbeam)"/>'
    return defs, b


def neon_alley():
    b = f'<rect width="{W}" height="{H}" fill="{BOARD_DEEP}"/>'
    b += f'<polygon points="0,0 260,0 260,1920 0,1920" fill="#171A26"/><polygon points="820,0 1080,0 1080,1920 820,1920" fill="#171A26"/>'
    b += f'<polygon points="260,1920 820,1920 640,1100 440,1100" fill="#1B1F2D"/>'

    def sign(x, y, w, h, col, inner):
        return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="none" stroke="{col}" stroke-width="30" opacity="0.15"/>'
                f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="16" fill="#0E1019" stroke="{col}" stroke-width="8"/>' + inner)

    b += sign(110, 260, 170, 420, MAGENTA, text(195, 420, "考", 120, MAGENTA) + text(195, 590, "你", 120, MAGENTA))
    b += sign(800, 420, 200, 200, CYAN, f'<path d="M850,560 L850,480 L880,450 L900,480 L920,480 L940,450 L970,480 L970,560 Z" fill="none" stroke="{CYAN}" stroke-width="8" stroke-linejoin="round"/>')
    b += sign(820, 860, 170, 330, CHALK, text(905, 1010, "答", 110, CHALK) + text(905, 1150, "題", 110, CHALK))
    b += sign(120, 1020, 170, 170, BUZZER, f'<ellipse cx="205" cy="1130" rx="52" ry="16" fill="{BUZZER}"/><path d="M160,1124 Q160,1070 205,1068 Q250,1070 250,1124 Z" fill="{BUZZER}"/>')
    for y in (1300, 1420, 1540, 1660, 1780):
        b += f'<rect x="300" y="{y}" width="480" height="4" fill="{MAGENTA}" opacity="0.15"/>'
    return "", b


def star_route():
    b = f'<rect width="{W}" height="{H}" fill="#121633"/>'
    r = rng("route")
    b += "".join(f'<circle cx="{r.randint(0, W)}" cy="{r.randint(0, H)}" r="{r.choice([2, 2, 3, 4])}" fill="{PLASTER}" opacity="{r.choice([0.4, 0.7, 1])}"/>' for _ in range(220))
    for k, rr in enumerate((420, 620, 820, 1020)):
        b += f'<ellipse cx="540" cy="1500" rx="{rr}" ry="{rr * 0.38}" fill="none" stroke="{SKY}" stroke-width="3" opacity="{0.5 - k * 0.08}" stroke-dasharray="14 18"/>'
    b += f'<circle cx="540" cy="1500" r="150" fill="{AMBER}"/><circle cx="500" cy="1460" r="40" fill="#F3C77A" opacity="0.6"/>'
    b += f'<circle cx="230" cy="420" r="70" fill="{TEAL}"/><circle cx="860" cy="760" r="44" fill="{MAGENTA}" opacity="0.8"/>'
    b += f'<path d="M140,1160 l40,-14 l-10,-30 l26,24 l40,-10 l-30,30 Z" fill="{PLASTER}"/>'
    return "", b


def corgi_meadow():
    b = f'<rect width="{W}" height="{H}" fill="#CFE6F2"/>'
    for x, y, s in [(200, 300, 1), (760, 500, 1.3), (420, 760, 0.8)]:
        b += f'<g transform="translate({x},{y}) scale({s})"><ellipse cx="0" cy="0" rx="120" ry="44" fill="{PLASTER}"/><ellipse cx="-50" cy="-30" rx="60" ry="46" fill="{PLASTER}"/><ellipse cx="40" cy="-40" rx="70" ry="54" fill="{PLASTER}"/></g>'
    b += f'<path d="M0,1180 Q300,1040 620,1160 Q860,1250 1080,1120 L1080,1920 L0,1920 Z" fill="#9CCB7E"/>'
    b += f'<path d="M0,1400 Q400,1280 760,1420 Q920,1480 1080,1400 L1080,1920 L0,1920 Z" fill="{LEAF}"/>'
    r = rng("meadow")
    for _ in range(40):
        x, y = r.randint(0, W), r.randint(1450, 1900)
        b += f'<circle cx="{x}" cy="{y}" r="8" fill="{r.choice([CHALK, PLASTER, PINK_SOFT])}"/>'
    # a corgi walking away: the famous round back view, fluffy tail-less rear and short legs
    b += (f'<g transform="translate(540,1460)"><rect x="-70" y="40" width="34" height="70" rx="14" fill="{FUR}"/><rect x="36" y="40" width="34" height="70" rx="14" fill="{FUR}"/>'
          f'<ellipse cx="0" cy="0" rx="120" ry="90" fill="{FUR}"/><ellipse cx="-44" cy="20" rx="56" ry="60" fill="{CREAM}"/><ellipse cx="44" cy="20" rx="56" ry="60" fill="{CREAM}"/>'
          f'<path d="M-6,-10 Q0,30 6,-10" stroke="#C88A55" stroke-width="6" fill="none"/>'
          f'<polygon points="-80,-110 -60,-190 -20,-120" fill="{FUR}"/><polygon points="80,-110 60,-190 20,-120" fill="{FUR}"/><ellipse cx="0" cy="-100" rx="90" ry="60" fill="{FUR}"/></g>')
    return "", b


PINK_SOFT = "#F7C8D0"

PROFILE_BGS = [
    ("profile-bg-editorial-morning", editorial_morning, "暖白編輯", "Editorial Morning", "common", "暖白水磨石與幾何色塊。", "Warm terrazzo with bold shapes."),
    ("profile-bg-taipei-dusk", taipei_dusk, "台北黃昏", "Taipei Dusk", "rare", "黃昏天色下的城市天際線。", "A city skyline at dusk."),
    ("profile-bg-library-afternoon", library_afternoon, "書頁午後", "Library Afternoon", "rare", "午後陽光灑進書架。", "Afternoon sun across the shelves."),
    ("profile-bg-neon-alley", neon_alley, "霓虹巷弄", "Neon Alley", "epic", "掛滿霓虹招牌的小巷。", "An alley of neon signs."),
    ("profile-bg-star-route", star_route, "星際航道", "Star Route", "epic", "繞著行星的航道。", "Orbits around a planet."),
    ("profile-bg-corgi-meadow", corgi_meadow, "柯基草原", "Corgi Meadow", "rare", "柯基在草原上散步的背影。", "A corgi strolling across a meadow."),
]


# ---------- battle backgrounds ----------


def calm_band(b):
    """Darken the reading band behind the question card."""
    return b + f'<rect x="0" y="520" width="{W}" height="880" fill="{BOARD_DEEP}" opacity="0.25"/>'


def bb_midnight_stage():
    defs = radial("bbSpot", [(0, CHALK, 0.32), (1, CHALK, 0)], cx="50%", cy="0%", r="100%")
    b = f'<rect width="{W}" height="{H}" fill="{BOARD}"/>'
    b += f'<rect x="0" y="80" width="{W}" height="40" fill="#20242F"/>' + "".join(f'<line x1="{x}" y1="80" x2="{x + 40}" y2="120" stroke="#2C3140" stroke-width="6"/>' for x in range(0, W, 40))
    for x in (180, 540, 900):
        b += f'<polygon points="{x - 40},120 {x + 40},120 {x + 300},1920 {x - 300},1920" fill="url(#bbSpot)"/>'
        b += f'<rect x="{x - 44}" y="110" width="88" height="56" rx="12" fill="{SILVER_DEEP}"/><circle cx="{x}" cy="160" r="24" fill="{CHALK}"/>'
    b += f'<ellipse cx="540" cy="1780" rx="520" ry="110" fill="{CHALK}" opacity="0.08"/><rect x="0" y="1700" width="{W}" height="220" fill="#0E1118" opacity="0.6"/>'
    return defs, calm_band(b)


def bb_electric_arena():
    b = f'<rect width="{W}" height="{H}" fill="#0C1A33"/>'
    for i in range(14):
        x = -600 + i * 175
        b += f'<line x1="540" y1="1300" x2="{x}" y2="1920" stroke="{CYAN}" stroke-width="3" opacity="0.35"/>'
    for k, y in enumerate((1330, 1380, 1450, 1540, 1660, 1820)):
        b += f'<line x1="0" y1="{y}" x2="{W}" y2="{y}" stroke="{CYAN}" stroke-width="3" opacity="{0.2 + k * 0.05}"/>'
    for x in (40, 1000):
        for j in range(12):
            b += f'<rect x="{x}" y="{200 + j * 90}" width="40" height="70" rx="6" fill="{SKY}" opacity="{0.15 + 0.5 * (j % 3 == 0)}"/>'
    b += f'<rect x="0" y="0" width="{W}" height="10" fill="{CYAN}" opacity="0.6"/>'
    return "", calm_band(b)


def bb_night_market_stage():
    defs = radial("bbLantern", [(0, CHALK, 0.4), (1, CHALK, 0)])
    b = f'<rect width="{W}" height="{H}" fill="#1A1220"/>'
    for row, y0 in enumerate((120, 300)):
        b += f'<path d="M-20,{y0} Q540,{y0 + 120} 1100,{y0}" fill="none" stroke="#3A2E3E" stroke-width="5"/>'
        for i in range(8):
            x = 70 + i * 135 + row * 60
            y = y0 + 120 * math.sin(math.pi * (x + 20) / 1120) - 4
            b += f'<circle cx="{x}" cy="{y + 60}" r="90" fill="url(#bbLantern)"/><ellipse cx="{x}" cy="{y + 60}" rx="36" ry="46" fill="{BUZZER if (i + row) % 2 else AMBER}"/>'
            b += f'<rect x="{x - 20}" y="{y + 10}" width="40" height="10" fill="{INK}"/><rect x="{x - 20}" y="{y + 100}" width="40" height="10" fill="{INK}"/>'
    for i, x in enumerate(range(0, W, 216)):
        b += f'<path d="M{x},1640 L{x + 108},1580 L{x + 216},1640 L{x + 216},1920 L{x},1920 Z" fill="#251A2C"/>'
        b += "".join(f'<rect x="{x + 6 + k * 34}" y="1640" width="34" height="40" fill="{BUZZER if k % 2 else CREAM}" opacity="0.5"/>' for k in range(6))
    return defs, calm_band(b)


def bb_star_studio():
    b = f'<rect width="{W}" height="{H}" fill="#0F1230"/>'
    r = rng("studio")
    b += "".join(f'<circle cx="{r.randint(0, W)}" cy="{r.randint(0, 520)}" r="{r.choice([2, 3])}" fill="{PLASTER}" opacity="0.8"/>' for _ in range(90))
    b += f'<ellipse cx="540" cy="2300" rx="1100" ry="700" fill="#2B2F66"/><ellipse cx="540" cy="2300" rx="1100" ry="700" fill="none" stroke="{SKY}" stroke-width="6" opacity="0.5"/>'
    for k, rr in enumerate((360, 440)):
        b += f'<ellipse cx="540" cy="300" rx="{rr}" ry="{rr * 0.22}" fill="none" stroke="{VIOLET}" stroke-width="{10 - k * 4}" opacity="0.6"/>'
    return "", calm_band(b)


BATTLE_BGS = [
    ("battle-bg-midnight-stage", bb_midnight_stage, "午夜舞台", "Midnight Stage", "rare", "三盞聚光燈的暗色主舞台。", "A dark main stage with three spotlights."),
    ("battle-bg-electric-arena", bb_electric_arena, "電光競技場", "Electric Arena", "epic", "藍色透視地板與燈柱。", "A blue perspective floor with light columns."),
    ("battle-bg-night-market-stage", bb_night_market_stage, "夜市舞台", "Night Market Stage", "epic", "燈籠下的夜市擂台。", "A night-market stage under lanterns."),
    ("battle-bg-star-studio", bb_star_studio, "星際演播室", "Star Studio", "epic", "行星弧線上的演播室。", "A studio on the curve of a planet."),
]


# ---------- VS banners ----------

VW, VH = 1200, 480


def vs_mark(fill=CHALK, stroke=INK, size=170):
    return (f'<text x="600" y="{240 + size * 0.36}" font-family="jf-openhuninn-2.1" font-size="{size}" fill="none" stroke="{stroke}" '
            f'stroke-width="22" stroke-linejoin="round" text-anchor="middle">VS</text>'
            f'<text x="600" y="{240 + size * 0.36}" font-family="jf-openhuninn-2.1" font-size="{size}" fill="{fill}" text-anchor="middle">VS</text>')


def slots(col):
    return "".join(f'<circle cx="{x}" cy="240" r="160" fill="none" stroke="{col}" stroke-width="6" opacity="0.5"/>' for x in (210, 990))


def vs_classic():
    b = f'<rect width="{VW}" height="{VH}" fill="{NAVY}"/><polygon points="0,0 660,0 540,{VH} 0,{VH}" fill="{BUZZER}"/>'
    b += f'<polygon points="640,0 680,0 560,{VH} 520,{VH}" fill="{FLOOR}"/>'
    return "", b + slots(FLOOR) + vs_mark()


def vs_spotlight():
    defs = radial("vsSpot", [(0, CHALK, 0.55), (1, CHALK, 0)], cx="50%", cy="0%", r="100%")
    b = f'<rect width="{VW}" height="{VH}" fill="{BOARD}"/>'
    b += f'<polygon points="160,0 260,0 420,{VH} 0,{VH}" fill="url(#vsSpot)"/><polygon points="940,0 1040,0 1200,{VH} 780,{VH}" fill="url(#vsSpot)"/>'
    b += f'<ellipse cx="600" cy="460" rx="560" ry="40" fill="{CHALK}" opacity="0.12"/>'
    return defs, b + slots(CHALK) + vs_mark()


def vs_neon():
    b = f'<rect width="{VW}" height="{VH}" fill="{BOARD_DEEP}"/>'
    for col, x0, x1 in ((CYAN, 30, 560), (MAGENTA, 640, 1170)):
        for w, op in ((30, 0.15), (8, 1)):
            b += f'<rect x="{x0}" y="40" width="{x1 - x0}" height="400" rx="40" fill="none" stroke="{col}" stroke-width="{w}" opacity="{op}"/>'
    return "", b + vs_mark(PLASTER, MAGENTA)


def vs_night_market():
    b = f'<rect width="{VW}" height="{VH}" fill="#2A1218"/>'
    b += f'<path d="M-20,40 Q600,140 1220,40" fill="none" stroke="#5A3A3A" stroke-width="5"/>'
    for i in range(9):
        x = 60 + i * 135
        y = 40 + 100 * math.sin(math.pi * (x + 20) / 1240)
        b += f'<ellipse cx="{x}" cy="{y + 44}" rx="28" ry="36" fill="{AMBER if i % 2 else BUZZER}"/>'
    b += f'<rect x="0" y="400" width="{VW}" height="80" fill="#3A1A20"/>' + "".join(f'<rect x="{x}" y="400" width="60" height="30" fill="{CREAM if (x // 60) % 2 else BUZZER}" opacity="0.6"/>' for x in range(0, VW, 60))
    return "", b + slots(AMBER) + vs_mark()


def vs_electric():
    b = f'<rect width="{VW}" height="{VH}" fill="#0C1A33"/><rect x="600" y="0" width="600" height="{VH}" fill="#16305C"/>'
    bolt = "560,0 660,0 610,190 700,190 520,{h} 580,260 500,260".replace("{h}", str(VH))
    b += f'<polygon points="{bolt}" fill="{CHALK}" opacity="0.25"/>'
    for y in range(40, VH, 60):
        b += f'<rect x="20" y="{y}" width="120" height="6" rx="3" fill="{CYAN}" opacity="0.4"/><rect x="1060" y="{y}" width="120" height="6" rx="3" fill="{CYAN}" opacity="0.4"/>'
    return "", b + slots(CYAN) + vs_mark(CHALK, "#0C1A33")


def vs_galaxy():
    b = f'<rect width="{VW}" height="{VH}" fill="#141836"/>'
    r = rng("vsgal")
    b += "".join(f'<circle cx="{r.randint(0, VW)}" cy="{r.randint(0, VH)}" r="{r.choice([1, 2, 3])}" fill="{PLASTER}" opacity="0.8"/>' for _ in range(120))
    b += f'<path d="M0,380 Q600,200 1200,380" fill="none" stroke="{VIOLET}" stroke-width="60" opacity="0.25"/>'
    b += f'<circle cx="210" cy="240" r="180" fill="{TEAL}" opacity="0.35"/><circle cx="990" cy="240" r="180" fill="{AMBER}" opacity="0.35"/>'
    return "", b + slots(PLASTER) + vs_mark()


VS_BANNERS = [
    ("vs-banner-classic-duel", vs_classic, "經典對決", "Classic Duel", "common", "紅藍斜切的經典對決。", "The classic red-and-navy split."),
    ("vs-banner-spotlight-duel", vs_spotlight, "聚光對決", "Spotlight Duel", "rare", "兩道聚光燈各照一方。", "One spotlight for each side."),
    ("vs-banner-neon-duel", vs_neon, "霓虹對決", "Neon Duel", "epic", "青色對上洋紅。", "Cyan against magenta."),
    ("vs-banner-night-market-duel", vs_night_market, "夜市對決", "Night Market Duel", "rare", "燈籠下的夜市擂台。", "A night-market face-off under lanterns."),
    ("vs-banner-electric-duel", vs_electric, "電光對決", "Electric Duel", "epic", "一道閃電劈開兩方。", "A lightning bolt between the sides."),
    ("vs-banner-galaxy-duel", vs_galaxy, "星河對決", "Galaxy Duel", "epic", "兩顆行星隔著銀河對峙。", "Two planets across the galaxy."),
]


def build(writer):
    out = []
    for item_id, fn, zh, en, rarity, dzh, den in PROFILE_BGS:
        defs, body = fn()
        rec = writer.render("profile_background", item_id, svg(W, H, body, defs), {"full": (1080, 1920), "thumb": (270, 480)})
        out.append({"id": item_id, "type": "profile_background", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": dzh, "desc_en": den, "safe_area": {"x": [100, 980], "y": [200, 1720]}, **rec})
    for item_id, fn, zh, en, rarity, dzh, den in BATTLE_BGS:
        defs, body = fn()
        rec = writer.render("battle_background", item_id, svg(W, H, body, defs), {"full": (1080, 1920), "thumb": (270, 480)})
        out.append({"id": item_id, "type": "battle_background", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": dzh, "desc_en": den, "safe_area": {"x": [100, 980], "y": [200, 1720]},
                    "quiet_band_y": [520, 1400], **rec})
    for item_id, fn, zh, en, rarity, dzh, den in VS_BANNERS:
        defs, body = fn()
        rec = writer.render("vs_banner", item_id, svg(VW, VH, body, defs), {"full": (1200, 480), "thumb": (400, 160)})
        out.append({"id": item_id, "type": "vs_banner", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": dzh, "desc_en": den, "avatar_slots": [[210, 240, 150], [990, 240, 150]], **rec})
    return out
