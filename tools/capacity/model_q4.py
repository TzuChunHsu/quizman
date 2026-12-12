"""2026Q4 capacity and cost model (Owner spec 2026-12-12 §14) for the integrated branch.

THIS IS AN ESTIMATE, NOT A MEASUREMENT. Every input carries one of five labels, repeated in the generated tables:
  MEASURED     local measurement on this branch (docs/benchmarks/2026q4-solo-integrated-rtt2.json, PostgreSQL 16
               behind a 2 ms wire proxy; not Workers, not Hyperdrive, not Supabase)
  SIMULATED    computed here from MEASURED per-row sizes and per-request costs with the ASSUMED player behaviour
  OFFICIAL     price or limit read on the provider's own page (dates below)
  ASSUMED      a guess about players or the cloud that nobody has measured
  UNVERIFIED   could not be checked (for example how much of the shared Cloudflare account Songla already uses)
No row says that any number of players is supported. Compute sizes are ASSUMED and need a load test in a separate
cloud account: the shared Cloudflare account must not be load-tested (spec §13).

Database size reuses tools/capacity/model_v2.py (retention of 0031/0032: newest 20 runs and matches within 30 days,
answer detail 7 days) and adds 0033/0034/0035: rewarded-ad sessions 90 days, one supply row per player.
Backup is Owner plan A (spec §6): a daily full pg_dump from the owner's Windows computer, so Supabase egress includes
one dump read per day.

Usage: python3 tools/capacity/model_q4.py > /tmp/capacity_q4.md   (pure Python, no database, no network)
"""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import model as v1      # tools/capacity/model.py (imported by path below)
import model_v2 as v2   # tools/capacity/model_v2.py

DAUS = [100, 1_000, 10_000, 50_000, 100_000]
MONTHS = [1, 3, 6, 12, 24]
D = v1.DAY_PER_MONTH

# --- scenarios (ASSUMED) --------------------------------------------------------------------------------------------
# answers per DAU per day, MAU / DAU, rewarded ads per DAU per day, ranked or friend matches per DAU per day
SCENARIOS = {
    "低": {"q": 20, "ratio": 3, "ads": 1, "matches": 0.3},
    "中": {"q": 40, "ratio": 5, "ads": 3, "matches": 0.6},
    "高": {"q": 60, "ratio": 10, "ads": 6, "matches": 1.0},
}
ANSWERS_PER_RUN = 10        # ASSUMED (same as model_v2)
TOPIC_SHARE = v1.TOPIC_SHARE  # ASSUMED 30% of runs are topic runs
OTHER_REQ = 25              # ASSUMED other requests per DAU per day (login, profile, shop, mailbox, boards)
OTHER_RT, OTHER_KB = 3, 2.0  # ASSUMED round trips and KB from the database per other request
AD_REQ, AD_RT, AD_KB = 2, 4, 0.5  # ASSUMED per rewarded ad: start + claim requests
AD_ROW_BYTES = 300          # MEASURED order of magnitude (one ad_sessions row with index, local)
WORKER_CPU_MS = 2           # ASSUMED CPU per Workers request

# --- per request, MEASURED (2026q4-solo-integrated-rtt2.json) --------------------------------------------------------
RT_PER_ANSWER, KB_PER_ANSWER = 4.97, 1.98       # open next + submit, multiple choice
RUN_RT = 16.4 + 14.3                             # entry quote + finish
RUN_KB = 3.13 + 4.07
CREATE = {"CLASSIC": (22.7, 93.91), "TOPIC": (21.8, 15.56)}

# --- OFFICIAL limits and prices --------------------------------------------------------------------------------------
# Supabase pricing page, read 2026-12-12: Free 500 MB database, 5 GB egress, paused after a week without activity;
# Pro 25 USD with 10 USD compute credit, 8 GB disk then 0.125 USD/GB, 250 GB egress then 0.09 USD/GB.
# Hyperdrive pricing page, read 2026-12-12: Free 100,000 queries a day; Workers Paid unlimited, no egress charge.
# Workers pricing page, read 2026-12-11: Free 100,000 requests a day; Paid 5 USD, 10 M requests and 30 M CPU ms a
# month, then 0.30 USD per M requests and 0.02 USD per M CPU ms. Durable Objects Free 100,000 requests a day.
# R2: 10 GB-month free per account, then 0.0185 USD per GB-month (BACKUP_COST.md, read 2026-12-10/11).
FREE_DB_GB, FREE_EGRESS_GB = 0.5, 5
FREE_HD_QUERIES, FREE_WORKER_REQ = 100_000, 100_000
BACKUP_COPIES = 28          # 14 daily + 8 weekly + 6 monthly (at most; overlaps make it fewer)


