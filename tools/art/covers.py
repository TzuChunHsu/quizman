"""2 bundle covers (composed from the real item art) and 15 formal topic covers (16:9, each its own picture)."""

from __future__ import annotations

import math

import avatars
import emotes
import frames
import nameplates
from lib import (AMBER, BLUSH, BOARD, BOARD_DEEP, BROWN, BUZZER, CHALK, CREAM, CYAN, FLOOR, FUR, FUR_DEEP, INK,
                 INK_SOFT, JADE, LEAF, MAGENTA, MINT, NAVY, NAVY_SOFT, PINK, PLASTER, SILVER, SKY, TEAL, VIOLET,
                 linear, poly, radial, rng, star, svg)

# --------------------------------------------------------------------------- bundles


def _item(fn):
    res = fn()
    return res if isinstance(res, tuple) else ("", res)


def _avatar(avatar_id):
    return _item(next(a[1] for a in avatars.AVATARS if a[0] == avatar_id))


def _frame(frame_id):
    return _item(next(f[1] for f in frames.FRAMES if f[0] == frame_id))


def _plate(plate_id, w=1200):
    return next(p[1] for p in nameplates.NAMEPLATES if p[0] == plate_id)(w)


def _emote(pack_id, i=0):
    zh, en, style, rarity, items = emotes.PACKS[pack_id]
    s, lab, expr, hp, tp = items[i]
    return emotes.sticker(style, lab, expr, hp, tp)


def nest(x, y, w, h, vw, vh, body):
    return f'<svg x="{x}" y="{y}" width="{w}" height="{h}" viewBox="0 0 {vw} {vh}">{body}</svg>'


def bundle_cover(bg_defs, bg, main_avatar, frame_id, plate_id, pack_id, side_avatar=None):
    defs = bg_defs
    body = bg
    if side_avatar:
        d, b = _avatar(side_avatar)
        defs += d
        body += nest(640, 150, 340, 340, 1024, 1024, f'<g clip-path="url(#bdClipSide)">{b}</g>')
    d, b = _avatar(main_avatar)
    defs += d
    av = f'<g clip-path="url(#bdClipMain)">{b}</g>'
    defs += '<clipPath id="bdClipMain"><circle cx="512" cy="512" r="400"/></clipPath>'
    defs += '<clipPath id="bdClipSide"><circle cx="512" cy="512" r="470"/></clipPath>'
    d, b = _frame(frame_id)
    defs += d
    body += nest(152, 70, 620, 620, 1024, 1024, av + b)
    d, b = _plate(plate_id, 1200)
    defs += d
    body += nest(112, 720, 800, 160, 1200, 240, b)
    body += nest(700, 520, 280, 280, 512, 512, _emote(pack_id, 0))
    return svg(1024, 1024, body, defs)


def bundle_midnight():
    defs = radial("bdMid", [(0, "#2A3150", 1), (1, BOARD_DEEP, 1)], cy="35%", r="75%")
    bg = (f'<rect width="1024" height="1024" fill="url(#bdMid)"/>'
          f'<polygon points="380,0 640,0 860,1024 160,1024" fill="{CHALK}" opacity="0.07"/>'
          f'<rect x="0" y="960" width="1024" height="64" fill="{CHALK}" opacity="0.18"/>')
    return bundle_cover(defs, bg, "avatar-corgi-host", "frame-midnight-black-gold", "nameplate-midnight-stage",
                        "emote-pack-stage-players")


def bundle_urban():
    defs = linear("bdUrb", [(0, "#24365C", 1), (1, NAVY, 1)])
    bg = f'<rect width="1024" height="1024" fill="url(#bdUrb)"/>'
    r = rng("bundle-urban")
    x = 0
    while x < 1024:
        w = r.randint(60, 120)
        h = r.randint(160, 380)
        bg += f'<rect x="{x}" y="{1024 - h}" width="{w - 8}" height="{h}" fill="#2E4170"/>'
        for yy in range(1024 - h + 20, 1010, 34):
            if r.random() < 0.55:
                bg += f'<rect x="{x + 14}" y="{yy}" width="12" height="16" fill="{CHALK}" opacity="0.7"/>'
        x += w
    return bundle_cover(defs, bg, "avatar-corgi-suit", "frame-city-night", "nameplate-city-nightwalk",
                        "emote-pack-corgi-daily", side_avatar="avatar-corgi-commuter")


