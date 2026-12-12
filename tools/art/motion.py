"""Answer effects (6) and victory animations (4) as sprite sheets with a static fallback frame.

Answer effects: 12 frames of 256 x 256 in a 4 x 3 grid, played at 30 fps (400 ms), in line with the 200-400 ms
answer-feedback target. Victory animations: 16 frames of 384 x 384 in a 4 x 4 grid at 12 fps (about 1.3 s, under the
2 s limit, skippable). Every effect fades smoothly: no strobe, no full-screen shake, at most a dozen small particles.
The static frame is what Reduce Motion and low-power mode show.
"""

from __future__ import annotations

import math

from corgi import FLAT, corgi
from lib import (AMBER, BOARD, BUZZER, CHALK, CREAM, CYAN, FUR, FUR_DEEP, INK, JADE, MAGENTA, NAVY, PLASTER, SKY,
                 TEAL, VIOLET, poly, radial, rasterize, star, svg)


def ease_out(t):
    return 1 - (1 - t) ** 3


def fade(t, start=0.6):
    return 1.0 if t < start else max(0.0, 1 - (t - start) / (1 - start))


# ---------- answer effects (256 space) ----------


def fx_ring_bloom(t):
    e = ease_out(t)
    o = fade(t, 0.5)
    return (f'<circle cx="128" cy="128" r="{30 + 90 * e:.1f}" fill="none" stroke="{CHALK}" stroke-width="{14 * (1 - e) + 2:.1f}" opacity="{o:.2f}"/>'
            f'<circle cx="128" cy="128" r="{20 + 60 * ease_out(min(1, t * 1.4)):.1f}" fill="none" stroke="{PLASTER}" stroke-width="4" opacity="{o * 0.8:.2f}"/>')


def fx_paw_pop(t):
    out = ""
    for k, (x, y, rot) in enumerate([(70, 160, -20), (128, 110, 0), (186, 160, 20)]):
        tk = min(1, max(0, (t - k * 0.12) / 0.5))
        s = 0 if tk == 0 else (1.25 - 0.25 * tk if tk > 0.6 else ease_out(tk / 0.6) * 1.25)
        o = fade(t, 0.65)
        out += (f'<g transform="translate({x},{y}) rotate({rot}) scale({s:.2f})" opacity="{o:.2f}">'
                f'<ellipse cx="0" cy="8" rx="20" ry="17" fill="{FUR}"/>'
                + "".join(f'<ellipse cx="{dx}" cy="{dy}" rx="7" ry="9" fill="{FUR}"/>' for dx, dy in [(-18, -14), (-6, -24), (6, -24), (18, -14)])
                + "</g>")
    return out


def fx_electric_tick(t):
    out = ""
    o = fade(t, 0.45)
    e = ease_out(t)
    for k in range(6):
        a = math.radians(k * 60 + 15)
        r0, r1 = 40 + 30 * e, 70 + 40 * e
        x0, y0 = 128 + r0 * math.cos(a), 128 + r0 * math.sin(a)
        xm, ym = 128 + (r0 + r1) / 2 * math.cos(a + 0.12), 128 + (r0 + r1) / 2 * math.sin(a + 0.12)
        x1, y1 = 128 + r1 * math.cos(a), 128 + r1 * math.sin(a)
        out += f'<path d="M{x0:.1f},{y0:.1f} L{xm:.1f},{ym:.1f} L{x1:.1f},{y1:.1f}" fill="none" stroke="{CYAN}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" opacity="{o:.2f}"/>'
    out += f'<circle cx="128" cy="128" r="{24 * (1 - e) + 6:.1f}" fill="{CYAN}" opacity="{0.5 * o:.2f}"/>'
    return out


def fx_paper_burst(t):
    out = ""
    cols = [BUZZER, CHALK, SKY, JADE]
    for k in range(10):
        a = math.radians(k * 36 + 10)
        d = 20 + 100 * ease_out(t)
        x, y = 128 + d * math.cos(a), 128 + d * math.sin(a) + 40 * t * t
        rot = k * 50 + 360 * t
        out += f'<rect x="{x - 7:.1f}" y="{y - 4:.1f}" width="14" height="8" rx="2" fill="{cols[k % 4]}" opacity="{fade(t, 0.55):.2f}" transform="rotate({rot:.0f} {x:.1f} {y:.1f})"/>'
    return out


def fx_boba_bounce(t):
    out = ""
    for k, (x, v) in enumerate([(70, 1.0), (104, 1.3), (140, 1.15), (176, 0.9), (122, 0.7)]):
        y = 200 - v * 260 * t + 360 * t * t
        out += f'<circle cx="{x}" cy="{y:.1f}" r="{13 - k % 2 * 2}" fill="#3B2619" opacity="{fade(t, 0.6):.2f}"/><circle cx="{x - 4}" cy="{y - 4:.1f}" r="3" fill="{PLASTER}" opacity="{0.6 * fade(t, 0.6):.2f}"/>'
    return out


