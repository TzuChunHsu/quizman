"""Capacity and cost model for the data-retention scenarios (Owner spec 2026-12-12 §12).

THIS IS AN ESTIMATE, NOT A MEASUREMENT. Byte sizes per row come from local measurement (docs/PERFORMANCE_BENCHMARK.md
§3.3 and docs/CAPACITY_AND_COST_MODEL.md §1); everything about players (answers per day, share of topic play, matches)
and every cloud figure (Workers CPU, compute size per DAU) is an assumption listed below. No row of the output says
that any number of players is supported. Prices: official pages read 2026-12-10/11 (docs/CAPACITY_AND_COST_MODEL.md §2).

Scenarios:
  A original      exposures 90 days, everything else permanent
  B 0028          exposures 30 days, solo answers archived to R2 after 180 days, answer rate limits UNLOGGED 1 hour
  C 0029          B + solo question plan deleted 7 days after settlement
  D this PR       full minimization (DBL-03..DBL-09): solo detail 7 days, no R2 archive, quotes, counters,
                  stat_events, activity events, rooms, match plans, outbox, analytics detail 30 days

Usage: python3 tools/capacity/model.py > /tmp/capacity.md   (pure Python, no database)
"""

from __future__ import annotations

DAUS = [100, 1_000, 5_000, 10_000, 50_000, 100_000]
MONTHS = [1, 3, 6, 12, 24]
DAY_PER_MONTH = 30.4
SCEN = "ABCD"

# --- assumptions (players) --------------------------------------------------------------------------------------
Q_PER_DAU = 60            # answers per DAU per day (about 3 runs)
TOPIC_SHARE = 0.3         # share of answers in topic mode (analytics detail is written for topic runs only)
MATCHES_PER_DAU = 0.6     # 20% of DAU play 3 ranked matches a day
REQ_PER_DAU = 157         # Workers requests per DAU per day (2.2 per answer + 25 others, measured + assumed)
SQL_PER_DAU = 1_220       # SQL statements per DAU per day (20.3 per answer, measured)
WORKER_CPU_MS = 2         # per request, ASSUMED (not measured)
GAME_EGRESS_MB = 14       # database egress per DAU per month (measured 8 KB per answer + overhead)
BLOAT = 1.3               # dead tuples and free page space
INDEX_SHARE = 0.4         # share of the measured bytes that are indexes (assumed; the measurement includes both)
VARIANT_COMBOS_PER_DAY = 9_000  # cap on question_daily rows per day: active variants x answer mode/difficulty/audience
WAL_PER_ANSWER = {"A": 4_721, "B": 4_581, "C": 4_581, "D": 4_581}  # measured (PERFORMANCE_BENCHMARK §8.2)
WAL_PER_DELETED_ROW = 100  # heap delete record, assumed
BACKUP_READ = 0.6         # pg_dump reads ~60% of the database size (BACKUP_COST.md)
BACKUP_COMPRESSED = 0.3   # compressed backup is ~30% of the database
BACKUP_COPIES_RECENT = {"A": 14, "B": 14, "C": 14, "D": 20}  # daily 14 (+ weekly 8, 2 overlap, in D)
BACKUP_MONTHLY = 6

# --- prices (USD) -----------------------------------------------------------------------------------------------
SUPA_BASE, SUPA_DISK_INCL, SUPA_DISK = 25, 8, 0.125
SUPA_EGRESS_INCL, SUPA_EGRESS = 250, 0.09
R2_FREE, R2_GB = 10, 0.0185
# compute size by DAU (ASSUMED from the local CPU per answer; must be confirmed in a separate cloud account)
COMPUTE = [(1_000, "Micro", 10), (5_000, "Small", 15), (10_000, "Medium", 60), (50_000, "XL", 210),
           (10**9, "2XL", 410)]


def compute_for(dau):
    for limit, name, usd in COMPUTE:
        if dau <= limit:
            return name, max(0, usd - 10)  # Pro includes 10 USD of compute


