# Owner Action Required

## Email sign-in (ADR 0051, 2026-12-31)

The code is ready and the button is hidden. Follow the activation steps in
[ADR 0051](adr/0051-email-code-sign-in.md): Cloudflare Email Sending for `mail.codegi.org`, SMTP, templates and limits in
Supabase, a test on a phone, then publish `auth.providers.email`.

## Restoring a deleted account and the mail about it (ADR 0050, 2026-12-31)

1. ~~**Migration 0073**~~ Done: applied to the hosted game database on 2026-12-31 (docs/DEPLOYMENT_GATES.md).
2. **Header picture:** put `account-mail.jpg` on the website under `public/assets/mail/` before the API is deployed.
3. **Cloudflare plan:** the mail reaches players only on the Workers Paid plan. The binding is in `services/api/wrangler.toml`.
4. **Apple Developer** → Sign in with Apple for Email Communication: register `noreply@mail.codegi.org`, or players who
   hide their address get neither this mail nor a code.
5. **Test:** delete a test account on a phone, read the mail, sign in again and restore. Then check that `ops.job_runs`
   shows `deletedLogins` with `deleted` as a number, not null.

## 極限攻防 and CMS V2 (ADR 0036, 2026-12-18)

Merged with `flags.quizDuel` on by default; the hosted game changes only when you publish a new release.

1. **Check the draft numbers** in the CMS bookmark 「極限攻防設定」 (group `quizDuel`): 60 s per player, −2 s wrong,
   −4 s skip, 3 wrong answers replace the question, best of three (legs=3, 30 s decider, 2000 ms coin flip), difficulty 50/40/10, 60 planned questions.
2. **Question bank:** the duel needs enough approved, ranked-eligible TEXT_ENTRY questions (at least 20 per match
   after fallback). The ranked readiness check reports a shortage.
3. **Build the app** with this change before publishing a release that keeps the flag on; older builds cannot show the
   duel.
4. **Restart the CMS** once so the setup adds the question relations and access migration 0017 adds the bookmarks.
5. **Cosmetic assets:** upload the art (`tools/cosmetics/import.mjs` with your CMS token); the bookmark
   「還沒接上素材的商品」 lists the shop items still without an asset version.

## Login system (ADR 0035, 2026-12-18)

The code is merged and dark. To use it, in this order:

1. **Expo:** connect the GitHub repository in Expo (base directory `apps/mobile`) and tell us the Expo organisation
   slug if you want `expo.owner` set. The project id `da7e3a08-e716-4b11-8da2-222bad017d1a` and slug `quizman` are now
   in `app.json`.
2. **EAS environment variables:** `IOS_BUNDLE_ID` (planned `org.codegi.quizman`), `ANDROID_PACKAGE` once Play Console
   confirms it, and `INVITE_HOST`.
3. **Apple Developer:** enable Sign in with Apple on the App ID, and create a Sign in with Apple key (`.p8`).
4. **Supabase → Authentication → Providers → Apple:** enable it and add the bundle id to the client ids; turn on
   "Allow manual linking" (needed to bind a guest with `linkIdentity`).
5. **API Worker:** vars `APPLE_BUNDLE_ID`, `APPLE_TEAM_ID` and `APPLE_SIGNIN_KEY_ID`; secrets
   `APPLE_SIGNIN_PRIVATE_KEY` (the `.p8` contents) and `APPLE_SIGNIN_TOKEN_KEY` (base64 of 32 random bytes).
6. ~~**Authorize migration 0061**~~ Done: applied to the hosted game database on 2026-12-18 (docs/DEPLOYMENT_GATES.md).
7. **Build and test** on an iPhone (`docs/AUTH_VERIFICATION.md`, Owner device checklist), then turn on
   `flags.accountCenter` in a release. The `auth` settings group in the CMS can hide sign-in buttons or space out the
   bind reminder; it only changes the screen.

## V8: the fewest steps that need the Owner (2026-12-17)