def fx_star_glint(t):
    out = ""
    for k, (x, y, r) in enumerate([(128, 128, 46), (64, 80, 22), (196, 92, 26), (176, 196, 18)]):
        tk = (t - k * 0.1) / 0.6
        if 0 < tk < 1:
            s = math.sin(math.pi * tk)
            out += f'<polygon points="{star(x, y, r * s + 0.1, r * 0.25 * s + 0.05, 4)}" fill="{CHALK if k % 2 == 0 else PLASTER}" opacity="{s:.2f}"/>'
    return out


ANSWER_EFFECTS = [
    ("answer-effect-ring-bloom", fx_ring_bloom, "光圈綻放", "Ring Bloom", "common", "答對時展開一圈柔光。", "A soft ring opens when you are right.", 0.35),
    ("answer-effect-paw-pop", fx_paw_pop, "柯基爪印", "Paw Pop", "rare", "三個爪印依序跳出。", "Three paw prints pop in turn.", 0.6),
    ("answer-effect-electric-tick", fx_electric_tick, "電光閃現", "Electric Tick", "epic", "六道短電光向外展開。", "Six short sparks spread outward.", 0.3),
    ("answer-effect-paper-burst", fx_paper_burst, "紙片綻放", "Paper Burst", "rare", "十片紙片輕輕散開。", "Ten paper bits drift apart.", 0.35),
    ("answer-effect-boba-bounce", fx_boba_bounce, "珍珠彈跳", "Boba Bounce", "rare", "珍珠彈起又落下。", "Pearls bounce up and fall.", 0.35),
    ("answer-effect-star-glint", fx_star_glint, "星芒", "Star Glint", "epic", "幾顆星星輪流閃一下。", "A few stars glint in turn.", 0.45),
]


# ---------- victory animations (384 space) ----------


def v_spotlight_champion(t):
    e = ease_out(min(1, t / 0.6))
    b = f'<polygon points="152,0 232,0 330,384 54,384" fill="{CHALK}" opacity="{0.3 * e:.2f}"/>'
    y = 240 - 60 * e
    b += (f'<g transform="translate(192,{y:.1f})"><path d="M-60,-60 L60,-60 Q60,30 0,44 Q-60,30 -60,-60 Z" fill="{CHALK}" stroke="{INK}" stroke-width="7"/>'
          f'<path d="M-60,-44 Q-96,-44 -88,-10 Q-80,10 -50,8 M60,-44 Q96,-44 88,-10 Q80,10 50,8" fill="none" stroke="{INK}" stroke-width="7"/>'
          f'<rect x="-12" y="40" width="24" height="34" fill="{CHALK}" stroke="{INK}" stroke-width="6"/><rect x="-46" y="70" width="92" height="26" rx="6" fill="{INK}"/>'
          f'<polygon points="{star(0, -16, 22, 9)}" fill="{PLASTER}"/></g>')
    b += f'<ellipse cx="192" cy="350" rx="{120 * e:.1f}" ry="14" fill="{CHALK}" opacity="{0.35 * e:.2f}"/>'
    if t > 0.55:
        k = (t - 0.55) / 0.45
        for i, (x, yy) in enumerate([(80, 90), (300, 110), (110, 200), (290, 220)]):
            s = math.sin(math.pi * min(1, max(0, k * 1.3 - i * 0.15)))
            b += f'<polygon points="{star(x, yy, 16 * s + 0.1, 5 * s + 0.05, 4)}" fill="{PLASTER}" opacity="{s:.2f}"/>'
    return b


def v_corgi_jump(t):
    h = abs(math.sin(math.pi * t * 2)) * 70 * (1 - 0.3 * t)
    sq = 1 + (0.08 if h < 6 else 0)
    head = corgi(("smile", "open", "up"), FLAT, with_body=False)
    b = f'<ellipse cx="192" cy="350" rx="{90 - h * 0.4:.1f}" ry="12" fill="{INK}" opacity="0.18"/>'
    b += f'<g transform="translate(192,{300 - h:.1f}) scale({0.3 * sq:.3f},{0.3 / sq:.3f}) translate(-512,-700)">{head}</g>'
    cols = [BUZZER, CHALK, SKY, JADE]
    for k in range(8):
        a = math.radians(-160 + k * 20)
        d = 60 + 150 * ease_out(t)
        x, y = 192 + d * math.cos(a), 200 + d * math.sin(a) + 120 * t * t
        b += f'<rect x="{x - 6:.1f}" y="{y - 4:.1f}" width="12" height="8" rx="2" fill="{cols[k % 4]}" opacity="{fade(t, 0.7):.2f}" transform="rotate({k * 40 + 300 * t:.0f} {x:.1f} {y:.1f})"/>'
    return b


