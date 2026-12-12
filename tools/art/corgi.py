"""The QuizMan corgi, built from simple geometric shapes on a 1024 x 1024 grid.

Head centre is (512, 470). Accessories draw in layers around the base shapes:
  back  - behind everything (capes, backpacks)
  body  - replaces or decorates the shoulders (suits, coats)
  head  - over the head (hats, glasses, helmets)
  front - in front of everything (props held up to the chest)
"""

from __future__ import annotations

from lib import BLUSH, CREAM, FUR, FUR_DEEP, INK, PINK

FLAT = {"fur": FUR, "deep": FUR_DEEP, "cream": CREAM, "inner": PINK, "ink": INK, "blush": BLUSH, "mode": "flat"}


def mirror(d_fn):
    """Draw a shape for the left side and its mirror image for the right side."""
    return d_fn(1) + d_fn(-1)


def mx(x, side):
    return x if side == 1 else 1024 - x


# ---------- eyes ----------


def eye(kind, x, y, p, side=1):
    ink = p["ink"]
    hl = "#FFFFFF" if p["mode"] != "line" else "none"
    if kind == "dot":
        return (
            f'<ellipse cx="{x}" cy="{y}" rx="25" ry="31" fill="{ink}"/>'
            f'<circle cx="{x - 8}" cy="{y - 11}" r="8" fill="{hl}"/>'
        )
    if kind == "wide":
        return (
            f'<ellipse cx="{x}" cy="{y}" rx="31" ry="39" fill="{ink}"/>'
            f'<circle cx="{x - 10}" cy="{y - 13}" r="11" fill="{hl}"/><circle cx="{x + 9}" cy="{y + 12}" r="5" fill="{hl}"/>'
        )
    if kind == "smile":
        return f'<path d="M{x - 32},{y + 10} Q{x},{y - 30} {x + 32},{y + 10}" fill="none" stroke="{ink}" stroke-width="13" stroke-linecap="round"/>'
    if kind == "calm":
        return (
            f'<path d="M{x - 30},{y - 2} Q{x},{y + 20} {x + 30},{y - 2}" fill="none" stroke="{ink}" stroke-width="12" stroke-linecap="round"/>'
        )
    if kind == "closed":
        return f'<path d="M{x - 30},{y} L{x + 30},{y}" stroke="{ink}" stroke-width="12" stroke-linecap="round"/>'
    if kind == "squint":
        s = side
        return (
            f'<path d="M{x - 28 * s},{y - 22} L{x + 22 * s},{y} L{x - 28 * s},{y + 22}" fill="none" stroke="{ink}" '
            f'stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>'
        )
    if kind == "side":  # unimpressed side-eye: flat lid over a pupil looking sideways
        return (
            f'<path d="M{x - 34},{y - 8} L{x + 34},{y - 8}" stroke="{ink}" stroke-width="11" stroke-linecap="round"/>'
            f'<path d="M{x - 6},{y - 8} a20,20 0 0 0 40,0 Z" fill="{ink}"/>'
        )
    if kind == "shock":
        return (
            f'<circle cx="{x}" cy="{y}" r="34" fill="#FFFFFF" stroke="{ink}" stroke-width="9"/>'
            f'<circle cx="{x}" cy="{y + 2}" r="11" fill="{ink}"/>'
        )
    if kind == "star":
        from lib import CHALK, star

        return f'<polygon points="{star(x, y, 38, 16)}" fill="{CHALK}" stroke="{ink}" stroke-width="7" stroke-linejoin="round"/>'
    if kind == "cross":
        return (
            f'<path d="M{x - 22},{y - 22} L{x + 22},{y + 22} M{x + 22},{y - 22} L{x - 22},{y + 22}" stroke="{ink}" '
            f'stroke-width="12" stroke-linecap="round"/>'
        )
    if kind == "look_up":
        return (
            f'<ellipse cx="{x}" cy="{y}" rx="25" ry="31" fill="{ink}"/>'
            f'<circle cx="{x + 6}" cy="{y - 16}" r="9" fill="{hl}"/>'
        )
    if kind == "sparkle":
        return (
            f'<ellipse cx="{x}" cy="{y}" rx="28" ry="34" fill="{ink}"/>'
            f'<circle cx="{x - 9}" cy="{y - 12}" r="11" fill="{hl}"/><circle cx="{x + 10}" cy="{y + 10}" r="6" fill="{hl}"/>'
            f'<circle cx="{x + 12}" cy="{y - 16}" r="4" fill="{hl}"/>'
        )
    raise ValueError(kind)


