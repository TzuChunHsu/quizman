"""逛三園 (Category Survival) art: 40 category covers, mode entry art, mode icons, elimination effect, champion badge,
FINAL DUEL banner, champion share-card art and 8 achievement badge drafts.

Every category shares one identity: a garden gate (the 園 of 逛三園) framing that category's own icon. Covers carry no
text, so the category list can change in the CMS without new art. All of this is draft art for the Owner to review.
"""

from __future__ import annotations

import math

from corgi import FLAT, corgi
from lib import (AMBER, BLUSH, BOARD, BOARD_DEEP, BROWN, BUZZER, CHALK, CREAM, CYAN, FLOOR, FUR, FUR_DEEP, INK,
                 INK_SOFT, JADE, LEAF, MAGENTA, MINT, NAVY, NAVY_SOFT, PINK, PLASTER, SILVER, SILVER_DEEP, SKY, TEAL,
                 VIOLET, poly, radial, rasterize, rng, star, svg, text)

# ----------------------------------------------------------------------------------------------- icons
# Each icon is drawn in a 200 x 200 box centred on (0, 0).


def i_paw(c=INK):
    return (f'<ellipse cx="0" cy="30" rx="52" ry="44" fill="{c}"/>'
            + "".join(f'<ellipse cx="{x}" cy="{y}" rx="20" ry="26" fill="{c}" transform="rotate({r} {x} {y})"/>'
                      for x, y, r in [(-62, -24, -20), (-24, -62, -6), (24, -62, 6), (62, -24, 20)]))


def i_fruit():
    return (f'<path d="M0,-50 C60,-80 90,-10 70,40 C55,80 20,90 0,76 C-20,90 -55,80 -70,40 C-90,-10 -60,-80 0,-50 Z" fill="{BUZZER}"/>'
            f'<path d="M0,-50 Q4,-80 16,-92" stroke="{BROWN}" stroke-width="10" fill="none" stroke-linecap="round"/>'
            f'<path d="M10,-74 Q50,-104 70,-70 Q40,-54 10,-74 Z" fill="{LEAF}"/><ellipse cx="-36" cy="-14" rx="12" ry="20" fill="{PLASTER}" opacity="0.5"/>')


def i_carrot():
    return (f'<path d="M-30,-40 L40,-50 Q50,-10 -60,90 Q-70,96 -66,84 Z" fill="{AMBER}" transform="rotate(10)"/>'
            f'<path d="M30,-50 Q20,-90 40,-100 Q46,-70 46,-56 M40,-52 Q70,-90 90,-80 Q70,-60 50,-46 M44,-46 Q90,-60 96,-40 Q70,-30 46,-40" fill="{LEAF}" stroke="{LEAF}" stroke-width="10" stroke-linejoin="round"/>'
            f'<path d="M-10,-10 L14,-14 M-30,30 L-8,24" stroke="{FUR_DEEP}" stroke-width="6" stroke-linecap="round"/>')


def i_flag():
    return (f'<rect x="-70" y="-90" width="10" height="180" rx="5" fill="{INK}"/>'
            f'<path d="M-60,-84 Q0,-104 40,-84 Q80,-64 90,-84 L90,10 Q80,30 40,10 Q0,-10 -60,10 Z" fill="{SKY}"/>'
            f'<path d="M-60,-38 Q0,-58 40,-38 Q80,-18 90,-38 L90,-26 Q80,-6 40,-26 Q0,-46 -60,-26 Z" fill="{PLASTER}"/>')


def i_pin():
    return (f'<path d="M0,96 C-20,50 -70,10 -70,-30 A70,70 0 1 1 70,-30 C70,10 20,50 0,96 Z" fill="{BUZZER}"/>'
            f'<path d="M-30,-10 L-30,-44 L0,-70 L30,-44 L30,-10 Z" fill="{PLASTER}"/><rect x="-10" y="-34" width="20" height="24" fill="{BUZZER}"/>')


def i_torii():
    return (f'<path d="M-96,-70 Q0,-90 96,-70 L90,-50 Q0,-66 -90,-50 Z" fill="{BUZZER}"/>'
            f'<rect x="-80" y="-30" width="160" height="16" fill="{BUZZER}"/><rect x="-62" y="-56" width="20" height="150" fill="{BUZZER}"/>'
            f'<rect x="42" y="-56" width="20" height="150" fill="{BUZZER}"/><rect x="-6" y="-50" width="12" height="24" fill="{BUZZER}"/>')


def i_star_badge():
    return (f'<path d="M-70,-80 L70,-80 L70,10 Q70,70 0,96 Q-70,70 -70,10 Z" fill="{NAVY}"/>'
            f'<polygon points="{star(0, -6, 52, 22)}" fill="{PLASTER}"/>')


def i_dome():
    return (f'<rect x="-90" y="50" width="180" height="20" fill="{PLASTER}"/><rect x="-80" y="0" width="160" height="50" fill="{PLASTER}"/>'
            + "".join(f'<rect x="{x}" y="6" width="12" height="40" fill="{SILVER}"/>' for x in range(-70, 75, 28))
            + f'<path d="M-56,0 A56,60 0 0 1 56,0 Z" fill="{PLASTER}"/><rect x="-4" y="-90" width="8" height="34" fill="{PLASTER}"/>'
            f'<rect x="-100" y="70" width="200" height="16" fill="{SILVER}"/>')


