# Account deletion boundary

A successful account-deletion request writes the tombstone (`profiles.deleted_at`), ends the current activity
reservation, queues cleanup and enqueues one CMS tombstone in the same Game DB transaction. The public profile fields
stay in the row for a restore; every read leaves out a profile with a tombstone.

Restore (ADR 0050): for 14 days `POST /v1/me/restore` takes the deletion back. Cleanup of a registered account waits for
the end of that time; a guest is cleaned up on the next tick. The restore and the cleanup lock the profile and then the
job, so only one of them happens. Everything below that "the deletion job" does therefore happens after the 14 days.

Competing deletes do not emit duplicate CMS events. A delayed request cannot restore a deleted player's
nickname, settings or achievement showcase. A support nickname reset rechecks the tombstone in its write;
guest account linking and economy initialization cannot seed a wallet after deletion.
The shared Ranked/room ticket validator also checks the live profile, so a restored stale reservation
cannot authorize a reconnect for a tombstoned account.

The PostgreSQL regression suite reproduces the boundary with synthetic accounts, including two transactions
that contend on the same profile. It covers a valid pre-deletion app JWT being denied by the Game API after
deletion. Economy history required for reconciliation and audit is not erased by these profile guards.

Push notifications (migration 0074, `erasePush`): the deletion job removes the player's phones and what was sent to them.

Friends and referrals (migration 0059, `eraseSocial`): the deletion job removes friendships, presence, social
settings, room invitations and referral progress, cancels open friend requests and voids open referral bindings.
The friend code stays so it is never handed to another player, and granted referral reward rows stay as economy
evidence.

Sign in with Apple (migration 0061, ADR 0035): when the player signed in with Apple natively, the API kept Apple's
refresh token sealed with a Worker secret. The scheduled `appleRevocations` step, right after the deletion step
and only for a completed job, revokes it at Apple, clears the sealed token and marks the row `REVOKED`. A failure is retried hourly up to five times
and then left `FAILED` for support; the deletion itself never waits for Apple. Players who signed in through the web
flow, or before migration 0061 and the secrets exist, have no stored token, so nothing is revoked for them.

Sign-in data (migration 0073, ADR 0050): 14 days after the deletion the scheduled `deletedLogins` step removes the
Supabase Auth user with its email address, providers and sessions, through `cleanup.forget_deleted_logins`. A player
under an open hold keeps it until the hold is released. Without the migration nothing is removed.

## Remaining acceptance gates

- During those 14 days the Game API tombstone is not Supabase Auth token/session revocation. No provider admin credential or live
  session was used. A production provider action needs an approved, project-scoped mechanism and a durable retry
  and acknowledgment path. Existing Realtime sockets need separate explicit disconnect testing.
- Restore rehearsal on the real schema (`services/api/test/dr-deletion-replay.db.test.ts`): the production backup
  job dumps the game database, a player deletes their account after the backup started, and the Owner restore
  tool rebuilds a disposable target. The restored copy alone brings the player's nickname and exposure data back.
  The read-only journal producer (`tools/backup/deletion-journal.mjs`) captures the deletion from the source, the
  signed journal is verified and replayed on the target, and the scheduled deletion job then scrubs it. Replays are
  idempotent; tampered, foreign-key and wrong-backup journals are refused; wallets and the other players are
  unchanged. This is still not a production promotion control: journal export cadence, independent storage and
  signing-key custody are Owner decisions, and Auth revocation is not part of it.
- The signed deletion replay test is an isolated restore fixture, not a production backup-promotion control.
  Restoring a production snapshot requires a trusted, independently retained deletion journal, the Auth/session
  checks above, and an isolated restore-and-replay rehearsal before switching traffic.

## Local candidate: room and queue delivery

The candidate migration captures the exact reservation under the deletion transaction's row lock. A friend-room
reference remains the delivery address even after the match gets its own ID. A ranked handoff emits two distinct
notices for the same lock: one to the queue and one to the ranked room. Neither includes a session token, nickname,
or gameplay data. A missing migration does not prevent account deletion; it also does not retroactively capture
deletions that occurred before migration.

The scheduled dispatcher claims a bounded batch without holding SQL locks over network requests. Once an exact
target acknowledges access revocation, the dispatcher removes that delivery row. Invalid replies, old Workers,
and ambiguous failures retain the row; after 12 attempts it remains available for operator reconciliation. Queue
and room paths use the existing HMAC trust boundary. Room access is fenced before trying to close the socket;
the notice itself never invokes leave, forfeit, billing, refunds, settlement, or rating changes. Exact-target ACK
means the server accepted the access fence and attempted closure, not that a connected device observed a close
frame. Existing direct app-profile denial and reconnect denial remain independent of delivery.

This does not cover older terminal rooms no longer described by the current reservation, external Auth token
revocation, deployment ordering, or production backup promotion. Ship no migration or Worker until mixed-version
staging, actual client-close evidence, conditional redelivery and backlog handling have been reviewed. A timed-out
or ambiguous target must not be treated as verified client revocation.

For a future authorized staging rollout, verify the receiver before updating the API producer, apply the additive
migration before enabling the producer, and separately inventory any deletion during the transition. Suitably old
receivers do not return valid acknowledgments, so the new producer must retain a notice rather than inferring that
a missing endpoint closed sockets. If an existing ranked handoff is rejected after its reservations were converted,
the newer matchmaker defers to its room-aware timeout and does not requeue the peer's already-converted reservation.
Only an unstarted/absent room follows the existing cancellation path; playing rooms retain their normal lifecycle.

For owner-approved reconciliation, aggregate without printing user IDs or tokens:

```sql
SELECT target_kind,
       count(*) FILTER (WHERE attempts < 12 AND retry_at <= now()) AS due,
       count(*) FILTER (WHERE attempts >= 12) AS exhausted,
       min(queued_at) FILTER (WHERE attempts >= 12) AS oldest_exhausted
FROM ops.account_deletion_realtime_outbox
GROUP BY target_kind;
```

An exhausted row is evidence of unresolved delivery, not proof that a client is still connected or a reason to
delete evidence. Investigate delivery/account scope and closure before marking it resolved. Old terminal games outside
the captured reservation and restore-promotion reconciliation retain their own acceptance gates.
