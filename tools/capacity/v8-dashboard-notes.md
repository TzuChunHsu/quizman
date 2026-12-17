# V8 dashboard load test

Measured on 2026-12-17 on a scratch PostgreSQL 16.15 database migrated to 0054, never a hosted one.

## Fixture

`v8-dashboard-benchmark.sql` refuses to run unless the database name starts with `bench`. It loads:

| Data                                | Rows      |
| ----------------------------------- | --------- |
| Profiles over 120 days, 25 % guests | 100,000   |
| Activity days                       | 835,319   |
| Coin and gem ledger rows, 5 sources | 2,000,000 |

## Results

`v8-dashboard-benchmark.ts` runs as the runtime role `ka_api`, with row-level security forced, the same way the API
does.

| Measure                                                 | Result              |
| ------------------------------------------------------- | ------------------- |
| Economy fold runs needed for a 2,000,000-row backlog    | 40 (plus one empty) |
| Slowest fold run (up to 50,000 rows in one transaction) | 230 ms              |
| Fold run once caught up                                 | 4 ms                |
| 90-day economy series                                   | 2 ms                |
| All four dashboards' figures (three runs)               | 94 ms, 80 ms, 68 ms |

## What this means

- The fold runs every 5 minutes with the other analytics tasks and handles up to 50,000 ledger rows a run, which is
  600,000 rows an hour. That is far above the ledger volume in the V4 capacity model, so the fold keeps up and a
  backlog after an outage clears within a few runs.
- The dashboards read the folded table and the indexed profile and activity tables, so a dashboard refresh stays
  under 100 ms at 100,000 players. The CMS refreshes them twice an hour, so the database cost is negligible.
- The folded table holds one row per Taipei day, currency and source, about 20 rows a day. With 730 days of
  retention it stays under 15,000 rows.
