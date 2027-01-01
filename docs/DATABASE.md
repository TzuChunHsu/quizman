# Database

PostgreSQL 16 locally; hosted on Supabase (`quizman-staging`). Migrations: `supabase/migrations/0001`–`0024`, applied
by `packages/db` (checksummed and forward-only; a modified applied migration aborts). Integration tests create a
throwaway database per test file and connect as `quizman_api`, the login role that only inherits `ka_api`.

Two ways to apply migrations to a hosted database, both writing the same `public.schema_migrations` ledger:

- **Supabase SQL editor (no local tools):** paste `supabase/bundle/apply_migrations.sql`. It runs in one transaction,
  skips migrations already recorded, and stops everything if an applied migration was modified. Regenerate it with
  `pnpm db:bundle` after adding a migration; CI fails if the committed bundle is stale.
- **CLI:** `MIGRATOR_DATABASE_URL=… pnpm db:migrate`.

Then run `supabase/checks/security_validation.sql` in the SQL editor (every row must say `passed = true`), or
`MIGRATOR_DATABASE_URL=… pnpm db:verify`, which also compares the ledger with the repository.

## Roles

| Role                    | Use                                      | Access                                                                                                                                                     |
| ----------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| owner / migrator        | migrations only (short-lived credential) | all                                                                                                                                                        |
| `ka_api`                | API runtime privileges (NOLOGIN group)   | DML on the tables it needs; no DDL; `ops.staff` SELECT only                                                                                                |
| `quizman_api`           | API login through Hyperdrive (0022)      | member of `ka_api` only; no DDL; statement 15 s, lock 5 s, idle-in-transaction 20 s; password set by the Owner, never in the repo                          |
| `ka_ops_reader`         | read-only reporting (NOLOGIN)            | SELECT on `ops.projection_outbox` only                                                                                                                     |
| `anon`, `authenticated` | Supabase client roles                    | **no** grants on `content`, `game`, `economy`, `ops`, `analytics`; RLS enabled and forced on every table (tested; 0018 fixed four tables added after 0006) |

## Schemas and main tables