Everything else in the V8 request is done in the repository (`docs/V7_TRACEABILITY.md`, V8 section). Migrations
0041–0055 (0045 is not part of the bundle) are applied to the hosted game database `quizman-staging` and verified
(`docs/DEPLOYMENT_GATES.md`, hosted apply record), so the V8 features are available to the deployed API. What is left:

1. **Decide the paid switches** when you are ready: the rename price and `flags.paidRename`, then `flags.customRedeem`
   (section 6 below). Both stay off until you publish a release that turns them on.
2. **Check the CMS once after the next CMS deploy.** Log in and open `/license` (expect `"status":"active"`, not
   Core: the CMS now has 36 collections and Core stops at 25) and the boot report; the dashboards and the operating-mode
   history then appear in the CMS. The licence key itself was set on 2026-12-11.
3. **Turn on Supabase backups before real players arrive.** The project is on the free plan, which keeps no
   downloadable backups. Either set up the db-migrate environment below (its encrypted backup runs before every
   migration) together with the daily backup Worker, or move the project to a plan with daily backups.
4. **For future migrations only:** create the GitHub environment `game-database` with the secret
   `MIGRATOR_DATABASE_URL` and the variable `BACKUP_PUBLIC_KEY`, and allow Actions to create pull requests, as
   described in `docs/DEPLOYMENT_GATES.md` section 2. Migrations 0056–0060 were applied to the hosted game database on 2026-12-18
   (`docs/DEPLOYMENT_GATES.md`, hosted apply records); `flags.friends`, `flags.referrals`, `flags.missions` and
   `flags.achievementRewards` stay off.
   `flags.opponentCosmetics` (other players see your avatar, frame, nameplate, title and sticker pack in rooms) also
   stays off; switch it on in the CMS after checking a two-device room on the current app build.

5. **Run the Apple online self-test once (IAP-01).** In the CMS, open 「Apple 購買驗證自檢」, create an item with
   `online` on and save. The item then shows `PASSED` or the failure category, the report and the wall time. Then open
   Cloudflare dashboard → Workers → `quizman-api` → Logs or Metrics and read the CPU time of the
   `/internal/iap/apple-selftest` requests: the first one after a deploy is the cold run, a second run within a few
   minutes is the warm one. The route allows 6 runs per 10 minutes. This cannot be run from the repository's
   automation, because it needs the CMS signing secret.

6. **Store purchases (ADR 0040).** Both stores are verified by the API; top-ups stay closed on a platform until its keys
   are set. Steps and phone tests: [STORE_PURCHASE_SETUP.md](STORE_PURCHASE_SETUP.md).

Physical-device and store acceptance (section 4) are still open, so the project is not Production Ready yet.

## Cosmetic asset management (ASSET, 2026-12-17)

The code is in the repository behind `flags.cosmeticAssets` (off), so nothing changes for players until these steps
are done. Details and order: [COSMETIC_ASSETS.md](COSMETIC_ASSETS.md) §12.

1. Done 2026-12-17: ADR 0029 accepted; retiring (§10.3) and art changes on owned items (§10.4) signed off; ASSET-17
   approved.
2. Cloudflare: done for `env.main` per the Owner's commit `2926469` (bucket `quizman-cosmetics`, domain
   `quizman-cdn.codegi.org`, purge token secret, `CF_ZONE_ID`, `COSMETIC_BUCKET` binding). Still open: confirm the Cache
   Rule on `quizman-cdn.codegi.org`, and create `quizman-cosmetics-test` before the restore drill and the `env.test`
   binding.
3. Done 2026-12-18: migration 0056 is applied to the hosted game database.
4. Render the 22 raster masters the import tool lists (titles, answer effects, victory animations), run the import,
   approve the rights records, then turn on `flags.cosmeticAssets`.
5. Create `quizman-cosmetics-test` and run the cosmetic restore drill. Removing `art/output/` (the rest of ASSET-17)
   follows it.
6. Sign off each further cosmetic type as it is enabled ([COSMETIC_TYPE_ENABLEMENT.md](COSMETIC_TYPE_ENABLEMENT.md));
   `title` is the first.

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
