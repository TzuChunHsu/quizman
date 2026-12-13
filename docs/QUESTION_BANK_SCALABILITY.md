# Question bank scalability

## Current hot path

The Classic, Topic and multiplayer planners use release-specific candidate rows, then call the shared quota/family selection engine. On a cache miss, PostgreSQL packs the entire matching slice. The 60,000-row cache capacity applies to admission and eviction, so even a repeated start fetches the whole slice when it exceeds that size. The 5,000-entry variant cache loads prompt content and private answer material after selection. All current gameplay paths still use this planner.

## Local indexed experiment

Run on a **disposable local PostgreSQL cluster**. The existing test harness creates a throwaway database and modifies its test login roles, so run this separately from other local applications.

```sh
BENCH_DATABASE_URL=postgres://postgres@127.0.0.1:54329/postgres pnpm --filter @ka/api exec node --import tsx bench/question-bank.ts
python3 tools/capacity/sampling_bias.py
```

The default run seeds 5,000, 10,000, 50,000, 100,000, 500,000 and 1,000,000 questions incrementally. The fixture has seven categories, three difficulty tiers, an even MC/text split at one variant per question, and excluded groups for revoked eligibility by rank and expiry. Each planned game picks exactly ten with enforced ranked category and difficulty quotas. Later selections exclude previously picked families. The script supports a two-variant scenario via `BENCH_VARIANTS_PER_QUESTION=2` and smaller runs via `BENCH_BANK_SIZES`. The measurements below are the one-variant scenario. Topic membership, image questions, aliases, overlapping fact families, complete selected variant reads and full game-start races are separate workloads.

The experiment creates an expression index ordered by release, filter dimensions and a deterministic 128-bit fact-family hash. Each stratum starts at an independent random point in hash space, seeks forward and wraps only if it has not filled its 32-row budget. Eligibility and revocations are checked in PostgreSQL before rows leave it. It returns at most 672 slim rows for these 21 strata. The index is created only in the local benchmark database. Production requires separate migration, compatible rollback and fairness evidence.

| Questions | Current cold KiB | Current repeat KiB | Indexed KiB | Indexed median ms | Added index MiB |
| --------: | ---------------: | -----------------: | ----------: | ----------------: | --------------: |
|     5,000 |            211.2 |                0.0 |        97.9 |              52.6 |             0.9 |
|    10,000 |            412.2 |                0.0 |        97.9 |              50.0 |             1.7 |
|    50,000 |          2,060.1 |                0.0 |        97.9 |              49.4 |             8.9 |
|   100,000 |          4,120.0 |                0.0 |        97.9 |              50.8 |            17.5 |
|   500,000 |         20,605.7 |           20,600.7 |        97.9 |              51.3 |            87.0 |
| 1,000,000 |         41,206.9 |           41,201.9 |        97.9 |              68.4 |           173.4 |

Actual PostgreSQL wire bytes measured locally on 17.12, across both modes. Latency is a small-sample local measurement with the wire proxy and shared local executor. A reconnect can contribute handshake bytes and a round trip to the reported legacy measurements. The indexed query took one round trip in these samples. Heap samples are whole-process snapshots after sequential workloads, including legacy buffers, and cannot be treated as peak isolate memory. At 1 million rows the database including the extra index occupied 1,001,243,151 bytes before adding realistic aliases or media metadata. See [raw results](benchmarks/dbopt-v4-selection-2026-12-13.jsonl).

## Fairness and next candidate

An indexed ring avoids ordering every eligible row randomly and transfers bounded data. A uniform anchor in key space gives a row more chances when the ring has a bigger gap before the window that includes it. The independent exact simulation in `sampling_bias.py` found that at 50,000 families and a 32-row window, the 5th and 95th percentile inclusion ratios were 0.732 and 1.305 of ideal uniform inclusion. Very narrow windows amplify the deviation. This is enough to withhold the experiment from ranked and general production planning.