- **content**: `releases`, `active_release` (single row, CAS), `active_release_history`; immutable
  `question_versions`, `prompt_versions`, `answer_variants`, `variant_options`, `answer_aliases`, `answer_negatives`,
  `media_versions` (UPDATE/DELETE blocked by `content.forbid_content_mutation`, migration 0009; a version's
  `content_hash` makes its id content-addressed, see [ADR 0017](adr/0017-question-version-identity.md)); per-release
  `release_variants` (with that release's `verified_at`, `volatile`, `valid_from`, `valid_to`), `release_topics`,
  `release_topic_variants`, `release_shop_items`, `release_store_skus`, `release_announcements`,
  `release_official_offers`; append-only `cosmetic_asset_versions` and `cosmetic_revocations` with the view
  `cosmetic_revoked_now` (migration 0056, see [COSMETIC_ASSETS.md](COSMETIC_ASSETS.md)); topic covers, featured slot and display switches on `release_topics` (migration 0021,
  see [TOPIC_MANAGEMENT.md](TOPIC_MANAGEMENT.md)); `store_sku_history`; emergency `revoked_questions`, `disabled_topic_tiers`.
- **game**: `profiles`, `solo_runs` (revision, deadlines, stored `settlement` reward breakdown), `solo_question_plan`, `solo_answers`,
  `question_exposures`, `topic_progress`, `topic_rewards`, `personal_bests`, `level_claims`, `seasons`, `ratings`,
  `rating_history`, `matches`, `match_players`, `match_plans`, `activity_reservations` (one active activity per user),
  `rooms` (code unique, invite hash, invite link expiry `invite_expires_at` ≤ `expires_at`), `reports`, `blocks`; `player_stats`, `stat_events`, `player_awards`
  (server-side statistics, achievements and milestones, migration 0013, see [PLAYER_STATISTICS.md](PLAYER_STATISTICS.md));
  `mail_campaigns`, `mail_recipients`, `mail_state` (official mailbox, migration 0020; the `ALL_PLAYERS` audience for guests who played is migration 0024; see
  [OFFICIAL_MAIL.md](OFFICIAL_MAIL.md); a published campaign can only be cancelled, enforced by a trigger).
- **economy**: `wallets` (balance, debt, revision), `ledger` (append-only), `play_credit_state`, `play_credit_lots`,
  `play_credit_ledger` (append-only), `entry_quotes`, `entry_spends`, `credit_exchange_quotes`, `credit_exchanges`,
  `daily_counters`, `chest_awards`, `pending_entitlements`, `price_quotes`, `shop_orders`, `inventory`,
  `equipment`, `store_transactions`, `refund_adjustments`, `early_refunds` (refunds that
  arrived before their purchase, migration 0011); native purchase intents `iap_purchase_intents` (insert-only),
  verdicts `iap_transactions` (status moves forward only) and evidence `iap_transaction_events` (append-only, digests
  only, no receipts) (migration 0057, [ADR 0031](adr/0031-provider-neutral-iap-transactions.md)); Sandbox tester
  allow-list `iap_sandbox_testers` (revoked, never deleted) and the App Store notification inbox
  `iap_store_notifications` (append-only, one row per notification, digests only), plus the reconciliation schedule on
  `iap_transactions` (migration 0058, [ADR 0032](adr/0032-native-iap-operations.md)).
- **ops**: `idempotency_keys`, `admin_action_requests`, `action_approvals` (append-only), `audit_log` (append-only),
  `runtime_flags`, `settlement_inbox`, `projection_outbox`, `account_deletion_jobs`, `release_publish_log`,
  `support_requests`, `rate_limits`, `staff`; `rate_limits_ephemeral` (UNLOGGED: short-lived answer, room ticket and
  queue flood limits only, emptied by crash recovery), `job_cursors`, `archive_batches` (record of the retired answer archive, read-only for the API role from 0030) from
  migration 0028.
- **game** (migration 0028): `leaderboard_rank_snapshots` and `leaderboard_rank_samples` (every 100th place of a board,
  rebuilt at most every 4–5 minutes for boards someone asked a deep rank of; the top 1,000 are always counted live).
- **ops** (migration 0029, [ADR 0022](adr/0022-bounded-solo-plan-lifecycle.md)): `data_holds` (a hold on one solo run
  or on every run of a user, added and released by the Owner in the SQL editor; read-only for the API role). From 0029
  `solo_answers` references `solo_runs` instead of the plan row, and new `solo_question_plan` rows no longer copy
  `question_id`, `difficulty`, `category` or a `nonce`; reads take them from the immutable content version.
- **migration 0030** (Owner 2026-12-12 data minimization, [DATA_RETENTION_POLICY.md](DATA_RETENTION_POLICY.md)):
  `ops.projection_consumers` (cursor each CMS consumer acknowledged), `ops.projection_resyncs` (full resync requests),
  `analytics.question_daily` (per-question daily aggregate without user or run ids), `analytics.question_daily_corrections`
  (append-only, read-only for the API), `analytics.topic_runs.prompt_types`. `data_holds` also takes `MATCH`. Reports,
  support requests and holds take the cleanup lock; RESTRICTIVE DELETE policies limit what the API role may delete.
- **analytics** (migration 0023, see [ANALYTICS_METRICS.md](ANALYTICS_METRICS.md)): `topic_runs` (one fact per ended
  topic run, Asia/Taipei `day`), `topic_answers` (one per opened question), `topic_daily` (rollup without synthetic
  and excluded runs), `exclusions` (test, cheating and voided accounts or runs; revoked, never deleted) and
  `job_state` (cursor). Built from the game tables by the scheduled job; readable by the API role only.

## Integrity rules enforced in the database

- Unique source ids on ledger rows, store transactions, settlements (`match_id`), chest awards, topic rewards and
  level claims, so a retry can never grant twice.
- Check constraints on non-negative balances and debts and on valid enums.
- Append-only triggers (`ops.forbid_mutation`) on ledgers, audit log, approvals and content versions.
- `activity_reservations` prevents one user from being in two runs/rooms/queues at once.

## Retention and deletion

Account deletion: soft delete → `account_deletion_jobs` → profile anonymised, projection TOMBSTONE sent to the CMS;
ledger and purchase rows stay (de-identified) for reconciliation. Ephemeral rows (idempotency keys, rate limits)
are pruned by the cron job. Retention follows the Owner's 2026-12-12 rule (data with no lasting value is deleted
once its purpose is done, not archived): solo plans and answers 7 days after settlement, typed answer text at most 7
days, match plans 7 days, expired unused quotes 7 days, closed rooms 30 days, `stat_events` 30 days, ordinary activity
lock events 90 days, acknowledged projection rows 14 days, per-question analytics detail 30 days, question exposures 30
days; open disputes and holds keep data for as long as they are open. Details are in
[DATA_RETENTION_POLICY.md](DATA_RETENTION_POLICY.md).

## Backups

Not set up yet: the hosted game DB is on the Supabase free plan, which has no automatic backups. Options, recovery
steps and the launch requirement are in [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) (T08-06).

## 2026Q4 (migration 0033)

Four new tables in `economy`, all with RLS forced and no change to existing tables:

- 0071 restricts ad sessions to verified ad workflows. Apply after the API and CMS rollout.
- 0072 retires only the empty RevenueCat inbox. A non-empty inbox or a role subject to row filtering stops the migration.
- 0074 adds push notifications: `game.push_devices`, `push_settings`, `push_rules` and `push_sends` (ADR 0049). Additive; the API and the CMS treat it as switched off until it is applied.
- 0075 drops `game.rating_history`, `ops.support_requests` and `ops.archive_batches`. Nothing reads or writes them; it stops when one of them still holds something that is not kept elsewhere.
- 0076 adds `game.redemption_mail` (one mail per code redeemed on the website) and `cleanup.forget_unused_login` (ADR 0052). Additive; the website route is closed until it is applied.
  Preserve historical receipts for review. Never empty the table to force an upgrade. Neither migration removes native IAP records.
- `ad_sessions`: one row per rewarded-ad view; placement fixed by CHECK; `provider_tx_id` unique.
- `club_passes`: one row per club-pass store transaction (`source_id` unique); status ACTIVE / REFUNDED.
- `store_grants`: extras a bundle product granted (靈感, item, pass), once per store transaction.
- `supply_progress`: 每週補給 position per player.

The API checks `to_regclass('economy.ad_sessions')` before using them, so deploying the API before 0033 is safe.
