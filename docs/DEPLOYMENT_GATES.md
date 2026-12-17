# Deployment gates: migrations before code, smoke after deploy, rollback

Workers Builds deploys the API and Realtime on every push to `main` (`tools/deploy/deploy.mjs main`). Three gates keep a
push from putting code in front of a database it does not fit, and from leaving a broken version serving players.

## 1. Migration gate (before any deploy or upload)

| Piece                                             | Where                                                                        |
| ------------------------------------------------- | ---------------------------------------------------------------------------- |
| Last migration applied in each hosted environment | `supabase/hosted-ledger.json`                                                |
| Migration a Worker needs                          | `quizman.requiresGameMigration` in the Worker's `package.json` (API: `0040`) |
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