def eyes(kind, p):
    if kind == "wink":
        return eye("dot", 410, 470, p) + eye("smile", 614, 470, p)
    if kind == "squint":
        return eye("squint", 410, 470, p, 1) + eye("squint", 614, 470, p, -1)
    if kind == "side":
        return eye("side", 410, 470, p) + eye("side", 614, 470, p)
    return eye(kind, 410, 470, p) + eye(kind, 614, 470, p)


def brows(kind, p):
    ink = p["ink"]
    if kind is None:
        return ""
    shapes = {
        "up": ("M372,402 Q410,382 446,398", "M578,398 Q614,382 652,402"),
        "angry": ("M372,396 L448,424", "M576,424 L652,396"),
        "worried": ("M376,420 L446,396", "M578,396 L648,420"),
        "flat": ("M374,410 L446,410", "M578,410 L650,410"),
        "raise": ("M374,412 L446,412", "M578,392 Q614,372 652,388"),
    }[kind]
    return "".join(
        f'<path d="{d}" fill="none" stroke="{ink}" stroke-width="12" stroke-linecap="round"/>' for d in shapes
    )


# ---------- mouths ----------


def mouth(kind, p):
    ink = p["ink"]
    st = f'fill="none" stroke="{ink}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"'
    tongue = "#E26D6D"
    if kind == "smile":
        return f'<path d="M512,572 L512,598 M512,598 Q482,632 452,606 M512,598 Q542,632 572,606" {st}/>'
    if kind == "tongue":
        return (
            f'<path d="M490,612 Q490,664 512,666 Q534,664 534,612 Z" fill="{tongue}" stroke="{ink}" stroke-width="8"/>'
            f'<path d="M512,572 L512,598 M512,598 Q482,632 452,606 M512,598 Q542,632 572,606" {st}/>'
        )
    if kind == "open":
        return (
            f'<path d="M512,572 L512,592" {st}/>'
            f'<path d="M462,598 Q512,606 562,598 Q556,668 512,672 Q468,668 462,598 Z" fill="{ink}"/>'
            f'<path d="M482,646 Q512,628 542,646 Q530,668 512,668 Q494,668 482,646 Z" fill="{tongue}"/>'
        )
    if kind == "grin":
        return (
            f'<path d="M512,572 L512,590" {st}/>'
            f'<path d="M440,598 Q512,618 584,598 Q566,656 512,660 Q458,656 440,598 Z" fill="{ink}"/>'
            f'<path d="M452,604 Q512,620 572,604 L568,616 Q512,630 456,616 Z" fill="#FFFFFF"/>'
        )
    if kind == "flat":
        return f'<path d="M512,572 L512,600 M472,612 L552,612" {st}/>'
    if kind == "o":
        return f'<path d="M512,572 L512,590" {st}/><ellipse cx="512" cy="622" rx="20" ry="26" fill="{ink}"/>'
    if kind == "frown":
        return f'<path d="M512,572 L512,600 M466,630 Q512,596 558,630" {st}/>'
    if kind == "smirk":
        return f'<path d="M512,572 L512,598 M512,598 Q540,624 576,598" {st}/>'
    if kind == "wavy":
        return f'<path d="M512,572 L512,598 M458,620 Q476,604 494,620 Q512,636 530,620 Q548,604 566,620" {st}/>'
    if kind == "cat":  # pleased 'w'
        return f'<path d="M512,572 L512,592 M472,604 Q492,628 512,604 Q532,628 552,604" {st}/>'
    raise ValueError(kind)


# ---------- base shapes ----------


def EAR_OUT(s):
    return f"M{mx(300, s)},420 L{mx(232, s)},150 Q{mx(226, s)},104 {mx(270, s)},118 L{mx(480, s)},290 Z"


def EAR_IN(s):
    return f"M{mx(326, s)},372 L{mx(276, s)},176 L{mx(438, s)},292 Z"


def ears(p):
    def one(s):
        outer = EAR_OUT(s)
        inner = EAR_IN(s)
        return (
            f'<path d="{outer}" fill="{p["fur"]}" stroke="{p["fur"]}" stroke-width="30" stroke-linejoin="round"/>'
            f'<path d="{inner}" fill="{p["inner"]}" stroke="{p["inner"]}" stroke-width="10" stroke-linejoin="round"/>'
        )

    return mirror(one)


