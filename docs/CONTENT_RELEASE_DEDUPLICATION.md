# Content release deduplication

## Publication update

The publish transaction already verifies the normalized manifest hash, checks each existing question version's content hash and restores compatibility for older versions without hashes. Active games remain tied to their release and selected variant versions. This increment groups existing-version lookups and release-variant writes in batches of 250 questions. A question may have up to two variants, so at most 500 rows per membership statement are sent. Topic membership inserts use batches of up to 1,000 IDs. New options, aliases and negatives are inserted in sets per variant. Existing conflict checks, old-schema read paths, publish serialization, retry identity, activation CAS and audit writes remain in place.

Run `pnpm --filter @ka/api exec node --import tsx bench/publish-batches.ts` in an isolated local PostgreSQL cluster. The two versions were measured using the same 5,010 questions, 10,020 variants, two topics and metadata-only announcement change. No network delay was injected; elapsed time includes validation and hashing.

| Operation                 | SQL round trips before |  After | Response MiB before |  After | Wall seconds before | After |
| ------------------------- | ---------------------: | -----: | ------------------: | -----: | ------------------: | ----: |
| First release             |                 85,188 | 45,162 |                6.37 |   3.99 |               23.81 | 14.13 |
| Announcement-only release |                 25,067 |     71 |                3.10 |   1.54 |                7.91 |  2.52 |
| Same manifest retry       |                      4 |      4 |              <0.001 | <0.001 |                0.39 |  0.18 |

Actual local PostgreSQL 17.12 samples. Timing is one observation per operation. Membership rows remain duplicated at this stage: both releases create a total of 20,040 variant and 20,040 topic-membership rows in both versions. [Raw PostgreSQL wire results](benchmarks/dbopt-v4-publication-2026-12-13.jsonl)

## Reusable complete banks

Migration 0039 registers immutable bank owners. A full manifest retains its distinct release ID, signature, config, metadata and active pointer. The bank hash uses a versioned, sorted projection of variant and question version IDs, fact families, category and difficulty, locale and region, prompt type, ranking flags, validity and review time, and actual published topic membership. Fixed-size digest chunks bound temporary hash input. The writer still checks each immutable question version, including its prompt and answers. A re-review or topic membership edit creates a new full bank. Emergency revocations remain separate and apply to every candidate read.

PostgreSQL enforces the link between a reused release and the owning verified release with foreign keys. The writer serializes publication, inserts a bank record with its complete snapshots, and moves the active pointer by compare-and-swap in the same transaction. A reader resolves one owner through existing release summary JSON, including on schema 0026. Candidate and topic-health queries read the owner, and pinned game runs, topic metadata and configuration keep their original release IDs. The retirement report identifies bank owners referenced by other releases.

Per-release snapshots are the compatibility fallback and preserve independent materialization. Reusing full banks avoids partial reconstruction and minimizes the rollout surface. Chunk-level reuse would reduce writes for small question edits and would require assembly, indexing and recovery semantics for each chunk. Delta publication would add checkpoint reconstruction and new restore dependencies.

### Local verification

Run `BENCH_REUSE_CONTENT_BANKS=0 pnpm --filter @ka/api exec node --import tsx bench/publish-batches.ts` and repeat with `BENCH_REUSE_CONTENT_BANKS=1` on disposable PostgreSQL. The counts and byte totals below are actual local observations from the same fixture on PostgreSQL 17.12, with 5,010 questions, 10,020 variants and two topics. The two runs shared an executor. Wall-clock samples do not establish a latency improvement.

| Metadata-only publication     | Full snapshot | Reusable bank |
| ----------------------------- | ------------: | ------------: |
| SQL round trips               |            71 |            40 |
| PostgreSQL bytes to client    |     1,610,599 |     1,007,916 |
| PostgreSQL bytes from client  |     5,827,186 |     1,529,169 |
| Both membership tables, rows  |        40,080 |        20,040 |
| Both membership tables, bytes |     9,306,112 |     4,694,016 |

Initial publication used 45,162 versus 45,165 trips. Same-manifest retries used four trips in both cases. Tests cover metadata changes, release pinning, both topic modes, rollback, revocation, new review dates and topic membership, immutable content conflicts, idempotent replay, and publication with the flag set on schema 0026. [Raw PostgreSQL wire results](benchmarks/dbopt-v4-bank-reuse-local.jsonl)

### Deployment and rollback

1. Deploy pointer-aware readers everywhere that reads game membership, apply migration 0039, and test publication, pinned reads and a full restore with a reused bank in an isolated environment.
2. Confirm rollback uses a pointer-aware build. Then enable `REUSE_CONTENT_BANKS=true` on the publisher when the deployment gates are satisfied. Missing migrations use the full snapshot path. The code default is disabled; the main environment turns it on (services/api/wrangler.toml, 2026-12-24).
3. Disable the flag to resume complete membership on new publishes. The active pointer can be rolled back with the existing CAS to a verified release. Keep pointer-aware readers for reused releases and pinned games. Rolling back to an older reader requires validated full membership for every referenced release it can serve.

The first opted-in release registers a complete bank. Earlier releases retain their existing snapshots. Whole-manifest validation and the single publish transaction still limit the maximum practical publication size. Large-bank streaming or staged publishing, partial uploads, hosted restore and activation remain open. There is no automatic content retirement in this migration.

## Batched first publication

New immutable versions use batched child-ID checks and inserts for question versions, prompts, variants, options, aliases and negative matches. The transaction validates the existing question hashes and still handles a legacy version with a missing hash individually. A new published child ID collision aborts publication, including rows inserted by earlier batches. PostgreSQL requests for those inserts and child checks carry up to 1,000 rows or IDs at a time. The release transaction and activation CAS remain atomic.

| Local operation | Questions | Before, SQL trips | Batched, SQL trips |
| --------------- | --------: | ----------------: | -----------------: |
| First publish   |     5,010 |            45,165 |                222 |
| Metadata update |     5,010 |                40 |                 40 |
| Previous retry  |     5,010 |                 4 |                  4 |
| First publish   |    20,004 |        Unmeasured |                792 |
| Metadata update |    20,004 |        Unmeasured |                100 |
| Previous retry  |    20,004 |        Unmeasured |                  4 |
| First publish   |    50,004 |        Unmeasured |              1,932 |
| Metadata update |    50,004 |        Unmeasured |                220 |
| Previous retry  |    50,004 |        Unmeasured |                  4 |

Actual local PostgreSQL 17.12 with two variants per question and reusable banks enabled. The 5,010-question initial publication sent 17,119,056 client bytes and received 2,059,017 server bytes, compared with 27,487,370 and 4,180,924 in the previous reusable-bank run. Request bounds apply to individual statements. A complete manifest still shares one Worker request and one transaction, so hosted Worker memory and publish limits require separate acceptance evidence. [Raw PostgreSQL wire results](benchmarks/dbopt-v4-bulk-publish-local.jsonl)
