"""24-month capacity and cost model for P0 database minimization V2 (migration 0031, docs/DB_MINIMIZATION_COST_MODEL.md).

THIS IS AN ESTIMATE, NOT A MEASUREMENT. Every figure carries one of four labels in the generated tables:
  MEASURED      local measurement (docs/DB_MINIMIZATION_BENCHMARK.md, docs/PERFORMANCE_BENCHMARK.md)
  ESTIMATED     computed here from measured per-row sizes and the assumptions below
  ASSUMED       a guess about players or the cloud that nobody has measured
  NOT VERIFIED  a price that could not be confirmed on the official page for the region we use
No row says that any number of players is supported: compute sizes per DAU are ASSUMED and must be confirmed with a
load test in a separate cloud account (the shared Cloudflare account must not be load-tested).

V1 = PR #10 (migration 0030, scenario D of tools/capacity/model.py). V2 = this change: solo runs and matches kept as
each player's newest 20 within 30 days, rating_history replaced by columns, unused quotes 24 hours, exposures a fixed
count per player, no in-app support rows.

Usage: python3 tools/capacity/model_v2.py > /tmp/cost_v2.md   (pure Python, no database, no network)
"""

from __future__ import annotations

import model as v1  # tools/capacity/model.py (same directory)

DAUS = [100, 1_000, 5_000, 10_000, 50_000, 100_000]
Q_PER_PLAYER = [20, 40, 60]   # answers per active player per day (ASSUMED range from the Owner's spec)
MAU_RATIO = [3, 5, 10, 20]    # MAU / DAU (ASSUMED range from the Owner's spec)
MONTHS = [1, 3, 6, 12, 24]
D = v1.DAY_PER_MONTH
BASE_Q, BASE_RATIO = 40, 5    # the base case used in the cost tables

# --- per-row sizes, bytes including indexes (MEASURED locally unless marked) -------------------------------------
RUN_BYTES = 1_780            # one solo run row (178 B per answer x 10 answers, model.py; row 817 B heap, bench DB)
EXPOSURE_BYTES = 257         # one exposure row
MATCH_BYTES_PER_PLAYER = 400  # match row + player row (800 B per two-player match, model.py)
PLAYER_FIXED = 1_000         # profile, wallet, stats, ratings, bests per player who ever played (ASSUMED)
PERMANENT_PER_ANSWER = 127   # ledger + spends 90, used quotes 28, topic fact 30 x 0.3 (model.py; financial, kept)
EXPOSURE_KEEP = 300          # newest 200 overall + up to 100 extra topic rows (P0-08 bound; extra share ASSUMED)
HISTORY_KEEP, HISTORY_DAYS = 20, 30
ACTIVE_90_OVER_MAU = 1.5     # players active in 90 days per MAU (ASSUMED; exposures older than 90 days go)
MONTHLY_NEW_SHARE = 0.3      # new players per month as a share of MAU (ASSUMED; drives PLAYER_FIXED growth)
MATCHES_PER_DAU = v1.MATCHES_PER_DAU

# windowed rows per answer: (bytes, days kept) -- same windows as V1 except quotes (P0-11: 1 day instead of 7)
WINDOWED = [(385, 8), (202, 1), (163, 8), (51, 30), (24, 90), (280 * v1.TOPIC_SHARE, 30), (7, 1)]
WINDOWED_PER_DAU = [(270, 8)]
WINDOWED_PER_MATCH = [(1_500, 7), (400, 30), (300, 14)]

# --- prices --------------------------------------------------------------------------------------------------------
# Supabase (read 2026-12-11, supabase.com/docs/guides/platform/compute-and-disk; Pro 25 USD incl. 10 USD compute,
# BACKUP_COST.md, read 2026-12-10/11)
SUPA = {"Micro": 10, "Small": 15, "Medium": 60, "Large": 110, "XL": 210, "2XL": 410}  # XL, 2XL: model.py
SUPA_PITR_7D = 100           # point-in-time recovery add-on, 7 days (BACKUP_COST.md, read 2026-12-10/11)
# Cloud SQL Enterprise, General Purpose, on-demand, the Iowa table of cloud.google.com/sql/pricing (stored copy
# 2026-10-27). Tokyo prices were NOT VERIFIED (the page renders other regions in a selector).
CSQL_VCPU_H, CSQL_GIB_H = 0.0413, 0.007
CSQL_G1_SMALL_H = 0.035
CSQL_SSD_GB_M = 0.000232877 * 730
CSQL_BACKUP_GB_M = 0.000109589 * 730
CSQL_EGRESS = 0.19           # internet egress per GB (Workers and Hyperdrive are outside Google Cloud)
# Hetzner Regular Performance, Singapore, EUR excl. VAT (read 2026-12-11; the page showed "currently unavailable")
VPS_EUR = {"CPX12 (1 vCPU, 2 GB)": 15.99, "CPX22 (2 vCPU, 4 GB)": 26.99, "CPX32 (4 vCPU, 8 GB)": 49.49}


