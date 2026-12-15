# QuizMan V5 Benchmark Report

All numbers below were measured on real local hardware and a live PostgreSQL 15.20 instance (`ka_bench`) on 2026-12-15.

## 1. Real PostgreSQL Table + Index Storage (`question_exposures` vs `player_long_term_exposures`)

Workload: **100 users × 1,000 seen questions = 100,000 exposures** across a 100,000-question pool (13 sparse segments per user, `VACUUM ANALYZE` executed before measuring `pg_relation_size`, `pg_indexes_size`, and `pg_total_relation_size`):

| Table                                                          |    Rows | Heap Bytes | Index Bytes | Total Bytes |            Bytes / User |                  Reduction |
| -------------------------------------------------------------- | ------: | ---------: | ----------: | ----------: | ----------------------: | -------------------------: |
| `game.question_exposures` (legacy row-per-exposure)            | 100,000 | 14,131,200 |   6,823,936 |  20,996,096 | 209,961.0 B (205.0 KiB) |                   Baseline |
| `game.player_long_term_exposures` (V5 segmented sparse bitmap) |   1,300 |    311,296 |     122,880 |     475,136 |    4,751.4 B (4.64 KiB) | **97.74% (44.2x smaller)** |

At 100,000 active players (1,000 seen questions each), this reduces PostgreSQL storage from ~20.0 GiB to ~453 MiB, keeping the database well within the existing Supabase plan without adding paid storage or new databases.

## 2. In-Memory Bitmap & Selection Engine V2 (`scripts/v5-benchmark.mjs`)

| Scenario                         | Segments | Raw Bitmap Bytes | Encode (ms) | Decode (ms) | Verified Bits |
| -------------------------------- | -------: | ---------------: | ----------: | ----------: | ------------- |
| New player (0 seen / 1M pool)    |        0 |                0 |       0.051 |       0.001 | true          |
| Casual (100 seen / 100K pool)    |       13 |              200 |       0.345 |       0.124 | true          |
| Regular (1,000 seen / 100K pool) |       13 |            2,000 |       1.686 |       0.062 | true          |
| Veteran (5,000 seen / 100K pool) |       13 |           10,000 |       3.430 |       0.162 | true          |
| Power (20,000 seen / 1M pool)    |      123 |           40,000 |      13.702 |       1.502 | true          |

- **8-player familiarity lookup (1,000 candidates)**: `4.763 ms` (`156` matched)
- **4-Layer Selection Engine V2 (10,000 candidates, 10 picks)**: `16.492 ms`, `0.0%` same-match exact repeat rate, `0.0%` same-match Fact Family repeat rate, `10/10` unseen picks.

## 3. Category Survival V2 Delta (`CS_DELTA`) vs Full Snapshot Payload

Measured with the enriched `publicCsDelta` payload (including `players`, `activeVote`, `topicVote`, and `coopTarget` for full mobile client state synchronization):

| Turn | Full `CS_STATE` Snapshot | `CS_DELTA` Event | Bandwidth Reduction |
| ---: | -----------------------: | ---------------: | ------------------: |
|   10 |                  1,611 B |            769 B |           **52.3%** |
|   50 |                  4,535 B |            773 B |           **83.0%** |
|  150 |                 11,888 B |            778 B |           **93.5%** |
|  300 |                 22,988 B |            778 B |           **96.6%** |
