"""Write JSON and Markdown tables the way Prettier 3 (printWidth 120) does, so `pnpm format:check` stays green
without running Node here.

- JSON: objects always expanded; an array stays on one line when it fits, except an array of two or more
  objects/arrays, which breaks one element per line.
- Markdown tables: every column padded to its widest cell, East Asian wide characters counting as two columns.
"""

from __future__ import annotations

import json
import re
import unicodedata

WIDTH = 120


def _scalar(v):
    return json.dumps(v, ensure_ascii=False)


def _one_line(v):
    if isinstance(v, dict):
        return None if v else "{}"
    if isinstance(v, list):
        parts = [_one_line(x) for x in v]
        return None if any(p is None for p in parts) else "[" + ", ".join(parts) + "]"
    return _scalar(v)


def _dump(v, indent, prefix_len):
    pad = " " * indent
    if isinstance(v, dict):
        if not v:
            return "{}"
        items = []
        for k, x in v.items():
            key = _scalar(k) + ": "
            items.append(pad + "  " + key + _dump(x, indent + 2, indent + 2 + len(key)))
        return "{\n" + ",\n".join(items) + "\n" + pad + "}"
    if isinstance(v, list):
        if not v:
            return "[]"
        must_break = len(v) > 1 and all(isinstance(x, (dict, list)) and len(x) > 1 for x in v)
        line = _one_line(v)
        if not must_break and line is not None and prefix_len + len(line) + 1 <= WIDTH:
            return line
        return "[\n" + ",\n".join(pad + "  " + _dump(x, indent + 2, indent + 2) for x in v) + "\n" + pad + "]"
    return _scalar(v)


def dump_json(obj) -> str:
    return _dump(obj, 0, 0) + "\n"


def width(s: str) -> int:
    return sum(2 if unicodedata.east_asian_width(c) in ("W", "F") else 1 for c in s)


def _cells(line):
    inner = line.strip()[1:-1]
    parts, cur, code = [], "", False
    for ch in inner:
        if ch == "`":
            code = not code
        if ch == "|" and not code:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    parts.append(cur.strip())
    return parts


def align_tables(md: str) -> str:
    lines = md.split("\n")
    out, i = [], 0
    while i < len(lines):
        if lines[i].startswith("|") and i + 1 < len(lines) and re.fullmatch(r"\|(\s*:?-+:?\s*\|)+", lines[i + 1].strip()):
            j = i
            while j < len(lines) and lines[j].startswith("|"):
                j += 1
            rows = [_cells(l) for l in lines[i:j]]
            n = len(rows[0])
            ws = [max(3, *(width(r[c]) for k, r in enumerate(rows) if k != 1 and c < len(r))) for c in range(n)]
            for k, r in enumerate(rows):
                if k == 1:
                    out.append("| " + " | ".join("-" * w for w in ws) + " |")
                else:
                    out.append("| " + " | ".join(r[c] + " " * (ws[c] - width(r[c])) for c in range(n)) + " |")
            i = j
        else:
            out.append(lines[i])
            i += 1
    return "\n".join(out)
