# Deployment gates: migrations before code, smoke after deploy, rollback

Workers Builds deploys the API and Realtime on every push to `main` (`tools/deploy/deploy.mjs main`). Three gates keep a
push from putting code in front of a database it does not fit, and from leaving a broken version serving players.

## 1. Migration gate (before any deploy or upload)

| Piece                                             | Where                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------- |
| Last migration applied in each hosted environment | `supabase/hosted-ledger.json`                                                |
| Migration a Worker needs                          | `quizman.requiresGameMigration` in the Worker's `package.json` (API: `0062`) |
| Rule                                              | `migrationProblem()` in `tools/deploy/guard.mjs`, called by `decide()`       |

`deploy.mjs` refuses both `wrangler deploy` and `wrangler versions upload` when the requirement is above the ledger, or
when the ledger has no entry for that environment. Dry runs (`pnpm deploy:check`) only bundle and stay allowed.

The requirement is proven, not assumed: `services/api/test/upgrade-paths.db.test.ts` builds a database at exactly the
declared migration and runs the current API on it (player reads, writes on tables that do not exist yet, a full
scheduler tick). A second test runs the V8 code on a V7 database (0052). New features read optional tables through
`services/api/src/services/schema-caps.ts`, so code stays deployable on the hosted floor until the migrations land.

To ship code that hard-requires a newer migration: apply the migration with the db-migrate workflow (below), merge the
ledger pull request it opens, then raise `requiresGameMigration` in the same pull request as the code. CI
(`tools/deploy/guard.test.mjs`) fails if `main` would not be deployable with the ledger on the branch.

## 2. Hosted migrations: `.github/workflows/db-migrate.yml`

Started only by a person (Actions → db-migrate → Run workflow). Every run:

1. **Plan** (`pnpm --filter @ka/db run hosted plan`): reads `public.schema_migrations`; refuses an applied file whose
   checksum changed, an applied name not in the repo, a missing file that sorts before an applied one, or an unknown
   target.
2. **Backup and restore test**: a consistent `pg_dump` (one exported snapshot), restored into a private scratch cluster
   on the runner; every table's row count and content checksum must match the source. This is the same code as the
   daily backup (`services/backup/container/backup.mjs`).
3. **Rehearsal**: the pending migrations run on the restored copy, then the security checks
   (`supabase/checks/security_validation.sql`). Login-role checks are skipped on the copy only (roles are cluster
   objects, not in a dump) and are checked on the hosted database after applying.
4. The dump leaves the runner only encrypted for the Owner's backup public key (artifact, 7 days).
5. **Apply** (mode `apply`, confirmation `APPLY <target>`): applies exactly the rehearsed list; refused if the hosted
   database changed since the rehearsal. Each migration runs in its own transaction and is recorded with its checksum.
   The security checks run on the hosted database afterwards.
6. Opens a pull request that raises `supabase/hosted-ledger.json`.

Local evidence (2026-12-17): a copy at 0040 with 200 players went through plan → rehearse (115 tables matched,
12 migrations rehearsed, encrypted backup decrypted and listed 115 data sections) → a refused apply with a stale
expected list → apply of 0041–0053 → plan reports nothing pending; all 200 players kept.
`services/api/test/hosted-plan.db.test.ts` keeps the refusal rules and an intermediate target under test.

### Hosted apply record (2026-12-17)

The `game-database` GitHub environment did not exist yet, so 0041–0055 were applied with the same rules through the
Supabase connector (Owner authorization in the V8 request, item 2):

