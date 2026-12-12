"""18 launch avatars (1024 x 1024 masters). Each one is its own scene, outfit and expression; none is a recolour."""

from __future__ import annotations

from corgi import FLAT, corgi, corgi_line
from lib import (AMBER, BLUSH, BOARD, BOARD_DEEP, BROWN, BUZZER, CHALK, CREAM, CYAN, FLOOR, FUR, FUR_DEEP, INK,
                 JADE, LEAF, MAGENTA, MINT, NAVY, NAVY_SOFT, PLASTER, SILVER, SILVER_DEEP, SKY, TEAL, VIOLET, linear,
                 poly, radial, rasterize, rng, star, svg)

S = 1024


def disc(fill, r=480):
    return f'<circle cx="512" cy="512" r="{r}" fill="{fill}"/>'


def paw(x, y, r=40, fill=CREAM):
    """A front paw resting on or holding a prop."""
    return (
        f'<ellipse cx="{x}" cy="{y}" rx="{r * 1.2}" ry="{r}" fill="{fill}" stroke="{FUR_DEEP}" stroke-width="6"/>'
        f'<path d="M{x - r * 0.4},{y - r * 0.55} L{x - r * 0.4},{y - r * 0.15} M{x + r * 0.4},{y - r * 0.55} '
        f'L{x + r * 0.4},{y - r * 0.15}" stroke="{FUR_DEEP}" stroke-width="5" stroke-linecap="round"/>'
    )


# ---------- basic series ----------


def classic():
    bg = f'<rect width="{S}" height="{S}" fill="{FLOOR}"/>' + disc(BUZZER, 470)
    bg += f'<circle cx="512" cy="512" r="410" fill="none" stroke="{FLOOR}" stroke-width="6" opacity="0.35"/>'
    scarf = (
        f'<path d="M356,688 Q512,742 668,688 L640,740 Q512,790 384,740 Z" fill="{CHALK}"/>'
        f'<path d="M470,742 L512,880 L556,742 Z" fill="{CHALK}"/><circle cx="512" cy="748" r="22" fill="#E2AE36"/>'
    )
    return bg + corgi(("dot", "smile", None), layers={"body": scarf})


def smiley():
    bg = f'<rect width="{S}" height="{S}" fill="{CHALK}"/>'
    rays = "".join(
        f'<polygon points="512,512 {512 + 900 * __import__("math").cos(a / 57.2958):.0f},{512 + 900 * __import__("math").sin(a / 57.2958):.0f} '
        f'{512 + 900 * __import__("math").cos((a + 9) / 57.2958):.0f},{512 + 900 * __import__("math").sin((a + 9) / 57.2958):.0f}" fill="#F8D57E"/>'
        for a in range(0, 360, 18)
    )
    bg += rays + disc("#FBE3A6", 300)
    sparkles = "".join(
        f'<polygon points="{star(x, y, 30, 9, 4)}" fill="{PLASTER}"/>' for x, y in [(190, 260), (842, 230), (870, 610)]
    )
    return bg + sparkles + corgi(("smile", "open", "up"))


def calm():
    bg = f'<rect width="{S}" height="{S}" fill="#DCE5F2"/>'
    bg += "".join(
        f'<circle cx="512" cy="560" r="{r}" fill="none" stroke="{NAVY_SOFT}" stroke-width="10" opacity="0.8"/>'
        for r in (180, 280, 380, 480, 580)
    )
    cup = (
        f'<path d="M600,860 L760,860 Q752,960 680,968 Q608,960 600,860 Z" fill="{PLASTER}" stroke="{NAVY}" stroke-width="10"/>'
        f'<ellipse cx="680" cy="862" rx="80" ry="18" fill="{JADE}" opacity="0.8"/>'
        f'<path d="M650,820 Q640,790 660,770 M700,820 Q690,790 710,770" stroke="{NAVY_SOFT}" stroke-width="8" fill="none" stroke-linecap="round"/>'
        + paw(612, 930, 34)
    )
    return bg + corgi(("calm", "cat", "flat"), layers={"front": cup}, blush=False)


# ---------- city series ----------