def per_dau_day(s):
    q, runs = s["q"], s["q"] / ANSWERS_PER_RUN
    create_rt = (1 - TOPIC_SHARE) * CREATE["CLASSIC"][0] + TOPIC_SHARE * CREATE["TOPIC"][0]
    create_kb = (1 - TOPIC_SHARE) * CREATE["CLASSIC"][1] + TOPIC_SHARE * CREATE["TOPIC"][1]
    queries = q * RT_PER_ANSWER + runs * (RUN_RT + create_rt) + OTHER_REQ * OTHER_RT + s["ads"] * AD_RT
    kb = q * KB_PER_ANSWER + runs * (RUN_KB + create_kb) + OTHER_REQ * OTHER_KB + s["ads"] * AD_KB
    requests = q * 2 + runs * 3 + OTHER_REQ + s["ads"] * AD_REQ
    return {"queries": queries, "kb": kb, "requests": requests}


def db_gb(dau, s, month):
    old = v2.MATCHES_PER_DAU
    v2.MATCHES_PER_DAU = s["matches"]
    try:
        base = v2.db_bytes_v2(dau, s["q"], s["ratio"], month)
    finally:
        v2.MATCHES_PER_DAU = old
    ads = dau * s["ads"] * AD_ROW_BYTES * min(month * D, 90) * v1.BLOAT
    supply = v2.players_ever(dau, s["ratio"], month) * 120  # ASSUMED one small row per player who ever played
    return (base + ads + supply) / 1e9


def egress_gb(dau, s, db):
    return dau * per_dau_day(s)["kb"] * D / 1e6 + v1.BACKUP_READ * db * D


def compute(dau):
    for limit, name, usd in v1.COMPUTE:
        if dau <= limit:
            return name, max(0, usd - 10)
    return "2XL", 400


def monthly(dau, s, month):
    u = per_dau_day(s)
    db = db_gb(dau, s, month)
    eg = egress_gb(dau, s, db)
    free_ok = (db <= FREE_DB_GB and eg <= FREE_EGRESS_GB and dau * u["queries"] <= FREE_HD_QUERIES
               and dau * u["requests"] <= FREE_WORKER_REQ)
    req = dau * u["requests"] * D
    workers = 0 if free_ok else 5 + max(0, req - 10e6) / 1e6 * 0.30 + max(0, req * WORKER_CPU_MS - 30e6) / 1e6 * 0.02
    if free_ok:
        supa, size = 0.0, "Free"
    else:
        size, comp = compute(dau)
        supa = 25 + comp + max(0, db - 8) * 0.125 + max(0, eg - 250) * 0.09
    r2 = max(0, db * v1.BACKUP_COMPRESSED * BACKUP_COPIES - 10) * 0.0185
    do = 0 if free_ok else v1.do_usd(dau) * s["matches"] / 0.6
    return {"db": db, "eg": eg, "free": free_ok, "size": size, "workers": workers, "supa": supa, "r2": r2,
            "do": do, "total": workers + supa + r2 + do}


def first_limit(s):
    """Smallest DAU at which each Free limit is passed (month 12 for sizes)."""
    u = per_dau_day(s)
    out = {"Hyperdrive 每天 10 萬查詢": FREE_HD_QUERIES / u["queries"],
           "Workers 每天 10 萬請求": FREE_WORKER_REQ / u["requests"]}
    for label, test in (("Supabase 500 MB（第 12 個月）", lambda d: db_gb(d, s, 12) > FREE_DB_GB),
                        ("Supabase 每月 5 GB 流出（含每日備份）",
                         lambda d: egress_gb(d, s, db_gb(d, s, 12)) > FREE_EGRESS_GB)):
        d = 1
        while not test(d) and d < 10**6:
            d += 1 if d < 100 else 10
        out[label] = d
    return out


