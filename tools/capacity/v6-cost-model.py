"""QuizMan V6 scenario model. See v6-cost-notes.md for audit and rates."""

import argparse
import csv
import itertools
import sys

from model_q4 import (
    BACKUP_COPIES, CREATE, KB_PER_ANSWER, OTHER_KB, OTHER_REQ, OTHER_RT,
    RT_PER_ANSWER, RUN_KB, RUN_RT, TOPIC_SHARE,
)
from model import BACKUP_COMPRESSED, BACKUP_READ


def check():
    work = workload(100, 5)
    assert work["solo_runs_day"] == 350
    assert work["multiplayer_participations_day"] == 150
    assert work["standard_rooms_day"] == 30
    assert work["category_rooms_day"] == 5
    assert 2 * work["ranked_rooms_day"] + 8 * work["friend_rooms_day"] + 6 * work["category_rooms_day"] == 150
    assert work["db_selection_calls_day"] == 625
    assert len(list(scenarios())) == 540
    small = scenario(10_000, 100, 5, 1)
    large = scenario(1_000_000, 100, 5, 36)
    assert large["game_db_gb"] > small["game_db_gb"]
    assert large["indexed_fixture_linear_extra_gb"] == 0.49098752
    assert abs(small["floor_plus_two_pitr_addons_before_compute_usd"] - small["paid_scenario_floor_usd"] - 200) < 1e-9


Q = (10_000, 100_000, 500_000, 1_000_000, 5_000_000, 10_000_000)
DAU = (100, 1_000, 10_000, 50_000, 100_000, 1_000_000)
GAMES = (3, 5, 10)
MONTHS = (1, 6, 12, 24, 36)
DAYS = 30.4
GB = 1_000_000_000
M = 1_000_000


def overage(usage, included, rate, unit=1):
    return max(0, usage - included) / unit * rate


def workload(dau, games):
    solo = dau * games * 0.7
    multiplayer = dau * games * 0.3
    ranked = multiplayer * 0.8 / 3 / 2
    friend = multiplayer * 0.8 * 2 / 3 / 8
    standard = ranked + friend
    category = multiplayer * 0.2 / 6
    return {
        "solo_runs_day": solo,
        "multiplayer_participations_day": multiplayer,
        "standard_rooms_day": standard,
        "category_rooms_day": category,
        "ranked_rooms_day": ranked,
        "friend_rooms_day": friend,
        # One selection per Topic plan, two Classic levels per ten-answer run, one per standard room.
        # Category Survival uses its versioned bank, not the PostgreSQL trivia selection path.
        "db_selection_calls_day": solo * (TOPIC_SHARE + (1 - TOPIC_SHARE) * 2) + standard,
    }