def i_skewer():
    return (f'<line x1="-90" y1="90" x2="80" y2="-80" stroke="{BROWN}" stroke-width="8" stroke-linecap="round"/>'
            + "".join(f'<rect x="{x - 26}" y="{-x - 22}" width="52" height="44" rx="14" fill="{c}" transform="rotate(-45 {x} {-x})"/>'
                      for x, c in [(-40, FUR_DEEP), (0, AMBER), (40, FUR_DEEP)]))


def i_cup():
    return (f'<path d="M-50,-50 L50,-50 L40,90 L-40,90 Z" fill="{CREAM}"/><rect x="-60" y="-66" width="120" height="20" rx="8" fill="{PLASTER}" stroke="{INK}" stroke-width="4"/>'
            f'<rect x="-46" y="0" width="92" height="20" fill="{TEAL}"/><path d="M10,-66 L30,-110" stroke="{BUZZER}" stroke-width="14" stroke-linecap="round"/>')


def i_egg():
    return (f'<path d="M-80,10 Q-90,-60 -20,-70 Q30,-96 70,-50 Q100,-10 70,40 Q40,90 -20,70 Q-80,70 -80,10 Z" fill="{PLASTER}"/>'
            f'<circle cx="0" cy="0" r="36" fill="{CHALK}"/><ellipse cx="-12" cy="-12" rx="10" ry="6" fill="{PLASTER}" opacity="0.7"/>')


def i_cake():
    return (f'<path d="M-80,60 L80,60 L80,-10 L-80,20 Z" fill="{CREAM}"/><path d="M-80,20 L80,-10 L80,10 L-80,40 Z" fill="{PINK}"/>'
            f'<path d="M-80,20 L80,-10 Q90,-40 60,-46 L-80,20" fill="{PLASTER}"/><circle cx="40" cy="-52" r="18" fill="{BUZZER}"/>'
            f'<rect x="-84" y="60" width="168" height="10" rx="4" fill="{SILVER}"/>')


def i_pot():
    return (f'<path d="M-90,-10 L90,-10 L76,70 Q70,90 50,90 L-50,90 Q-70,90 -76,70 Z" fill="{SILVER_DEEP}"/>'
            f'<rect x="-100" y="-24" width="200" height="20" rx="10" fill="{SILVER}"/>'
            f'<circle cx="-40" cy="-30" r="16" fill="{BUZZER}"/><rect x="-10" y="-46" width="36" height="22" rx="6" fill="{CREAM}"/><circle cx="50" cy="-34" r="14" fill="{LEAF}"/>'
            + "".join(f'<path d="M{x},-60 q-14,-20 0,-40" stroke="{SILVER}" stroke-width="8" fill="none" stroke-linecap="round"/>' for x in (-30, 10, 50)))


def i_icecream():
    return (f'<polygon points="-46,-10 46,-10 0,96" fill="{AMBER}"/>'
            f'<path d="M-30,10 L20,60 M30,10 L-20,60" stroke="{FUR_DEEP}" stroke-width="5"/>'
            f'<circle cx="-24" cy="-30" r="36" fill="{PINK}"/><circle cx="24" cy="-30" r="36" fill="{MINT}"/><circle cx="0" cy="-70" r="34" fill="{CREAM}"/>'
            f'<circle cx="6" cy="-104" r="10" fill="{BUZZER}"/>')


def i_fish():
    return (f'<path d="M-70,0 Q-20,-60 50,-20 L90,-56 L86,0 L90,56 L50,20 Q-20,60 -70,0 Z" fill="{SKY}"/>'
            f'<circle cx="-36" cy="-8" r="9" fill="{INK}"/><path d="M-6,-30 Q8,0 -6,30" stroke="{PLASTER}" stroke-width="6" fill="none"/>')


def i_bug():
    return (f'<circle cx="0" cy="-60" r="26" fill="{INK}"/><path d="M-12,-80 Q-30,-104 -40,-100 M12,-80 Q30,-104 40,-100" stroke="{INK}" stroke-width="6" fill="none"/>'
            f'<ellipse cx="0" cy="10" rx="70" ry="80" fill="{BUZZER}"/><line x1="0" y1="-70" x2="0" y2="90" stroke="{INK}" stroke-width="6"/>'
            + "".join(f'<circle cx="{x}" cy="{y}" r="13" fill="{INK}"/>' for x, y in [(-34, -10), (34, -10), (-30, 40), (30, 40), (-14, 70), (14, 70)]))


def i_bird():
    return (f'<path d="M-80,30 Q-60,-60 20,-50 Q60,-46 70,-10 L100,-4 L70,8 Q60,70 -20,70 Q-60,70 -80,30 Z" fill="{TEAL}"/>'
            f'<path d="M-40,10 Q0,-30 30,10 Q0,40 -40,10 Z" fill="{MINT}"/><circle cx="40" cy="-24" r="8" fill="{INK}"/>'
            f'<path d="M-20,70 L-30,96 M10,70 L4,96" stroke="{INK}" stroke-width="6" stroke-linecap="round"/>')