def render():
    out = ["<!-- generated by tools/capacity/model_q4.py; SIMULATED from MEASURED per-request costs and ASSUMED"
           " players; prices OFFICIAL as dated in the script -->", ""]
    out += ["### A. 三個情境的假設（ASSUMED）與每位 DAU 每天的用量（SIMULATED）", "",
            "| 情境 | 每人每天題數 | MAU÷DAU | 每人每天看廣告 | 每人每天對戰 | Hyperdrive 查詢 | Workers 請求 | 資料庫流出 KB |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for n, s in SCENARIOS.items():
        u = per_dau_day(s)
        out.append(f"| {n} | {s['q']} | {s['ratio']} | {s['ads']} | {s['matches']} | {u['queries']:,.0f} | "
                   f"{u['requests']:,.0f} | {u['kb']:,.0f} |")
    out += ["", "### B. 免費方案的天花板（大約在多少 DAU 用完；SIMULATED，限制為 OFFICIAL）", "",
            "| 限制 | " + " | ".join(SCENARIOS) + " |", "| --- | --- | --- | --- |"]
    lim = {n: first_limit(s) for n, s in SCENARIOS.items()}
    for key in lim["中"]:
        out.append(f"| {key} | " + " | ".join(f"{lim[n][key]:,.0f}" for n in SCENARIOS) + " |")
    out += ["", "### C. 遊戲資料庫大小（GB，SIMULATED）", "",
            "| DAU | 情境 | " + " | ".join(f"第 {m} 月" for m in MONTHS) + " |",
            "| --- | --- | " + " | ".join("---" for _ in MONTHS) + " |"]
    for dau in DAUS:
        for n, s in SCENARIOS.items():
            out.append(f"| {dau:,} | {n} | " + " | ".join(f"{db_gb(dau, s, m):,.2f}" for m in MONTHS) + " |")
    out += ["", "### D. 每月費用（美元，SIMULATED；Free＝全部在免費額度內；規格為 ASSUMED）", "",
            "| DAU | 情境 | " + " | ".join(f"第 {m} 月" for m in MONTHS) + " | 第 12 月方案 | 第 12 月流出 GB |",
            "| --- | --- | " + " | ".join("---" for _ in MONTHS) + " | --- | --- |"]
    for dau in DAUS:
        for n, s in SCENARIOS.items():
            cells = [monthly(dau, s, m) for m in MONTHS]
            m12 = monthly(dau, s, 12)
            out.append(f"| {dau:,} | {n} | " + " | ".join(f"{c['total']:,.0f}" for c in cells)
                       + f" | {m12['size']} | {m12['eg']:,.0f} |")
    out += ["", "### E. 第 12 個月費用拆分（中情境，美元，SIMULATED）", "",
            "| DAU | Workers | Supabase | Durable Objects（上限） | R2 備份 | 合計 |", "| --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        c = monthly(dau, SCENARIOS["中"], 12)
        out.append(f"| {dau:,} | {c['workers']:,.0f} | {c['supa']:,.0f} | {c['do']:,.0f} | {c['r2']:,.2f} | "
                   f"{c['total']:,.0f} |")
    return "\n".join(out)


DOC = "docs/CAPACITY_AND_COST_MODEL.md"
START, END = "<!-- generated: capacity-q4 -->", "<!-- /generated: capacity-q4 -->"


def main(argv):
    """No argument: print the tables. --write: replace them in the doc. --check: fail if the doc is stale.
    Run from the repository root. After --write, run prettier on the doc (it re-pads the tables)."""
    if not argv:
        print(render())
        return 0
    import pathlib
    import re
    doc = pathlib.Path(DOC)
    text = doc.read_text(encoding="utf-8")
    head, rest = text.split(START, 1)
    current, tail = rest.split(END, 1)
    if argv[0] == "--write":
        doc.write_text(f"{head}{START}\n\n{render()}\n\n{END}{tail}", encoding="utf-8")
        return 0
    if argv[0] == "--check":
        def squash(t):
            return re.sub(r"[ \t-]+", "", t).strip()  # ignore prettier padding and blank edges
        if squash(current) != squash(render()):
            print(f"{DOC} is out of date: run python3 tools/capacity/model_q4.py --write, then prettier")
            return 1
        print("capacity-q4 tables match")
        return 0
    print("usage: model_q4.py [--write|--check]")
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
