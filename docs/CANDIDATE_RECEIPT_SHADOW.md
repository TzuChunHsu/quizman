# Candidate receipt storage experiment (DB-05 / DB-06)

Status: prepared, synthetic PostgreSQL only. The script under `supabase/prepared` is deliberately not in the
migration bundle, scheduler, API routes, or production plans. It requires the dedicated test database and an
explicit transaction-scoped synthetic fixture marker before creating any objects. It never deletes a hot receipt, changes the
moderation state, updates a counter, or shortens the existing receipt lifetime.

## What was measured

Synthetic native PostgreSQL, 4,096 candidate keys at the larger scales, with identical replay-key, expiry,
match and group index topology on the two temporary tables. The comparison stores canonical match UUIDs and
binary group SHA-256 digests against their existing text forms. Receipt keys are not hashed or rewritten.

|  Receipts | Legacy bytes | Compact bytes |  Saved | Count differences | Missing receipt keys |
| --------: | -----------: | ------------: | -----: | ----------------: | -------------------: |
|    10,000 |    7,856,128 |     5,193,728 | 33.89% |                 0 |                    0 |
|   100,000 |   76,972,032 |    50,405,376 | 34.51% |                 0 |                    0 |
|   500,000 |  387,211,264 |   254,394,368 | 34.30% |                 0 |                    0 |
| 1,000,000 |  776,208,384 |   510,582,784 | 34.22% |                 0 |                    0 |

This measures synthetic relation and index bytes, not hosted spend, latency, WAL, or production savings. Both
copies coexist during shadow verification, so temporary storage _increases_. Existing indexes do not necessarily
match the experiment, and noncanonical historical values are still held in the hot table. This does not measure
account-evidence storage or modify exact per-account counts.

## What the prepared copy proves

The operator-only copy takes at most 500 rows before a fixed cutoff, using an exact `(expires_at, receipt_key)`
cursor. The timestamp is returned and accepted as text at PostgreSQL microsecond precision; turning it into a
JavaScript Date can change progress. A locked row stops the page rather than being skipped, and a conflicting
copy aborts the transaction. Orphan or noncanonical rows are counted as skipped and remain the source of record.
A resumed or replayed page does not duplicate shadow rows. The tests verify that old readers are unchanged
while hot rows remain present and lose replay/match/group evidence if a hot row is removed, even if a shadow
copy exists. This negative case runs only on a disposable database and rolls back. A separate fixture inserts a delayed
receipt behind the cursor: resuming misses that receipt, restarting the scan catches it, and the
synthetic union counts overlapping hot/cold receipts only once. No runtime dual-reader is enabled.

## Gates before any hosted use

1. Prove exact identities and moderation counts from the hosted inventory only when authorized. Resolve malformed
   or orphan rows rather than declaring a successful cutover after skipping them.
2. Review write and index costs. If approved for a large live table, plan the hot pagination index as an online
   operation separately from transactional schema creation. The prepared script is not that live procedure.
3. Stage a consistent hot-plus-cold read and replay contract with per-candidate serialization. Verify old Worker
   retirement, queued outbox retries, database/Worker restart, duplicate receipt, same match with a new receipt,
   recurring group, concurrent ingest, rollback, and moderator-visible evidence before enabling any raw removal.
4. Keep exact replay, match, and group proofs until the approved evidence horizon. A row's `expires_at` or a
   local copy is not proof that all compatible readers or outstanding deliveries are accounted for. Late arrivals
   behind a completed cursor require reconciliation before a cutover. No TTL or automatic deletion is authorized
   by this preparation.
