"""10 nameplates. Height 240. Decoration lives only in the two end caps; the middle is uniform along x, so the app
can stretch it for any nickname length (three slices: left 280 px, middle 8 px tile, right 160 px)."""

from __future__ import annotations

from lib import (AMBER, BOARD, BOARD_DEEP, BUZZER, CHALK, CREAM, CYAN, FLOOR, INK, MAGENTA, NAVY, NAVY_SOFT,
                 PLASTER, SILVER, SKY, TEAL, VIOLET, linear, poly, radial, star, svg, text)

H = 240
LEFT, RIGHT, TILE = 280, 160, 8
NAME_X = 300  # where the nickname starts; the app renders the nickname as live text


def plate(w, bg, left, right, mid="", defs=""):
    """bg: fill for the rounded plate. mid: horizontal-only decoration across the full width."""
    body = f'<rect x="0" y="0" width="{w}" height="{H}" rx="36" fill="{bg}"/>' + mid + left + right
    return defs, body


def classic_editorial(w):
    left = (f'<rect x="0" y="0" width="230" height="{H}" rx="36" fill="{INK}"/><rect x="190" y="0" width="40" height="{H}" fill="{INK}"/>'
            f'<rect x="70" y="70" width="100" height="100" fill="{BUZZER}"/><rect x="96" y="96" width="48" height="48" fill="{FLOOR}"/>')
    mid = f'<rect x="0" y="40" width="{w}" height="4" fill="{INK}" opacity="0.8"/><rect x="0" y="196" width="{w}" height="4" fill="{INK}" opacity="0.8"/>'
    right = f'<rect x="{w - 90}" y="80" width="40" height="80" rx="6" fill="{CHALK}"/>'
    return plate(w, FLOOR, left, right, mid)


def midnight_stage(w):
    defs = radial("npSpot", [(0, CHALK, 0.7), (1, CHALK, 0)], cx="50%", cy="0%", r="100%")
    left = (f'<polygon points="80,0 170,0 250,{H} 0,{H}" fill="url(#npSpot)"/>'
            f'<polygon points="{star(125, 130, 48, 20)}" fill="{CHALK}"/>')
    mid = f'<rect x="0" y="206" width="{w}" height="6" fill="{CHALK}"/><rect x="0" y="222" width="{w}" height="2" fill="{CHALK}" opacity="0.6"/>'
    right = (f'<path d="M{w - 150},0 Q{w - 120},120 {w - 150},{H} L{w},{H} L{w},0 Z" fill="#5A1A14"/>'
             f'<path d="M{w - 110},0 Q{w - 80},120 {w - 110},{H} M{w - 70},0 Q{w - 40},120 {w - 70},{H}" stroke="#3E110D" stroke-width="10" fill="none"/>')
    return plate(w, BOARD, left, right, mid, defs)


def city_nightwalk(w):
    left = ""
    xs = [(30, 120), (70, 160), (112, 90), (150, 180), (196, 110), (232, 140)]
    for x, h in xs:
        left += f'<rect x="{x}" y="{H - h}" width="36" height="{h}" fill="#33446A"/>'
        for yy in range(H - h + 16, H - 10, 26):
            left += f'<rect x="{x + 8}" y="{yy}" width="8" height="10" fill="{CHALK}" opacity="0.8"/><rect x="{x + 22}" y="{yy}" width="8" height="10" fill="{CHALK}" opacity="0.35"/>'
    left += f'<circle cx="70" cy="56" r="26" fill="{CREAM}"/><circle cx="82" cy="48" r="22" fill="{NAVY}"/>'
    mid = f'<rect x="0" y="220" width="{w}" height="6" fill="{SKY}" opacity="0.7"/>'
    right = f'<circle cx="{w - 70}" cy="120" r="10" fill="{BUZZER}"/><circle cx="{w - 70}" cy="150" r="10" fill="{CHALK}"/><circle cx="{w - 70}" cy="90" r="10" fill="#3A4B70"/>'
    return plate(w, NAVY, left, right, mid)


