"""4 emote packs x 6 stickers (512 x 512, transparent, white sticker outline, readable at 64 px)."""

from __future__ import annotations

from corgi import FLAT, corgi
from lib import (BUZZER, CHALK, CREAM, CYAN, FUR_DEEP, INK, JADE, NAVY, PLASTER, SKY, TEAL, poly, star, svg)

SZ = 512
HEAD = 'transform="translate(-51,-18) scale(0.6)"'


def outline_head():
    """White sticker margin behind the head silhouette (drawn in 1024 head space)."""
    w = PLASTER
    return (
        f'<ellipse cx="512" cy="480" rx="286" ry="250" fill="{w}"/>'
        f'<path d="M300,420 L232,150 Q226,104 270,118 L480,290 Z" fill="{w}" stroke="{w}" stroke-width="90" stroke-linejoin="round"/>'
        f'<path d="M724,420 L792,150 Q798,104 754,118 L544,290 Z" fill="{w}" stroke="{w}" stroke-width="90" stroke-linejoin="round"/>'
        f'<ellipse cx="512" cy="600" rx="200" ry="140" fill="{w}"/>'
    )


def paw(x, y, r=56, rot=0):
    return (
        f'<g transform="rotate({rot} {x} {y})"><ellipse cx="{x}" cy="{y}" rx="{r * 1.15}" ry="{r}" fill="{CREAM}" stroke="{FUR_DEEP}" stroke-width="10"/>'
        f'<path d="M{x - r * 0.4},{y - r * 0.6} L{x - r * 0.4},{y - r * 0.15} M{x + r * 0.4},{y - r * 0.6} L{x + r * 0.4},{y - r * 0.15}" '
        f'stroke="{FUR_DEEP}" stroke-width="8" stroke-linecap="round"/></g>'
    )


def thumbs_up(x, y):
    """Fist with the thumb along its left edge and finger creases on the right: reads clearly as a thumbs-up."""
    st = f'stroke="{FUR_DEEP}" stroke-width="10"'
    return (
        f'<rect x="{x - 14}" y="{y - 120}" width="50" height="140" rx="25" fill="{CREAM}" {st}/>'
        f'<rect x="{x}" y="{y - 10}" width="140" height="120" rx="38" fill="{CREAM}" {st}/>'
        + "".join(f'<path d="M{x + 70},{y + 22 + i * 28} L{x + 128},{y + 22 + i * 28}" {st} stroke-linecap="round"/>' for i in range(3))
    )


def trophy(x, y):
    return (
        f'<path d="M{x - 60},{y - 70} L{x + 60},{y - 70} Q{x + 60},{y + 20} {x},{y + 34} Q{x - 60},{y + 20} {x - 60},{y - 70} Z" fill="{CHALK}" stroke="{INK}" stroke-width="9"/>'
        f'<path d="M{x - 60},{y - 50} Q{x - 100},{y - 50} {x - 92},{y - 10} Q{x - 84},{y + 10} {x - 50},{y + 4} M{x + 60},{y - 50} Q{x + 100},{y - 50} {x + 92},{y - 10} Q{x + 84},{y + 10} {x + 50},{y + 4}" fill="none" stroke="{INK}" stroke-width="9"/>'
        f'<rect x="{x - 14}" y="{y + 30}" width="28" height="40" fill="{CHALK}" stroke="{INK}" stroke-width="8"/><rect x="{x - 50}" y="{y + 66}" width="100" height="28" rx="8" fill="{INK}"/>'
    )


def no_sign(x, y):
    return (
        f'<circle cx="{x}" cy="{y}" r="84" fill="{BUZZER}" stroke="{INK}" stroke-width="10"/>'
        f'<path d="M{x - 40},{y - 40} L{x + 40},{y + 40} M{x + 40},{y - 40} L{x - 40},{y + 40}" stroke="{PLASTER}" stroke-width="24" stroke-linecap="round"/>'
    )


def sweat(x, y):
    return f'<path d="M{x},{y} Q{x + 34},{y + 50} {x},{y + 70} Q{x - 34},{y + 50} {x},{y} Z" fill="{SKY}" stroke="{INK}" stroke-width="8"/>'


PACK_STYLE = {
    # label fill, label text colour, outline colour
    "daily": (None, INK),
    "buzzer": (BUZZER, PLASTER),
    "taiwan": ("#B5262A", CHALK),
    "stage": (NAVY, CHALK),
}


