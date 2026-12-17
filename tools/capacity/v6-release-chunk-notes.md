# DB-02 release-membership experiment

Migration 0039 shares only completely identical banks. A changed bank normally materializes a new membership for its owner release. This experiment compares copying a full million-row synthetic membership with rebuilding touched immutable chunks of 1,000 members and recording a new 1,000-row manifest. Every scenario checks the resulting memberships for exact equivalence (item ID, variant, family and pool). The previous version remains untouched during each trial. Sizes are **changed membership rows**, not number of edited CMS fields.

The experiment uses stable integer IDs to assign chunks. A real content-addressed design needs stable keys or a content-independent partition, canonical hashes, deduplication, release pinning, transactional publication and GC reachability; reordering chunk boundaries by display order or hashing by variant ID would inflate update costs. The clustered control tests 10,000 nearby edits; the other cases spread edits deterministically across the bank (a fixed permutation, not a fitted production distribution). A chunk catalog only helps if real updates touch a minority of chunks often enough to pay for its new joins and maintenance. A sparse overlay can reduce amplification for scattered edits but should not introduce unbounded read chains; an overlay benchmark would need a compaction policy and exact version rollback tests. Measure before choosing a chunk size: coarse chunks reduce manifest and join costs but rewrite more data per scattered edit. Include insert/delete and multi-language variant edits before choosing a production design.

## Run safely

Use PostgreSQL 17 with a new throwaway database cluster, `cluster_name=quizman-v6-release-bench` and either Unix sockets or loopback-only listening. Run `psql -X -Atq -v ON_ERROR_STOP=1 -f tools/capacity/v6-release-chunk-benchmark.sql postgres`. The script validates its target and rolls back all changes. It records actual WAL and membership materialization wall time, not full deployment, backups, rollback performance, or optimizer performance of the game runtime. No production tables or data are read.

## Native PostgreSQL 17.12 results

| Edited items | Distribution | Chunks rewritten | Full / chunk rows added |    Full / chunk WAL bytes | Full / chunk build ms |
| ------------ | ------------ | ---------------: | ----------------------: | ------------------------: | --------------------: |
| 1            | Spread       |                1 |       1,000,000 / 2,000 |     374,876,872 / 476,328 |           15,361 / 95 |
| 10           | Spread       |               10 |      1,000,000 / 11,000 |   406,808,312 / 3,120,048 |          18,512 / 413 |
| 100          | Spread       |              100 |     1,000,000 / 101,000 |  412,168,736 / 29,489,728 |          25,301 / 958 |
| 1,000        | Spread       |              448 |     1,000,000 / 449,000 | 405,271,168 / 132,722,616 |        21,311 / 3,427 |
| 10,000       | Spread       |            1,000 |   1,000,000 / 1,001,000 | 348,193,976 / 301,003,616 |        22,642 / 7,659 |
| 10,000       | Clustered    |               10 |      1,000,000 / 11,000 |   481,781,768 / 3,653,064 |          22,389 / 206 |

All six cases were exactly equivalent. At 10,000 edits, dispersion rather than edit count determines whether immutable chunks avoid copying the bank: the scattered case wrote all 1,000 chunks, while the clustered case wrote only 10. Do not interpret the scattered-case build-time win as a prediction for production: the prototypes use different physical keys and do not include hashing or the complete production publisher. Keep whole-bank reuse as the proven default; if a measured high-volume publishing workload justifies chunking, calculate occupied chunks before choosing a path and retain rollback/pinning independently of storage.