def i_flower():
    return ("".join(f'<ellipse cx="0" cy="-44" rx="26" ry="44" fill="{PINK}" transform="rotate({a})"/>' for a in range(0, 360, 60))
            + f'<circle cx="0" cy="0" r="26" fill="{CHALK}"/>')


def i_tree():
    return (f'<rect x="-14" y="20" width="28" height="80" fill="{BROWN}"/>'
            f'<circle cx="0" cy="-40" r="60" fill="{LEAF}"/><circle cx="-50" cy="0" r="40" fill="{JADE}"/><circle cx="50" cy="0" r="40" fill="{JADE}"/>')


def i_chair():
    return (f'<rect x="-50" y="-90" width="100" height="100" rx="14" fill="{AMBER}"/><rect x="-60" y="10" width="120" height="24" rx="8" fill="{FUR_DEEP}"/>'
            f'<path d="M-50,34 L-60,96 M50,34 L60,96" stroke="{BROWN}" stroke-width="12" stroke-linecap="round"/>')


def i_pencil():
    return (f'<g transform="rotate(-40)"><rect x="-20" y="-90" width="40" height="140" fill="{CHALK}"/><rect x="-20" y="-104" width="40" height="18" rx="4" fill="{PINK}"/>'
            f'<rect x="-20" y="-88" width="40" height="8" fill="{SILVER}"/><polygon points="-20,50 20,50 0,96" fill="{CREAM}"/><polygon points="-7,80 7,80 0,96" fill="{INK}"/></g>')


def i_tv():
    return (f'<rect x="-90" y="-60" width="180" height="120" rx="16" fill="{INK}"/><rect x="-76" y="-46" width="152" height="92" rx="8" fill="{SKY}"/>'
            f'<path d="M-30,-90 L0,-62 L30,-90" stroke="{INK}" stroke-width="8" fill="none"/><rect x="-40" y="62" width="80" height="12" rx="6" fill="{INK}"/>')


def i_shirt():
    return (f'<path d="M-36,-80 Q0,-60 36,-80 L96,-50 L72,0 L50,-12 L50,90 L-50,90 L-50,-12 L-72,0 L-96,-50 Z" fill="{SKY}"/>'
            f'<path d="M-36,-80 Q0,-50 36,-80" stroke="{NAVY}" stroke-width="8" fill="none"/>')


def i_bus():
    return (f'<rect x="-90" y="-70" width="180" height="130" rx="20" fill="{CHALK}"/><rect x="-74" y="-54" width="148" height="56" rx="8" fill="{SKY}"/>'
            f'<circle cx="-50" cy="64" r="20" fill="{INK}"/><circle cx="50" cy="64" r="20" fill="{INK}"/>'
            f'<circle cx="-60" cy="30" r="10" fill="{PLASTER}"/><circle cx="60" cy="30" r="10" fill="{PLASTER}"/>')


def i_hardhat():
    return (f'<path d="M-80,30 Q-80,-80 0,-80 Q80,-80 80,30 Z" fill="{AMBER}"/><rect x="-100" y="24" width="200" height="22" rx="10" fill="{FUR_DEEP}"/>'
            f'<rect x="-12" y="-80" width="24" height="104" fill="{CHALK}"/>')


def i_play():
    return (f'<rect x="-90" y="-70" width="180" height="140" rx="30" fill="{MAGENTA}"/><polygon points="-24,-36 40,0 -24,36" fill="{PLASTER}"/>'
            f'<polygon points="{star(70, -70, 26, 10, 4, 0)}" fill="{CHALK}"/>')


def i_reel():
    return (f'<circle cx="0" cy="0" r="90" fill="{INK}"/><circle cx="0" cy="0" r="16" fill="{SILVER}"/>'
            + "".join(f'<circle cx="{50 * math.cos(a)}" cy="{50 * math.sin(a)}" r="22" fill="{SILVER}"/>' for a in [k * math.pi / 3 for k in range(6)]))


def i_mic():
    return (f'<rect x="-30" y="-90" width="60" height="100" rx="30" fill="{SILVER}"/>'
            + "".join(f'<line x1="-30" y1="{y}" x2="30" y2="{y}" stroke="{SILVER_DEEP}" stroke-width="4"/>' for y in (-60, -40, -20))
            + f'<path d="M-50,-10 Q-50,40 0,40 Q50,40 50,-10" stroke="{INK}" stroke-width="10" fill="none"/>'
            f'<rect x="-6" y="40" width="12" height="40" fill="{INK}"/><rect x="-36" y="80" width="72" height="12" rx="6" fill="{INK}"/>')


def i_guitar():
    return (f'<g transform="rotate(35)"><rect x="-8" y="-100" width="16" height="110" fill="{BROWN}"/><rect x="-14" y="-110" width="28" height="22" rx="4" fill="{INK}"/>'
            f'<circle cx="0" cy="30" r="40" fill="{AMBER}"/><circle cx="0" cy="66" r="48" fill="{AMBER}"/><circle cx="0" cy="40" r="14" fill="{INK}"/>'
            f'<rect x="-20" y="80" width="40" height="8" fill="{INK}"/></g>')