def commuter():
    bg = f'<rect width="{S}" height="{S}" fill="{FLOOR}"/>'
    lines = [(BUZZER, "M-20,300 L300,300 L420,180 L1044,180"), (TEAL, "M-20,820 L240,820 L380,680 L1044,680"),
             (CHALK, "M180,-20 L180,420 L60,540 L60,1044"), (SKY, "M860,-20 L860,360 L960,460 L960,1044")]
    for c, d in lines:
        bg += f'<path d="{d}" fill="none" stroke="{c}" stroke-width="30" stroke-linejoin="round"/>'
    for x, y in [(300, 300), (420, 180), (240, 820), (180, 420), (860, 360), (960, 460), (380, 680)]:
        bg += f'<circle cx="{x}" cy="{y}" r="22" fill="{PLASTER}" stroke="{INK}" stroke-width="8"/>'
    straps = (
        f'<path d="M336,740 Q310,880 300,1024" fill="none" stroke="{TEAL}" stroke-width="46"/>'
        f'<path d="M688,740 Q714,880 724,1024" fill="none" stroke="{TEAL}" stroke-width="46"/>'
        f'<rect x="296" y="860" width="56" height="34" rx="8" fill="{SILVER}"/><rect x="672" y="860" width="56" height="34" rx="8" fill="{SILVER}"/>'
    )
    phones = (
        f'<path d="M282,500 C272,240 752,240 742,500" fill="none" stroke="{NAVY}" stroke-width="30" stroke-linecap="round"/>'
        f'<rect x="236" y="432" width="72" height="136" rx="30" fill="{NAVY}"/><rect x="716" y="432" width="72" height="136" rx="30" fill="{NAVY}"/>'
        f'<rect x="250" y="452" width="44" height="96" rx="20" fill="{BUZZER}"/><rect x="730" y="452" width="44" height="96" rx="20" fill="{BUZZER}"/>'
    )
    return bg + corgi(("dot", "smirk", None), layers={"body": straps, "head": phones})


def coffee():
    bg = f'<rect width="{S}" height="{S}" fill="#E9DCCB"/>' + disc("#D8C2A6", 420)
    bg += "".join(
        f'<path d="M{x},{y} q30,-40 0,-80 q-30,-40 0,-80" fill="none" stroke="{PLASTER}" stroke-width="14" stroke-linecap="round" opacity="0.7"/>'
        for x, y in [(150, 400), (880, 360), (200, 820)]
    )
    beanie = (
        f'<path d="M286,372 Q300,200 512,190 Q724,200 738,372 Z" fill="{BUZZER}"/>'
        + "".join(f'<path d="M{x},360 Q{x + 6},270 {x + 4},215" stroke="#A9331A" stroke-width="10" fill="none"/>' for x in range(330, 700, 56))
        + f'<rect x="270" y="338" width="484" height="62" rx="30" fill="#A9331A"/><circle cx="512" cy="178" r="34" fill="{CREAM}"/>'
    )
    cup = (
        f'<path d="M560,720 L716,720 L694,990 L582,990 Z" fill="{PLASTER}" stroke="{INK}" stroke-width="8" stroke-linejoin="round"/>'
        f'<rect x="548" y="694" width="180" height="40" rx="12" fill="{INK}"/>'
        f'<path d="M572,820 L704,820 L696,900 L580,900 Z" fill="{BROWN}"/>'
        f'<circle cx="638" cy="860" r="22" fill="none" stroke="{CREAM}" stroke-width="6"/>' + paw(580, 900, 38)
    )
    return bg + corgi(("dot", "smile", None), layers={"head": beanie, "front": cup})


def suit():
    bg = f'<rect width="{S}" height="{S}" fill="{NAVY}"/>'
    bg += "".join(f'<rect x="{x}" y="0" width="4" height="{S}" fill="{NAVY_SOFT}" opacity="0.14"/>' for x in range(20, S, 44))
    bg += disc("#2A3758", 420)
    jacket = (
        f'<path d="M226,1024 C232,812 330,690 512,690 C694,690 792,812 798,1024 Z" fill="#232B3E"/>'
        f'<path d="M420,690 L512,880 L604,690 Z" fill="{PLASTER}"/>'
        f'<path d="M420,690 L380,760 L470,800 L512,880 Z" fill="#161C2A"/><path d="M604,690 L644,760 L554,800 L512,880 Z" fill="#161C2A"/>'
        f'<path d="M496,716 L528,716 L540,744 L524,860 L512,880 L500,860 L484,744 Z" fill="{BUZZER}"/>'
        f'<path d="M488,700 L536,700 L528,728 L496,728 Z" fill="#A9331A"/>'
        f'<rect x="640" y="850" width="70" height="14" rx="4" fill="{CHALK}"/>'
    )
    return bg + corgi(("dot", "smirk", "flat"), layers={"body_replace": jacket})


