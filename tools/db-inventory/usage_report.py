"""Evaluate a read-only provider metrics snapshot with no persistent data or network calls."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

DEFAULT_METRICS = (
    "game_database_bytes", "cms_database_bytes", "game_disk_bytes", "cms_disk_bytes",
    "supabase_org_egress_bytes", "hyperdrive_queries", "worker_requests", "worker_cpu_ms",
    "do_requests", "do_gb_seconds", "do_rows_written", "r2_storage_bytes", "r2_class_a", "r2_class_b",
    "cdn_cache_misses", "media_errors", "backup_age_hours", "cleanup_backlog_rows", "question_bank_growth_rows",
)


def evaluate(snapshot: dict[str, Any]) -> dict[str, dict[str, Any]]:
    report = {}
    for name in dict.fromkeys((*DEFAULT_METRICS, *snapshot)):
        point = snapshot.get(name)
        if point is None:
            report[name] = {"status": "unmeasured"}
            continue
        value, limit = point.get("usage"), point.get("limit")
        if (
            type(value) not in (int, float) or type(limit) not in (int, float)
            or not math.isfinite(value) or not math.isfinite(limit) or value < 0 or limit <= 0
        ):
            raise ValueError(f"{name}: set finite nonnegative usage and a positive limit")
        if not point.get("period"):
            raise ValueError(f"{name}: state the period or point-in-time scope shared by usage and limit")
        ratio = value / limit
        status = "high" if ratio >= .85 else "warning" if ratio >= .70 else "normal"
        if name == "backup_age_hours" and ratio >= 1:
            status = "stale"
        report[name] = {
            "status": status, "percent": round(ratio * 100, 2),
            "usage": value, "limit": limit, "period": point["period"],
        }
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    args = parser.parse_args()
    try:
        snapshot = json.loads(args.snapshot.read_text(encoding="utf-8"))
        print(json.dumps(evaluate(snapshot), indent=2))
    except (OSError, ValueError, TypeError, AttributeError, OverflowError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