def electric_arena(w):
    left = (f'<polygon points="{poly(130, 120, 86, 6, 0)}" fill="#0F2347" stroke="{CYAN}" stroke-width="6"/>'
            f'<polygon points="140,52 96,128 128,128 112,190 168,104 134,104 152,52" fill="{CHALK}"/>')
    mid = (f'<rect x="0" y="28" width="{w}" height="4" fill="{CYAN}"/><rect x="0" y="208" width="{w}" height="4" fill="{CYAN}"/>'
           f'<rect x="0" y="36" width="{w}" height="2" fill="{CYAN}" opacity="0.4"/><rect x="0" y="202" width="{w}" height="2" fill="{CYAN}" opacity="0.4"/>')
    right = "".join(f'<polygon points="{w - 140 + i * 34},80 {w - 112 + i * 34},120 {w - 140 + i * 34},160 {w - 124 + i * 34},120" fill="{CYAN}" opacity="{0.4 + i * 0.3}"/>' for i in range(3))
    return plate(w, "#16305C", left, right, mid)


def knowledge_light(w):
    left = "".join(f'<line x1="130" y1="140" x2="{130 + dx}" y2="{140 + dy}" stroke="{CHALK}" stroke-width="8" stroke-linecap="round"/>'
                   for dx, dy in [(-90, -70), (-40, -110), (0, -120), (40, -110), (90, -70)])
    left += (f'<path d="M50,150 Q90,130 130,150 Q170,130 210,150 L210,200 Q170,180 130,200 Q90,180 50,200 Z" fill="{TEAL}"/>'
             f'<path d="M130,150 L130,200" stroke="{CREAM}" stroke-width="5"/>')
    mid = f'<rect x="0" y="210" width="{w}" height="8" fill="{TEAL}"/>'
    right = f'<circle cx="{w - 80}" cy="120" r="30" fill="none" stroke="{TEAL}" stroke-width="8"/><circle cx="{w - 80}" cy="120" r="10" fill="{CHALK}"/>'
    return plate(w, CREAM, left, right, mid)


def taipei_neon(w):
    def tube(d, c):
        return (f'<path d="{d}" fill="none" stroke="{c}" stroke-width="22" opacity="0.18" stroke-linecap="round" stroke-linejoin="round"/>'
                f'<path d="{d}" fill="none" stroke="{c}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>')
    left = (tube("M40,200 L40,80 L80,40 L110,80 L150,80 L180,40 L220,80 L220,200 Z", MAGENTA)
            + tube("M90,140 L90,150 M170,140 L170,150 M118,175 Q130,185 142,175", CYAN))
    mid = (f'<rect x="0" y="30" width="{w}" height="5" fill="{MAGENTA}"/><rect x="0" y="22" width="{w}" height="20" fill="{MAGENTA}" opacity="0.12"/>'
           f'<rect x="0" y="205" width="{w}" height="5" fill="{CYAN}"/><rect x="0" y="197" width="{w}" height="20" fill="{CYAN}" opacity="0.12"/>')
    right = tube(f"M{w - 130},90 L{w - 70},120 L{w - 130},150", CYAN)
    return plate(w, BOARD_DEEP, left, right, mid)


def amber_moment(w):
    defs = linear("npAmber", [(0, "#F3C77A", 1), (1, AMBER, 1)])
    left = (f'<path d="M90,50 L170,50 L170,62 Q170,110 138,120 Q170,130 170,178 L170,190 L90,190 L90,178 Q90,130 122,120 Q90,110 90,62 Z" fill="{CREAM}" stroke="{INK}" stroke-width="7" stroke-linejoin="round"/>'
            f'<path d="M104,72 L156,72 Q150,104 130,112 Q110,104 104,72 Z M108,178 Q130,146 152,178 Z" fill="#C9822A"/>'
            f'<rect x="80" y="40" width="100" height="14" rx="6" fill="{INK}"/><rect x="80" y="186" width="100" height="14" rx="6" fill="{INK}"/>')
    mid = f'<rect x="0" y="200" width="{w}" height="3" fill="{INK}" opacity="0.35"/>'
    right = f'<circle cx="{w - 80}" cy="120" r="34" fill="{CREAM}" opacity="0.7"/><circle cx="{w - 80}" cy="120" r="18" fill="{CREAM}"/>'
    return plate(w, "url(#npAmber)", left, right, mid, defs)


