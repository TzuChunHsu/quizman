"""QuizMan DBOPT-20. Offline projections; all inputs except documented rates are assumptions or local proxies."""

from __future__ import annotations

import argparse
import csv
import sys
from dataclasses import dataclass
from pathlib import Path

import model_q4 as q4

GB = 10**9
MILLION = 10**6
DAYS = 30
DAUS = (100, 1_000, 10_000, 50_000, 100_000)
MONTHS = (1, 6, 12, 24)
OUTPUT = Path(__file__).resolve().parents[2] / "docs" / "benchmarks" / "dbopt-v4-cost-projections.csv"


@dataclass(frozen=True)
class Scenario:
    activity: str
    bank_at_launch: int
    questions_added_monthly: int
    variants_per_question: float
    image_fraction: float
    image_bytes: int
    variant_topics: float
    releases_monthly: int
    changed_content_monthly: float
    cold_start_fraction: float
    private_native_reuse: float
    public_edge_hit: float
    public_asset_views_per_dau: float
    multiplayer_share: float
    active_do_seconds_per_room: int
    room_size: int
    cms_logical_gb_at_launch: float
    cms_growth_gb_monthly: float


# Estimated current snapshot architecture (prior retention assumptions, full snapshots, private Worker media).
# Topics represent 30% of solo traffic in model_q4. Multiplayer is tracked separately for DO estimates.
SCENARIOS = {
    "low": Scenario("低", 5_000, 1_000, 1.0, .05, 100_000, 1, 1, .005, .05, 0, .95, 2, .10, 3, 4, .03, .004),
    "medium": Scenario("中", 10_000, 5_000, 1.5, .15, 160_000, 1.5, 4, .02, .20, 0, .85, 5, .20, 10, 4, .05, .015),
    "high": Scenario("高", 50_000, 40_000, 2.0, .35, 250_000, 3, 12, .05, .60, 0, .60, 10, .40, 45, 2, .10, .05),
}

# Plan allowances from the official Cloudflare and Supabase pages cited in CAPACITY_AND_COST_MODEL.md.
# R2 Standard forward rate (existing pay-as-you-go goes to this rate on 2027-03-15).
R2_FORWARD_STORAGE = .0185
FREE_QUOTAS = {
    "game DB": .5, "CMS DB": .5, "uncached org egress": 5, "org MAU": 50_000,
    "Hyperdrive queries/day": 100_000, "Worker requests/day": 100_000,
    "DO GB-seconds/day": 13_000, "DO requests/day": 100_000, "DO writes/day": 100_000,
    "R2 GB": 10, "R2 Class A/month": MILLION, "R2 Class B/month": 10 * MILLION,
}


def above(value: float, allowance: float) -> float:
    return max(0, value - allowance)


