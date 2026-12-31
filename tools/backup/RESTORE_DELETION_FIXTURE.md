# Restore deletion replay: offline fixture only

This prototype does not change the restore CLI or provide a production restore acceptance gate. It verifies an
Ed25519-signed journal against a separately trusted source, backup SHA-256, snapshot start, required cutoff,
and high-water mark. The signed window must be complete and in order. The signer must attest coverage using an
independent durable journal/checkpoint; a signature alone cannot prove that a producer omitted no intent.
Missing, unsigned, mismatched, excessively large, or chronologically invalid input fails closed.

The apply function accepts only an explicitly named synthetic PostgreSQL fixture on a loopback TCP address. It
locks profiles in UUID order and atomically restores an app tombstone, queues the existing deletion job, and
notifies the CMS projection outbox. The same verified journal can be replayed without extra writes. Absent or
chronologically incompatible fixture identities cause rollback of the entire replay, rather than silently
discarding intent. No financial or Auth tables are modified.

A player can restore an account for 14 days (ADR 0050). The replay sets the deletion with its original time, so that
time keeps running and the cleanup job scrubs the account when it is over. Restoring an account removes its deletion
job, so a journal exported afterwards does not list it: replay the newest journal, never one that is older than such a
restore.

The fixture does not delete Supabase Auth users, drain app cleanup, revoke existing sockets or verify live journal
coverage. Do not promote a restored target using this result. Before use outside synthetic testing, approve source
key custody and checkpoint ownership, authorize target-only Auth credentials, retain journal evidence for the
lifetime of selectable backups, and verify the full private-data cleanup, Auth revocation, CMS resync, and
reconnection behavior in an isolated non-production target. Never store email addresses or user JWTs in the journal.

The offline test needs Node only. The PostgreSQL test is opt-in: set `TEST_RESTORE_FIXTURE_URL` to a fresh,
disposable PostgreSQL database named `quizman_restore_fixture` on loopback. The test creates synthetic schemas.

## Producer and real-schema rehearsal

`deletion-journal.mjs` builds the journal from `ops.account_deletion_jobs` in one read-only REPEATABLE READ
transaction, using database-side intent times so the window compares with the backup's start time, and signs it
with an Ed25519 key held by the operator. `services/api/test/dr-deletion-replay.db.test.ts` runs the whole path on
the migrated QuizMan schema with the production backup and restore tools. Scheduled export, storage independent of
the databases, retention and key custody remain Owner decisions.