def star_signal(w):
    left = (f'<circle cx="120" cy="130" r="54" fill="{AMBER}"/><ellipse cx="120" cy="130" rx="92" ry="20" fill="none" stroke="{CHALK}" stroke-width="8" transform="rotate(-16 120 130)"/>'
            + "".join(f'<path d="M190,{70 - i * 4} a{30 + i * 22},{30 + i * 22} 0 0 1 {28 + i * 14},{28 + i * 18}" fill="none" stroke="{CYAN}" stroke-width="6" stroke-linecap="round" opacity="{1 - i * 0.25}"/>' for i in range(3))
            + "".join(f'<circle cx="{x}" cy="{y}" r="4" fill="{PLASTER}"/>' for x, y in [(30, 40), (60, 210), (230, 200), (20, 150)]))
    mid = f'<rect x="0" y="214" width="{w}" height="4" fill="{VIOLET}"/><rect x="0" y="24" width="{w}" height="2" fill="{PLASTER}" opacity="0.3"/>'
    right = "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{PLASTER}" opacity="0.8"/>' for x, y, r in [(w - 120, 60, 5), (w - 60, 110, 3), (w - 100, 180, 4), (w - 40, 50, 3)])
    return plate(w, "#1D1640", left, right, mid)


def streak_breaker(w):
    left = (f'<path d="M60,40 L200,40 L200,120 Q200,190 130,210 Q60,190 60,120 Z" fill="{INK}"/>'
            f'<path d="M140,52 L104,128 L134,128 L116,196 L172,108 L140,108 L160,52 Z" fill="{CHALK}"/>')
    mid = f'<rect x="0" y="198" width="{w}" height="12" fill="{INK}" opacity="0.35"/><rect x="0" y="30" width="{w}" height="4" fill="{CHALK}"/>'
    right = (f'<path d="M{w - 140},90 L{w - 110},90 L{w - 98},120 L{w - 110},150 L{w - 140},150" fill="none" stroke="{CHALK}" stroke-width="10" stroke-linejoin="round"/>'
             f'<path d="M{w - 88},90 L{w - 58},90 L{w - 46},120 L{w - 58},150 L{w - 88},150" fill="none" stroke="{CHALK}" stroke-width="10" stroke-linejoin="round" opacity="0.5" transform="rotate(12 {w - 66} 120)"/>')
    return plate(w, BUZZER, left, right, mid)


def minimal_mono(w):
    left = f'<path d="M36,0 L130,0 A120,120 0 0 1 130,{H} L36,{H} A36,36 0 0 1 0,204 L0,36 A36,36 0 0 1 36,0 Z" fill="{INK}"/><circle cx="100" cy="120" r="34" fill="{PLASTER}"/>'
    mid = f'<rect x="0" y="0" width="{w}" height="6" fill="{INK}"/><rect x="0" y="234" width="{w}" height="6" fill="{INK}"/>'
    right = f'<rect x="{w - 64}" y="0" width="64" height="{H}" fill="{INK}"/><rect x="{w - 64}" y="0" width="28" height="{H}" fill="{INK}"/>'
    return plate(w, PLASTER, left, right, mid)


