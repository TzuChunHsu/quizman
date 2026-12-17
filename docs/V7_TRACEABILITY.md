# V7 traceability matrix

Owner V7 specification (2026-12-17). This file maps each section to code, tests and its honest state. "Done" means
implemented and covered by tests in this repository; it does not mean hosted, device or store acceptance. Nothing here
claims Production Ready (§29).

| §   | Requirement                                    | State                                  | Where                                                                                                                                                                     |
| --- | ---------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2   | Directus covers every operable setting         | Done; V8 locks unread keys             | V7 keys as listed; V8: 348 keys, 336 read by the game, 12 known gaps shown locked in the editor (`docs/ADMIN_COVERAGE.md`)                                                |
| 3   | Single-owner administration                    | Done                                   | `services/api/src/services/owner-mode.ts` (SINGLE_OWNER default, OVER_BUDGET path), ADR 0028, `owner-mode.db.test.ts`                                                     |
| 4   | Unified atomic, idempotent reward grant        | Done for items through mail and codes  | `services/api/src/services/reward-grant.ts`; duplicates reported, never replaced; same transaction as the claim                                                           |
| 5   | Redemption covers every reward type            | Done (V8 adds gems)                    | `services/api/src/services/redemption.ts` gem amounts and gem budget (migration 0053), `v8-gems.db.test.ts`; iOS still denied server-side; `flags.customRedeem` stays off |
| 6   | Category Survival V3                           | Done                                   | migration 0052 evidence columns, `category-survival.db.test.ts`; nothing auto-published                                                                                   |
| 7   | Daily supply popup, seven-day stamp card       | Done                                   | `SupplyPopup` in `apps/mobile/src/components/liveops.tsx`; server day (Asia/Taipei), once per day per account, defers to announcements, never for guests                  |
| 8   | Rotating shop without rerolls or fake scarcity | Done                                   | `shopRotation` in `services/api/src/services/experience.ts`; deterministic by period and seed, owned items left out, real period end times                                |
| 9   | Direct paid rename, no tickets                 | Done, flag `paidRename` off by default | `services/api/src/services/nickname.ts`, `RenameSheet.tsx`; pencil opens the prompt; first change free, later ones show the price and a buy button                        |
| 10  | Wardrobe from avatar taps                      | Done                                   | `apps/mobile/app/wardrobe.tsx`, `GET/POST /v1/me/wardrobe*`; avatar on home, profile and settings opens it                                                                |
| 11  | Shared try-on for shop and wardrobe            | Done                                   | shop price buttons ask Buy or Preview first; preview never changes equipment; Equip offered after purchase                                                                |
| 12  | Collection progress and presets                | Done                                   | `collectionProgress`, `game.appearance_presets` (re-validated on apply, never grants)                                                                                     |
| 13  | HUD resource feedback                          | Done                                   | `apps/mobile/src/state/feedback.ts`; keyed by server transaction id, no replay on refetch, resume or account switch, reduced motion honoured                              |
| 14  | Near-completion achievements                   | Done                                   | `nearCompletion` (max 3, never hidden, never at zero progress), `app/achievements.tsx`                                                                                    |
| 15  | Ranked tier progress and settlement highlights | Done, display only                     | `rankedProgress` server-side, history and match result; rating formula and 5-point / 600 ms fairness threshold unchanged                                                  |
| 16  | Share card with public fields only             | Done (text share)                      | `shareText`, profile menu; image card reuses the existing on-device `ShareScore`; nothing stored in R2                                                                    |
| 17  | Audio audit                                    | Done                                   | see below                                                                                                                                                                 |
| 18  | Mail and announcements                         | Done                                   | item attachments, one dialog at a time (supply popup waits for announcements)                                                                                             |
| 19  | Directus modules and four dashboards           | Done (V8)                              | four dashboards on real data: `services/api/src/services/dashboards.ts`, migration 0054, `dashboards.db.test.ts`, `docs/DASHBOARDS.md`                                    |
| 20  | Security review                                | Done                                   | see below                                                                                                                                                                 |
| 21  | Account deletion                               | Done for V7 tables                     | `services/api/src/jobs/tasks.ts` deletes `appearance_presets` and `nickname_changes`                                                                                      |
| 22  | DB and transmission (DB-01..12)                | See below                              |                                                                                                                                                                           |
| 26  | Exclusions                                     | Respected                              | no tickets, second wallet, auto-publish, rerolls, paid refresh or multi-approval in SINGLE_OWNER                                                                          |
| 28  | Merge gates                                    | See the PR                             | exact SHA checks; the hosted DB is at 0055, above the code floor 0040                                                                                                     |