BUNDLES = [
    ("bundle-midnight-stage-black-gold", bundle_midnight, "午夜舞台黑金套組", "Midnight Stage Black-Gold Bundle", "epic",
     ["avatar-corgi-host", "frame-midnight-black-gold", "nameplate-midnight-stage", "emote-pack-stage-players"],
     "主持人柯基、黑金框、午夜舞台名牌與舞台玩家表情包。",
     "Host corgi, black-gold frame, Midnight Stage nameplate and the Stage Players emote pack."),
    ("bundle-urban-corgi-premium", bundle_urban, "都會柯基精選套組", "Urban Corgi Premium Bundle", "epic",
     ["avatar-corgi-suit", "avatar-corgi-commuter", "frame-city-night", "nameplate-city-nightwalk"],
     "西裝柯基、通勤柯基、城市夜景框與都會夜行名牌。",
     "Suit corgi, commuter corgi, City Night frame and City Night Walk nameplate."),
]

# --------------------------------------------------------------------------- topic covers (1280x720)

W, H = 1280, 720


def bgrect(fill):
    return f'<rect width="{W}" height="{H}" fill="{fill}"/>'


def t_daily_life():
    b = bgrect(FLOOR)
    # a kitchen shelf: mug, clock, plant, light bulb, umbrella
    b += f'<rect x="0" y="470" width="{W}" height="250" fill="#E7E1D5"/><rect x="0" y="460" width="{W}" height="16" fill="{BROWN}"/>'
    b += (f'<path d="M220,300 L360,300 L350,460 L230,460 Z" fill="{BUZZER}"/><path d="M358,330 Q420,340 410,390 Q400,430 352,430" '
          f'fill="none" stroke="{BUZZER}" stroke-width="22"/><path d="M260,280 Q270,250 260,220 M300,280 Q310,250 300,220" stroke="{INK_SOFT}" stroke-width="8" fill="none" stroke-linecap="round"/>')
    b += (f'<circle cx="620" cy="250" r="120" fill="{PLASTER}" stroke="{INK}" stroke-width="16"/>'
          f'<path d="M620,250 L620,170 M620,250 L680,280" stroke="{INK}" stroke-width="14" stroke-linecap="round"/>'
          + "".join(f'<circle cx="{620 + 96 * math.cos(a * math.pi / 6)}" cy="{250 + 96 * math.sin(a * math.pi / 6)}" r="6" fill="{INK}"/>' for a in range(12)))
    b += (f'<path d="M860,460 L880,360 L1000,360 L1020,460 Z" fill="{TEAL}"/>'
          f'<path d="M940,360 Q900,280 850,260 Q900,250 940,330 Q960,230 1020,200 Q990,270 950,350" fill="{LEAF}"/>')
    b += (f'<circle cx="1140" cy="200" r="60" fill="{CHALK}"/><rect x="1115" y="255" width="50" height="50" rx="8" fill="{SILVER}"/>'
          f'<path d="M1140,110 L1140,80 M1070,140 L1050,120 M1210,140 L1230,120" stroke="{CHALK}" stroke-width="10" stroke-linecap="round"/>')
    return "", b


def t_taiwan_food():
    b = bgrect("#2A1E1A")
    defs = radial("tfGlow", [(0, AMBER, 0.55), (1, AMBER, 0)], r="60%")
    b += f'<rect width="{W}" height="{H}" fill="url(#tfGlow)"/>'
    # bowl of beef noodles, a bubble-tea cup, xiaolongbao steamer
    b += (f'<ellipse cx="480" cy="430" rx="300" ry="60" fill="#8A3A1E"/>'
          f'<path d="M180,430 Q200,640 480,650 Q760,640 780,430 Z" fill="{PLASTER}"/><path d="M200,500 L760,500" stroke="{BUZZER}" stroke-width="14"/>'
          f'<path d="M320,420 Q380,390 440,420 Q500,450 560,420 Q620,390 660,420" stroke="#F3D58A" stroke-width="14" fill="none"/>'
          f'<ellipse cx="360" cy="425" rx="50" ry="22" fill="{BROWN}"/><ellipse cx="560" cy="430" rx="44" ry="20" fill="{BROWN}"/>'
          f'<circle cx="470" cy="418" r="10" fill="{LEAF}"/><circle cx="500" cy="428" r="8" fill="{LEAF}"/><circle cx="430" cy="430" r="7" fill="{LEAF}"/>'
          f'<path d="M560,250 L760,420 M600,240 L790,410" stroke="{CREAM}" stroke-width="14" stroke-linecap="round"/>')
    b += (f'<path d="M900,240 L1080,240 L1060,640 L920,640 Z" fill="{CREAM}" opacity="0.92"/><rect x="890" y="220" width="200" height="30" rx="10" fill="{PLASTER}"/>'
          f'<path d="M1000,220 L1030,90" stroke="{BUZZER}" stroke-width="20" stroke-linecap="round"/>'
          + "".join(f'<circle cx="{940 + (i % 4) * 34}" cy="{600 - (i // 4) * 30}" r="13" fill="#3A2014"/>' for i in range(10)))
    for i, s in enumerate([(0.5, 0.6), (0.55, 0.62)]):
        pass
    b += "".join(f'<path d="M{x},{y} q-20,-30 0,-60 q20,-30 0,-60" stroke="{CREAM}" stroke-width="8" fill="none" opacity="0.4" stroke-linecap="round"/>'
                 for x, y in [(400, 360), (480, 350), (560, 360)])
    return defs, b


