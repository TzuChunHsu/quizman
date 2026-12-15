# Bounded question wire measurement

Scope: DBOPT-02 and V5 D01–D07. Classic, Topic, Room and Ranked can opt into the existing `pool.selectionAlgorithm=v2` setting. The default stays on the exact v1 planner. v2 samples by fact family within quota cells, excludes known recent families, and returns no more than 2,048 candidates to the Worker. If a sample cannot meet all quotas with unseen questions and no relaxation, v1 makes the exact selection or exhaustion decision. This prevents a thin sample from prematurely ending a game.

## Local PostgreSQL engine measurement

The disposable PGlite fixture used 21 evenly populated category × difficulty cells with distinct, single-variant families and a 10-question draw. Times are local WASM query wall times, not hosted latency or billable transfer.

| Eligible rows | Mode   | Candidates returned | Serialized JSON bytes | Query ms | Unseen picks |
| ------------: | ------ | ------------------: | --------------------: | -------: | -----------: |
|       100,000 | Room   |                 840 |               170,361 |    1,336 |        10/10 |
|       100,000 | Ranked |                 840 |               170,361 |      804 |        10/10 |
|     1,000,000 | Room   |                 840 |               170,361 |   17,434 |        10/10 |
|     1,000,000 | Ranked |                 840 |               170,361 |   15,939 |        10/10 |

## Indexed catalog (0042)

An operator can build an ordinal catalog off the request path with `SELECT content.rebuild_selection_ordinals('<verified-release-id>')`. It resolves reused releases to their immutable membership owner. The API role can read the tables but cannot perform the build. Unbuilt catalogs execute the scan-based v2 path, and unsafe or insufficient samples use the exact v1 fallback.

At 100,000 rows, the indexed fixture returned the same 840 candidate rows and 10 unseen picks, with query time 155 ms for Room and 105 ms for Ranked. The one-time build took 4,118 ms and the three additional tables including indexes occupied 35,495,936 bytes. At 1,000,000 rows, indexed Room took 393 ms (the same 840 candidate rows and 10 unseen picks); the rebuild took 70,153 ms. The catalog occupied 490,987,520 bytes after the earlier 100,000-row rebuild, including indexes and retained physical pages. The WASM runtime stopped before the indexed 1,000,000-row Ranked measurement. The scan-only path bounds wire size but not PostgreSQL scan or sort cost. The catalog trades database and backup space for bounded lookup work; it is deliberately not built automatically.

Before enabling v2, measure p95, CPU, wire bytes, disk/WAL/backup growth and exact fallback rate in staging with realistic skew, shared families and histories. Use [the scalability evidence](../QUESTION_BANK_SCALABILITY.md) rather than assuming these WASM timings or byte estimates apply to production.