Dense, snapshot-scoped family ordinals per stratum can support uniform draws without replacement and avoid gap bias, at the cost of maintaining a materialized index when content changes. Count-only random OFFSET uses fewer structures but can walk large ranges on every draw. A filter-wide random sort has poor large-bank scaling. The next acceptance test for indexed sampling requires a rare/small pool matrix, cross-stratum family placement, exact recent-exposure relaxation and fallback without falsely identifying a valid pool as exhausted. SQL filtering can cap returned rows while still scanning too many rows for sparse topics or depleted pools, so query plans and expanded CPU bounds need separate measurement.

Private R2 shards and PostgreSQL partitions remain conditional. The local study justifies continuing indexed PostgreSQL work but does not approve deploying the ring or adding a new service.

### Two variants per question

A follow-up local run at 100,000 questions with one variant in each answer mode yielded 98,288 eligible rows per mode, above the 60,000-row admission limit. The legacy repeated read transferred about 8.05 MiB. The same bounded ring still returned 672 rows and 97.9 KiB. The sampling index occupied 34.84 MiB and the database occupied 164.28 MiB, including existing schema overhead. [Raw two-variant results](benchmarks/dbopt-v4-selection-two-variants-2026-12-13.jsonl)

Both variants share a fact family, but the fixture has only one variant per answer mode and keeps the family in a single stratum. This supports the transfer finding, while the biased indexed experiment and same-mode cross-stratum acceptance gate stay as described above.

## Local dense ordinal experiment

Add `BENCH_ORDINALS=1` to the local command above. The benchmark builds a B-tree-addressable catalog on the disposable database. Each stratum has dense ordinal positions. Lazy Fisher–Yates draws from those positions uniformly without replacement. Every entry has probability `k / N` of inclusion for a fixed draw of `k` positions from `N` entries, independent of its UUID or neighboring keys. This corrects the marginal ring bias on the fixture, which has at most one variant per family in each answer mode.

The initial draw is eight positions per required stratum. Strata whose eligible sample has insufficient capacity expand to 16 and then 32 positions. These are cumulative limits, up to 672 positions in three queries for the 21-stratum fixture. The capacity check compares each stratum with its maximum contribution to the difficulty and category quotas, or verifies that its entire population has been inspected. The existing selection engine runs only on certified typical samples. A concentrated recent-exposure case reached the expansion ceiling with uncertain capacity at 10,000 questions. That result calls for complete-path fallback and is excluded from bounded success. The catalog population counts were read outside the timed queries. SQL checks ranked eligibility, verification age, validity, exclusions and fresh revocations.

| Questions | Typical response KiB¹ | Mean sample ms² | Catalog incl. index MiB | Build seconds² |
| --------: | --------------------: | --------------: | ----------------------: | -------------: |
|     5,000 |                  24.4 |            48.8 |                    0.98 |           0.06 |
|    10,000 |                  24.6 |            46.4 |                    1.91 |           0.17 |
|    50,000 |                  24.5 |            47.7 |                    9.40 |           0.46 |
|   100,000 |                  24.1 |            52.3 |                   18.73 |           0.69 |
|   500,000 |                  24.4 |            53.0 |                   93.46 |           4.14 |
| 1,000,000 |                  24.4 |            47.4 |                  186.89 |           9.42 |

¹ Maximum of one MC sample and one text sample at each size. All typical samples completed in one SQL round trip. A concentrated case sent up to about 88 KiB of SQL request data for exposure exclusions. ² Actual local PostgreSQL 17.12 observations on a shared executor with no simulated RTT. These times exclude catalog counting, game state, selected prompt loading and Worker overhead. [Raw PostgreSQL wire results](benchmarks/dbopt-v4-ordinal-selection-local.jsonl)

Deployment still depends on a family-aware ordinal design, topic membership selectivity and exact oldest-first exposure relaxation across all supported modes. Measure required catalog storage, WAL and build cost at each revision and test a complete fallback before adding a migration. The two indexed experiments run only on disposable PostgreSQL. Application selection remains on the existing path. Private shards and partitioning remain conditional on that evidence.