def v_night_fireworks(t):
    b = f'<rect width="384" height="384" rx="40" fill="{NAVY}" opacity="0.92"/>'
    for k, (cx, cy, col, t0) in enumerate([(120, 130, CHALK, 0.0), (270, 110, MAGENTA, 0.25), (200, 220, SKY, 0.45)]):
        tk = (t - t0) / 0.55
        if tk <= 0:
            continue
        if tk < 0.3:  # rising trail
            y = 360 - (360 - cy) * (tk / 0.3)
            b += f'<line x1="{cx}" y1="{y + 30:.1f}" x2="{cx}" y2="{y:.1f}" stroke="{col}" stroke-width="4" stroke-linecap="round"/>'
            continue
        k2 = min(1, (tk - 0.3) / 0.7)
        r = 70 * ease_out(k2)
        o = 1 - k2 * 0.9
        for i in range(12):
            a = math.radians(i * 30)
            b += f'<line x1="{cx + r * 0.55 * math.cos(a):.1f}" y1="{cy + r * 0.55 * math.sin(a):.1f}" x2="{cx + r * math.cos(a):.1f}" y2="{cy + r * math.sin(a) + 10 * k2:.1f}" stroke="{col}" stroke-width="5" stroke-linecap="round" opacity="{o:.2f}"/>'
    b += f'<rect x="0" y="330" width="384" height="54" fill="{BOARD}"/>' + "".join(f'<rect x="{x}" y="{330 - hh}" width="40" height="{hh}" fill="{BOARD}"/>' for x, hh in [(20, 40), (80, 70), (150, 30), (230, 60), (300, 45)])
    return b


def v_curtain_reveal(t):
    e = ease_out(min(1, t / 0.7))
    b = f'<rect width="384" height="384" fill="{BOARD}"/>'
    s = 0.6 + 0.4 * e
    b += f'<g transform="translate(192,200) scale({s:.2f})"><circle r="80" fill="{CHALK}"/><polygon points="{star(0, 0, 56, 24)}" fill="{BUZZER}"/></g>'
    w = 192 * (1 - e)
    for side in (0, 1):
        x = 0 if side == 0 else 384 - w
        b += f'<rect x="{x:.1f}" y="0" width="{w + 0.1:.1f}" height="384" fill="#7A1F17"/>'
        for i in range(4):
            fx = x + (i + 0.5) * w / 4
            b += f'<line x1="{fx:.1f}" y1="0" x2="{fx:.1f}" y2="384" stroke="#5A140E" stroke-width="{max(1, w / 16):.1f}"/>'
    b += f'<rect x="0" y="0" width="384" height="40" fill="#5A140E"/>'
    return b


VICTORIES = [
    ("victory-spotlight-champion", v_spotlight_champion, "冠軍聚光", "Champion Spotlight", "epic", "聚光燈亮起，獎盃升起。", "The spotlight comes up and the trophy rises."),
    ("victory-corgi-jump", v_corgi_jump, "柯基跳跳", "Corgi Hop", "rare", "柯基開心跳兩下。", "The corgi hops twice for joy."),
    ("victory-night-fireworks", v_night_fireworks, "煙火夜空", "Night Fireworks", "epic", "三朵柔和的煙火。", "Three gentle fireworks."),
    ("victory-curtain-reveal", v_curtain_reveal, "布幕揭曉", "Curtain Reveal", "epic", "紅幕拉開，星星徽章登場。", "The red curtain opens on a star badge."),
]


def sheet(fn, size, cols, rows, frames):
    from PIL import Image

    im = Image.new("RGBA", (size * cols, size * rows), (0, 0, 0, 0))
    for i in range(frames):
        t = i / (frames - 1)
        fr = rasterize(svg(size, size, fn(t)), size, size)
        im.alpha_composite(fr, ((i % cols) * size, (i // cols) * size))
    return im


def build(writer):
    out = []
    for item_id, fn, zh, en, rarity, dzh, den, peak in ANSWER_EFFECTS:
        files = {"sprite": writer.image("answer_effect", item_id, sheet(fn, 256, 4, 3, 12), "sprite"),
                 "static": writer.render("answer_effect", item_id, svg(256, 256, fn(peak)), {"static": (256, 256)},
                                         keep_master=False)["files"]["static"]}
        master = writer.master("answer_effect", item_id, svg(256, 256, fn(peak)))
        out.append({"id": item_id, "type": "answer_effect", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": dzh, "desc_en": den, "master": master, "files": files,
                    "animation": {"frames": 12, "frame_size": 256, "grid": [4, 3], "fps": 30, "duration_ms": 400}})
    for item_id, fn, zh, en, rarity, dzh, den in VICTORIES:
        files = {"sprite": writer.image("victory_animation", item_id, sheet(fn, 384, 4, 4, 16), "sprite"),
                 "static": writer.render("victory_animation", item_id, svg(384, 384, fn(1.0)), {"static": (384, 384)},
                                         keep_master=False)["files"]["static"]}
        master = writer.master("victory_animation", item_id, svg(384, 384, fn(1.0)))
        out.append({"id": item_id, "type": "victory_animation", "name_zh": zh, "name_en": en, "rarity": rarity,
                    "desc_zh": dzh, "desc_en": den, "master": master, "files": files,
                    "animation": {"frames": 16, "frame_size": 384, "grid": [4, 4], "fps": 12, "duration_ms": 1333,
                                  "skippable": True}})
    return out