def i_ball():
    return (f'<circle cx="0" cy="0" r="88" fill="{PLASTER}" stroke="{INK}" stroke-width="6"/><polygon points="{poly(0, 0, 32, 5)}" fill="{INK}"/>'
            + "".join(f'<line x1="{32 * math.cos(a)}" y1="{32 * math.sin(a)}" x2="{88 * math.cos(a)}" y2="{88 * math.sin(a)}" stroke="{INK}" stroke-width="6"/>'
                      for a in [math.radians(-90 + k * 72) for k in range(5)]))


def i_dice():
    return (f'<rect x="-80" y="-80" width="160" height="160" rx="30" fill="{PLASTER}" stroke="{INK}" stroke-width="8"/>'
            + "".join(f'<circle cx="{x}" cy="{y}" r="15" fill="{BUZZER if (x, y) == (0, 0) else INK}"/>' for x, y in [(-42, -42), (42, -42), (0, 0), (-42, 42), (42, 42)]))


def i_heart():
    return f'<path d="M0,90 C-60,40 -100,0 -100,-40 C-100,-90 -30,-100 0,-50 C30,-100 100,-90 100,-40 C100,0 60,40 0,90 Z" fill="{BUZZER}"/>'


def i_element():
    return (f'<rect x="-84" y="-84" width="168" height="168" rx="12" fill="{PLASTER}" stroke="{TEAL}" stroke-width="10"/>'
            f'<circle cx="0" cy="0" r="16" fill="{TEAL}"/><ellipse cx="0" cy="0" rx="60" ry="24" fill="none" stroke="{TEAL}" stroke-width="5"/>'
            f'<ellipse cx="0" cy="0" rx="60" ry="24" fill="none" stroke="{TEAL}" stroke-width="5" transform="rotate(60)"/>'
            f'<ellipse cx="0" cy="0" rx="60" ry="24" fill="none" stroke="{TEAL}" stroke-width="5" transform="rotate(-60)"/>')


def i_dino():
    return (f'<path d="M-96,60 Q-60,40 -40,0 Q-30,-40 0,-40 L20,-80 Q40,-100 70,-90 Q96,-80 90,-60 L60,-56 L40,-30 Q60,0 50,40 L50,90 L30,90 L26,50 L-10,50 L-14,90 L-34,90 L-30,50 Q-60,70 -96,60 Z" fill="{JADE}"/>'
            f'<circle cx="62" cy="-74" r="6" fill="{INK}"/>' + "".join(f'<polygon points="{x},-36 {x + 12},-58 {x + 24},-36" fill="{LEAF}"/>' for x in (-30, -6)))


def i_gem():
    return (f'<polygon points="-60,-60 60,-60 96,-20 0,96 -96,-20" fill="{CYAN}"/>'
            f'<polygon points="-60,-60 60,-60 30,-20 -30,-20" fill="{PLASTER}" opacity="0.6"/><polygon points="-30,-20 30,-20 0,96" fill="{SKY}"/>')


def i_code():
    return (f'<path d="M-40,-60 L-96,0 L-40,60 M40,-60 L96,0 L40,60" stroke="{TEAL}" stroke-width="20" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'
            f'<line x1="18" y1="-80" x2="-18" y2="80" stroke="{CHALK}" stroke-width="18" stroke-linecap="round"/>')


def i_lights():
    out = f'<path d="M-100,-60 Q0,10 100,-60" stroke="{INK_SOFT}" stroke-width="5" fill="none"/>'
    for k in range(5):
        x = -80 + k * 40
        y = -60 + 70 * math.sin(math.pi * (x + 100) / 200) * 0.5 + 14
        out += f'<circle cx="{x}" cy="{y}" r="16" fill="{CHALK if k % 2 else BUZZER}"/>'
    out += (f'<path d="M-60,40 L60,40 Q56,96 0,96 Q-56,96 -60,40 Z" fill="{PLASTER}"/><path d="M-30,30 Q0,0 30,30" stroke="{BROWN}" stroke-width="8" fill="none"/>')
    return out


def i_train():
    return (f'<rect x="-70" y="-90" width="140" height="160" rx="30" fill="{SILVER}"/><rect x="-54" y="-70" width="108" height="64" rx="10" fill="{NAVY}"/>'
            f'<rect x="-70" y="10" width="140" height="14" fill="{TEAL}"/><circle cx="-40" cy="44" r="10" fill="{CHALK}"/><circle cx="40" cy="44" r="10" fill="{CHALK}"/>'
            f'<path d="M-50,70 L-70,100 M50,70 L70,100" stroke="{INK}" stroke-width="8" stroke-linecap="round"/>')


def i_basket():
    return (f'<path d="M-50,-20 Q-40,-90 0,-90 Q40,-90 50,-20" stroke="{INK}" stroke-width="10" fill="none"/>'
            f'<path d="M-96,-20 L96,-20 L76,90 L-76,90 Z" fill="{BUZZER}"/>'
            + "".join(f'<line x1="{x}" y1="-10" x2="{x * 0.8}" y2="80" stroke="{PLASTER}" stroke-width="6" opacity="0.6"/>' for x in (-50, 0, 50))
            + f'<rect x="-40" y="-60" width="34" height="44" rx="6" fill="{SKY}"/><circle cx="30" cy="-36" r="22" fill="{CHALK}"/>')


