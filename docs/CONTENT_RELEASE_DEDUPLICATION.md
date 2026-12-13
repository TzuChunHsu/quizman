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

## Stable bank identity

Use two identities in a subsequent schema change. Each release names its config, topic metadata, shop, announcements and activation state. Each bank version names the canonical immutable selection projection, including variant IDs, fact families, topic membership, ranking flags, serving locale/region, prompt type, validity and review data. A re-review or topic membership edit changes the bank identity even if question answer content is unchanged. Mutable emergency revocations remain outside that bank hash and apply to every plan.

Complete per-release snapshots are operationally simple and currently make rollback independent. Reusable complete banks retain that property with one lookup, and deduplicate metadata-only releases without changing variant version semantics. Content-addressed chunks can further lower write cost for small question edits but add chunk assembly and verification. Incremental delta chains require bounded checkpoint reconstruction and introduce additional restore dependencies. Choose reusable complete banks first if large-bank measurements support the data migration.

Roll out by adding bank records and populating existing releases in bounded jobs without deleting old rows. Validate both representations for a pinned historical release and the current release, then switch reads on a verified capability. Activation continues to switch one release pointer only after publication is complete. A rollback to the current code can use the legacy membership while it is retained. Destructive retirement remains a separate owner decision with a backup-aware dependency report. No R2 shards, new schema or bank-pointer activation accompany this increment.

Full bank publication still validates and hashes a whole manifest and uses one transaction. This batch change reduces SQL traffic without lifting the request body or transaction ceiling. Manifest streaming, resumable ingestion, recovery after partial uploads, reuse of topic memberships across releases and full-scale publish/rollback benchmarks remain open.
