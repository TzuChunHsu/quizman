# Analytics retention design

## Current data and cardinality

| Table                                  | Grain                                                                                                                | Retention risk                                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `analytics.topic_runs`                 | One fact per run with player, topic, release, mode, difficulty, Taipei day and flags                                 | Grows with plays. Holds and verified aggregation govern removal.                                                                                         |
| `analytics.topic_answers`              | One fact per run and question position                                                                               | Grows with answered questions. Feeds option counts, accuracy and timing; corrections need a traceable source.                                            |
| `analytics.topic_player_daily`         | Grouped player, day, topic, mode, difficulty, release, guest, synthetic and first-time attributes; prompt type array | Daily active player cardinality multiplied across dimensional combinations; reports use it for exact distinct players plus media and audience filtering. |
| `analytics.topic_player_tiers`         | User, topic, answer mode, difficulty                                                                                 | Durable attempt counter and first pass date used by later attempts.                                                                                      |
| `analytics.topic_players`              | User and topic                                                                                                       | Durable attempts and necessary exact relationship.                                                                                                       |
| `analytics.topic_daily`                | Day, topic, answer mode, difficulty, guest                                                                           | Legacy topic summary. Its per-day distincts cannot serve as a union across days.                                                                         |
| `analytics.question_daily`             | Day, topic, variant, mode, difficulty, release, guest, first attempt, synthetic                                      | A frequently republished or highly visited variant can create many daily dimensional cells.                                                              |
| `analytics.question_daily_corrections` | Correction identity, written against matching report dimensions                                                      | Rare by design. Preserve auditability and signed correction arithmetic.                                                                                  |

The read-only hosted sample is sparse and only establishes current allocation. Stage cardinality can be measured without collecting player identifiers using the aggregate report in `tools/db-inventory/analytics-cardinality.sql`. Daily tuple budgets need representative runs with realistic variation by release, content, mode and player. This report uses a timeout and no row payloads are exported.

## Proposed tiers

- Approved policy holds raw topic details 14 days after verified aggregation under V3. Legacy remains in force until the activation gates pass.
- Proposed detailed daily retention is 90 days. Keep exact current filtered reports within this window, including fraud exclusions and replay corrections.
- Proposed monthly summary retention is 24 months. Materialize additive counts, timing numerators and denominators, and option deltas by explicitly chosen dimensions. Month boundaries use Asia/Taipei. Rates are ratios of summed numerators and denominators.
- Durable lifetime state retains necessary exact player-to-topic relationships and attempt semantics. An exact monthly unique count may be materialized for a **single supported scope and complete calendar month**, with verified participant contributions. Monthly distinct counts cannot answer an arbitrary window, even if the request spans only full months. The same player can appear in more than one month.

Older reports should explicitly label monthly-only and unavailable metrics. Exact arbitrary historical date-range distincts require retaining player-time participation at a sufficient grain for every supported filter. An approximate cardinality sketch also needs explicit metrics labeling and a deletion/correction strategy. Owner decision required before shortening the detailed reporting window or changing any distinct-player definition. Preserve the current behavior until then.

## Migration, reconciliation and rollback

Use additive monthly tables and a stable per-month materialization cursor. Compute and compare source counts by complete month and dimension. Upserts replace a verified fold for a month rather than incrementing it each time. Corrections need unique source identities, original dimensions, and lineage sufficient to reproduce the new month and reconcile the lifetime figures. Add exclusions and corrections around freeze boundaries, including held evidence and late updates, to a dual-read test corpus.

A convenient projection at months 1, 6, 12 and 24 uses detailed row rates times `min(30 × months, 90)` and monthly row rates times `min(months, 24)`. Apply separate rates to player-day, topic-day and question-day cells measured on the same cohort. This produces window multipliers of 30/90/90/90 for daily rows and 1/6/12/24 for monthly rows. A meaningful byte forecast needs measured rows for each tier and a distinct count contract; the [V4 capacity model](CAPACITY_AND_COST_MODEL.md) retains legacy analytics growth assumptions until then.

Deploy readers in observe-only mode. Revert before cleanup by stopping the new readers and keeping all daily sources. After any future owner-approved deletion, historical exact reporting depends on verified backup restoration and replay. No analytics summary schema change or destructive plan is included here.

## Read-only monthly rehearsal

On an isolated database with migration 0032, run:

```sh
psql -X --csv -v sample_month=2026-11-01 -f tools/db-inventory/analytics-monthly.sql
```

The rehearsal uses retained daily records for a whole Taipei calendar month. It applies the report's existing user exclusions and synthetic-content filter to player daily records. It folds signed question corrections with the stored question snapshots. The report includes exact started and passed player counts across all topics in that one observed month, additive timing and answer totals, and prospective monthly cell counts. It reports when an older schema lacks the required tables. Day coverage is reported separately because a query over a complete calendar interval can still have incomplete source data.

An actual local PostgreSQL rehearsal used 91 fixture player-day rows over 30 days. Removing an excluded user and a synthetic user left 31 started-player days and two exact monthly players. A signed question correction reduced 60 fixture answers to 59. The row model projected 31, 93, 93 and 93 detailed player-day rows across 1, 6, 12 and 24 months at an identical future rate. The prospective monthly topic and question tables together projected 3, 18, 36 and 72 rows. This sparse simulation demonstrates the counting rules. Representative production forecasts still require workload and byte measurements. [Local rehearsal results](benchmarks/dbopt-v4-monthly-rehearsal-local.csv)

Before materialization, reconcile a representative cohort with raw evidence, original publication and fraud-exclusion states, option-count corrections and late edits. Then select the monthly scopes and the exact-history contract, and verify how older requests will be labeled. The rehearsal uses a read-only transaction.