| Step          | Result                                                                                                                                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment   | `quizman-staging` (the database the main API's JWT issuer and Workers use), PostgreSQL 17, free plan                                                                                                                                                                             |
| Ledger before | 39 rows, 0001–0040 without 0036; every checksum identical to the repo file                                                                                                                                                                                                       |
| Schema before | columns, constraints, indexes, policies, functions and triggers of the five game schemas identical to a local database built from repo 0001–0040                                                                                                                                 |
| Data before   | 61 rows in four tables (job cursors, job runs, analytics job state, the ledger); no players, no content release                                                                                                                                                                  |
| Backup        | all 61 rows exported to JSON; the 22 job rows restored into the local 0040 copy and read back identical (row-for-row `jsonb` equality); the 39 ledger rows are the repo checksums                                                                                                |
| Apply         | 0041–0044, 0046–0054, then 0055; each file and its `public.schema_migrations` row (repo sha256) in one transaction; all succeeded                                                                                                                                                |
| Schema after  | columns, constraint definitions, index definitions, policies, function bodies, triggers, `ka_*` grants and forced RLS identical to a local database at 0055 built from the repo (three older trigger bodies differ only in CRLF line endings from the original 2026-12-11 apply) |
| Security      | `security_validation.sql` 34/34 at 0054 and the new `functions.fixed_search_path` check passes at 0055; Supabase security advisor clean after 0055 except the intended policy-less private ledger                                                                                |
| Runtime       | the deployed API's scheduler picked up 0051 on its next tick (`activity` job OK, tracking from 2026-12-11); every other job unchanged                                                                                                                                            |

Recovery for this apply: the migrations only add tables, columns, indexes, constraints and function settings, and the
database holds no player data, so a defect is fixed forward with a new migration. The JSON export (kept with the project files, outside the repository) restores the 61
bookkeeping rows if ever needed.

### Hosted apply record (2026-12-18, 0056–0058)

Owner request in chat on 2026-12-18 to apply the pending cosmetic-asset and native-purchase migrations. Applied through
the Supabase connector with the same rules as above:

| Step         | Result                                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment  | `quizman-staging`, PostgreSQL 17, free plan; ledger at 0055 (53 rows); no players (`auth.users` 0), no content release                                                                                        |
| Review       | 0056–0058 only create tables, a view, indexes, triggers, policies and grants, add columns to `content.release_shop_items` (empty) and `economy.iap_transactions`, and replace a check constraint 0057 creates |
| Backup       | none taken: nothing in the affected tables, and every statement is additive; a defect is fixed forward with a new migration                                                                                   |
| Apply        | the 0056–0058 part of `supabase/bundle/apply_migrations.sql` (bundle `--check` up to date), in one transaction with `LOCK TABLE public.schema_migrations`; ledger rows carry the repo checksums               |
| Schema after | the eight new objects exist with forced RLS; `ka_api` grants match the migration files exactly (no `DELETE`, `UPDATE` only on `iap_transactions` and `iap_sandbox_testers`); `anon` has no access             |
| Security     | Supabase security advisor: only the intended policy-less `public.schema_migrations` notice                                                                                                                    |

Native purchases stay off (`APPLE_*` vars unset) and `flags.cosmeticAssets` stays off; the API detects the new objects
through `schema-caps.ts` and keeps the earlier behaviour until those switches are set.

### Hosted apply record (2026-12-18, 0059)

Owner request in chat on 2026-12-18 ("套用 0059"). Applied through the Supabase connector with the same rules as above:

| Step         | Result                                                                                                                                                                                                                                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment  | `quizman-staging`, PostgreSQL 17, free plan; ledger at 0058 (56 rows); no players (`auth.users` 0), `ops.runtime_flags` empty; none of the social tables present                                                                                                                                         |
| Review       | 0059 only creates eleven tables, indexes, triggers, policies and grants, and replaces the `ops.runtime_flags` flag check with a superset (adds `friends`, `referrals`)                                                                                                                                   |
| Dry run      | the same script against a local copy at 0058 built from the bundle: ledger 56 → 57 rows with the repo checksum; a second run is a no-op                                                                                                                                                                  |
| Backup       | none taken: no rows in any affected table, and every statement is additive; a defect is fixed forward with a new migration                                                                                                                                                                               |
| Apply        | the 0059 block of `supabase/bundle/apply_migrations.sql` (block body identical to the migration file, sha256 `87764a7f…368586`; bundle `--check` up to date), in one transaction with `LOCK TABLE public.schema_migrations`                                                                              |
| Schema after | ledger 57 rows ending at 0059 with the repo checksum; the eleven tables have forced RLS; 36 `ka_api` grants as in the file; no `anon`, `authenticated` or `PUBLIC` grants; fingerprints of columns, indexes, constraints, triggers, function bodies and policies identical to the local dry run (6 of 6) |
| Security     | Supabase security advisor: only the intended policy-less `public.schema_migrations` notice                                                                                                                                                                                                               |

`flags.friends` and `flags.referrals` stay off; until they are switched on the API keeps answering as before.

### Hosted apply record (2026-12-18, 0060)

Owner authorization in the operations-ready request of 2026-12-18 (additive migrations only: new tables, columns,
indexes and functions, applied by this procedure and recorded here). Applied through the Supabase connector before the
code that uses it was merged:

| Step         | Result                                                                                                                                                                                                                                                                                              |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment  | `quizman-staging`, PostgreSQL 17, free plan; ledger at 0059 (57 rows); no players (`auth.users` 0, `game.profiles` 0); `content.release_shop_items` and `content.release_announcements` empty                                                                                                       |
| Review       | 0060 creates six tables (forced RLS, `ka_api` only), two indexes and two triggers, adds columns with defaults to two empty content tables, and replaces two check constraints with supersets (the price rule also accepts unlock-only items; four more announcement action screens). No row changes |
| Pre-check    | fingerprints of columns, constraints, indexes, policies, grants and triggers of the five game schemas identical to a local database at 0059 built from the bundle (7 of 7)                                                                                                                          |
| Dry run      | the same script against that local copy: ledger 57 → 58 rows with the repo checksum; a second run is a no-op                                                                                                                                                                                        |
| Backup       | none taken: no rows in any affected table, and every statement is additive; a defect is fixed forward with a new migration                                                                                                                                                                          |
| Apply        | the 0060 block of `supabase/bundle/apply_migrations.sql` (sha256 of the file `160c0e45…04c248`; bundle `--check` up to date), in one transaction with `LOCK TABLE public.schema_migrations`                                                                                                         |
| Schema after | ledger 58 rows ending at 0060 with the repo checksum; every table of the five game schemas has forced RLS; fingerprints identical to the local dry run (7 of 7)                                                                                                                                     |
| Security     | Supabase security advisor: only the intended policy-less `public.schema_migrations` notice                                                                                                                                                                                                          |

`flags.missions` and `flags.achievementRewards` stay off until the Owner switches them on in the CMS; until then the API
keeps the built-in achievements without rewards and answers missions with `FEATURE_UNAVAILABLE`.

### Hosted apply record: 0061 (2026-12-18)

Owner authorization on 2026-12-18 (the request to update the hosted database so the current-contracts change can
deploy). Applied through the Supabase connector before that code was merged:

| Step         | Result                                                                                                                                                                                                                                                               |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Environment  | `quizman-staging`, PostgreSQL 17, free plan; ledger at 0060 (58 rows); no players (`auth.users` 0, `game.profiles` 0); `ops.apple_signin_tokens` absent                                                                                                              |
| Review       | 0061 creates `ops.apple_signin_tokens` (forced RLS, `ka_api` only: SELECT, INSERT, UPDATE), one partial index and one trigger on the existing `ops.touch_updated_at()`. No row changes                                                                               |
| Pre-check    | fingerprints of columns, constraints, indexes, policies, grants, triggers and RLS of the five game schemas identical to a local database at 0060 built from the bundle (7 of 7); function bodies differ only by CRLF line endings in three functions created by 0001 |
| Dry run      | the same script against that local copy: ledger 58 → 59 rows with the repo checksum; a second run is a no-op                                                                                                                                                         |
| Backup       | none taken: the only object is a new empty table and every statement is additive; a defect is fixed forward with a new migration                                                                                                                                     |
| Apply        | the 0061 block of `supabase/bundle/apply_migrations.sql` (repo sha256 `147ff5ee…188c0972`; bundle `--check` up to date), in one transaction with `LOCK TABLE public.schema_migrations`                                                                               |
| Schema after | ledger 59 rows ending at 0061 with the repo checksum; fingerprints identical to the local dry run (7 of 7)                                                                                                                                                           |
| Security     | Supabase security advisor: only the intended policy-less `public.schema_migrations` notice                                                                                                                                                                           |

### Hosted apply record for 0069 (2026-12-23)

The Owner ran it in the Supabase SQL editor after PR #108 was merged, in one transaction that checked the ledger position
(66 rows through 0068) and wrote its own row. Read back: 67 rows, the repository checksum of 0069
(`ebbd4ac05f614b50e27195b3da7d5c49023a80137d9f461e7ced392c626a2d4c`), six `cleanup_*` policies on the two ledgers, both
append-only triggers, `cleanup.purge_ledgers` owned by `ka_cleanup` and executable only by it and `ka_api`. The two
function bodies equal the repository's apart from Windows line endings from the paste. No ledger row was deleted (4 and 4
before and after; none is old enough).