def t_taiwan_culture():
    b = bgrect(BUZZER)
    # temple-style roof curve, lanterns, and a tile pattern band (generic, no specific landmark)
    b += "".join(f'<rect x="{x}" y="560" width="80" height="80" fill="{CREAM}" opacity="{0.15 if (x // 80) % 2 else 0.3}"/>' for x in range(0, W, 80))
    b += (f'<path d="M140,330 Q320,300 640,300 Q960,300 1140,330 L1200,280 Q1180,360 1100,370 L180,370 Q100,360 80,280 Z" fill="{INK}"/>'
          f'<rect x="240" y="370" width="800" height="190" fill="#9E2F16"/><rect x="300" y="400" width="680" height="160" fill="{INK}" opacity="0.25"/>'
          + "".join(f'<rect x="{x}" y="370" width="30" height="190" fill="{INK}"/>' for x in (260, 990)))
    for x, c in ((360, CHALK), (640, CHALK), (920, CHALK)):
        b += (f'<line x1="{x}" y1="370" x2="{x}" y2="410" stroke="{INK}" stroke-width="4"/>'
              f'<ellipse cx="{x}" cy="460" rx="54" ry="64" fill="{BUZZER}" stroke="{c}" stroke-width="6"/>'
              f'<rect x="{x - 30}" y="392" width="60" height="14" fill="{c}"/><rect x="{x - 30}" y="514" width="60" height="14" fill="{c}"/>')
    b += f'<circle cx="1120" cy="140" r="60" fill="{CHALK}"/>'
    return "", b


def t_geography():
    b = bgrect("#DCEBEF")
    defs = radial("geoSea", [(0, SKY, 1), (1, "#3E78A8", 1)], r="60%")
    b += (f'<circle cx="640" cy="380" r="260" fill="url(#geoSea)"/>'
          f'<path d="M500,230 Q560,190 620,230 Q650,280 600,320 Q560,360 520,330 Q470,290 500,230 Z" fill="{LEAF}"/>'
          f'<path d="M680,380 Q760,350 820,410 Q830,500 760,540 Q700,560 680,500 Q650,440 680,380 Z" fill="{LEAF}"/>'
          f'<path d="M430,420 Q470,410 490,450 Q480,500 440,490 Z" fill="{LEAF}"/>'
          f'<ellipse cx="640" cy="380" rx="260" ry="80" fill="none" stroke="{PLASTER}" stroke-width="3" opacity="0.5"/>'
          f'<line x1="640" y1="120" x2="640" y2="640" stroke="{PLASTER}" stroke-width="3" opacity="0.5"/>')
    # compass rose and a dashed route
    b += (f'<g transform="translate(1080,170)"><circle r="80" fill="{PLASTER}" stroke="{INK}" stroke-width="8"/>'
          f'<polygon points="0,-64 16,0 0,64 -16,0" fill="{INK}"/><polygon points="0,-64 16,0 -16,0" fill="{BUZZER}"/></g>'
          f'<path d="M140,600 Q300,500 470,560" stroke="{INK}" stroke-width="8" stroke-dasharray="20 16" fill="none"/>'
          f'<path d="M150,600 m-22,0 a22,22 0 1,0 44,0 a22,22 0 1,0 -44,0" fill="{BUZZER}"/>')
    return defs, b