# ---------- Taiwan series ----------


def boba():
    bg = f'<rect width="{S}" height="{S}" fill="{MINT}"/>'
    r = rng("boba")
    bg += "".join(
        f'<circle cx="{r.randint(40, 984)}" cy="{r.randint(40, 984)}" r="{r.randint(14, 30)}" fill="#4A3426" opacity="0.18"/>'
        for _ in range(40)
    )
    cup = (
        f'<path d="M570,700 L742,700 L716,1000 L596,1000 Z" fill="#F3E3CF" opacity="0.95" stroke="{INK}" stroke-width="8" stroke-linejoin="round"/>'
        f'<path d="M576,770 L736,770 L716,1000 L596,1000 Z" fill="#C99A6B"/>'
        + "".join(f'<circle cx="{x}" cy="{y}" r="15" fill="#3B2619"/>' for x, y in [(616, 960), (650, 975), (686, 960), (632, 930), (670, 935), (704, 930), (612, 900), (700, 965)])
        + f'<ellipse cx="656" cy="700" rx="92" ry="20" fill="{PLASTER}" stroke="{INK}" stroke-width="8"/>'
        f'<path d="M676,700 L716,560" stroke="{BUZZER}" stroke-width="26" stroke-linecap="round"/>' + paw(592, 880, 38)
    )
    return bg + corgi(("sparkle", "cat", None), layers={"front": cup})


def night_market():
    bg = f'<rect width="{S}" height="{S}" fill="{BOARD}"/>'
    bg += f'<path d="M-20,150 Q512,300 1044,150" fill="none" stroke="{SILVER_DEEP}" stroke-width="6"/>'
    import math

    for i, x in enumerate(range(80, 1000, 140)):
        y = 150 + 150 * math.sin(math.pi * (x + 20) / 1064) - 10
        bg += (
            f'<line x1="{x}" y1="{y - 10}" x2="{x}" y2="{y + 20}" stroke="{SILVER_DEEP}" stroke-width="4"/>'
            f'<ellipse cx="{x}" cy="{y + 70}" rx="46" ry="56" fill="{BUZZER if i % 2 == 0 else CHALK}"/>'
            f'<rect x="{x - 26}" y="{y + 12}" width="52" height="12" rx="4" fill="{INK}"/>'
            f'<rect x="{x - 26}" y="{y + 118}" width="52" height="12" rx="4" fill="{INK}"/>'
            f'<line x1="{x - 40}" y1="{y + 70}" x2="{x + 40}" y2="{y + 70}" stroke="{INK}" stroke-width="3" opacity="0.4"/>'
        )
    defs = radial("glowNM", [(0, CHALK, 0.28), (1, CHALK, 0)])
    bg += '<circle cx="512" cy="600" r="420" fill="url(#glowNM)"/>'
    stick = (
        f'<line x1="640" y1="1000" x2="760" y2="640" stroke="#C9A06A" stroke-width="12" stroke-linecap="round"/>'
        f'<path d="M700,820 Q720,700 790,620 Q812,610 812,640 Q770,720 744,830 Q722,860 700,820 Z" fill="#B5462A"/>'
        f'<path d="M724,790 L776,700 M740,810 L790,712" stroke="#7E2A16" stroke-width="7" stroke-linecap="round"/>'
        + paw(650, 930, 38)
    )
    band = f'<path d="M262,410 Q512,330 762,410" fill="none" stroke="{PLASTER}" stroke-width="34"/><path d="M262,410 Q512,330 762,410" fill="none" stroke="{BUZZER}" stroke-width="12" stroke-dasharray="30 22"/>'
    return defs, bg + corgi(("dot", "tongue", None), layers={"front": stick, "head": band})


