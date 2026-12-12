"""12 titles. Each has its own emblem (128 px icon) and a chip preview; the title text itself is live text in the app.

unlock: "shop" titles are cosmetic jokes that may be sold (price is an Owner decision). "achievement" titles describe
skill, collection or competition and must be earned through a real achievement condition, never sold.
"""

from __future__ import annotations

from lib import (AMBER, BUZZER, CHALK, CREAM, CYAN, FLOOR, INK, JADE, NAVY, NAVY_SOFT, PLASTER, SILVER, SKY, TEAL,
                 star, svg, text)


def e_quiz_you():
    return (f'<ellipse cx="64" cy="92" rx="48" ry="16" fill="{INK}"/><path d="M24,86 Q24,40 64,38 Q104,40 104,86 Z" fill="{BUZZER}"/>'
            f'<ellipse cx="52" cy="58" rx="12" ry="7" fill="{PLASTER}" opacity="0.6"/>')


def e_studied_today():
    return (f'<path d="M14,40 Q40,28 64,40 Q88,28 114,40 L114,100 Q88,88 64,100 Q40,88 14,100 Z" fill="{TEAL}"/>'
            f'<path d="M64,40 L64,100" stroke="{CREAM}" stroke-width="4"/><circle cx="96" cy="34" r="22" fill="{CHALK}"/>'
            f'<path d="M86,34 L94,42 L108,26" fill="none" stroke="{INK}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>')


def e_almost_there():
    return (f'<rect x="10" y="52" width="108" height="26" rx="13" fill="{NAVY_SOFT}"/><rect x="10" y="52" width="94" height="26" rx="13" fill="{AMBER}"/>'
            f'<path d="M106,40 L106,90" stroke="{INK}" stroke-width="5" stroke-dasharray="6 5"/>')


def e_i_know_this():
    """A raised open paw (pad and four toe beans), like a hand up in class."""
    st = 'stroke="#B5651D" stroke-width="5"'
    return (f'<ellipse cx="60" cy="84" rx="30" ry="26" fill="{CREAM}" {st}/>'
            + "".join(f'<ellipse cx="{x}" cy="{y}" rx="11" ry="14" fill="{CREAM}" {st}/>' for x, y in [(30, 52), (48, 36), (72, 36), (90, 52)])
            + f'<polygon points="{star(108, 24, 16, 5, 4)}" fill="{CHALK}"/><polygon points="{star(14, 22, 11, 4, 4)}" fill="{CHALK}"/>')


def e_collector():
    return (f'<rect x="18" y="20" width="92" height="92" rx="10" fill="{JADE}"/>'
            + "".join(f'<rect x="28" y="{30 + i * 27}" width="72" height="20" rx="4" fill="{CREAM}"/><rect x="56" y="{37 + i * 27}" width="16" height="6" rx="3" fill="{INK}"/>' for i in range(3)))


def e_encyclopedia():
    cols = [BUZZER, NAVY, TEAL, AMBER]
    return "".join(f'<rect x="{14 + i * 26}" y="{24 + (i % 2) * 8}" width="22" height="{86 - (i % 2) * 8}" rx="3" fill="{c}"/>'
                   f'<rect x="{14 + i * 26}" y="{40 + (i % 2) * 8}" width="22" height="5" fill="{CREAM}"/>' for i, c in enumerate(cols))


def e_buzzer_ace():
    return (e_quiz_you() + f'<polygon points="76,4 56,40 70,40 60,64 88,30 74,30 86,4" fill="{CHALK}" stroke="{INK}" stroke-width="4" stroke-linejoin="round"/>')


def e_lightning_reflex():
    return (f'<circle cx="70" cy="70" r="42" fill="{PLASTER}" stroke="{INK}" stroke-width="8"/><rect x="62" y="14" width="16" height="12" rx="3" fill="{INK}"/>'
            f'<path d="M70,70 L70,42 M70,70 L90,80" stroke="{BUZZER}" stroke-width="7" stroke-linecap="round"/>'
            + "".join(f'<path d="M6,{y} L{22 - i * 4},{y}" stroke="{SKY}" stroke-width="6" stroke-linecap="round"/>' for i, y in enumerate((52, 70, 88))))


def e_spotlight():
    return (f'<polygon points="50,24 78,24 112,116 16,116" fill="{CHALK}" opacity="0.45"/>'
            f'<rect x="40" y="8" width="48" height="24" rx="8" fill="{SILVER}"/><ellipse cx="64" cy="114" rx="46" ry="10" fill="{CHALK}"/>')


def e_streak_breaker():
    return (f'<rect x="8" y="48" width="44" height="32" rx="16" fill="none" stroke="{SILVER}" stroke-width="10"/>'
            f'<rect x="76" y="48" width="44" height="32" rx="16" fill="none" stroke="{SILVER}" stroke-width="10" transform="rotate(18 98 64)"/>'
            f'<polygon points="70,20 54,62 66,62 58,104 80,56 68,56 78,20" fill="{BUZZER}"/>')