NAMEPLATES = [
    ("nameplate-classic-editorial", classic_editorial, "經典編輯", "Classic Editorial", "common", INK),
    ("nameplate-midnight-stage", midnight_stage, "午夜舞台", "Midnight Stage", "epic", PLASTER),
    ("nameplate-city-nightwalk", city_nightwalk, "都會夜行", "City Night Walk", "rare", PLASTER),
    ("nameplate-electric-arena", electric_arena, "電光競技", "Electric Arena", "epic", PLASTER),
    ("nameplate-knowledge-light", knowledge_light, "知識之光", "Light of Knowledge", "rare", INK),
    ("nameplate-taipei-neon", taipei_neon, "台北霓虹", "Taipei Neon", "epic", PLASTER),
    ("nameplate-amber-moment", amber_moment, "琥珀時刻", "Amber Moment", "rare", INK),
    ("nameplate-star-signal", star_signal, "星際訊號", "Star Signal", "epic", PLASTER),
    ("nameplate-streak-breaker", streak_breaker, "連勝終結", "Streak Breaker", "legendary", PLASTER),
    ("nameplate-minimal-mono", minimal_mono, "極簡黑白", "Minimal Mono", "common", INK),
]
DESC = {
    "nameplate-classic-editorial": ("雜誌版面般的黑白紅名牌。", "A magazine-style plate in black, white and red."),
    "nameplate-midnight-stage": ("聚光燈與紅幕的舞台名牌。", "A stage plate with a spotlight and red curtain."),
    "nameplate-city-nightwalk": ("夜晚亮燈的城市剪影。", "A city silhouette with lit windows."),
    "nameplate-electric-arena": ("閃電徽章與雙線光條。", "A lightning badge with twin light lines."),
    "nameplate-knowledge-light": ("翻開的書，透出光線。", "An open book giving off light."),
    "nameplate-taipei-neon": ("柯基耳朵的霓虹招牌。", "A neon sign shaped like corgi ears."),
    "nameplate-amber-moment": ("琥珀色的沙漏時刻。", "An amber hourglass moment."),
    "nameplate-star-signal": ("行星與訊號波。", "A planet sending signal waves."),
    "nameplate-streak-breaker": ("盾牌閃電，終結對手連勝。", "A lightning shield for ending streaks."),
    "nameplate-minimal-mono": ("只用黑與白。", "Black and white only."),
}


def build(writer):
    from PIL import Image

    out = []
    for item_id, fn, zh, en, rarity, name_colour in NAMEPLATES:
        files = {}
        defs, body = fn(1200)
        master = svg(1200, H, body, defs)
        rec = writer.render("nameplate", item_id, master, {"full": (1200, H)}, fmt="png")
        full = Image.open(writer_path(rec["files"]["full"]["path"]))
        files["slice_left"] = writer.image("nameplate", item_id, full.crop((0, 0, LEFT, H)), "left", "png")
        files["slice_mid"] = writer.image("nameplate", item_id, full.crop((600, 0, 600 + TILE, H)), "mid", "png")
        files["slice_right"] = writer.image("nameplate", item_id, full.crop((1200 - RIGHT, 0, 1200, H)), "right", "png")
        # previews with a short and a long nickname, at the width the app would use for each
        for variant, nick in (("preview_short", "阿傑"), ("preview_long", "今天也要答對十題的柯基")):
            w = max(LEFT + RIGHT + 40, NAME_X + 64 * len(nick) + RIGHT)
            d2, b2 = fn(w)
            b2 += text(NAME_X, 146, nick, 64, name_colour, anchor="start")
            files[variant] = writer.render("nameplate", f"{item_id}", svg(w, H, b2, d2), {variant: (w // 2, H // 2)},
                                           keep_master=False)["files"][variant]
        files["full"] = rec["files"]["full"]
        out.append({"id": item_id, "type": "nameplate", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": DESC[item_id][0], "desc_en": DESC[item_id][1], "master": rec["master"], "files": files,
                    "nine_slice": {"left": LEFT, "right": RIGHT, "tile": TILE, "height": H, "name_x": NAME_X,
                                   "name_colour": name_colour}})
    return out


def writer_path(rel):
    from lib import REPO

    return REPO / rel