# --- what each row costs and how long it stays ---------------------------------------------------------------------
# (name, unit, bytes per unit incl. index, {scenario: retention days or None = permanent}, permanent R2 bytes after)
P = None
COMPONENTS = [
    ("solo_question_plan", "answer", {"A": 480, "B": 480, "C": 385, "D": 385}, {"A": P, "B": P, "C": 8, "D": 8}),
    ("question_exposures", "answer", 257, {"A": 90, "B": 30, "C": 30, "D": 30}),
    ("solo_runs", "answer", {"A": 208, "B": 208, "C": 208, "D": 178}, {s: P for s in SCEN}),
    ("idempotency_keys", "answer", 202, {s: 1 for s in SCEN}),
    ("solo_answers", "answer", 163, {"A": P, "B": 180, "C": 180, "D": 8}),
    ("stat_events", "answer", 51, {"A": P, "B": P, "C": P, "D": 30}),
    ("rate_limits (logged)", "answer", {"A": 47, "B": 0, "C": 0, "D": 0}, {s: 1 for s in SCEN}),
    ("ledger, spends", "answer", 90, {s: P for s in SCEN}),
    ("quotes (used, kept)", "answer", 28, {s: P for s in SCEN}),
    ("quotes (expired unused)", "answer", 7, {"A": P, "B": P, "C": P, "D": 7}),
    ("outbox 'run' rows", "answer", {"A": 25, "B": 25, "C": 25, "D": 0}, {s: P for s in SCEN}),
    ("activity_lock_events", "answer", 24, {"A": P, "B": P, "C": P, "D": 90}),
    ("analytics.topic_answers", "answer", 280 * TOPIC_SHARE, {"A": P, "B": P, "C": P, "D": 30}),
    ("analytics.topic_runs", "answer", 30 * TOPIC_SHARE, {s: P for s in SCEN}),
    ("daily_counters", "dau", 270, {"A": P, "B": P, "C": P, "D": 8}),
    ("match_plans", "match", {"A": 6_000, "B": 6_000, "C": 6_000, "D": 1_500}, {"A": P, "B": P, "C": P, "D": 7}),
    ("rooms", "match", 400, {"A": P, "B": P, "C": P, "D": 30}),
    ("matches, players, ratings", "match", 800, {s: P for s in SCEN}),
    ("outbox match rows", "match", 300, {"A": P, "B": P, "C": P, "D": 14}),
]
R2_ARCHIVE_PER_ANSWER = {"A": 0, "B": 40, "C": 40, "D": 0}  # archived solo answers (B, C) after 180 days


def per_day_units(dau):
    return {"answer": dau * Q_PER_DAU, "dau": dau, "match": dau * MATCHES_PER_DAU}


def val(x, s):
    return x[s] if isinstance(x, dict) else x


def db_bytes(dau, days, s):
    units = per_day_units(dau)
    total = 0.0
    for _, unit, b, keep in COMPONENTS:
        k = keep[s]
        total += units[unit] * val(b, s) * (days if k is None else min(days, k))
    # per-question daily aggregate (D only): bounded by the number of active variant combinations per day
    if s == "D":
        total += min(units["answer"] * TOPIC_SHARE, VARIANT_COMBOS_PER_DAY) * 300 * days
    return total * BLOAT


def daily_flow(dau, days, s):
    """Bytes added and deleted per day, and WAL per day, at the given age (steady state for windowed tables)."""
    units = per_day_units(dau)
    added = deleted = rows_deleted = 0.0
    for _, unit, b, keep in COMPONENTS:
        n = units[unit]
        added += n * val(b, s)
        if keep[s] is not None and days > keep[s]:
            deleted += n * val(b, s)
            rows_deleted += n
    if s == "D":
        added += min(units["answer"] * TOPIC_SHARE, VARIANT_COMBOS_PER_DAY) * 300
    wal = units["answer"] * WAL_PER_ANSWER[s] + rows_deleted * WAL_PER_DELETED_ROW
    return added, deleted, wal


def r2_archive(dau, days, s):
    return dau * Q_PER_DAU * R2_ARCHIVE_PER_ANSWER[s] * max(0, days - 180)


def r2_backup(dau, days, s):
    recent = BACKUP_COPIES_RECENT[s] * db_bytes(dau, days, s)
    monthly = sum(db_bytes(dau, max(1, days - 30.4 * m), s) for m in range(1, BACKUP_MONTHLY + 1) if days > 30.4 * m)
    return BACKUP_COMPRESSED * (recent + monthly)


def workers_usd(dau):
    req = dau * REQ_PER_DAU * DAY_PER_MONTH
    return 5 + max(0, req - 10e6) / 1e6 * 0.30 + max(0, req * WORKER_CPU_MS - 30e6) / 1e6 * 0.02


