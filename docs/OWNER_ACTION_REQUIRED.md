# Owner Action Required

## V8: the fewest steps that need the Owner (2026-12-17)

Everything else in the V8 request is done in the repository (`docs/V7_TRACEABILITY.md`, V8 section). The code on
`main` runs on the hosted game database at 0040, so nothing below blocks the merge. These steps turn on what needs
migrations 0041–0054.

1. **Create the migration environment once.** GitHub → the repository → Settings → Environments → New environment
   `game-database`. Add the secret `MIGRATOR_DATABASE_URL` (Supabase → Connect → Session pooler, port 5432, with the
   database owner's password) and the variable `BACKUP_PUBLIC_KEY` (the one-line public key from the backup Worker's
   `/keygen`). Optionally add yourself as a required reviewer. Under Settings → Actions → General, allow GitHub Actions
   to create pull requests, so the workflow can open the ledger pull request.
2. **Rehearse.** Actions → db-migrate → Run workflow, mode `rehearse`, target empty. It backs up the database, checks
   the restore, applies 0041–0054 to the copy and runs the security checks. Nothing on the hosted database changes.
3. **Apply.** Run it again with mode `apply`, target `0054`, confirmation `APPLY 0054`. Each migration runs in its own
   transaction; nothing is deleted.
4. **Merge the ledger pull request** the workflow opens. Only then can code that needs 0041–0054 deploy.
5. **Decide the paid switches** when you are ready: the rename price and `flags.paidRename`, then `flags.customRedeem`
   (section 6 below). Both stay off until you publish a release that turns them on.

Physical-device and store acceptance (section 4) are still open, so the project is not Production Ready yet.

## Earlier releases (V5)

The project remains in development; the current commit and CI determine implementation and verification status. The items below require project owner credentials, cloud dashboards, or physical devices.

## 1. Verify the Release Revision

The V5 foundations are on GitHub `main`; draft PR #52 contains additional V5 and V6 work. Check all five jobs on the exact proposed revision, and verify that previous Worker versions will remain available for rollback. Do not treat a prior green SHA as current evidence. Passing CI is not evidence that the running Workers or hosted database are on that revision.

## 2. Verify the Hosted Migration and Recovery Gates

- Check the hosted migration ledger and compare it with the checked-in migration bundle. Do not assume staging and production are at the same revision.
- Verify paired backups and an isolated restore before applying the approved migrations in staging. Follow [Disaster Recovery](DISASTER_RECOVERY.md) and [Production Promotion](PRODUCTION_PROMOTION.md).
- From a verified Game floor of 0040, the ordered bundle applies 0041 (participant-only seven-day Category Survival history), 0042 (empty optional ordinal catalog), 0043 (unused exposure timestamp index removal with a lock timeout), 0044 (private realtime deletion outbox), then 0046 (only the API can clear equipment; no inventory or ledger deletion), 0047 (private announcement read receipts), 0048 (custom redemption tables; additive, unused while `flags.customRedeem` is off), 0049 (announcement categories, targeting and the emergency withdrawal list; additive, every default keeps V1 behaviour) and 0050 (reward mailbox cohort audience, campaign budgets and claim-history index; additive, unused until a draft sets them) and 0051 (active-player days and the daily DAU/WAU/MAU aggregate plus the `solo_runs_started` index; additive, filled by the scheduled job from the first tick after it is applied). Keep 0045 out: the prepared receipt copy is synthetic-only. Validate the Game API and workers against the upgraded target before authorizing any feature rollout.
- Verify the CMS project separately. Confirm canonical collections and fields, then confirm the CMS access ledger through 0008 (the start-up log line `ka-publish access rules: native` means the Grant licence holds the 45 permission rules; `hook` means the hook enforces them) and add the `COHORT` choice to `ka_mail_campaigns.audience` once before turning on publication or sync. Game migrations do not fix CMS schema drift.

- Account deletion after a restore: the rehearsal `dr-deletion-replay.db.test.ts` proves that a backup restored on its own brings back an account deleted after the backup started, and that a signed deletion journal plus the scheduled deletion job remove it again. Before relying on this for a real restore, decide who holds the Ed25519 journal signing key, where signed journals are stored independently of both databases, how often they are exported (`tools/backup/deletion-journal.mjs`, read-only) and how long they are kept (at least as long as any selectable backup). Supabase Auth user deletion and session revocation need an approved, project-scoped credential and are not automated.

## 3. Private R2 Category Bank & Worker Secrets

- Follow [Private Category Banks](PRIVATE_CATEGORY_BANKS.md) to export reviewed banks and configure the dedicated private API binding and manifest digest in staging. Do not point that binding at the public/signed media bucket.
- Verify the existing Worker bindings and the category listing, pinning and old-version candidate replay in staging before enabling the associated flags.
- To publish approved community answers: download the hand-off in Directus, run `merge-candidates`, read its report, export with the prior manifest, upload only the new objects, then switch the digest. The code never uploads or switches anything by itself.
- The Category Survival Moderation app module ships with the CMS Worker's extension files. After an authorized deploy, add it to Settings → Project Settings → Module Bar in the hosted Directus; only an active Owner can use it.

## 4. Physical Device & Store Verification

- Build and test the Expo 58 development client on physical iOS and Android devices (Traditional Chinese and applicable multilingual answer keyboards, IME composition in Category Survival V2, background/foreground reconnect, and the selected home theme on cold restart).
- Commission and approve final artwork for the 12 `DRAFT` themes before flipping any theme from `DRAFT` to `PUBLISHED`.

## 5. Staged Flag Rollout

Keep all ten V5 flags `false` during initial deployment. Only after separate authorization, exercise approved flags one domain at a time in staging while monitoring API latency, Durable Object alarm retries, and PostgreSQL storage. Do not activate deferred flags or receipt deletion. [Isolated acceptance](V5_IMPLEMENTATION_TRACKER.md#isolated-flag-acceptance) describes what each flag actually tests.

## 6. Custom Redemption Codes (keep off until authorized)

Redemption is implemented and off. Before any activation: authorize migration 0048 on the hosted database, set a new
`REDEMPTION_HMAC_KEYS` Workers secret (`openssl rand -hex 32` per key version; never reuse another secret), decide
whether a client-asserted platform is acceptable or a server-verifiable signal is required first, confirm the region,
and separately authorize a release with `flags.customRedeem: true`. On a CMS that already exists, add the four
`redeem_*` choices to `ops_admin_requests.action` once. Full list: [Redemption](REDEMPTION.md#activation-gate-owner-action-required).

## 7. Separate Merge from Production Deployment

GitHub CI has no production credentials or deploy job. Cloudflare Workers Builds is a separate trigger and its dashboard settings must be verified independently. With the four code-defined main environments at `closed-test`, Workers Builds can run `wrangler deploy --env main` on a push to its configured production branch. Merging the draft is not safe as an independent action while that auto-deployment is enabled. Before a merge-only authorization, the owner must verify an approved no-auto-deploy arrangement for every target. Do not change release stage merely to suppress a deployment: it affects runtime and store policy. After an independently authorized merge, verify the new main SHA and GitHub CI; deploy that exact revision only after the separate database, rollback and deployment approvals.
