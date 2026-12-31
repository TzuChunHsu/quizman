# ADR 0050: A deleted account can be restored for 14 days, then everything goes

Status: accepted (Owner requests, 2026-12-31), OWN-1231-03 and OWN-1231-04. Migration 0073 is applied to the hosted database.

## Context

Deleting an account in the app scrubbed the game data at once and left the Supabase Auth user: the email address, the
linked providers and the sessions. The store rules and our privacy text promise a deletion, and a player who came back
with the same Google account or address met a refusal for good. The Owner decided that the sign-in data goes 14 days
after the deletion, that the player can take the deletion back until then by signing in with the same account, and that
an email says so and names the support address.

## Decision

1. **The account is off at once, the data goes after 14 days.** `POST /v1/me/delete` sets `profiles.deleted_at`, ends the
   running game and removes the player from the CMS. Nickname, settings and showcase stay in the row; every page leaves
   out a profile with `deleted_at`. `processDeletions` scrubs the account when the 14 days are over. A guest cannot sign
   in again, so a guest is scrubbed on the next tick, as before.
2. **Restoring is one request.** `POST /v1/me/restore` with `{"confirm":"RESTORE"}` clears `deleted_at` and removes the
   deletion job, at most five times a day. It is the only request of a deleted account that the API lets through. It locks
   the profile and then the job, as the scrub does, so an account is never both restored and scrubbed. A suspension stays.
3. **The app asks.** `/v1/me` refuses with `reason: ACCOUNT_DELETED`, the end of the 14 days and `restorable`. The app then
   asks 「恢復帳號？」 instead of signing out. When the time is over it signs out and names the day from which the same
   method starts a new, empty account.
4. **One mail per deletion**, sent by the API Worker through its own Cloudflare Email Sending binding (`EMAIL`), after the
   transaction. The address comes from the verified session token; it is neither stored nor logged. The mail names the
   last moment to restore, the sign-in method and the support address, which is also its Reply-To. A mail that cannot be
   sent never stops a deletion; the log gets the error code. The binding may only send from `noreply@mail.codegi.org`, and
   there is no key to keep.
5. **Sign-in data: one database function, no admin key.** Supabase Auth lives in the game database, so
   `cleanup.forget_deleted_logins(limit)` deletes the user there and the foreign keys take the identities, sessions,
   refresh tokens and one-time codes. The alternative, the Auth admin API, needs a `service_role` key that can read and
   change every player; the API still holds none.
6. **The function decides, not the caller.** It takes no user id. It finds accounts whose deletion job is complete and
   whose profile was deleted more than 14 days ago by the database clock, and skips players under an open hold.
   `ka_api` can only execute it and has no right on the `auth` schema.
7. **Its owner is the migration role**, not `ka_cleanup` like the other cleanup functions. On Supabase that role may
   delete from `auth.users` and may not grant it (checked on the hosted project, 2026-12-31). The security validation
   names this one exception.
8. **Hourly, in the existing scheduler** (`deletedLogins`). The deletion job of a scrubbed account stays for good, so
   sign-in data that a restored backup brings back is removed again by the next run.

## Consequences

- The profile tombstone and the ledgers keep the old user id, which then leads to no address or provider.
- Encrypted backups still hold the rows until they expire (DISASTER_RECOVERY.md).
- What only the scrub does now waits 14 days too: friendships, 每週補給 progress and the revocation at Apple (ADR 0035).
- A purchase or season reward that arrives while the account is off is not credited, as for every deleted account.
- Sessions of a deleted account are not revoked during the 14 days. The Game API refuses them.
- Cloudflare delivers to any address only on the Workers Paid plan. Without it, and for an account without an address, no
  mail goes out; the app says the same on the screen.
- Apple's private relay addresses only accept registered senders: `noreply@mail.codegi.org` has to be registered in the
  Apple Developer account.

## Verification

- `services/api/test/account-restore.db.test.ts`: everything back in the last minute, final after 14 days, guests, the race
  with the scrub, suspensions, the daily limit, the mail and its failure. `services/api/test/account-mail.test.ts`: text,
  sender, retry.
- `services/api/test/deleted-logins.db.test.ts`: the age, holds, pending jobs, restore, the rights of the API role, an owner
  with the rights of Supabase's migration role, a database without 0073 or without Supabase Auth, the refusal.
- Run on 2026-12-31 in the web preview against Supabase Auth v2.201.0 on the same local database as the game: delete, sign
  in, decline, sign in, restore; the time running out while the question is open; 14 days later no row left in the auth
  tables and a new user for the same address.
- **Not run:** a real delivery through Cloudflare, and a phone.