def t_science():
    b = bgrect(NAVY)
    b += "".join(f'<line x1="{x}" y1="0" x2="{x}" y2="{H}" stroke="{NAVY_SOFT}" stroke-width="1" opacity="0.12"/>' for x in range(0, W, 40))
    b += "".join(f'<line x1="0" y1="{y}" x2="{W}" y2="{y}" stroke="{NAVY_SOFT}" stroke-width="1" opacity="0.12"/>' for y in range(0, H, 40))
    # atom, flask, DNA-like ladder
    b += f'<circle cx="360" cy="360" r="34" fill="{BUZZER}"/>'
    for a in (0, 60, 120):
        b += f'<ellipse cx="360" cy="360" rx="190" ry="64" fill="none" stroke="{CYAN}" stroke-width="8" transform="rotate({a} 360 360)"/>'
    b += f'<circle cx="550" cy="360" r="14" fill="{CHALK}"/><circle cx="265" cy="196" r="14" fill="{CHALK}"/>'
    b += (f'<path d="M760,160 L860,160 L860,330 L960,560 Q970,600 930,600 L690,600 Q650,600 660,560 L760,330 Z" fill="{PLASTER}" opacity="0.15" stroke="{PLASTER}" stroke-width="10" stroke-linejoin="round"/>'
          f'<path d="M712,460 L908,460 L955,565 Q960,588 935,588 L685,588 Q660,588 665,565 Z" fill="{JADE}"/>'
          f'<circle cx="790" cy="520" r="16" fill="{MINT}"/><circle cx="850" cy="490" r="10" fill="{MINT}"/><circle cx="820" cy="420" r="12" fill="{MINT}" opacity="0.7"/>')
    for i in range(9):
        y = 120 + i * 56
        dx = 50 * math.sin(i * 0.8)
        b += (f'<line x1="{1110 - dx}" y1="{y}" x2="{1110 + dx}" y2="{y}" stroke="{NAVY_SOFT}" stroke-width="6"/>'
              f'<circle cx="{1110 - dx}" cy="{y}" r="12" fill="{CHALK}"/><circle cx="{1110 + dx}" cy="{y}" r="12" fill="{MAGENTA}"/>')
    return "", b


def t_history():
    b = bgrect("#E9DFC9")
    # a scroll, an hourglass, column ruins silhouettes
    b += f'<rect x="0" y="560" width="{W}" height="160" fill="#CDBF9E"/>'
    for x in (120, 230, 340):
        b += f'<rect x="{x}" y="300" width="60" height="260" fill="#B8A887"/><rect x="{x - 14}" y="280" width="88" height="24" fill="#A99977"/>'
    b += f'<rect x="100" y="250" width="320" height="34" fill="#A99977"/>'
    b += (f'<rect x="520" y="200" width="420" height="300" fill="{CREAM}"/>'
          f'<rect x="500" y="180" width="40" height="340" rx="20" fill="{BROWN}"/><rect x="920" y="180" width="40" height="340" rx="20" fill="{BROWN}"/>'
          + "".join(f'<line x1="580" y1="{y}" x2="{880 - (y % 3) * 40}" y2="{y}" stroke="{INK_SOFT}" stroke-width="8" stroke-linecap="round"/>' for y in range(250, 460, 40))
          + f'<circle cx="840" cy="430" r="34" fill="{BUZZER}"/>')
    b += (f'<path d="M1060,180 L1200,180 L1200,200 Q1200,300 1140,330 Q1200,360 1200,460 L1200,480 L1060,480 L1060,460 Q1060,360 1120,330 Q1060,300 1060,200 Z" fill="{PLASTER}" stroke="{INK}" stroke-width="10"/>'
          f'<path d="M1084,230 L1176,230 Q1166,290 1130,310 Q1094,290 1084,230 Z M1090,466 Q1130,400 1170,466 Z" fill="{AMBER}"/>')
    return "", b