def scooter():
    bg = f'<rect width="{S}" height="{S}" fill="#26324F"/>'
    for i, (y, c) in enumerate([(240, CHALK), (330, BUZZER), (700, CHALK), (800, SKY), (880, BUZZER)]):
        bg += f'<rect x="{-40 + i * 70}" y="{y}" width="{620 - i * 40}" height="16" rx="8" fill="{c}" opacity="0.55"/>'
        bg += f'<rect x="{560 + i * 30}" y="{y + 40}" width="{520}" height="10" rx="5" fill="{c}" opacity="0.35"/>'
    helmet = (
        f'<path d="M244,580 C224,232 800,232 780,580 L726,580 C722,460 628,404 512,404 C396,404 302,460 298,580 Z" fill="{PLASTER}" stroke="{INK}" stroke-width="10" stroke-linejoin="round"/>'
        f'<path d="M380,262 Q512,226 644,262 L630,300 Q512,268 394,300 Z" fill="{BUZZER}"/>'
        f'<rect x="228" y="540" width="86" height="60" rx="18" fill="{INK}"/><rect x="710" y="540" width="86" height="60" rx="18" fill="{INK}"/>'
        f'<path d="M314,600 Q512,770 710,600" fill="none" stroke="{INK}" stroke-width="10"/>'
        f'<circle cx="440" cy="332" r="46" fill="{SKY}" stroke="{INK}" stroke-width="10"/><circle cx="584" cy="332" r="46" fill="{SKY}" stroke="{INK}" stroke-width="10"/>'
        f'<path d="M486,332 L538,332" stroke="{INK}" stroke-width="10"/><circle cx="426" cy="318" r="10" fill="{PLASTER}"/><circle cx="570" cy="318" r="10" fill="{PLASTER}"/>'
    )
    return bg + corgi(("dot", "grin", "up"), layers={"head": helmet})


# ---------- knowledge series ----------


def detective():
    bg = f'<rect width="{S}" height="{S}" fill="#E7E1D6"/>'
    bg += "".join(f'<rect x="{x}" y="0" width="64" height="{S}" fill="{BROWN}" opacity="0.07"/>' for x in range(0, S, 160))
    bg += "".join(f'<rect x="0" y="{y}" width="{S}" height="64" fill="{BROWN}" opacity="0.07"/>' for y in range(0, S, 160))
    bg += f'<path d="M120,180 L330,120 L280,300 Z M760,860 L930,760 L900,950 Z" fill="{BUZZER}" opacity="0.18"/>'
    hat = (
        f'<path d="M300,352 Q300,170 512,160 Q724,170 724,352 Z" fill="#8A6A45"/>'
        + "".join(f'<path d="M{x},170 L{x},352" stroke="#6E5233" stroke-width="10"/>' for x in (390, 460, 530, 600, 670))
        + "".join(f'<path d="M300,{y} L724,{y}" stroke="#6E5233" stroke-width="8"/>' for y in (230, 290))
        + f'<path d="M268,350 Q512,300 756,350 L760,392 Q512,350 264,392 Z" fill="#6E5233"/>'
        f'<path d="M512,166 L512,140" stroke="#6E5233" stroke-width="16" stroke-linecap="round"/>'
    )
    glass = (
        f'<line x1="760" y1="940" x2="840" y2="1024" stroke="{BROWN}" stroke-width="40" stroke-linecap="round"/>'
        f'<circle cx="700" cy="860" r="104" fill="{SKY}" opacity="0.35"/><circle cx="700" cy="860" r="104" fill="none" stroke="{INK}" stroke-width="20"/>'
        f'<path d="M640,810 Q660,780 700,776" stroke="{PLASTER}" stroke-width="14" fill="none" stroke-linecap="round"/>'
    )
    return bg + corgi(("dot", "smirk", "raise"), layers={"head": hat, "front": glass})