## Rollout notes

- Migration 0052 is additive and forward-only. Code reads older schemas through `schema-caps.ts`
  (`v7LiveOpsAvailable`), so API deploys before the migration keep V6 behaviour.
- Hosted releases published before V7 have no V7 flags stored; they read as off until a new release is published.
- `paidRename` and `customRedeem` stay off until the Owner sets prices and approves activation.

## §17 Audio audit

All 48 files in `apps/mobile/assets/audio` are mapped in `src/lib/feedback.ts`, and every mapped cue is played
somewhere in the app. V7 adds no new sound: the wardrobe plays `equip` only after the server confirms the outfit,
purchases play `purchase_success`, and the supply popup reuses `gift_open`. The HUD "+N" is silent by design; the
`experience.feedback.sound` setting is reserved for a later cue.

## §19 Dashboards plan

Existing: 主題營運分析, 活躍玩家, 獎勵活動 (`infra/directus/schema/dashboards.json`). Each metric is labelled.

| Dashboard          | Metrics                                                           | Label                                                                          |
| ------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Players, retention | registered, new, DAU/WAU/MAU                                      | exact (activity projection, Asia/Taipei day)                                   |
|                    | D1/D7/D30                                                         | delayed (needs a full cohort window)                                           |
| Gameplay, content  | mode participation, completion, topic popularity, question flags  | exact (topic facts); ranked summaries delayed                                  |
| Economy, LiveOps   | grants and spend by source, shop purchases, mail claims, code use | exact (ledger); verified IAP and ad events unavailable until providers go live |
| Operational health | failed jobs, deletion backlog, candidate backlog, last backup     | exact from ops tables; last backup delayed (backup Worker report)              |

## §20 Security review (V7 surface)

- Every V7 endpoint takes the user from the token; the client never sends price, balance, actor or user id.
- Paid rename checks the shown price and its expiry, runs under the Idempotency-Key and debits through `wallet.ts` in
  the same transaction as the change. Guests cannot pay.
- Wardrobe and presets check ownership on every equip and apply; a preset never grants an item.
- Item rewards are validated against the published catalog, at most 5 per campaign, granted with
  `ON CONFLICT DO NOTHING` inside the claim transaction, so a retry never grants twice.
- New tables have forced row-level security and only the grants the API needs. No new CMS credentials, and the CMS
  still talks to the game only through the signed `/internal` API.
- Nickname history stores no nickname text.

## §22 DB-01..12

| Item  | State in this release                                                                                           |
| ----- | --------------------------------------------------------------------------------------------------------------- |
| DB-01 | Ordinal work kept as is; no new numeric redesign                                                                |
| DB-02 | Incremental release restructuring deferred (no benchmark shows a gain)                                          |
| DB-03 | Exposure lifecycle covered by existing tests (`exposure-load`, `minimization-v2`); hosted rollout not validated |
| DB-04 | Retention behaviour covered by `liveops-retention`, `lifecycle-prune`; activation still needs Owner approval    |
| DB-05 | Candidate and replay evidence kept exact; V7 only adds counts                                                   |
| DB-06 | Candidate storage redesign deferred                                                                             |
| DB-07 | Activity analytics as in `activity.db.test.ts`                                                                  |
| DB-08 | Quotes kept; rename quotes are not stored                                                                       |
| DB-09 | Settlement replay protection unchanged                                                                          |
| DB-10 | Archive and R2 reconciliation not run here (needs hosted R2)                                                    |
| DB-11 | CMS retention covered by `cms-retention-report`; hosted check not run                                           |
| DB-12 | Deletion covers V7 tables; DR replay covered by `dr-deletion-replay`                                            |