def t_entertainment():
    defs = radial("enSpot", [(0, CHALK, 0.6), (1, CHALK, 0)], cy="0%", r="100%")
    b = bgrect(BOARD)
    b += f'<polygon points="520,0 760,0 980,{H} 300,{H}" fill="url(#enSpot)"/>'
    # film strip, clapperboard, popcorn
    b += f'<rect x="0" y="560" width="{W}" height="120" fill="{INK}"/>'
    b += "".join(f'<rect x="{x}" y="572" width="30" height="20" rx="4" fill="{FLOOR}"/><rect x="{x}" y="648" width="30" height="20" rx="4" fill="{FLOOR}"/>' for x in range(20, W, 60))
    b += "".join(f'<rect x="{x}" y="600" width="140" height="40" fill="{c}" opacity="0.7"/>' for x, c in zip(range(40, W, 180), [SKY, BUZZER, CHALK, JADE, MAGENTA, VIOLET, AMBER]))
    b += (f'<rect x="200" y="260" width="300" height="200" fill="{INK}"/><g transform="rotate(-14 200 260)"><rect x="200" y="210" width="300" height="50" fill="{INK}"/>'
          + "".join(f'<polygon points="{230 + i * 60},210 {260 + i * 60},210 {240 + i * 60},260 {210 + i * 60},260" fill="{FLOOR}"/>' for i in range(5)) + "</g>"
          + "".join(f'<polygon points="{200 + i * 60},260 {230 + i * 60},260 {210 + i * 60},300 {200 + i * 60},300" fill="{FLOOR}"/>' for i in range(5)))
    b += (f'<path d="M820,300 L1040,300 L1010,540 L850,540 Z" fill="{PLASTER}"/>'
          + "".join(f'<rect x="{x}" y="300" width="24" height="240" fill="{BUZZER}"/>' for x in (858, 914, 970))
          + "".join(f'<circle cx="{830 + i * 38 + (j % 2) * 18}" cy="{290 - j * 30}" r="26" fill="{CREAM}"/>' for j in range(3) for i in range(6 - j)))
    return defs, b


def t_music():
    b = bgrect(VIOLET)
    b += "".join(f'<line x1="0" y1="{y}" x2="{W}" y2="{y}" stroke="{PLASTER}" stroke-width="4" opacity="0.35"/>' for y in range(200, 360, 36))
    # notes on the staff, a vinyl record, an equalizer
    for x, y in ((180, 300), (300, 244), (420, 272)):
        b += f'<ellipse cx="{x}" cy="{y}" rx="30" ry="22" fill="{CHALK}" transform="rotate(-20 {x} {y})"/><rect x="{x + 22}" y="{y - 150}" width="10" height="150" fill="{CHALK}"/>'
    b += f'<path d="M332,94 L452,122 L452,150 L332,122 Z" fill="{CHALK}"/>'
    b += (f'<circle cx="860" cy="330" r="230" fill="{INK}"/>'
          + "".join(f'<circle cx="860" cy="330" r="{r}" fill="none" stroke="#2C2F38" stroke-width="3"/>' for r in range(110, 230, 18))
          + f'<circle cx="860" cy="330" r="80" fill="{BUZZER}"/><circle cx="860" cy="330" r="12" fill="{FLOOR}"/>')
    r = rng("music-eq")
    for i in range(22):
        h = r.randint(30, 150)
        b += f'<rect x="{60 + i * 54}" y="{H - h - 30}" width="36" height="{h}" rx="6" fill="{MAGENTA if i % 3 else CYAN}"/>'
    return "", b


def t_sports():
    b = bgrect(JADE)
    b += (f'<rect x="40" y="40" width="{W - 80}" height="{H - 80}" fill="none" stroke="{PLASTER}" stroke-width="8" opacity="0.6"/>'
          f'<line x1="640" y1="40" x2="640" y2="{H - 40}" stroke="{PLASTER}" stroke-width="8" opacity="0.6"/>'
          f'<circle cx="640" cy="360" r="110" fill="none" stroke="{PLASTER}" stroke-width="8" opacity="0.6"/>')
    # basketball, baseball, shuttlecock, stopwatch
    b += (f'<circle cx="300" cy="330" r="130" fill="{AMBER}"/><path d="M170,330 L430,330 M300,200 L300,460" stroke="{INK}" stroke-width="8"/>'
          f'<path d="M210,230 Q280,330 210,430 M390,230 Q320,330 390,430" stroke="{INK}" stroke-width="8" fill="none"/>')
    b += (f'<circle cx="640" cy="360" r="80" fill="{PLASTER}"/><path d="M590,300 Q620,360 590,420 M690,300 Q660,360 690,420" stroke="{BUZZER}" stroke-width="6" fill="none" stroke-dasharray="10 8"/>')
    b += (f'<g transform="rotate(30 980 320)"><path d="M940,250 L1020,250 L1060,400 L900,400 Z" fill="{PLASTER}" opacity="0.95"/>'
          f'<line x1="960" y1="250" x2="930" y2="400" stroke="{SILVER}" stroke-width="4"/><line x1="1000" y1="250" x2="1030" y2="400" stroke="{SILVER}" stroke-width="4"/>'
          f'<path d="M940,250 Q980,200 1020,250 Z" fill="{BUZZER}"/></g>')
    b += (f'<circle cx="1080" cy="560" r="80" fill="{PLASTER}" stroke="{INK}" stroke-width="10"/><rect x="1068" y="455" width="24" height="26" fill="{INK}"/>'
          f'<path d="M1080,560 L1080,505 M1080,560 L1120,580" stroke="{BUZZER}" stroke-width="10" stroke-linecap="round"/>')
    return "", b