def i_mountain():
    return (f'<circle cx="50" cy="-50" r="30" fill="{CHALK}"/><polygon points="-100,90 -20,-60 30,10 60,-20 100,90" fill="{JADE}"/>'
            f'<polygon points="-20,-60 -40,-22 -26,-30 -12,-18 2,-36" fill="{PLASTER}"/>')


def i_default():
    """Generic cover for a category whose own art is not drawn yet: the three gardens together."""
    return place(i_paw(FUR_DEEP), -62, 30, 0.42) + place(i_fruit(), 0, -40, 0.42) + place(i_carrot(), 62, 30, 0.42)


CATEGORIES = [
    ("animals", "動物", i_paw, "#E8D6B3", "garden"), ("fruits", "水果", i_fruit, "#F9D9CF", "garden"),
    ("vegetables", "蔬菜", i_carrot, "#D9ECCF", "garden"), ("countries", "國家", i_flag, "#DCE8F2", ""),
    ("taiwan-cities", "台灣縣市", i_pin, "#F5E3D8", ""), ("japan-cities", "日本城市", i_torii, "#F4E9E2", ""),
    ("us-states", "美國州", i_star_badge, "#E2E6F0", ""), ("world-capitals", "世界首都", i_dome, "#C9D6EA", ""),
    ("taiwan-snacks", "台灣小吃", i_skewer, "#F6E1C2", ""), ("drinks", "飲料", i_cup, "#DCEFEA", ""),
    ("breakfast", "早餐", i_egg, "#F8EBC8", ""), ("desserts", "甜點", i_cake, "#F7DDE4", ""),
    ("hotpot", "火鍋料", i_pot, "#F2D3C9", ""), ("ice-desserts", "冰品", i_icecream, "#DDF0F4", ""),
    ("sea-life", "海洋生物", i_fish, "#CFE3F2", ""), ("insects", "昆蟲", i_bug, "#E4EED2", ""),
    ("birds", "鳥類", i_bird, "#E6F1EC", ""), ("flowers", "花卉", i_flower, "#F6E3EE", ""),
    ("trees", "樹木", i_tree, "#DDEBD5", ""), ("furniture", "家具", i_chair, "#EFE4D6", ""),
    ("stationery", "文具", i_pencil, "#F1EEDF", ""), ("appliances", "家電", i_tv, "#E3E7EE", ""),
    ("clothing", "服裝", i_shirt, "#E5ECF6", ""), ("vehicles", "交通工具", i_bus, "#F6EDD0", ""),
    ("jobs", "職業", i_hardhat, "#F3E6D0", ""), ("animation", "動畫", i_play, "#F4DDEA", ""),
    ("movies", "電影", i_reel, "#DEDDE6", ""), ("singers", "歌手", i_mic, "#E7E1F0", ""),
    ("instruments", "樂器", i_guitar, "#F2E4D3", ""), ("sports", "運動", i_ball, "#D7EAD9", ""),
    ("board-games", "桌遊", i_dice, "#ECE6DA", ""), ("body-organs", "人體器官", i_heart, "#F5DCDC", ""),
    ("chemical-elements", "化學元素", i_element, "#D8ECEC", ""), ("dinosaurs", "恐龍", i_dino, "#E2ECD4", ""),
    ("gems", "寶石", i_gem, "#DCEFF5", ""), ("programming-languages", "程式語言", i_code, "#1E2433", "dark"),
    ("night-market-food", "夜市美食", i_lights, "#2A2E45", "dark"), ("mrt-stations", "捷運站", i_train, "#DEE6EE", ""),
    ("convenience-store", "便利商店商品", i_basket, "#F1E6DC", ""), ("taiwan-sights", "台灣景點", i_mountain, "#D8E8EC", ""),
]


def gate(strong=False, col=INK):
    """The 逛三園 garden gate: two posts and an arch, with an empty sign board for the three garden categories."""
    out = (f'<path d="M300,700 L300,250 Q640,40 980,250 L980,700" fill="none" stroke="{col}" stroke-width="22" stroke-linejoin="round" opacity="0.9"/>'
           f'<rect x="276" y="300" width="48" height="400" rx="10" fill="{col}" opacity="0.9"/><rect x="956" y="300" width="48" height="400" rx="10" fill="{col}" opacity="0.9"/>')
    if strong:
        out += (f'<rect x="520" y="80" width="240" height="78" rx="14" fill="{CREAM}" stroke="{col}" stroke-width="10"/>'
                f'<line x1="560" y1="120" x2="720" y2="120" stroke="{col}" stroke-width="10" stroke-linecap="round" opacity="0.35"/>'
                + "".join(f'<circle cx="{x}" cy="{y}" r="18" fill="{LEAF}"/>' for x, y in [(300, 250), (330, 214), (980, 250), (950, 214)]))
    return out


def place(icon, x, y, s, rot=0):
    return f'<g transform="translate({x},{y}) rotate({rot}) scale({s})">{icon}</g>'


def category_cover(slug, icon_fn, bg, kind):
    dark = kind == "dark"
    col = PLASTER if dark else INK
    r = rng("cat-" + slug)
    body = f'<rect width="1280" height="720" fill="{bg}"/><rect y="640" width="1280" height="80" fill="{col}" opacity="0.08"/>'
    for _ in range(14):
        body += f'<circle cx="{r.randint(20, 1260)}" cy="{r.randint(20, 700)}" r="{r.randint(4, 9)}" fill="{col}" opacity="0.12"/>'
    body += gate(kind == "garden", col)
    ic = icon_fn()
    body += place(ic, 640, 430, 1.9)
    body += place(ic, 160, 520, 0.8, -12) + place(ic, 1120, 500, 0.9, 10)
    return body