def e_omniscient():
    return (f'<circle cx="64" cy="64" r="48" fill="{SKY}"/><path d="M16,64 L112,64 M64,16 Q30,64 64,112 Q98,64 64,16" fill="none" stroke="{NAVY}" stroke-width="5"/>'
            f'<circle cx="96" cy="32" r="22" fill="{CHALK}" stroke="{INK}" stroke-width="5"/>'
            f'<text x="96" y="42" font-family="jf-openhuninn-2.1" font-size="30" fill="{INK}" text-anchor="middle">?</text>')


def e_knowledge_king():
    return (f'<rect x="20" y="78" width="88" height="30" rx="4" fill="{NAVY}"/><rect x="20" y="88" width="88" height="6" fill="{CREAM}"/>'
            f'<polygon points="22,72 18,24 44,48 64,16 84,48 110,24 106,72" fill="{CHALK}" stroke="{INK}" stroke-width="5" stroke-linejoin="round"/>')


TITLES = [
    ("title-quiz-you", "我來考考你", "Let Me Quiz You", e_quiz_you, "shop", "common", None),
    ("title-studied-today", "今天有讀書", "Studied Today", e_studied_today, "shop", "common", None),
    ("title-almost-there", "差一點就會了", "Almost Had It", e_almost_there, "shop", "common", None),
    ("title-i-know-this", "這題我真的會", "I Really Know This One", e_i_know_this, "shop", "rare", None),
    ("title-knowledge-collector", "知識收藏家", "Knowledge Collector", e_collector, "achievement", "rare",
     "Draft: own 30 cosmetics, or earn 3 stars on 10 topics"),
    ("title-encyclopedia", "百科全書", "Walking Encyclopedia", e_encyclopedia, "achievement", "epic",
     "Draft: earn the 9-star mastery badge on 5 topics"),
    ("title-buzzer-ace", "搶答高手", "Buzzer Ace", e_buzzer_ace, "achievement", "epic",
     "Draft: 200 correct answers under 2 seconds in ranked play"),
    ("title-lightning-reflex", "反應神速", "Lightning Reflexes", e_lightning_reflex, "achievement", "epic",
     "Draft: 20 fast-correct answers in a row in one run"),
    ("title-stage-spotlight", "舞台焦點", "In the Spotlight", e_spotlight, "achievement", "rare",
     "Draft: win 10 friend-room matches as top scorer"),
    ("title-streak-breaker", "連勝終結者", "Streak Breaker", e_streak_breaker, "achievement", "epic",
     "Draft: beat a ranked opponent on a 5-win streak, 10 times"),
    ("title-omniscient-challenger", "全知挑戰者", "All-Knowing Challenger", e_omniscient, "achievement", "legendary",
     "Draft: 3 stars on every launch topic"),
    ("title-knowledge-king", "知識王者", "Knowledge Monarch", e_knowledge_king, "achievement", "legendary",
     "Draft: finish a ranked season in the top tier"),
]


def chip(title_zh, emblem, unlock, w=None):
    w = w or 140 + 52 * len(title_zh)
    if unlock == "achievement":
        bg, fg, ring = NAVY, CHALK, CHALK
    else:
        bg, fg, ring = FLOOR, INK, INK
    return w, (f'<rect x="2" y="2" width="{w - 4}" height="116" rx="58" fill="{bg}" stroke="{ring}" stroke-width="4"/>'
               f'<circle cx="60" cy="60" r="46" fill="{PLASTER}"/><g transform="translate(22,22) scale(0.6)">{emblem}</g>'
               + text(120, 78, title_zh, 48, fg, anchor="start"))


def build(writer):
    out = []
    for tid, zh, en, fn, unlock, rarity, cond in TITLES:
        em = fn()
        rec = writer.render("title", tid, svg(128, 128, em), {"icon": (128, 128), "icon_small": (48, 48)}, fmt="png")
        w, body = chip(zh, em, unlock)
        rec["files"]["chip_preview"] = writer.render("title", tid, svg(w, 120, body), {"chip_preview": (w, 120)},
                                                     fmt="png", keep_master=False)["files"]["chip_preview"]
        out.append({"id": tid, "type": "title", "name_zh": zh, "name_en": en, "rarity": rarity, "unlock": unlock,
                    "unlock_condition_draft": cond, "sellable": unlock == "shop",
                    "desc_zh": f"稱號「{zh}」。" + ("透過成就解鎖，不販售。" if unlock == "achievement" else ""),
                    "desc_en": f'Title "{en}".' + (" Unlocked by an achievement, never sold." if unlock == "achievement" else ""),
                    **rec})
    return out