def label(txt, pack):
    fill, col = PACK_STYLE[pack]
    size = {1: 100, 2: 96, 3: 80, 4: 72}.get(len(txt), 64)
    if txt == "GG":
        size = 104
    y = 478
    out = ""
    if fill:
        w = size * max(len(txt), 1.6) * (0.62 if txt.isascii() else 1) + 70
        out += f'<rect x="{256 - w / 2 - 10}" y="{y - size - 14}" width="{w + 20}" height="{size + 54}" rx="34" fill="{PLASTER}"/>'
        out += f'<rect x="{256 - w / 2}" y="{y - size - 4}" width="{w}" height="{size + 34}" rx="26" fill="{fill}"/>'
        out += (f'<text x="256" y="{y}" font-family="jf-openhuninn-2.1" font-size="{size}" fill="{col}" '
                f'text-anchor="middle">{txt}</text>')
    else:
        out += (f'<text x="256" y="{y}" font-family="jf-openhuninn-2.1" font-size="{size}" fill="none" stroke="{PLASTER}" '
                f'stroke-width="26" stroke-linejoin="round" text-anchor="middle">{txt}</text>')
        out += f'<text x="256" y="{y}" font-family="jf-openhuninn-2.1" font-size="{size}" fill="{col}" text-anchor="middle">{txt}</text>'
    return out