def mau(dau, ratio):
    return dau * ratio


def players_ever(dau, ratio, month):
    return mau(dau, ratio) * (1 + MONTHLY_NEW_SHARE * max(0, month - 1))


def db_bytes_v2(dau, q, ratio, month):
    days = month * D
    m = mau(dau, ratio)
    answers = dau * q
    share_days = min(HISTORY_DAYS, days) * dau / m  # days a MAU player plays within 30 days
    total = 0.0
    total += answers * PERMANENT_PER_ANSWER * days
    total += sum(answers * b * min(days, k) for b, k in WINDOWED)
    total += sum(dau * b * min(days, k) for b, k in WINDOWED_PER_DAU)
    total += sum(dau * MATCHES_PER_DAU * b * min(days, k) for b, k in WINDOWED_PER_MATCH)
    total += m * min(HISTORY_KEEP, share_days * q / 10) * RUN_BYTES
    total += m * min(HISTORY_KEEP, share_days * MATCHES_PER_DAU) * MATCH_BYTES_PER_PLAYER
    active90 = min(players_ever(dau, ratio, month), m * ACTIVE_90_OVER_MAU)
    total += active90 * min(EXPOSURE_KEEP, q * min(90, days) * dau / m) * EXPOSURE_BYTES
    total += players_ever(dau, ratio, month) * PLAYER_FIXED
    total += min(answers * v1.TOPIC_SHARE, v1.VARIANT_COMBOS_PER_DAY) * 300 * days
    return total * v1.BLOAT


def db_bytes_v1(dau, q, month):
    """V1 (0030) with the same answers per player: model.py scenario D, scaled from its 60 answers per DAU."""
    old = v1.Q_PER_DAU
    v1.Q_PER_DAU = q
    try:
        return v1.db_bytes(dau, month * D, "D")
    finally:
        v1.Q_PER_DAU = old


def egress_gb(dau, db_gb):
    return dau * v1.GAME_EGRESS_MB / 1e3 + v1.BACKUP_READ * db_gb * D


def supabase_usd(size, db_gb, eg):
    disk = max(0, db_gb - v1.SUPA_DISK_INCL) * v1.SUPA_DISK
    return 25 + max(0, SUPA[size] - 10) + disk + max(0, eg - v1.SUPA_EGRESS_INCL) * v1.SUPA_EGRESS


def cloudsql_usd(kind, db_gb, eg):
    hour = CSQL_G1_SMALL_H if kind == "db-g1-small" else 2 * CSQL_VCPU_H + 8 * CSQL_GIB_H
    disk = max(10, db_gb * 1.2)  # provisioned with 20% head room, 10 GB minimum (ASSUMED)
    backups = 7 * db_gb * v1.BACKUP_COMPRESSED  # 7 automated backups (ASSUMED retention and size)
    return hour * 730 + disk * CSQL_SSD_GB_M + backups * CSQL_BACKUP_GB_M + eg * CSQL_EGRESS


def assumed_size(dau):
    for limit, name, _ in v1.COMPUTE:
        if dau <= limit:
            return name
    return "2XL"


def gb(x):
    x /= 1e9
    return f"{x:,.3f}" if x < 1 else f"{x:,.2f}" if x < 10 else f"{x:,.0f}"