def t_technology():
    b = bgrect(BOARD_DEEP)
    # circuit traces, a chip, a phone outline
    r = rng("tech-traces")
    for i in range(18):
        y = 60 + i * 34
        x0 = r.randint(0, 200)
        x1 = r.randint(260, 460)
        b += f'<path d="M{x0},{y} L{x1},{y} L{x1 + 30},{y + 30}" stroke="{TEAL}" stroke-width="5" fill="none"/><circle cx="{x1 + 30}" cy="{y + 30}" r="7" fill="{CYAN}"/>'
    b += (f'<rect x="520" y="200" width="320" height="320" rx="24" fill="#1E2433" stroke="{CYAN}" stroke-width="6"/>'
          f'<rect x="600" y="280" width="160" height="160" rx="12" fill="{CYAN}" opacity="0.25"/><rect x="640" y="320" width="80" height="80" rx="8" fill="{CYAN}"/>'
          + "".join(f'<rect x="{560 + i * 44}" y="170" width="16" height="30" fill="{SILVER}"/><rect x="{560 + i * 44}" y="520" width="16" height="30" fill="{SILVER}"/>'
                    f'<rect x="490" y="{240 + i * 44}" width="30" height="16" fill="{SILVER}"/><rect x="840" y="{240 + i * 44}" width="30" height="16" fill="{SILVER}"/>' for i in range(6)))
    b += (f'<rect x="980" y="140" width="200" height="400" rx="34" fill="none" stroke="{PLASTER}" stroke-width="10"/>'
          f'<rect x="1040" y="160" width="80" height="12" rx="6" fill="{PLASTER}"/>'
          + "".join(f'<rect x="1010" y="{220 + i * 70}" width="{140 - i * 20}" height="40" rx="10" fill="{MAGENTA if i == 0 else NAVY_SOFT}" opacity="{1 - i * 0.2}"/>' for i in range(4)))
    return "", b


def t_brands():
    # deliberately abstract: shapes that read as "logos and packaging" without any real mark
    b = bgrect(PLASTER)
    shapes = [
        f'<circle cx="220" cy="220" r="120" fill="{BUZZER}"/><circle cx="220" cy="220" r="60" fill="{PLASTER}"/>',
        f'<polygon points="{poly(520, 220, 130, 3)}" fill="{INK}"/>',
        f'<rect x="700" y="100" width="240" height="240" rx="60" fill="{SKY}"/><rect x="760" y="160" width="120" height="120" rx="20" fill="{PLASTER}"/>',
        f'<polygon points="{star(1110, 220, 120, 50)}" fill="{CHALK}"/>',
        f'<path d="M100,560 Q220,420 340,560 Q220,700 100,560 Z" fill="{JADE}"/>',
        f'<rect x="420" y="450" width="200" height="220" rx="14" fill="{AMBER}"/><rect x="420" y="520" width="200" height="60" fill="{INK}"/>',
        f'<polygon points="{poly(820, 560, 120, 6, 0)}" fill="{VIOLET}"/><polygon points="{poly(820, 560, 60, 6, 0)}" fill="{PLASTER}"/>',
        f'<path d="M1000,460 L1220,460 L1180,660 L1040,660 Z" fill="{MAGENTA}"/><rect x="990" y="440" width="240" height="30" rx="10" fill="{INK}"/>',
    ]
    return "", b + "".join(shapes)