# Each sticker: (id suffix, label, expression, props in head space, props in sticker space)
PACKS = {
    "emote-pack-corgi-daily": ("柯基日常", "Corgi Daily", "daily", "common", [
        ("happy", "開心", ("smile", "open", "up"), f'<polygon points="{star(860, 220, 50, 18, 4)}" fill="{CHALK}" stroke="{INK}" stroke-width="8"/>', ""),
        ("confused", "疑惑", ("dot", "flat", "raise"), f'<text x="840" y="300" font-family="jf-openhuninn-2.1" font-size="220" fill="{SKY}" stroke="{INK}" stroke-width="10">?</text>', ""),
        ("shocked", "震驚", ("shock", "o", "up"), sweat(800, 300) + "".join(f'<path d="M{x},{y1} L{x + dx},{y2}" stroke="{INK}" stroke-width="12" stroke-linecap="round"/>' for x, y1, dx, y2 in [(150, 200, -40, 120), (210, 150, -10, 70), (870, 160, 40, 80)]), ""),
        ("speechless", "傻眼", ("side", "flat", None), "".join(f'<circle cx="{x}" cy="230" r="14" fill="{INK}"/>' for x in (780, 830, 880)), ""),
        ("helpless", "無奈", ("calm", "wavy", "worried"), sweat(780, 330), ""),
        ("thinking", "思考", ("look_up", "smirk", "raise"), paw(650, 690, 60, -20) + "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{PLASTER}" stroke="{INK}" stroke-width="8"/>' for x, y, r in [(800, 300, 18), (850, 230, 26), (920, 150, 36)]), ""),
    ]),
    "emote-pack-buzzer-moments": ("搶答時刻", "Buzzer Moments", "buzzer", "rare", [
        ("i-know", "我會", ("sparkle", "grin", "up"), paw(820, 380, 66, 20) + f'<path d="M860,250 L900,180 M900,300 L980,270 M790,240 L770,170" stroke="{CHALK}" stroke-width="14" stroke-linecap="round"/>', ""),
        ("too-fast", "太快了", ("wide", "o", "up"), "".join(f'<path d="M{60 + i * 10},{250 + i * 110} L{200 + i * 10},{250 + i * 110}" stroke="{SKY}" stroke-width="18" stroke-linecap="round"/>' for i in range(3)), ""),
        ("so-close", "可惜", ("closed", "frown", "worried"), sweat(790, 330), ""),
        ("again", "再來", ("dot", "grin", "angry"), paw(820, 640, 64, 0) + f'<path d="M880,520 Q900,460 870,420 Q930,450 930,520 Z" fill="{BUZZER}"/>', ""),
        ("nice", "漂亮", ("star", "grin", None), f'<polygon points="{star(170, 230, 54, 20, 4)}" fill="{CHALK}" stroke="{INK}" stroke-width="8"/><polygon points="{star(860, 200, 40, 15, 4)}" fill="{CHALK}" stroke="{INK}" stroke-width="8"/>', ""),
        ("gg", "GG", ("cross", "tongue", None), f'<path d="M820,240 Q860,200 900,240" stroke="{INK}" stroke-width="10" fill="none"/>', ""),
    ]),
    "emote-pack-taiwan-players": ("台灣玩家", "Taiwan Players", "taiwan", "rare", [
        ("for-real", "真的假的", ("shock", "open", "up"), "".join(f'<path d="M{x},{y1} L{x + dx},{y2}" stroke="{INK}" stroke-width="12" stroke-linecap="round"/>' for x, y1, dx, y2 in [(140, 220, -50, 150), (880, 220, 50, 150)]), ""),
        ("no-way", "母湯", ("dot", "flat", "angry"), no_sign(850, 230), ""),
        ("lol", "笑死", ("squint", "open", None), sweat(260, 520).replace(SKY, CYAN) + sweat(760, 520).replace(SKY, CYAN), ""),
        ("got-it", "懂了", ("wink", "smile", "up"), f'<circle cx="860" cy="210" r="70" fill="{CHALK}" stroke="{INK}" stroke-width="10"/><rect x="830" y="270" width="60" height="44" rx="10" fill="{INK}"/>' + "".join(f'<path d="M{860 + dx},{210 + dy} L{860 + dx * 1.5},{210 + dy * 1.5}" stroke="{CHALK}" stroke-width="12" stroke-linecap="round"/>' for dx, dy in [(0, -100), (90, -50), (-90, -50)]), ""),
        ("awesome", "水啦", ("star", "grin", "up"), thumbs_up(780, 560), ""),
        ("wild", "好扯", ("wide", "o", "up"), f'<polygon points="{poly(860, 220, 70, 8)}" fill="{CHALK}" stroke="{INK}" stroke-width="8"/><polygon points="{poly(170, 260, 50, 7)}" fill="{BUZZER}" stroke="{INK}" stroke-width="8"/>', ""),
    ]),
    "emote-pack-stage-players": ("舞台玩家", "Stage Players", "stage", "epic", [
        ("applause", "掌聲", ("smile", "open", "up"), paw(170, 520, 60, 30) + paw(854, 520, 60, -30) + f'<path d="M150,400 L130,350 M200,390 L210,340 M874,400 L894,350 M824,390 L814,340" stroke="{CHALK}" stroke-width="14" stroke-linecap="round"/>', ""),
        ("victory", "勝利", ("star", "grin", None), trophy(860, 240), ""),
        ("salute", "致敬", ("closed", "smile", None), paw(300, 360, 60, -40), ""),
        ("challenge", "接受挑戰", ("dot", "smirk", "angry"), paw(820, 660, 66, 0) + "".join(f'<path d="M{x},{y} l20,-30 l20,30" fill="none" stroke="{BUZZER}" stroke-width="12" stroke-linecap="round"/>' for x, y in [(820, 540), (870, 520)]), ""),
        ("calm", "冷靜", ("calm", "flat", "flat"), f'<path d="M150,260 Q190,230 230,260 M800,260 Q840,230 880,260" stroke="{TEAL}" stroke-width="12" fill="none" stroke-linecap="round"/>', ""),
        ("like", "讚", ("wink", "smile", None), thumbs_up(780, 560), ""),
    ]),
}


def sticker(pack_style, lab, expr, head_props, top_props):
    head = outline_head() + corgi(expr, FLAT, with_body=False) + head_props
    return f'<g {HEAD}>{head}</g>' + top_props + label(lab, pack_style)


def build(writer):
    out = []
    for pack_id, (zh, en, style, rarity, items) in PACKS.items():
        stickers = []
        for suffix, lab, expr, hp, tp in items:
            sid = f"{pack_id}--{suffix}"
            doc = svg(SZ, SZ, sticker(style, lab, expr, hp, tp))
            rec = writer.render("emote", sid, doc, {"full": (512, 512), "thumb": (128, 128)}, fmt="png")
            stickers.append({"id": sid, "label_zh": lab, **rec})
        # pack cover: the first three stickers fanned out
        cover = "".join(
            f'<g transform="translate({x},{y}) rotate({r} 256 256) scale(0.62)">{sticker(style, items[i][1], items[i][2], items[i][3], items[i][4])}</g>'
            for i, (x, y, r) in enumerate([(0, 120, -10), (330, 120, 10), (165, 40, 0)])
        )
        rec = writer.render("emote", pack_id, svg(SZ, SZ, cover), {"full": (512, 512), "thumb": (256, 256)}, fmt="png")
        out.append({"id": pack_id, "type": "emote_pack", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": f"{zh}表情包，共 6 張。", "desc_en": f"{en} emote pack, 6 stickers.", **rec,
                    "stickers": stickers})
    return out