def category_icon(icon_fn, bg, kind):
    col = PLASTER if kind == "dark" else INK
    return (f'<rect width="256" height="256" rx="56" fill="{bg}"/>'
            f'<path d="M48,236 L48,96 Q128,20 208,96 L208,236" fill="none" stroke="{col}" stroke-width="10" opacity="0.85"/>'
            + place(icon_fn(), 128, 150, 0.72))


# ----------------------------------------------------------------------------------------------- mode art


def mode_entry():
    defs = radial("seSky", [(0, "#FFF7E8", 1), (1, "#F2E3C4", 1)], cy="30%", r="80%")
    body = f'<rect width="1280" height="720" fill="url(#seSky)"/>'
    body += f'<path d="M0,560 Q640,500 1280,560 L1280,720 L0,720 Z" fill="{LEAF}"/>'
    # three paths into three gates
    for gx, ic in ((260, i_paw(FUR_DEEP)), (640, i_fruit()), (1020, i_carrot())):
        body += (f'<path d="M{gx - 110},560 L{gx - 110},300 Q{gx},210 {gx + 110},300 L{gx + 110},560" fill="none" stroke="{INK}" stroke-width="16"/>'
                 f'<rect x="{gx - 122}" y="320" width="24" height="240" rx="6" fill="{INK}"/><rect x="{gx + 98}" y="320" width="24" height="240" rx="6" fill="{INK}"/>'
                 f'<circle cx="{gx}" cy="400" r="78" fill="{PLASTER}"/>' + place(ic, gx, 400, 0.62)
                 + f'<path d="M{gx - 60},720 L{gx - 30},560 L{gx + 30},560 L{gx + 60},720 Z" fill="#E9D7B0"/>')
    body += f'<g transform="translate(470,430) scale(0.33)">{corgi(("wide", "tongue", None), FLAT, with_body=True)}</g>'
    return svg(1280, 720, body, defs)


def icon_survival():
    return svg(256, 256, f'<rect width="256" height="256" rx="56" fill="{INK}"/>'
               f'<path d="M128,40 L208,70 L208,130 Q208,196 128,224 Q48,196 48,130 L48,70 Z" fill="{JADE}"/>'
               + place(i_heart(), 128, 128, 0.5))


def icon_first_out():
    return svg(256, 256, f'<rect width="256" height="256" rx="56" fill="{BUZZER}"/>'
               f'<circle cx="128" cy="128" r="84" fill="none" stroke="{PLASTER}" stroke-width="10"/>'
               + place(f'<path d="M0,90 C-60,40 -100,0 -100,-40 C-100,-90 -30,-100 0,-50 C30,-100 100,-90 100,-40 C100,0 60,40 0,90 Z" fill="{PLASTER}"/>', 128, 132, 0.46)
               + f'<polygon points="136,72 104,134 126,134 116,184 154,116 132,116 146,72" fill="{BUZZER}"/>')


def elim_frame(t):
    """A player card cracks, tilts and fades. 256 px, 10 frames."""
    tilt = 18 * t
    fall = 60 * t * t
    op = max(0.0, 1 - max(0.0, t - 0.4) / 0.6)
    crack = min(1.0, t * 3)
    card = (f'<rect x="58" y="48" width="140" height="160" rx="20" fill="{PLASTER}" stroke="{INK}" stroke-width="6"/>'
            f'<circle cx="128" cy="110" r="34" fill="{FUR}"/><rect x="88" y="160" width="80" height="16" rx="8" fill="{SILVER}"/>')
    cr = (f'<path d="M150,48 L134,96 L150,120 L118,160 L130,208" fill="none" stroke="{INK}" stroke-width="5" stroke-linejoin="round" '
          f'stroke-dasharray="260" stroke-dashoffset="{260 * (1 - crack)}"/>')
    x = (f'<g opacity="{min(1.0, t * 2.5)}"><circle cx="196" cy="60" r="26" fill="{BUZZER}"/>'
         f'<path d="M184,48 L208,72 M208,48 L184,72" stroke="{PLASTER}" stroke-width="7" stroke-linecap="round"/></g>')
    return f'<g opacity="{op:.3f}" transform="translate(0,{fall:.1f}) rotate({tilt:.1f} 128 128)">{card}{cr}{x}</g>'


def champion_badge():
    leaves = ""
    for side in (-1, 1):
        for k in range(7):
            a = math.radians(200 - k * 22) if side < 0 else math.radians(-20 + k * 22)
            x = 256 + side * 0 + 190 * math.cos(a)
            y = 290 - 190 * math.sin(a) * -1
            leaves += f'<ellipse cx="{x:.1f}" cy="{y:.1f}" rx="16" ry="34" fill="{LEAF}" transform="rotate({math.degrees(a) + 90 * side:.1f} {x:.1f} {y:.1f})"/>'
    body = (f'<circle cx="256" cy="270" r="200" fill="{NAVY}"/>' + leaves
            + f'<circle cx="256" cy="270" r="150" fill="{CHALK}"/><circle cx="256" cy="270" r="128" fill="{NAVY}"/>'
            f'<path d="M176,330 L176,240 Q256,170 336,240 L336,330" fill="none" stroke="{CHALK}" stroke-width="14"/>'
            f'<rect x="168" y="248" width="16" height="84" fill="{CHALK}"/><rect x="328" y="248" width="16" height="84" fill="{CHALK}"/>'
            f'<polygon points="196,150 226,180 256,130 286,180 316,150 306,206 206,206" fill="{CHALK}"/>'
            + place(i_paw(PLASTER), 256, 300, 0.42))
    return svg(512, 512, body)