V7 writes no realtime answers, votes or animations to PostgreSQL. Wardrobe and rotation reads are one query each.

## V8 completion (2026-12-17)

The Owner's V8 request turned every open item and improvement from the V7 report into work. "Done" again means
implemented and tested in this repository. Items that need the hosted database, stores or devices say so.

| #   | Request                                        | State                                       | Code                                                                                                         | Evidence                                                                                                                                                                                       |
| --- | ---------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Rescan main, history and the V7 table          | Done                                        | this section; `docs/ADMIN_COVERAGE.md`; `docs/KNOWN_ISSUES.md` gaps KI-CFG-\*                                | gaps found and closed: gems in rewards, dashboards §19, CMS read access to `ana_activity`, unread config keys                                                                                  |
| 2   | Hosted migrations: check, backup, test, apply  | Done; applied to the hosted DB              | `packages/db/src/hosted.ts`, `hosted-cli.ts`, `.github/workflows/db-migrate.yml`, migration 0055             | `hosted-plan.db.test.ts`; rehearsal on a 0040 copy with 200 players; hosted backup and restore proof, then 0041–0055 applied on 2026-12-17 (`docs/DEPLOYMENT_GATES.md`, hosted apply record)   |
| 3   | Code never deploys before its migration        | Done                                        | `tools/deploy/guard.mjs`, `deploy.mjs`, `smoke.mjs`, `supabase/hosted-ledger.json`, `requiresGameMigration`  | `guard.test.mjs` (10), `upgrade-paths.db.test.ts` runs current code on 0040 and 0052                                                                                                           |
| 4   | Four dashboards on real data                   | Done                                        | `dashboards.ts`, migration 0054, ka-publish `dashboards.js`, `dashboards.json`                               | `dashboards.db.test.ts` (5), `dashboards.test.js`; load test below                                                                                                                             |
| 5   | Every operable game setting in the back office | Done; 12 unread keys locked, not editable   | `packages/shared/src/config/*`, ka-publish `config-fields.js`                                                | `config:coverage` (348 keys), `config-fields.test.js`, `docs/ADMIN_COVERAGE.md`                                                                                                                |
| 6   | 汪鑽 through mail, codes and admin grants      | Done                                        | migration 0053, `mail.ts`, `redemption.ts`, `admin.ts` `gem_compensation`, `clawback.ts`                     | `v8-gems.db.test.ts` (8): once per player, budget stop, frozen after publish, ledger, hard limits, roles, clawback                                                                             |
| 7   | Single Operator Mode, default on               | Done                                        | `services/api/src/services/operating-mode.ts`, `GET/POST /internal/admin/mode`, `ops_operating_mode_changes` | `v8-mode.db.test.ts` (4): default, TOTP and Owner only, audited, unknown modes refused                                                                                                         |
| 8   | Draft, validate, publish, version, roll back   | Done                                        | release publish and activation (existing), ka-publish `checkConfig` refuses locked keys                      | `v8-config-lifecycle.db.test.ts`: range and unknown keys refused, CAS conflict, rollback, history, audit append-only                                                                           |
| 9   | Rename with the pencil, first change free      | Done; `flags.paidRename` off until approved | `nickname.ts`, `RenameSheet.tsx`, `user.nicknameFreeChanges`, `user.nicknameChangePrice`                     | `v8-rename.db.test.ts` (2): allowance and price follow the published config with no code change                                                                                                |
| 10  | Cheaper CI without dropping checks             | Done                                        | `ci.yml`, `mobile-native.yml`                                                                                | `docs/DEPLOYMENT_GATES.md` (CI cost controls)                                                                                                                                                  |
| 11  | Database, performance, API, WebSocket checks   | Done locally and on the hosted DB           | `tools/capacity/v8-dashboard-benchmark.*`, `tools/deploy/runtime-smoke.mjs`                                  | below; hosted: ledger at 0055 with repo checksums, schema fingerprint equal to the repo, `security_validation.sql` all 34 checks at 0054 plus the new 0055 check, activity job running on 0051 |
| 12  | Capacity, transfer, cost and security review   | Done                                        | below                                                                                                        | below                                                                                                                                                                                          |
| 13  | This table                                     | Done                                        | this file                                                                                                    |                                                                                                                                                                                                |