def do_usd(dau):
    # previous model's upper bound (CAPACITY_AND_COST_MODEL §5), linear in DAU
    return 3.5 + 0.00345 * dau


def monthly_cost(dau, month, s):
    days = month * DAY_PER_MONTH
    db = db_bytes(dau, days, s) / 1e9
    name, comp = compute_for(dau)
    disk = max(0, db - SUPA_DISK_INCL) * SUPA_DISK
    egress_gb = dau * GAME_EGRESS_MB / 1e3 + BACKUP_READ * db * DAY_PER_MONTH
    egress = max(0, egress_gb - SUPA_EGRESS_INCL) * SUPA_EGRESS
    r2 = max(0, (r2_archive(dau, days, s) + r2_backup(dau, days, s)) / 1e9 - R2_FREE) * R2_GB
    return {"total": workers_usd(dau) + SUPA_BASE + comp + disk + egress + r2 + do_usd(dau), "compute": name,
            "disk": disk, "egress": egress, "egress_gb": egress_gb, "r2": r2}


def gb(x):
    x /= 1e9
    return f"{x:,.2f}" if x < 10 else f"{x:,.0f}"


def main():
    out = ["<!-- generated by tools/capacity/model.py; estimates, not measurements -->", ""]
    out += ["### A. 遊戲資料庫大小（GB，含索引與 1.3 倍膨脹）", "",
            "| DAU | 月 | A 原始 | B 0028 | C 0029 | D 本 PR | D 其中索引 | D 比 A 少 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        for m in MONTHS:
            d = m * DAY_PER_MONTH
            v = {s: db_bytes(dau, d, s) for s in SCEN}
            out.append(f"| {dau:,} | {m} | " + " | ".join(gb(v[s]) for s in SCEN)
                       + f" | {gb(v['D'] * INDEX_SHARE)} | {1 - v['D'] / v['A']:.0%} |")
    out += ["", "### B. 第 12 個月的每日寫入、刪除與 WAL（GB／天）", "",
            "| DAU | A 新增 | A 刪除 | A WAL | D 新增 | D 刪除 | D WAL | D 淨成長 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        a = daily_flow(dau, 365, "A")
        d = daily_flow(dau, 365, "D")
        out.append(f"| {dau:,} | {gb(a[0])} | {gb(a[1])} | {gb(a[2])} | {gb(d[0])} | {gb(d[1])} | {gb(d[2])} | "
                   f"{gb(d[0] - d[1])} |")
    out += ["", "### C. R2：作答封存與備份（GB）", "",
            "| DAU | 月 | B／C 作答封存 | A 備份 | C 備份 | D 備份 |", "| --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        for m in (12, 24):
            d = m * DAY_PER_MONTH
            out.append(f"| {dau:,} | {m} | {gb(r2_archive(dau, d, 'C'))} | {gb(r2_backup(dau, d, 'A'))} | "
                       f"{gb(r2_backup(dau, d, 'C'))} | {gb(r2_backup(dau, d, 'D'))} |")
    out += ["", "### D. 與保存期限無關的用量（每月）", "",
            "| DAU | Workers 請求 | Hyperdrive 查詢 | Workers 美元 | Durable Objects 美元（上限） | 運算規格（假設） |",
            "| --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        out.append(f"| {dau:,} | {dau * REQ_PER_DAU * DAY_PER_MONTH / 1e6:,.1f} 百萬 | "
                   f"{dau * SQL_PER_DAU * DAY_PER_MONTH / 1e6:,.1f} 百萬 | {workers_usd(dau):,.0f} | "
                   f"{do_usd(dau):,.0f} | {compute_for(dau)[0]} |")
    out += ["", "### E. 每月費用（美元；Supabase Pro、Workers Paid、關閉 Spend Cap 時）", "",
            "| DAU | 月 | A 原始 | B 0028 | C 0029 | D 本 PR | D 其中備份流出 | D 比 A 少 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        for m in (6, 12, 24):
            c = {s: monthly_cost(dau, m, s) for s in SCEN}
            out.append(f"| {dau:,} | {m} | " + " | ".join(f"{c[s]['total']:,.0f}" for s in SCEN)
                       + f" | {c['D']['egress']:,.0f} | {1 - c['D']['total'] / c['A']['total']:.0%} |")
    print("\n".join(out))


if __name__ == "__main__":
    main()