def scientist():
    bg = f'<rect width="{S}" height="{S}" fill="#DCEEEF"/>'
    nodes = [(150, 220), (300, 140), (420, 240), (820, 200), (900, 340), (780, 420), (140, 700), (240, 860)]
    for a, b in [(0, 1), (1, 2), (3, 4), (4, 5), (6, 7)]:
        bg += f'<line x1="{nodes[a][0]}" y1="{nodes[a][1]}" x2="{nodes[b][0]}" y2="{nodes[b][1]}" stroke="{TEAL}" stroke-width="10" opacity="0.5"/>'
    for x, y in nodes:
        bg += f'<circle cx="{x}" cy="{y}" r="28" fill="{TEAL}" opacity="0.6"/>'
    coat = (
        f'<path d="M226,1024 C232,812 330,690 512,690 C694,690 792,812 798,1024 Z" fill="{PLASTER}"/>'
        f'<path d="M430,690 L512,860 L594,690 Z" fill="{SKY}"/>'
        f'<path d="M430,690 L392,770 L480,820 L512,860 Z M594,690 L632,770 L544,820 L512,860 Z" fill="#E6E9EE"/>'
        f'<path d="M512,860 L512,1024" stroke="#D3D7DE" stroke-width="6"/><rect x="600" y="880" width="90" height="70" rx="8" fill="#E6E9EE"/>'
        f'<rect x="612" y="862" width="10" height="50" rx="4" fill="{BUZZER}"/><rect x="632" y="868" width="10" height="44" rx="4" fill="{NAVY}"/>'
    )
    goggles = (
        f'<path d="M262,330 Q512,270 762,330" fill="none" stroke="{INK}" stroke-width="22"/>'
        f'<rect x="372" y="290" width="124" height="80" rx="36" fill="{CHALK}" stroke="{INK}" stroke-width="12"/>'
        f'<rect x="528" y="290" width="124" height="80" rx="36" fill="{CHALK}" stroke="{INK}" stroke-width="12"/>'
        f'<path d="M496,330 L528,330" stroke="{INK}" stroke-width="12"/>'
    )
    flask = (
        f'<path d="M286,760 L330,760 L330,830 L392,960 Q398,990 368,990 L248,990 Q218,990 224,960 L286,830 Z" fill="{PLASTER}" stroke="{INK}" stroke-width="9" stroke-linejoin="round"/>'
        f'<path d="M258,900 L358,900 L392,962 Q396,984 370,984 L246,984 Q220,984 226,962 Z" fill="{TEAL}"/>'
        f'<circle cx="290" cy="940" r="10" fill="{PLASTER}" opacity="0.8"/><circle cx="330" cy="920" r="7" fill="{PLASTER}" opacity="0.8"/>'
        + paw(338, 930, 34)
    )
    return bg + corgi(("wide", "o", "up"), layers={"body_replace": coat, "head": goggles, "front": flask})


def bookstore():
    bg = f'<rect width="{S}" height="{S}" fill="{FLOOR}"/>'
    cols = [NAVY, BUZZER, JADE, CHALK, TEAL, BROWN, SKY, VIOLET]
    r = rng("books")
    for shelf_y in (60, 380, 700):
        x = 0
        while x < S:
            w = r.randint(36, 70)
            h = r.randint(210, 280)
            bg += f'<rect x="{x}" y="{shelf_y + 290 - h}" width="{w - 6}" height="{h}" rx="4" fill="{r.choice(cols)}" opacity="0.32"/>'
            x += w
        bg += f'<rect x="0" y="{shelf_y + 290}" width="{S}" height="18" fill="{BROWN}" opacity="0.4"/>'
    cardigan = (
        f'<path d="M226,1024 C232,812 330,690 512,690 C694,690 792,812 798,1024 Z" fill="{AMBER}"/>'
        f'<path d="M420,690 L512,1024 L604,690 Z" fill="{CREAM}"/>'
        + "".join(f'<circle cx="{x}" cy="{y}" r="10" fill="{BROWN}"/>' for x, y in [(470, 820), (490, 900), (510, 980)])
    )
    glasses = (
        f'<circle cx="410" cy="470" r="62" fill="{PLASTER}" fill-opacity="0.18" stroke="{INK}" stroke-width="12"/>'
        f'<circle cx="614" cy="470" r="62" fill="{PLASTER}" fill-opacity="0.18" stroke="{INK}" stroke-width="12"/>'
        f'<path d="M472,462 Q512,440 552,462" fill="none" stroke="{INK}" stroke-width="12"/>'
    )
    books = (
        f'<rect x="560" y="890" width="300" height="60" rx="8" fill="{NAVY}"/><rect x="580" y="830" width="260" height="60" rx="8" fill="{BUZZER}"/>'
        f'<rect x="600" y="770" width="220" height="60" rx="8" fill="{JADE}"/><rect x="560" y="906" width="300" height="12" fill="{CREAM}" opacity="0.6"/>'
        f'<rect x="580" y="846" width="260" height="12" fill="{CREAM}" opacity="0.6"/><rect x="600" y="786" width="220" height="12" fill="{CREAM}" opacity="0.6"/>'
    )
    return bg + corgi(("dot", "smile", None), layers={"body_replace": cardigan, "head": glasses, "front": books})


# ---------- stage series ----------