def scenario(questions, dau, games, month):
    work = workload(dau, games)
    solo = work["solo_runs_day"]
    std = work["standard_rooms_day"]
    cs = work["category_rooms_day"]
    lifetime_days = month * DAYS
    mau = 5 * dau
    players_ever = mau * (1 + (month - 1) * 0.15)
    # Forward-looking V3 retention scenario, not the default runtime or known deployed policy.
    game_db = (
        16_201_395 + questions * 1_200 + players_ever * 4_000
        + solo * 10 * (600 * min(lifetime_days, 7) + 257 * min(lifetime_days, 30))
        + solo * 900 * min(lifetime_days, 14, 20 * mau / solo)
        + (std + cs) * 2_500 * min(lifetime_days, 7)
        + min(solo * 10 * TOPIC_SHARE, questions) * 300 * lifetime_days
    ) / GB
    # Directus holds draft/editable content in this upper-budget scenario, not just a projection of live players.
    cms_db = (13_899_443 + questions * 900) / GB
    create_rt = (1 - TOPIC_SHARE) * CREATE["CLASSIC"][0] + TOPIC_SHARE * CREATE["TOPIC"][0]
    create_kb = (1 - TOPIC_SHARE) * CREATE["CLASSIC"][1] + TOPIC_SHARE * CREATE["TOPIC"][1]
    pg_calls = (
        solo * (10 * RT_PER_ANSWER + RUN_RT + create_rt)
        + std * 90 + cs * 24 + dau * OTHER_REQ * OTHER_RT
    )
    db_egress = DAYS * (
        (solo * (10 * KB_PER_ANSWER + RUN_KB + create_kb) + std * 230 + cs * 12 + dau * OTHER_REQ * OTHER_KB) / M
        + (game_db + cms_db) * BACKUP_READ
    )
    requests = DAYS * (solo * 23 + work["multiplayer_participations_day"] * 3 + dau * OTHER_REQ)
    worker_cpu = requests * 2
    inbound_ws = DAYS * (std * 4 * 24 + cs * 6 * 30)
    do_requests = DAYS * (std * 24 + cs * 28) + inbound_ws / 20
    do_gbs = DAYS * (std * 30 + cs * 40) * 0.128
    do_writes = DAYS * (std * 24 + cs * 32)
    do_disk = (std + cs) * 64_000 * min(lifetime_days, 1) / GB
    r2_disk = (game_db + cms_db) * BACKUP_COMPRESSED * BACKUP_COPIES + 2 + questions * 0.1 * 65_536 / GB
    r2_a, r2_b = DAYS * 2, DAYS * (dau * 0.5 + cs)
    # One Pro organization and two Micro projects; credit is applied once. This is a bill floor, not sizing.
    supa = 25 + 10 + overage(game_db, 8, 0.125) + overage(cms_db, 8, 0.125)
    auth = overage(mau, 100_000, 0.00325)
    egress = overage(db_egress, 250, 0.09)
    worker_fee = 5 + overage(requests, 10 * M, 0.30, M) + overage(worker_cpu, 30 * M, 0.02, M)
    do_fee = (
        overage(do_requests, M, 0.15, M) + overage(do_gbs, 400_000, 12.50, M)
        + overage(do_writes, 50 * M, 1, M) + overage(do_disk, 5, 0.20)
    )
    r2_fee = (
        overage(r2_disk, 10, 0.0185) + overage(r2_a, M, 4.50, M) + overage(r2_b, 10 * M, 0.36, M)
    )
    # Separate scenario for host costs: 4h/day, 0.5 GiB, 0.25 vCPU, 1 GB disk. Shares no included usage assumptions.
    cms_host = DAYS * 4 * 3600 * (0.5 * 0.0000025 + 0.25 * 0.000020 + 0.00000007)
    floor = sum((supa, auth, egress, worker_fee, do_fee, r2_fee, cms_host))
    free_ok = (
        max(game_db, cms_db) <= 0.5 and db_egress <= 5 and mau <= 50_000
        and requests / DAYS <= 100_000 and pg_calls <= 100_000
        and do_requests / DAYS <= 100_000 and do_gbs / DAYS <= 13_000
    )
    return {
        "questions": questions, "dau": dau, "games_per_dau_day": games, "month": month,
        **work, "auth_mau": mau, "game_db_gb": game_db, "cms_db_gb": cms_db,
        "indexed_fixture_linear_extra_gb": questions * 490.98752 / GB,
        "db_egress_gb_month": db_egress, "hyperdrive_queries_day": pg_calls,
        "worker_requests_month": requests, "worker_cpu_ms_month": worker_cpu,
        "do_requests_month": do_requests, "do_gb_seconds_month": do_gbs,
        "do_write_rows_month": do_writes, "do_storage_gb": do_disk,
        "r2_storage_gb": r2_disk, "r2_class_a_month": r2_a, "r2_class_b_month": r2_b,
        "selected_free_limits_fit_not_capacity": free_ok, "supa_organization_compute_disk_usd": supa,
        "micro_direct_connections_per_project": 60, "supa_auth_usd": auth, "supa_egress_usd": egress,
        "worker_paid_usd": worker_fee, "do_overage_usd": do_fee, "r2_usd": r2_fee,
        "cms_metered_host_scenario_usd": cms_host, "paid_scenario_floor_usd": floor,
        "floor_plus_two_pitr_addons_before_compute_usd": floor + 200,
    }


def scenarios():
    for params in itertools.product(Q, DAU, GAMES, MONTHS):
        yield scenario(*params)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true")
    parser.add_argument("--sample", action="store_true")
    args = parser.parse_args()
    if args.test:
        check()
        print("QuizMan V6 cost invariants passed")
        return
    rows = [scenario(1_000_000, 1_000, 5, 6)] if args.sample else scenarios()
    rows = iter(rows)
    first = next(rows)
    writer = csv.DictWriter(sys.stdout, fieldnames=list(first), lineterminator="\n")
    writer.writeheader()
    for row in itertools.chain([first], rows):
        writer.writerow({k: round(v, 6) if isinstance(v, float) else v for k, v in row.items()})


if __name__ == "__main__":
    main()