def final_duel_banner():
    defs = radial("fdGlow", [(0, BUZZER, 0.55), (1, BUZZER, 0)], r="60%")
    body = (f'<rect width="1200" height="480" rx="40" fill="{BOARD_DEEP}"/><rect width="1200" height="480" rx="40" fill="url(#fdGlow)"/>'
            f'<polygon points="0,0 480,0 360,480 0,480" fill="{NAVY}" opacity="0.7"/><polygon points="1200,0 720,0 840,480 1200,480" fill="#5A1A14" opacity="0.7"/>'
            f'<polygon points="640,30 560,250 630,250 580,450 700,200 630,200 690,30" fill="{CHALK}" opacity="0.18"/>'
            + text(600, 270, "FINAL DUEL", 140, PLASTER, weight="bold", extra='letter-spacing="8"')
            + f'<rect x="300" y="310" width="600" height="8" rx="4" fill="{CHALK}"/>'
            + text(600, 390, "最後對決", 56, CHALK))
    return svg(1200, 480, body, defs)


def champion_share_card():
    defs = (radial("scSpot", [(0, CHALK, 0.5), (1, CHALK, 0)], cy="0%", r="90%")
            + "")
    r = rng("share-card")
    conf = "".join(f'<rect x="{r.randint(60, 1020)}" y="{r.randint(60, 900)}" width="{r.randint(14, 26)}" height="{r.randint(6, 12)}" '
                   f'fill="{[CHALK, BUZZER, SKY, MINT, PINK][r.randrange(5)]}" transform="rotate({r.randint(0, 180)})" opacity="0.8"/>' for _ in range(36))
    body = (f'<rect width="1080" height="1920" fill="{BOARD}"/><polygon points="300,0 780,0 1000,1300 80,1300" fill="url(#scSpot)"/>' + conf
            + f'<g transform="translate(140,520) scale(0.78)">{gate(True, CHALK).replace("700", "1100")}</g>'
            + f'<g transform="translate(290,640) scale(0.49)">{corgi(("star", "grin", "up"), FLAT, with_body=True)}</g>'
            + f'<rect x="0" y="1300" width="1080" height="620" fill="{BOARD_DEEP}"/><rect x="0" y="1300" width="1080" height="10" fill="{CHALK}"/>'
            + f'<rect x="100" y="1380" width="880" height="340" rx="32" fill="{PLASTER}" opacity="0.06"/>')
    return svg(1080, 1920, body, defs)


# ----------------------------------------------------------------------------------------------- achievements (drafts)


def medal(fill, ring, inner):
    return (f'<polygon points="{poly(256, 256, 220, 6, 0)}" fill="{ring}"/><polygon points="{poly(256, 256, 190, 6, 0)}" fill="{fill}"/>'
            + inner)


ACHIEVEMENTS = [
    ("badge-word-collector", "詞彙收藏家", "Word Collector", "Name many valid words across Category Survival rounds.",
     lambda: medal(NAVY, CHALK, "".join(f'<rect x="{150 + k * 24}" y="{150 + k * 20}" width="150" height="190" rx="16" fill="{[CREAM, MINT, PINK, PLASTER][k]}" stroke="{INK}" stroke-width="5"/>' for k in range(4)))),
    ("badge-garden-wanderer", "逛園達人", "Garden Wanderer", "Play Category Survival in many different categories.",
     lambda: medal(JADE, CHALK, f'<path d="M156,380 L156,220 Q256,130 356,220 L356,380" fill="none" stroke="{PLASTER}" stroke-width="22"/>'
                   + place(i_paw(CHALK), 220, 320, 0.3, -15) + place(i_paw(CHALK), 290, 270, 0.3, 15))),
    ("badge-last-survivor", "最後生存者", "Last Survivor", "Win a Category Survival room.",
     lambda: medal(BUZZER, CHALK, f'<path d="M256,120 L356,160 L356,240 Q356,330 256,380 Q156,330 156,240 L156,160 Z" fill="{PLASTER}"/>'
                   f'<circle cx="256" cy="210" r="34" fill="{BUZZER}"/><path d="M206,320 Q206,256 256,256 Q306,256 306,320 Z" fill="{BUZZER}"/>')),
    ("badge-fruit-expert", "水果專家", "Fruit Expert", "Survive long in the fruit category.",
     lambda: medal("#F9D9CF", BUZZER, place(i_fruit(), 256, 270, 1.3) + f'<polygon points="{star(350, 160, 36, 15)}" fill="{CHALK}"/>')),
    ("badge-animal-encyclopedia", "動物百科", "Animal Encyclopedia", "Survive long in the animal category.",
     lambda: medal("#E8D6B3", BROWN, f'<path d="M140,360 L140,170 Q200,150 256,180 Q312,150 372,170 L372,360 Q312,340 256,370 Q200,340 140,360 Z" fill="{PLASTER}" stroke="{INK}" stroke-width="6"/>'
                   + place(i_paw(FUR_DEEP), 256, 270, 0.7))),
    ("badge-taiwan-foodie", "台灣美食通", "Taiwan Food Expert", "Survive long in Taiwanese food categories.",
     lambda: medal(INK, CHALK, place(i_skewer(), 256, 260, 1.2) + place(i_cup(), 340, 300, 0.6))),
    ("badge-quick-reflex", "反應神速", "Quick Reflex", "Give many valid answers within two seconds.",
     lambda: medal(NAVY, CYAN, f'<circle cx="256" cy="276" r="110" fill="{PLASTER}"/><rect x="236" y="140" width="40" height="30" fill="{PLASTER}"/>'
                   f'<polygon points="276,170 210,290 252,290 230,380 304,250 262,250 290,170" fill="{CHALK}" stroke="{INK}" stroke-width="5"/>')),
    ("badge-word-rescue", "詞窮救星", "Word Rescue", "Answer correctly with only seconds left on your turn.",
     lambda: medal(TEAL, PLASTER, f'<circle cx="256" cy="256" r="120" fill="{BUZZER}"/><circle cx="256" cy="256" r="64" fill="{TEAL}"/>'
                   + "".join(f'<rect x="232" y="128" width="48" height="60" fill="{PLASTER}" transform="rotate({a} 256 256)"/>' for a in (0, 90, 180, 270)))),
]