def head_shapes(p):
    return (
        f'<ellipse cx="512" cy="480" rx="252" ry="214" fill="{p["fur"]}"/>'
        f'<ellipse cx="392" cy="588" rx="118" ry="80" fill="{p["cream"]}"/>'
        f'<ellipse cx="632" cy="588" rx="118" ry="80" fill="{p["cream"]}"/>'
        f'<path d="M490,290 Q512,280 534,290 L572,476 Q512,506 452,476 Z" fill="{p["cream"]}"/>'
        f'<ellipse cx="512" cy="592" rx="160" ry="104" fill="{p["cream"]}"/>'
    )


def nose(p):
    return (
        f'<path d="M474,538 Q512,520 550,538 Q548,566 512,574 Q476,566 474,538 Z" fill="{p["ink"]}"/>'
        f'<ellipse cx="498" cy="536" rx="11" ry="6" fill="#FFFFFF" opacity="0.55"/>'
    )


def cheeks(p):
    return (
        f'<ellipse cx="352" cy="548" rx="34" ry="20" fill="{p["blush"]}" opacity="0.8"/>'
        f'<ellipse cx="672" cy="548" rx="34" ry="20" fill="{p["blush"]}" opacity="0.8"/>'
    )


BODY = "M226,1024 C232,812 330,690 512,690 C694,690 792,812 798,1024 Z"
BIB = "M396,676 C424,860 466,950 512,1000 C558,950 600,860 628,676 Z"


def body(p):
    return (
        f'<path d="{BODY}" fill="{p["fur"]}"/>'
        f'<path d="{BIB}" fill="{p["cream"]}"/>'
        f'<ellipse cx="512" cy="700" rx="200" ry="36" fill="{p["deep"]}" opacity="0.35"/>'
    )


def corgi(expr=("dot", "smile", None), p=FLAT, layers=None, blush=True, with_body=True) -> str:
    """Return the corgi as an SVG fragment on the 1024 grid."""
    layers = layers or {}
    e, m, b = expr
    out = [layers.get("back", "")]
    if with_body:
        out.append(layers["body_replace"] if "body_replace" in layers else body(p))
        out.append(layers.get("body", ""))
    out.append(layers.get("behind_head", ""))
    out.append(ears(p))
    out.append(head_shapes(p))
    if blush:
        out.append(cheeks(p))
    out.append(eyes(e, p))
    out.append(brows(b, p))
    out.append(nose(p))
    out.append(mouth(m, p))
    out.append(layers.get("head", ""))
    out.append(layers.get("front", ""))
    return "".join(out)


def corgi_line(expr=("dot", "smile", None), stroke="#16181D", width=16, with_body=True, glow=None, fill="#FFFFFF",
               accent=None) -> str:
    """Outline corgi (black-and-white minimal, neon). Shapes are filled with the background colour in z-order so
    hidden outlines stay hidden. glow = list of (colour, extra width, opacity) under-strokes. accent colours the ears."""
    shapes = []
    if with_body:
        shapes += [(BODY, stroke), (BIB, stroke)]
    for s in (1, -1):
        shapes += [(EAR_OUT(s), accent or stroke), (EAR_IN(s), accent or stroke)]
    shapes.append(("M260,480 a252,214 0 1 0 504,0 a252,214 0 1 0 -504,0", stroke))
    shapes.append(("M352,592 a160,104 0 1 0 320,0 a160,104 0 1 0 -320,0", stroke))
    out = []
    for d, col in shapes:
        for gcol, extra, op in glow or []:
            out.append(
                f'<path d="{d}" fill="none" stroke="{gcol if col == stroke else col}" stroke-width="{width + extra}" '
                f'stroke-linecap="round" stroke-linejoin="round" opacity="{op}"/>'
            )
        out.append(
            f'<path d="{d}" fill="{fill}" stroke="{col}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"/>'
        )
    lp = {"ink": stroke, "mode": "line", "fur": "none", "cream": "none", "inner": "none", "deep": "none", "blush": "none"}
    e, m, b = expr
    out.append(eyes(e, lp))
    out.append(brows(b, lp))
    out.append(f'<path d="M474,538 Q512,520 550,538 Q548,566 512,574 Q476,566 474,538 Z" fill="{stroke}"/>')
    out.append(mouth(m, lp))
    return "".join(out)