### Hosted apply record for 0068 (2026-12-23)

The Owner approved it together with the merge of PR #105. It ran in one transaction that checked the ledger position (65
rows through 0067) and wrote its own row. Read back: 66 rows and the repository checksum of 0068
(`176668ceb4dca6e6bc2e879942ffb2532a6c49dd9eaec3d57699fd401d33c2a5`).

### Hosted apply record for 0067 (2026-12-23)

The Owner approved it together with the merge of PR #102. It ran in one transaction that checked the ledger position (64
rows through 0066) and wrote its own row. Read back: 65 rows, the repository checksum of 0067, forced RLS on
`content.category_banks`, `SELECT` and `INSERT` for `ka_api` and no `anon` or `authenticated` grant. The table is new, so
no existing data changed. The API at 9c2d16f reported healthy afterwards.

### Hosted apply record for 0063-0066 (2026-12-22)

The Owner approved the four migrations. They ran after the API at 1fb579d reported healthy, in order, each in one
transaction together with its ledger row and a check of the previous ledger position. Before 0063, the home theme rows in
equipment, inventory, release items and manifests were counted: all zero, so it deleted no data.

Checked afterwards: 64 of 64 repository checksums match; `economy.home_theme_manifests` is gone; `game.season_rewards` has
forced RLS, one `ka_api` policy and no `anon` or `authenticated` access; `store_grants` has `gems` and `coins`; the four
changed constraints are validated. The security advisor shows no finding for the new objects.