### Test evidence on the release branch

| Suite                                                                                           | Result                                 |
| ----------------------------------------------------------------------------------------------- | -------------------------------------- |
| Database integration (`pnpm test:db`)                                                           | 530 passed, 10 skipped by environment  |
| Unit tests (`pnpm test`, all packages)                                                          | all passed                             |
| Mobile type check and unit tests                                                                | 305 passed                             |
| Directus extension tests                                                                        | 151 passed                             |
| Deploy guard tests                                                                              | 10 passed                              |
| Runtime smoke on a database at 0054 (API, realtime WebSocket, CMS, invite page)                 | passed                                 |
| Hosted game DB after 0041–0055: ledger, schema fingerprint, `security_validation.sql`           | all match; every security check passes |
| Format, lint, type check, config coverage, migration bundle, extension embed, wrangler dry runs | passed                                 |

Two older tests asserted V7 rules that V8 changed on purpose (gems in mail, the mode endpoint's extra fields). They
now assert the V8 rules; the V7 refusal before migration 0053 stays tested in `upgrade-paths.db.test.ts`.

### Load test

`tools/capacity/v8-dashboard-notes.md`: 100,000 players, 2,000,000 ledger rows, run as `ka_api`. The slowest economy
fold run took 230 ms; all four dashboards' figures took under 100 ms.

### Capacity, cost and security review (V8 surface)

- **Database size.** V8 adds one aggregate table (about 20 rows a day, 730 days kept, under 15,000 rows), one index on
  `game.profiles (created_at)`, and a few columns on existing campaign tables. Mode changes and gem grants are a few
  rows per operator action. No per-answer or per-frame data is stored.
- **Transfer.** The CMS reads dashboard figures twice an hour through one signed call; the response has no player ids.
  Players download nothing new.
- **Cloudflare.** No new Worker, binding, cron, Durable Object class or paid product. The fold runs inside the
  existing 5-minute analytics cron.
- **Supabase.** No new role or extension. Every new table has forced row-level security and only the `ka_api` grants
  it needs (`security_validation.sql` passes on the hosted DB). Supabase's security advisor flagged six trigger
  functions with a caller-controlled `search_path`; migration 0055 pins it and a new check keeps it pinned. The
  performance advisor reports only unused indexes (no players yet) and unindexed foreign keys on rarely deleted
  content rows; neither was changed. The hosted project is on the free plan, which has no managed backups.
- **Cache.** The config cache is unchanged; a newly published price or allowance is read on the next config refresh,
  as `v8-rename.db.test.ts` shows.
- **Concurrency.** Gem claims and redemptions serialise on the campaign spend row, so a budget holds under parallel
  claims; the fold runs in one transaction behind an id cursor, so overlapping cron ticks cannot double count.
- **Security.** Gems move only through `wallet.ts` with ledger and audit rows; every grant path is idempotent; the
  operating mode cannot be switched without the Owner's TOTP; an unknown mode, role or config key is refused; Directus
  still has no game-database credentials.
- **Fixed here.** The CMS could not read `ana_activity` (V7 gap); a post-deploy smoke would have rolled back a working
  deploy to an environment with no published release; nine config keys the game does not read were editable.

### Still open (needs the Owner, hosted access, devices or stores)

- Turn on database backups before real players arrive: the hosted project is on the free plan, which has none
  (`docs/OWNER_ACTION_REQUIRED.md`).
- Hosted checks of the dashboards and gem grants once this branch is deployed (the economy fold starts with the V8
  API; the operating mode reads `SINGLE_OWNER` from the deploy until the Owner stores a choice).
- Approve prices and turn on `flags.paidRename` and `flags.customRedeem`.
- Physical-device and store acceptance. This release is not Production Ready while these stay open.