# ----------------------------------------------------------------------------------------------- build


def build(writer):
    from motion import sheet

    out = []
    # Asset ids follow docs/CATEGORY_SURVIVAL.md section 1: cs-cover-<categoryId> and cs-icon-<categoryId>.
    for slug, zh, fn, bg, kind in CATEGORIES + [("default", "預設類別", i_default, "#F2E3C4", "garden")]:
        cover = writer.render("survival_category", f"cs-cover-{slug}", svg(1280, 720, category_cover(slug, fn, bg, kind)),
                              {"cover": (1280, 720), "thumb": (480, 270)})
        out.append({"id": f"cs-cover-{slug}", "type": "survival_category_cover", "category_slug": slug, "name_zh": zh,
                    "status": "draft", **cover})
        icon = writer.render("survival_category", f"cs-icon-{slug}", svg(256, 256, category_icon(fn, bg, kind)),
                             {"icon": (256, 256), "small": (64, 64)}, fmt="png")
        out.append({"id": f"cs-icon-{slug}", "type": "survival_category_icon", "category_slug": slug, "name_zh": zh,
                    "status": "draft", **icon})
    singles = [
        ("survival-mode-entry", mode_entry(), {"cover": (1280, 720), "thumb": (480, 270)}, "webp", "逛三園模式入口", "Category Survival entry art"),
        ("survival-icon-mode", icon_survival(), {"icon": (256, 256), "small": (64, 64)}, "png", "生存模式圖示", "Survival mode icon"),
        ("survival-icon-first-out", icon_first_out(), {"icon": (256, 256), "small": (64, 64)}, "png", "一命定勝負圖示", "First-out mode icon"),
        ("survival-champion-badge", champion_badge(), {"full": (512, 512), "thumb": (128, 128)}, "png", "生存冠軍徽章", "Survival champion badge"),
        ("survival-final-duel-banner", final_duel_banner(), {"full": (1200, 480), "thumb": (400, 160)}, "webp", "最後對決橫幅", "FINAL DUEL banner"),
        ("survival-champion-share-card", champion_share_card(), {"full": (1080, 1920), "thumb": (270, 480)}, "webp", "生存冠軍分享卡底圖", "Survival champion share card art"),
    ]
    for sid, doc, sizes, fmt, zh, en in singles:
        out.append({"id": sid, "type": "survival_mode_art", "name_zh": zh, "name_en": en, "status": "draft",
                    **writer.render("survival", sid, doc, sizes, fmt=fmt)})
    files = {"sprite": writer.image("survival", "survival-elimination-effect", sheet(elim_frame, 256, 5, 2, 10), "sprite"),
             "static": writer.render("survival", "survival-elimination-effect", svg(256, 256, elim_frame(0.5)),
                                     {"static": (256, 256)}, keep_master=False)["files"]["static"]}
    out.append({"id": "survival-elimination-effect", "type": "survival_mode_art", "name_zh": "淘汰特效",
                "name_en": "Elimination effect", "status": "draft",
                "master": writer.master("survival", "survival-elimination-effect", svg(256, 256, elim_frame(0.5))),
                "files": files, "animation": {"frames": 10, "frame_size": 256, "grid": [5, 2], "fps": 20, "duration_ms": 500}})
    for bid, zh, en, cond, fn in ACHIEVEMENTS:
        rec = writer.render("achievement", bid, svg(512, 512, fn()), {"full": (512, 512), "thumb": (128, 128)}, fmt="png")
        out.append({"id": bid, "type": "achievement_badge", "name_zh": zh, "name_en": en, "condition_draft_en": cond,
                    "status": "draft", **rec})
    return out