def host():
    bg = f'<rect width="{S}" height="{S}" fill="{BOARD}"/>'
    defs = radial("spotH", [(0, CHALK, 0.55), (0.6, CHALK, 0.12), (1, CHALK, 0)])
    bg += f'<polygon points="380,-20 644,-20 900,1044 124,1044" fill="url(#spotH)"/>'
    bg += f'<ellipse cx="512" cy="1000" rx="380" ry="60" fill="{CHALK}" opacity="0.15"/>'
    for x in (110, 914):
        bg += f'<rect x="{x - 40}" y="80" width="80" height="44" rx="10" fill="{SILVER_DEEP}"/><circle cx="{x}" cy="124" r="22" fill="{CHALK}"/>'
    bow = (
        f'<path d="M512,712 L432,672 L432,756 Z M512,712 L592,672 L592,756 Z" fill="{BUZZER}" stroke="#A9331A" stroke-width="6" stroke-linejoin="round"/>'
        f'<circle cx="512" cy="712" r="22" fill="#A9331A"/>'
    )
    mic = (
        f'<rect x="250" y="800" width="48" height="230" rx="20" fill="{NAVY}"/>'
        f'<circle cx="274" cy="770" r="56" fill="{SILVER}"/>'
        + "".join(f'<path d="M226,{y} L322,{y}" stroke="{SILVER_DEEP}" stroke-width="5"/>' for y in (750, 770, 790))
        + f'<rect x="246" y="820" width="56" height="20" fill="{BUZZER}"/>' + paw(300, 880, 36)
        + f'<rect x="640" y="800" width="190" height="130" rx="14" fill="{PLASTER}" transform="rotate(8 735 865)"/>'
        f'<text x="735" y="890" font-family="jf-openhuninn-2.1" font-size="76" fill="{BUZZER}" text-anchor="middle" transform="rotate(8 735 865)">Q</text>'
        + paw(700, 930, 34)
    )
    return defs, bg + corgi(("wink", "grin", "up"), layers={"body": bow, "front": mic})


def neon():
    bg = f'<rect width="{S}" height="{S}" fill="{BOARD_DEEP}"/>'
    for i, (c, r) in enumerate([(MAGENTA, 460), (CYAN, 430)]):
        bg += f'<circle cx="512" cy="512" r="{r}" fill="none" stroke="{c}" stroke-width="{36 if i == 0 else 4}" opacity="{0.12 if i == 0 else 0.6}"/>'
    bg += "".join(
        f'<line x1="{x}" y1="880" x2="{512 + (x - 512) * 2.4}" y2="1044" stroke="{VIOLET}" stroke-width="3" opacity="0.6"/>'
        for x in range(32, 1024, 96)
    ) + "".join(f'<line x1="0" y1="{y}" x2="1024" y2="{y}" stroke="{VIOLET}" stroke-width="3" opacity="0.6"/>' for y in (880, 920, 975))
    art = corgi_line(("sparkle", "smile", None), stroke=CYAN, width=12, glow=[(CYAN, 34, 0.12), (CYAN, 16, 0.25)],
                     fill=BOARD_DEEP, accent=MAGENTA)
    return bg + art


def champion():
    bg = f'<rect width="{S}" height="{S}" fill="{NAVY}"/>' + disc("#2A3758", 440)
    import math

    leaves = ""
    for side in (1, -1):
        for i in range(9):
            a = math.radians(200 - i * 18) if side == 1 else math.radians(-20 + i * 18)
            x, y = 512 + 420 * math.cos(a), 560 + 420 * math.sin(a)
            rot = math.degrees(a) + (90 if side == 1 else -90)
            leaves += f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="22" ry="48" fill="{CHALK}" opacity="0.85" transform="rotate({rot:.0f} {x:.0f} {y:.0f})"/>'
    bg += leaves
    medal = (
        f'<path d="M430,690 L470,800 L512,780 L554,800 L594,690 Z" fill="{BUZZER}"/>'
        f'<circle cx="512" cy="840" r="62" fill="{CHALK}" stroke="#D9A73A" stroke-width="10"/>'
        f'<polygon points="{star(512, 842, 34, 15)}" fill="#D9A73A"/>'
    )
    trophy = (
        f'<path d="M640,760 L800,760 Q800,880 720,900 Q640,880 640,760 Z" fill="{CHALK}"/>'
        f'<path d="M640,780 Q590,780 600,830 Q610,860 650,862 M800,780 Q850,780 840,830 Q830,860 790,862" fill="none" stroke="{CHALK}" stroke-width="16"/>'
        f'<rect x="700" y="896" width="40" height="60" fill="#D9A73A"/><rect x="660" y="950" width="120" height="40" rx="8" fill="{INK}"/>'
        + paw(650, 930, 34)
    )
    return bg + corgi(("star", "grin", None), layers={"body": medal, "front": trophy})


