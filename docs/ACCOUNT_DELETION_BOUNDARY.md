# Account deletion boundary

A successful account-deletion request writes the tombstone, anonymizes the public profile fields, ends the
current activity reservation, queues cleanup and enqueues one CMS tombstone in the same Game DB transaction.
Competing deletes do not emit duplicate CMS events. A delayed request cannot restore a deleted player's
nickname, settings or achievement showcase. A support nickname reset rechecks the tombstone in its write;
guest account linking and economy initialization cannot seed a wallet after deletion.
The shared Ranked/room ticket validator also checks the live profile, so a restored stale reservation
cannot authorize a reconnect for a tombstoned account.

The PostgreSQL regression suite reproduces the boundary with synthetic accounts, including two transactions
that contend on the same profile. It covers a valid pre-deletion app JWT being denied by the Game API after
deletion. Economy history required for reconciliation and audit is not erased by these profile guards.

## Remaining acceptance gates

- The Game API tombstone is not Supabase Auth token/session revocation. No provider admin credential or live
  session was used. A production provider action needs an approved, project-scoped mechanism and a durable retry
  and acknowledgment path. Existing Realtime sockets need separate explicit disconnect testing.
- The signed deletion replay test is an isolated restore fixture, not a production backup-promotion control.
  Restoring a production snapshot requires a trusted, independently retained deletion journal, the Auth/session
  checks above, and an isolated restore-and-replay rehearsal before switching traffic.