def main():
    out = ["<!-- generated by tools/capacity/model_v2.py; ESTIMATED from MEASURED row sizes and ASSUMED players -->", ""]
    out += [f"### A. 遊戲資料庫大小（GB，ESTIMATED；每人每天 {BASE_Q} 題、MAU = {BASE_RATIO} × DAU）", "",
            "| DAU | 月 | V1（0030） | V2（0031） | V2 比 V1 少 |", "| --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        for mo in MONTHS:
            a, b = db_bytes_v1(dau, BASE_Q, mo), db_bytes_v2(dau, BASE_Q, BASE_RATIO, mo)
            out.append(f"| {dau:,} | {mo} | {gb(a)} | {gb(b)} | {1 - b / a:.0%} |")
    out += ["", "### B. 第 24 個月 V2 資料庫大小的敏感度（GB，ESTIMATED）", "",
            "| DAU | 每人每天題數 | MAU÷DAU=3 | 5 | 10 | 20 |", "| --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        for q in Q_PER_PLAYER:
            out.append(f"| {dau:,} | {q} | " + " | ".join(gb(db_bytes_v2(dau, q, r, 24)) for r in MAU_RATIO) + " |")
    out += ["", f"### C. 每月資料庫費用（美元，ESTIMATED；每人每天 {BASE_Q} 題、MAU = {BASE_RATIO} × DAU；"
            "Workers 與 Durable Objects 另計，見 E）", "",
            "| DAU | 月 | DB GB | 流出 GB | Supabase Micro | Small | Medium | Cloud SQL g1-small | Cloud SQL 2 vCPU 8 GB "
            "| 假設需要的 Supabase 規格 | 該規格月費 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        for mo in MONTHS:
            db = db_bytes_v2(dau, BASE_Q, BASE_RATIO, mo) / 1e9
            eg = egress_gb(dau, db)
            out.append(f"| {dau:,} | {mo} | {db:,.2f} | {eg:,.0f} | "
                       + " | ".join(f"{supabase_usd(s, db, eg):,.0f}" for s in ("Micro", "Small", "Medium"))
                       + f" | {cloudsql_usd('db-g1-small', db, eg):,.0f} | {cloudsql_usd('custom', db, eg):,.0f}"
                       + f" | {assumed_size(dau)} (ASSUMED) | {supabase_usd(assumed_size(dau), db, eg):,.0f} |")
    out += ["", "### D. 備份方案 A–D 的每月額外費用（美元，ESTIMATED；Supabase Pro、假設規格；第 12 個月）", "",
            "A＝現行每日完整備份到 R2（自建容器）；B＝只用 Supabase Pro 內建每日備份（保留 7 天）；"
            "C＝B 加時間點還原（PITR，7 天）；D＝Supabase 內建每日 + 每週一次自建完整備份到 R2。", "",
            "| DAU | DB GB | A 流出 GB | A 美元 | B 美元 | C 美元 | D 流出 GB | D 美元 |",
            "| --- | --- | --- | --- | --- | --- | --- | --- |"]
    for dau in DAUS:
        db = db_bytes_v2(dau, BASE_Q, BASE_RATIO, 12) / 1e9
        game = dau * v1.GAME_EGRESS_MB / 1e3
        size = assumed_size(dau)
        base = supabase_usd(size, db, game)
        a_eg, d_eg = v1.BACKUP_READ * db * D, v1.BACKUP_READ * db * D / 7
        r2_a = max(0, db * v1.BACKUP_COMPRESSED * (20 + v1.BACKUP_MONTHLY) - v1.R2_FREE) * v1.R2_GB
        r2_d = max(0, db * v1.BACKUP_COMPRESSED * 8 - v1.R2_FREE) * v1.R2_GB
        a = supabase_usd(size, db, game + a_eg) - base + r2_a
        d = supabase_usd(size, db, game + d_eg) - base + r2_d
        out.append(f"| {dau:,} | {db:,.2f} | {a_eg:,.0f} | {a:,.0f} | 0 | {SUPA_PITR_7D} | {d_eg:,.0f} | {d:,.0f} |")
    out += ["", "### E. 與資料庫主機無關的用量（每月，美元，ESTIMATED，沿用 model.py）", "",
            "| DAU | Workers | Durable Objects（上限） |", "| --- | --- | --- |"]
    for dau in DAUS:
        out.append(f"| {dau:,} | {v1.workers_usd(dau):,.0f} | {v1.do_usd(dau):,.0f} |")
    out += ["", "### F. VPS 自行管理（歐元／月，未稅，Hetzner 新加坡，NOT VERIFIED 是否可購買）", "",
            "| 方案 | 月費 | 說明 |", "| --- | --- | --- |"]
    for name, eur in VPS_EUR.items():
        out.append(f"| {name} | € {eur} | 備份、修補、監控、故障切換都要自己做，人力不在價格內 |")
    print("\n".join(out))


if __name__ == "__main__":
    main()