# ---------- special series ----------


def space():
    bg = f'<rect width="{S}" height="{S}" fill="#151A33"/>'
    r = rng("space")
    bg += "".join(
        f'<circle cx="{r.randint(0, S)}" cy="{r.randint(0, S)}" r="{r.choice([2, 3, 3, 5])}" fill="{PLASTER}" opacity="{r.choice([0.4, 0.7, 1])}"/>'
        for _ in range(90)
    )
    bg += f'<circle cx="860" cy="200" r="90" fill="{AMBER}"/><ellipse cx="860" cy="200" rx="150" ry="30" fill="none" stroke="{CHALK}" stroke-width="12" transform="rotate(-18 860 200)"/>'
    bg += f'<circle cx="150" cy="860" r="60" fill="{TEAL}"/><circle cx="130" cy="840" r="14" fill="#246167"/>'
    suit_ = (
        f'<path d="M226,1024 C232,812 330,690 512,690 C694,690 792,812 798,1024 Z" fill="#E8EBF1"/>'
        f'<rect x="420" y="840" width="184" height="110" rx="16" fill="{SILVER}"/><circle cx="460" cy="880" r="14" fill="{BUZZER}"/>'
        f'<circle cx="500" cy="880" r="14" fill="{CHALK}"/><rect x="530" y="870" width="56" height="20" rx="6" fill="{TEAL}"/>'
        f'<path d="M286,820 L360,820" stroke="{BUZZER}" stroke-width="18"/><rect x="660" y="810" width="70" height="44" rx="6" fill="{NAVY}"/>'
    )
    helmet = (
        f'<circle cx="512" cy="470" r="380" fill="{SKY}" fill-opacity="0.12" stroke="{PLASTER}" stroke-width="16"/>'
        f'<path d="M270,300 A300,300 0 0 1 430,160" fill="none" stroke="{PLASTER}" stroke-width="26" stroke-linecap="round" opacity="0.7"/>'
        f'<path d="M300,700 Q512,800 724,700 L740,760 Q512,860 284,760 Z" fill="{SILVER}"/>'
    )
    return bg + corgi(("wide", "o", None), layers={"body_replace": suit_, "head": helmet})


def pixel():
    """Rasterise the base corgi at 32 px, cut it to a small palette and rebuild it from squares."""
    from PIL import Image

    base = svg(S, S, f'<rect width="{S}" height="{S}" fill="#2B2F55"/>' + corgi(("dot", "smile", None), blush=False))
    small = rasterize(base, 32, 32).convert("RGB").quantize(colors=7, method=Image.Quantize.MEDIANCUT).convert("RGB")
    cell = S // 32
    rects = []
    for y in range(32):
        for x in range(32):
            c = "#%02X%02X%02X" % small.getpixel((x, y))
            rects.append(f'<rect x="{x * cell}" y="{y * cell}" width="{cell}" height="{cell}" fill="{c}"/>')
    grid = "".join(f'<line x1="{i * cell}" y1="0" x2="{i * cell}" y2="{S}" stroke="#000" stroke-width="1" opacity="0.06"/>' for i in range(33))
    grid += "".join(f'<line x1="0" y1="{i * cell}" x2="{S}" y2="{i * cell}" stroke="#000" stroke-width="1" opacity="0.06"/>' for i in range(33))
    hud = (
        f'<rect x="{cell}" y="{cell}" width="{cell * 3}" height="{cell * 3}" fill="{BUZZER}"/>'
        f'<rect x="{cell * 5}" y="{cell}" width="{cell * 3}" height="{cell * 3}" fill="{BUZZER}"/>'
        f'<rect x="{cell * 9}" y="{cell}" width="{cell * 3}" height="{cell * 3}" fill="{BUZZER}" opacity="0.35"/>'
        f'<rect x="{cell * 26}" y="{cell}" width="{cell * 5}" height="{cell * 2}" fill="{CHALK}"/>'
    )
    return "".join(rects) + grid + hud


def mono():
    bg = f'<rect width="{S}" height="{S}" fill="{PLASTER}"/><rect x="512" y="0" width="512" height="{S}" fill="{INK}"/>'
    # left half: black line art on white; right half: white line art on black (same pose split down the middle)
    left = corgi_line(("dot", "flat", None), stroke=INK, width=16, fill=PLASTER)
    right = corgi_line(("dot", "flat", None), stroke=PLASTER, width=16, fill=INK)
    defs = '<clipPath id="monoL"><rect width="512" height="1024"/></clipPath><clipPath id="monoR"><rect x="512" width="512" height="1024"/></clipPath>'
    return defs, bg + f'<g clip-path="url(#monoL)">{left}</g><g clip-path="url(#monoR)">{right}</g>'