def t_trivia():
    b = bgrect(CHALK)
    # a big question mark built from blocks, a magnifier, lightbulb sparks
    b += (f'<path d="M500,250 Q500,120 640,120 Q780,120 780,250 Q780,330 690,370 Q650,390 650,440 L650,480" fill="none" stroke="{INK}" stroke-width="70" stroke-linecap="round"/>'
          f'<circle cx="650" cy="590" r="44" fill="{INK}"/>')
    b += (f'<circle cx="250" cy="420" r="110" fill="{PLASTER}" stroke="{INK}" stroke-width="22"/>'
          f'<line x1="330" y1="500" x2="430" y2="610" stroke="{INK}" stroke-width="34" stroke-linecap="round"/>'
          f'<circle cx="250" cy="420" r="38" fill="{BUZZER}"/>')
    b += "".join(f'<polygon points="{star(x, y, s, s * 0.4, 4, 0)}" fill="{PLASTER}"/>' for x, y, s in [(1000, 200, 60), (1110, 360, 34), (960, 520, 46), (180, 160, 30)])
    return "", b


def t_language():
    b = bgrect(FLOOR)
    # a 9-cell writing grid, a brush, speech bubbles (no real characters written)
    b += (f'<rect x="160" y="140" width="420" height="420" fill="{PLASTER}" stroke="{BUZZER}" stroke-width="10"/>'
          f'<line x1="370" y1="140" x2="370" y2="560" stroke="{BUZZER}" stroke-width="4" stroke-dasharray="16 12"/>'
          f'<line x1="160" y1="350" x2="580" y2="350" stroke="{BUZZER}" stroke-width="4" stroke-dasharray="16 12"/>'
          f'<circle cx="370" cy="220" r="18" fill="{INK}"/><path d="M240,300 Q370,270 500,300 M260,480 Q330,360 470,470" stroke="{INK}" stroke-width="26" stroke-linecap="round" fill="none"/>')
    b += (f'<g transform="rotate(35 700 300)"><rect x="680" y="80" width="40" height="320" rx="10" fill="{BROWN}"/>'
          f'<path d="M680,400 L720,400 Q730,470 700,520 Q670,470 680,400 Z" fill="{INK}"/></g>')
    b += (f'<path d="M820,160 L1160,160 Q1190,160 1190,190 L1190,330 Q1190,360 1160,360 L940,360 L880,420 L890,360 L850,360 Q820,360 820,330 L820,190 Q820,160 850,160 Z" fill="{NAVY}"/>'
          + "".join(f'<circle cx="{930 + i * 76}" cy="260" r="18" fill="{FLOOR}"/>' for i in range(4))
          + f'<path d="M900,460 L1180,460 Q1200,460 1200,480 L1200,580 Q1200,600 1180,600 L1140,600 L1150,650 L1090,600 L920,600 Q900,600 900,580 L900,480 Q900,460 920,460 Z" fill="{CHALK}"/>'
          + "".join(f'<rect x="{940 + i * 60}" y="520" width="40" height="16" rx="8" fill="{INK}"/>' for i in range(4)))
    return "", b


def t_arts():
    b = bgrect("#F1E9E2")
    # an easel with a framed abstract, a palette
    b += (f'<path d="M420,640 L520,180 M760,640 L660,180 M590,180 L590,660" stroke="{BROWN}" stroke-width="22" stroke-linecap="round"/>'
          f'<rect x="390" y="150" width="400" height="320" fill="{PLASTER}" stroke="{INK}" stroke-width="14"/>'
          f'<circle cx="500" cy="270" r="70" fill="{BUZZER}"/><rect x="560" y="220" width="160" height="160" fill="{SKY}" opacity="0.85"/>'
          f'<polygon points="440,440 540,320 640,440" fill="{CHALK}"/><rect x="380" y="470" width="420" height="20" fill="{BROWN}"/>')
    b += (f'<path d="M900,420 Q880,300 1000,280 Q1140,260 1180,370 Q1210,470 1100,500 Q1060,510 1060,470 Q1060,430 1010,450 Q930,490 900,420 Z" fill="#E3C9A8"/>'
          f'<circle cx="1010" cy="350" r="22" fill="{BUZZER}"/><circle cx="1080" cy="320" r="22" fill="{CHALK}"/><circle cx="1140" cy="370" r="22" fill="{SKY}"/>'
          f'<circle cx="1120" cy="440" r="22" fill="{JADE}"/><circle cx="960" cy="410" r="18" fill="{VIOLET}"/>')
    b += f'<path d="M80,620 Q200,560 300,640" stroke="{MAGENTA}" stroke-width="30" stroke-linecap="round" fill="none" opacity="0.7"/>'
    return "", b


