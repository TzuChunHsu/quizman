# ADR 0050: Sign-in data of deleted accounts goes after 14 days

Status: accepted (Owner request, 2026-12-31), OWN-1231-03. Needs migration 0073; until it is applied the sign-in data stays, as
before.

## Context

Deleting an account in the app scrubs the game data at once and leaves the Supabase Auth user: the email address, the
linked providers and the sessions. The store rules and our privacy text promise a deletion, and a player who came back
with the same Google account or address met a refusal for good. The Owner decided that the sign-in data goes 14 days
after the deletion.

## Decision

1. **One database function, no admin key.** Supabase Auth lives in the game database, so
   `cleanup.forget_deleted_logins(limit)` deletes the user there and the foreign keys take the identities, sessions,
   refresh tokens and one-time codes. The alternative, the Auth admin API, needs a `service_role` key that can read and
   change every player; the API still holds none.
2. **The function decides, not the caller.** It takes no user id. It finds accounts whose deletion job is complete and
   whose profile was deleted more than 14 days ago by the database clock, and skips players under an open hold.
   `ka_api` can only execute it and has no right on the `auth` schema.
3. **Its owner is the migration role**, not `ka_cleanup` like the other cleanup functions. On Supabase that role may
   delete from `auth.users` and may not grant it (checked on the hosted project, 2026-12-31). The security validation
   names this one exception.
4. **Hourly, in the existing scheduler** (`deletedLogins`). A deletion job stays for good, so sign-in data that a restored
   backup brings back is removed again by the next run.
5. **In between, the app says so.** `/v1/me` refuses with `reason: ACCOUNT_DELETED` and the time from which the method works
   again; the app signs out and shows the date on the welcome page. The delete dialog tells registered players about the
   14 days. Afterwards the same method starts a new, empty account.

## Consequences

- The profile tombstone and the ledgers keep the old user id, which then leads to no address or provider.
- Encrypted backups still hold the rows until they expire (DISASTER_RECOVERY.md).
- Apple tokens are revoked right after the deletion as before (ADR 0035), not after 14 days.
- Sessions of a deleted account are not revoked during the 14 days. The Game API refuses them.

## Verification

- `services/api/test/deleted-logins.db.test.ts`: the age, holds, pending jobs, restore, the rights of the API role, an owner
  with the rights of Supabase's migration role, a database without 0073 or without Supabase Auth, the refusal.
- Run once on 2026-12-31 against Supabase Auth v2.201.0 on the same local database as the game: delete in the app, sign in
  again (refused with the date), move the deletion 14 days back, no row left in the auth tables, sign in as a new user.
- **Not run:** the hosted project.