AVATARS = [
    # id, function, zh name, en name, series, rarity, zh desc, en desc
    ("avatar-corgi-classic", classic, "經典柯基", "Classic Corgi", "basic", "common", "繫著黃色領巾的招牌柯基。", "The signature corgi in a yellow neckerchief."),
    ("avatar-corgi-smile", smiley, "微笑柯基", "Smiling Corgi", "basic", "common", "笑到眼睛瞇成一條線。", "Smiling so hard its eyes disappear."),
    ("avatar-corgi-calm", calm, "冷靜柯基", "Calm Corgi", "basic", "common", "先喝口茶，答案自然就來。", "Sip some tea; the answer will come."),
    ("avatar-corgi-commuter", commuter, "通勤柯基", "Commuter Corgi", "city", "rare", "耳機一戴，捷運上也能刷題。", "Headphones on, quiz time on the metro."),
    ("avatar-corgi-coffee", coffee, "咖啡柯基", "Coffee Corgi", "city", "rare", "第一杯咖啡下肚才開機。", "Boots up after the first coffee."),
    ("avatar-corgi-suit", suit, "西裝柯基", "Suited Corgi", "city", "epic", "上班西裝筆挺，下班照樣搶答。", "Sharp suit by day, buzzer by night."),
    ("avatar-corgi-boba", boba, "珍奶柯基", "Bubble Tea Corgi", "taiwan", "rare", "半糖少冰，珍珠加倍。", "Half sugar, light ice, double pearls."),
    ("avatar-corgi-night-market", night_market, "夜市柯基", "Night Market Corgi", "taiwan", "rare", "一手香腸，一手搶答鈴。", "Sausage in one paw, buzzer in the other."),
    ("avatar-corgi-scooter", scooter, "機車柯基", "Scooter Corgi", "taiwan", "epic", "安全帽戴好，出發去答題。", "Helmet on, off to quiz."),
    ("avatar-corgi-detective", detective, "偵探柯基", "Detective Corgi", "knowledge", "rare", "線索都在題目裡。", "The clues are all in the question."),
    ("avatar-corgi-scientist", scientist, "科學家柯基", "Scientist Corgi", "knowledge", "rare", "假設、實驗、答對。", "Hypothesis, experiment, correct."),
    ("avatar-corgi-bookstore", bookstore, "書店柯基", "Bookshop Corgi", "knowledge", "epic", "住在書店裡的那隻柯基。", "The corgi who lives in the bookshop."),
    ("avatar-corgi-host", host, "主持人柯基", "Host Corgi", "stage", "epic", "下一題，準備好了嗎？", "Ready for the next question?"),
    ("avatar-corgi-neon", neon, "霓虹柯基", "Neon Corgi", "stage", "epic", "在霓虹燈下發光。", "Glowing under the neon."),
    ("avatar-corgi-champion", champion, "冠軍柯基", "Champion Corgi", "stage", "legendary", "獎盃與獎牌都到手。", "Trophy and medal in hand."),
    ("avatar-corgi-space", space, "太空柯基", "Space Corgi", "special", "epic", "在軌道上也要答題。", "Quizzing in orbit."),
    ("avatar-corgi-pixel", pixel, "像素柯基", "Pixel Corgi", "special", "rare", "32 × 32 的復古柯基。", "A retro corgi in 32 by 32."),
    ("avatar-corgi-mono", mono, "黑白極簡柯基", "Monochrome Corgi", "special", "epic", "一半白、一半黑的線條柯基。", "A line corgi, half white, half black."),
]


def build(writer):
    out = []
    for item_id, fn, zh, en, series, rarity, dzh, den in AVATARS:
        res = fn()
        defs, body = res if isinstance(res, tuple) else ("", res)
        doc = svg(S, S, body, defs)
        files = writer.render("avatar", item_id, doc, {"full": (1024, 1024), "thumb": (256, 256), "icon": (96, 96)})
        out.append({"id": item_id, "type": "avatar", "name_zh": zh, "name_en": en, "series": series, "rarity": rarity,
                    "desc_zh": dzh, "desc_en": den, **files})
    return out