def model(dau: int, month: int, s: Scenario, shared_requests: float, shared_cpu_ms: float) -> dict:
    activity = q4.SCENARIOS[s.activity]
    per_player = q4.per_dau_day(activity)
    questions_per_player = activity["q"]
    starts_per_player = questions_per_player / q4.ANSWERS_PER_RUN
    bank = min(1_000_000, s.bank_at_launch + month * s.questions_added_monthly)
    variants = bank * s.variants_per_question
    releases = 1 + month * s.releases_monthly

    # Current snapshots repeat per release. These estimates include indexes but exclude physical volume overhead.
    # Model the average historical bank size as the midpoint of launch size and the current size.
    average_bank = (s.bank_at_launch + bank) / 2
    membership_gb = average_bank * s.variants_per_question * releases * (260 + 130 * s.variant_topics) / GB
    # Immutable prompts/variants, history of edits, options, aliases and media metadata.
    immutable_gb = (bank * 300 + variants * 850) * (1 + month * s.changed_content_monthly / 2) / GB
    game_db = q4.db_gb(dau, activity, month) + membership_gb + immutable_gb
    cms_db = s.cms_logical_gb_at_launch + s.cms_growth_gb_monthly * month + bank * 950 / GB
    # Approximate provisioned sizes. Replace these with actual volume readings for budget decisions.
    game_disk, cms_disk = max(8, game_db * 1.3), max(8, cms_db * 1.3)

    # Incremental candidate cost above the historical warm/small-bank benchmark is an egress sensitivity.
    # Assume an eligible cold slice is half the variants and account only for bytes above 90 KiB per start.
    extra_cold_bytes = above(86 * variants / 2, 90 * 1024)
    cold_egress = dau * starts_per_player * DAYS * s.cold_start_fraction * extra_cold_bytes / GB
    game_egress = dau * per_player["kb"] * DAYS * 1000 / GB + cold_egress
    backup_egress = DAYS * .65 * (game_db + cms_db)
    origin_egress = game_egress + backup_egress

    private_media = dau * questions_per_player * DAYS * s.image_fraction * (1 - s.private_native_reuse)
    public_views = dau * DAYS * s.public_asset_views_per_dau
    public_misses = public_views * (1 - s.public_edge_hit)
    private_egress = private_media * s.image_bytes / GB
    public_egress = public_views * 45_000 / GB
    media_storage = bank * s.image_fraction * s.image_bytes * (1 + month * s.changed_content_monthly / 2) / GB
    backup_storage = (game_db + cms_db) * .30 * q4.BACKUP_COPIES
    r2_storage = media_storage + backup_storage + 1.0
    changed_images = bank * s.changed_content_monthly * s.image_fraction
    r2_class_a = changed_images + 3 * DAYS
    r2_class_b = private_media + public_misses + changed_images + DAYS
    requests = dau * per_player["requests"] * DAYS + private_media + shared_requests
    cpu = (requests - shared_requests) * q4.WORKER_CPU_MS + shared_cpu_ms
    queries_daily = dau * per_player["queries"]

    matches = dau * starts_per_player * s.multiplayer_share * DAYS / s.room_size
    do_gbs = matches * s.active_do_seconds_per_room * .128
    # 3 HTTP/alarms + reconnect per player plus inbound WebSockets, 20 application messages per billed request.
    do_requests = matches * (3 + s.room_size + s.room_size * 15 / 20)
    do_reads, do_writes = matches * 80, matches * 40
    do_storage = matches / DAYS * 16_000 / GB
    mau = dau * activity["ratio"]

    free_usage = {
        "game DB": game_db, "CMS DB": cms_db, "uncached org egress": origin_egress, "org MAU": mau,
        "Hyperdrive queries/day": queries_daily, "Worker requests/day": requests / DAYS,
        "DO GB-seconds/day": do_gbs / DAYS, "DO requests/day": do_requests / DAYS, "DO writes/day": do_writes / DAYS,
        "R2 GB": r2_storage, "R2 Class A/month": r2_class_a, "R2 Class B/month": r2_class_b,
    }
    ratios = {name: value / FREE_QUOTAS[name] for name, value in free_usage.items()}
    highest = max(ratios, key=ratios.__getitem__)
    bottleneck = max((name for name in ratios if ratios[name] >= 1), key=ratios.__getitem__, default="none")
    quota_alert = "high" if ratios[highest] >= .85 else "warning" if ratios[highest] >= .70 else "normal"

    # Separate plan choices. A Supabase quota does not force a Workers subscription or vice versa.
    worker_limits = ("Hyperdrive queries/day", "Worker requests/day", "DO GB-seconds/day", "DO requests/day", "DO writes/day")
    supabase_limits = ("game DB", "CMS DB", "uncached org egress", "org MAU")
    workers_paid = shared_requests > 0 or any(ratios[k] > 1 for k in worker_limits)
    supabase_paid = any(ratios[k] > 1 for k in supabase_limits)
    worker_cost = (5 + above(requests, 10 * MILLION) * .30 / MILLION
                   + above(cpu, 30 * MILLION) * .02 / MILLION) if workers_paid else 0
    do_cost = (above(do_requests, MILLION) * .15 / MILLION + above(do_gbs, 400_000) * 12.50 / MILLION
               + above(do_reads, 25_000 * MILLION) * .001 / MILLION
               + above(do_writes, 50 * MILLION) / MILLION + above(do_storage, 5) * .20) if workers_paid else 0
    r2_cost = (above(r2_storage, 10) * R2_FORWARD_STORAGE + above(r2_class_a, MILLION) * 4.50 / MILLION
               + above(r2_class_b, 10 * MILLION) * .36 / MILLION)
    # $10 compute credit against game compute. Include a second Micro project for CMS, per org.
    supabase_cost = (35 + q4.compute(dau)[1] + (above(game_disk, 8) + above(cms_disk, 8)) * .125
                     + above(origin_egress, 250) * .09 + above(mau, 100_000) * .00325) if supabase_paid else 0

    return {key: round(value, 5) if isinstance(value, float) else value for key, value in {
        "bank_questions": bank, "releases": releases, "game_db_gb": game_db, "cms_db_gb": cms_db,
        "estimated_game_disk_gb_if_pro": game_disk, "estimated_cms_disk_gb_if_pro": cms_disk, "mau": mau,
        "game_db_egress_gb_month": game_egress, "cold_selection_egress_gb_month": cold_egress,
        "backup_db_egress_gb_month": backup_egress, "org_uncached_egress_gb_month": origin_egress,
        "hyperdrive_queries_day": queries_daily, "worker_requests_month": requests, "worker_cpu_ms_month": cpu,
        "do_requests_month": do_requests, "do_gb_seconds_month": do_gbs, "do_sql_rows_read_month": do_reads,
        "do_sql_rows_written_month": do_writes, "do_storage_gb": do_storage, "r2_gb_month": r2_storage,
        "r2_class_a_month": r2_class_a, "r2_class_b_month": r2_class_b,
        "private_media_delivery_gb_month": private_egress, "public_delivery_gb_month": public_egress,
        "highest_free_quota_ratio": ratios[highest], "highest_free_quota": highest,
        "free_quota_exceeded": bottleneck, "quota_alert": quota_alert,
        "worker_usd_month": worker_cost, "do_usd_month": do_cost, "r2_usd_month": r2_cost,
        "supabase_usd_month": supabase_cost, "modeled_total_usd_month": worker_cost + do_cost + r2_cost + supabase_cost,
    }.items()}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--write", action="store_true")
    modes.add_argument("--check", action="store_true")
    parser.add_argument("--shared-worker-requests", type=int, default=0, help="Observed non-QuizMan requests/month")
    parser.add_argument("--shared-worker-cpu-ms", type=int, default=0, help="Observed non-QuizMan CPU ms/month")
    args = parser.parse_args()
    if args.shared_worker_requests < 0 or args.shared_worker_cpu_ms < 0:
        parser.error("Shared usage must be nonnegative")
    if (args.write or args.check) and (args.shared_worker_requests or args.shared_worker_cpu_ms):
        parser.error("Checked-in projections use zero shared usage as a reference")
    rows = [
        {"scenario": label, "dau": dau, "month": month,
         **model(dau, month, spec, args.shared_worker_requests, args.shared_worker_cpu_ms)}
        for label, spec in SCENARIOS.items() for dau in DAUS for month in MONTHS
    ]
    from io import StringIO
    out = StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    result = out.getvalue()
    if args.write:
        OUTPUT.write_text(result, encoding="utf-8")
    elif args.check:
        if OUTPUT.read_text(encoding="utf-8") != result:
            print("V4 projection is out of date", file=sys.stderr)
            return 1
        print(f"V4 projections current ({len(rows)} scenarios and time points)")
    else:
        print(result, end="")
    return 0


if __name__ == "__main__":
    sys.exit(main())