def t_animals():
    b = bgrect(MINT)
    b += f'<path d="M0,520 Q320,460 640,520 Q960,580 1280,500 L1280,720 L0,720 Z" fill="{LEAF}"/>'
    # paw prints trail, a leaf, a cat-ear and a bird silhouette (generic)
    for i, (x, y) in enumerate([(120, 640), (250, 600), (380, 640), (510, 600), (640, 640)]):
        b += (f'<ellipse cx="{x}" cy="{y}" rx="26" ry="22" fill="{CREAM}"/>'
              + "".join(f'<circle cx="{x + dx}" cy="{y - 34}" r="10" fill="{CREAM}"/>' for dx in (-22, 0, 22)))
    b += (f'<path d="M820,300 Q900,180 1040,200 Q1000,330 880,360 Z" fill="{JADE}"/><path d="M830,350 L1020,210" stroke="{MINT}" stroke-width="6"/>')
    b += (f'<path d="M180,380 L230,250 L300,330 L360,330 L430,250 L480,380 Q480,480 330,480 Q180,480 180,380 Z" fill="{FUR}"/>'
          f'<circle cx="280" cy="390" r="14" fill="{INK}"/><circle cx="380" cy="390" r="14" fill="{INK}"/><path d="M318,420 L342,420 L330,436 Z" fill="{INK}"/>')
    b += (f'<path d="M1060,420 Q1110,380 1150,420 Q1190,380 1240,420 Q1190,400 1150,440 Q1110,400 1060,420 Z" fill="{INK}"/>'
          f'<path d="M960,120 Q1000,90 1030,120 Q1060,90 1100,120 Q1060,105 1030,135 Q1000,105 960,120 Z" fill="{INK}" opacity="0.6"/>')
    return "", b


TOPICS = [
    ("topic-daily-life", t_daily_life, "生活常識", "Everyday Knowledge", "A kitchen shelf with a mug, clock, plant and bulb."),
    ("topic-taiwan-food", t_taiwan_food, "台灣美食", "Taiwanese Food", "A bowl of beef noodles and a bubble tea."),
    ("topic-taiwan-culture", t_taiwan_culture, "你有多懂台灣", "How Well Do You Know Taiwan", "A temple-style roof with red lanterns."),
    ("topic-geography", t_geography, "地理", "Geography", "A globe, a compass rose and a dashed route."),
    ("topic-science", t_science, "科學冷知識", "Science Trivia", "An atom, a flask and a ladder of base pairs."),
    ("topic-history", t_history, "歷史", "History", "Columns, an old scroll and an hourglass."),
    ("topic-entertainment", t_entertainment, "影視娛樂", "Film and TV", "A clapperboard, popcorn and a film strip under a spotlight."),
    ("topic-music", t_music, "音樂", "Music", "Notes on a staff, a vinyl record and an equalizer."),
    ("topic-sports", t_sports, "運動", "Sports", "A basketball, baseball, shuttlecock and stopwatch on a court."),
    ("topic-technology", t_technology, "科技", "Technology", "Circuit traces, a chip and a phone outline."),
    ("topic-brands", t_brands, "品牌", "Brands", "Abstract logo-like shapes and packaging, no real marks."),
    ("topic-trivia", t_trivia, "冷知識", "Trivia", "A big question mark, a magnifier and sparks."),
    ("topic-language", t_language, "語言文字", "Language", "A writing grid, a brush and speech bubbles."),
    ("topic-arts", t_arts, "藝術", "Arts", "An easel with an abstract painting and a palette."),
    ("topic-animals", t_animals, "動物辨識", "Animals", "Paw prints, a leaf, a cat face and birds."),
]


def build(writer):
    out = []
    for bid, fn, zh, en, rarity, contents, dzh, den in BUNDLES:
        rec = writer.render("bundle", bid, fn(), {"full": (1024, 1024), "thumb": (256, 256)})
        out.append({"id": bid, "type": "bundle", "name_zh": zh, "name_en": en, "rarity": rarity, "contents": contents,
                    "desc_zh": dzh, "desc_en": den, **rec})
    for tid, fn, zh, en, alt in TOPICS:
        defs, body = fn()
        rec = writer.render("topic", tid, svg(W, H, body, defs), {"cover": (1280, 720), "thumb": (480, 270)})
        out.append({"id": tid, "type": "topic_cover", "name_zh": zh, "name_en": en, "alt_en": alt, **rec})
    return out