### Hosted apply record for 0062 (2026-12-20)

The Owner authorized application, verification and merge. The main game database (quizman-staging) had 59 matching ledger rows through 0061, no auth users, profiles, award rows, counter rows or published achievement catalogs. The API integration suite passed 695 tests with 10 skipped before application.

The Supabase migration used the 0062 block from the generated bundle at aca72eb. It locked the repository ledger, rechecked the 59 checksums and empty award and counter tables, added the two award snapshot columns and expanded the allowed counter names. The migration checksum is `4a9565a383d23d94eb2cfbf77da2d0a591d74be36b0847edba2a5292288cdaa4`.

Readback verified all 60 repository checksums, the JSONB and text column types, the release foreign key, the award identity check and the new counter check. Both affected tables retain forced RLS. No existing awards were modified. Roll back application code if necessary and leave the additive columns and expanded counter constraint in place.

### Hosted apply record (2026-12-31, 0073)

Owner approval in chat on 2026-12-31. Rehearsed first on a local database at 0072 (`security_validation.sql` passed), then
applied through the Supabase connector: the file and its `public.schema_migrations` row in one transaction.

| Step          | Result                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| Ledger before | 70 rows, through 0072                                                                                                 |
| Apply         | 0073: one function, no row changed; two players and two Auth users before and after, no deletion job                  |
| Ledger after  | 71 rows; the checksums of 0069 to 0073 equal the repo files                                                           |
| Function      | body equal to a local database at 0073; owner `postgres`; `ka_api` may execute it, `anon` and `authenticated` may not |

### Hosted apply record (2027-01-01, 0074 and 0075)

Owner approval in chat on 2027-01-01, including the permanent removal of three empty tables. Rehearsed first on a local
database at 0073 (`security_validation.sql` passed), then applied through the Supabase connector. One transaction held both
files and their ledger rows, and would have stopped on another ledger position, a checksum other than the repo's or a row
in one of the three tables.

| Step          | Result                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ledger before | 71 rows, through 0073                                                                                                                               |
| 0074          | Four push tables with forced RLS, granted to `ka_api` only; `push_settings` has no row, so push stays off                                           |
| 0075          | `game.rating_history`, `ops.support_requests` and `ops.archive_batches` dropped with 0 rows each; three cleanup functions equal to a local database |
| Ledger after  | 73 rows; the checksums of 0074 and 0075 equal the repo files; the temporary rights of `ka_cleanup` are withdrawn                                    |

### Recovery

- A migration that fails stops inside its own transaction; nothing of it is kept, and the ledger is not raised, so no
  code that needs it can deploy. Fix forward with a new migration; never edit an applied file.
- A migration that applied but turned out wrong: restore from the encrypted pre-migration backup of that run
  (`tools/backup/restore.mjs`, docs/DISASTER_RECOVERY.md) or from Supabase's own backups. Restoring over live data is a
  destructive operation and stays the Owner's decision.

## 3. Post-deploy smoke and automatic rollback

After a real `wrangler deploy` (closed-test stage), `deploy.mjs` calls the paths in `quizman.smoke` on the Worker's
public URL (API: `/health`, `/v1/config`; Realtime: `/health`). `/health` must report the commit just deployed
(`BUILD_COMMIT`), so the old version still served by the edge cannot pass the smoke; `/v1/config` proves the database
and the active release answer. An environment with no published release yet answers `/v1/config` with 503
`TEMPORARY_UNAVAILABLE` "no active content release"; the API sends that only after the database returned no release
row, so the smoke accepts it with a note instead of rolling back code that works. Up to 12 attempts, 10 seconds apart; a 4xx stops at once.

On failure it runs `wrangler rollback --env main --yes` to the version that served before and fails the build. Code is
backward-compatible with the database by the migration gate, so rolling code back never needs a database change.
If the rollback itself fails, the build log says so; roll back in the dashboard (Workers & Pages → the Worker →
Deployments).

Once `RELEASE_STAGE` is `public`, a push only uploads a version (nothing serves), so there is nothing to smoke or roll
back; the Owner deploys a version in the dashboard (docs/PRODUCTION_PROMOTION.md).

## CI cost controls

These controls cut repeated work without removing any check. Every check still runs before a change reaches main.

| Control                                                        | Where               | What still runs                                                                                    |
| -------------------------------------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------- |
| An older run of the same pull request is cancelled             | `ci.yml`            | The newest push runs every job. Pushes to main are never cancelled, so each main commit is judged. |
| Native builds skip draft pull requests                         | `mobile-native.yml` | They run on every push once the pull request is ready, and again on `ready_for_review`.            |
| Native builds run only when the mobile app or workflow changes | `mobile-native.yml` | The mobile type check, Expo dependency check and unit tests in `ci.yml` run on every pull request. |
| Gradle and CocoaPods download caches                           | `mobile-native.yml` | Only downloads are cached. The app and pods are compiled from source on every run.                 |
| pnpm and npm download caches                                   | both                | `--frozen-lockfile` and `npm ci` still verify the lockfiles on every run.                          |

Caches are scoped to the branch that saved them, so they help repeated pushes to one pull request. A cache key is the
lockfile hash, so a dependency change always starts from a fresh download.
