# Task status (honest)

Source: plan §14. Per the plan, **no task is "done" until an Owner approves it with evidence**, so nothing here is
marked done. Legend:

- **Built**: implemented here with passing automated tests or local evidence; awaiting Owner review.
- **Partial**: some of the acceptance criteria are met; the gap is listed.
- **Defect**: implemented but a known issue contradicts the requirement (see `docs/KNOWN_ISSUES.md`).
- **Owner/External**: needs a person, an account, a device, money or a legal decision. Code cannot finish it.
- **Not started**

The Owner's current to-do list is [OWNER_ACTION_REQUIRED.md](OWNER_ACTION_REQUIRED.md).

Evidence commands are in [TEST_PLAN.md](TEST_PLAN.md). Last full verification: 2026-12-10 (branch
`audit/v15-stabilization`). The audit status of all 157 plan IDs (PASS / PARTIAL / FAIL / NOT IMPLEMENTED / NOT
VERIFIED) is in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); this file is the work view.

## T00 — Product freeze & design

| ID     | Status         | Notes                                                                                                                                                                                                                                    |
| ------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T00-01 | Partial        | Candidate plan stored as `docs/PRODUCT_PLAN.md` with status _candidate_; Owner approval, change log and issue template outstanding                                                                                                       |
| T00-02 | Owner/External | Locale zh-TW / region TW are config defaults; age rating, name, guest rights, MVP sign-off are Owner decisions                                                                                                                           |
| T00-03 | Built          | `docs/GAME_RULES.md` + golden fixtures (118, 2,900, 17,200; speed 2,999/3,000 ms; Elo 1016/984)                                                                                                                                          |
| T00-04 | Partial        | Fixed-seed simulation of scoring variants, ability mixes and RTT (`reports/simulation.md`); **RTT gate missed at 600 ms (5.39 pp MC, 5.20 pp TEXT)** → ADR 0009 needs a decision; late-arrival and correlated-answer models not included |
| T00-05 | Partial        | `docs/ECONOMY.md`, archetype simulation; budget/inflation targets and sign-off outstanding                                                                                                                                               |
| T00-06 | Partial        | Working campus-theme screens (`docs/UI_DESIGN.md`); no wireframes/clickable prototype or device run                                                                                                                                      |
| T00-07 | Built          | ADRs 0001–0014 (proposed), `docs/THREAT_MODEL.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY_AUDIT.md`                                                                                                                                      |
| T00-08 | Owner/External | Budget, content plan, tester recruiting, developer accounts; **Directus licence (seat/collection limits observed)**                                                                                                                      |
| T00-09 | Owner/External | Market research, competitor play-tests, interviews                                                                                                                                                                                       |
| T00-10 | Partial        | All new rules implemented as config with golden tests; Owner review of each value outstanding                                                                                                                                            |
| T00-11 | Owner/External | Platform policy matrix for codes; custom codes stay off (`docs/REDEMPTION.md`)                                                                                                                                                           |

## T01 — Foundation

| ID     | Status         | Notes                                                                                                                                                                                                                            |
| ------ | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T01-01 | Partial        | pnpm workspace, TS strict, ESLint/Prettier, lockfiles, `AGENTS.md`. Repository is **public** (checked 2026-12-11, KI-SEC-03)                                                                                                     |
| T01-02 | Partial        | Android emulator dev build ran (Codex); no physical device or iOS build                                                                                                                                                          |
| T01-03 | Partial        | Hono + zod contracts, request id, error envelope, health, validation 4xx; staging smoke needs an account                                                                                                                         |
| T01-04 | Partial        | Migrations, private schemas, RLS/GRANT, runtime vs migrator roles, rebuild from empty (`seed:dev`); staging Supabase needs an account                                                                                            |
| T01-05 | Owner/External | Hyperdrive + Taiwan latency POC needs Cloudflare + hosted Postgres                                                                                                                                                               |
| T01-06 | Partial        | Directus compose with its own Postgres, digest-pinned; CMS has no game DB credential. Access/Tunnel, MFA, backup/restore drill not done                                                                                          |
| T01-07 | Partial        | One-question release E2E: approval → signed publish → validate → CAS activate → replay (`reports/e2e-publish.txt`); API tests cover wrong hash, out-of-order, rollback. Staging run outstanding                                  |
| T01-08 | Partial        | CI (lint, typecheck, tests, DB tests, coverage, gitleaks, OSV), Dependabot. Branch protection, staging manual deploy and prod approval need repo/account settings                                                                |
| T01-09 | Partial        | Signed media URLs implemented and tested at API level; R2 buckets, upload signing and MIME/size checks need an account                                                                                                           |
| T01-10 | Owner/External | Native OAuth/IAP SDK spike on devices, associated domains, sandbox accounts                                                                                                                                                      |
| T01-11 | Partial        | Admin actions: trusted actor from `ops.staff`, approvals, scope, audit (tests); CMS → API forwarding in hook. Break-glass drill outstanding                                                                                      |
| T01-12 | Done (local)   | Config schema/registry/defaults, public DTO, dry-run validate, unknown/out-of-range rejected. `config-change.db`: a new release with a shorter timer leaves a started run on its own timer and timeout; new runs use the new one |

## T02-A — Content / Directus

| ID      | Status         | Notes                                                                                                                                                                                                     |
| ------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T02A-01 | Built (local)  | 18 collections from `schema/collections.json` via `bootstrap.mjs` (verified on Directus 12.7.0); the hook applies the same plan on start (`setup.js`, not yet run in a container)                         |
| T02A-02 | In progress    | Six roles, policies and field-level permissions applied automatically from `schema/access/` with positive/negative tests; live CMS check and MFA open (KI-CMS-02)                                         |
| T02A-03 | Partial        | `qb:import-csv` + validator (origin HUMAN/AI_DRAFT/PLACEHOLDER) and placeholder publish gate; origin kept in the CMS and gated at approval and publish; browser CSV import creates drafts only (KI-QB-01) |
| T02A-04 | Done (local)   | Approval, CAS, rollback, replay work; edit identity fixed by ADR 0017 / migration 0009 (KI-REV-01)                                                                                                        |
| T02A-05 | Done (local)   | Selection by quota/category/difficulty, exposure, revocation; validity window and verification age enforced; ranked readiness checks category and difficulty quotas (KI-REV-07)                           |
| T02A-06 | Owner/External | **100 human-verified questions / 5 topics not written.** Only 10 UNVERIFIED samples + synthetic test content                                                                                              |
| T02A-07 | Not started    | P1                                                                                                                                                                                                        |
| T02A-08 | Partial        | Config rows per group (JSON override), server-side validation (also at save time in the CMS), key-level coverage gate and `CONFIGURATION_MATRIX.md`; no typed per-key forms (KI-CMS-01)                   |
| T02A-09 | Partial        | Verification expiry in validator and server pool rules; denylist (`revoked_questions`); media licence review is human work                                                                                |

## T02-B — Identity, economy & ops

| ID      | Status       | Notes                                                                                                                              |
| ------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| T02B-01 | Partial      | JWT via JWKS tested; Google/Apple/Facebook buttons with PKCE exist but were never run against providers or on devices              |
| T02B-02 | Partial      | Profiles, nickname rules, guest limits, upgrade without wallet merge                                                               |
| T02B-03 | Built        | Wallets/ledger/entitlements, integer amounts, unique sources; concurrency tests                                                    |
| T02B-04 | Partial      | Idempotency store tested; header only on value-changing routes (KI-REV-04, ADR 0014)                                               |
| T02B-05 | Done (local) | Settlement contract, Taipei day keys, audit/outbox; `economy.db` concurrent exchanges either side of midnight give one cap per day |
| T02B-06 | Partial      | Projection outbox + CMS pull with cursor and tombstones; ban via approved admin action                                             |
| T02B-07 | Not started  | Isolated implementation approved (ADR 0027); store activation remains gated                                                        |
| T02B-08 | Partial      | Free vs reserve credits, refund debt, daily reservations, day keys done; "source lots" for coins/gems not separated by paid/free   |

## T03 — Single player

| ID     | Status       | Notes                                                                                                                                                     |
| ------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T03-01 | Built        | Engine + golden tests                                                                                                                                     |
| T03-02 | Partial      | REST run lifecycle, revision, deadlines, nonce/ids, row locks, IDOR test                                                                                  |
| T03-03 | Partial      | Campus-theme screens; current UI not run on a device                                                                                                      |
| T03-04 | Partial      | First clear / 3-star, XP, PB, single settlement; reload shows the stored breakdown (KI-REV-06 fixed)                                                      |
| T03-05 | Built        | Revive 30/60 gems, 120 s window, atomic, race-tested                                                                                                      |
| T03-06 | Done (local) | Checkpoints every 3 levels, 3/day / 300 cap, auto-credit; `solo.db` cross-day and replay test                                                             |
| T03-07 | Built        | Timeouts, idle sweep, one active run, pool exhaustion                                                                                                     |
| T03-08 | Partial      | Fever badge, haptics, loading/error states; audio bundled, native QA pending (KI-UX-04)                                                                   |
| T03-09 | Built        | XP curve, milestones, 60-level / 4 h caps, topic versioned results                                                                                        |
| T03-10 | Partial      | Settings incl. text size; reduce motion applied to the exam stamp; five-question tutorial on the phone, skippable (KI-UX-01); no device accessibility run |

## T04 — Rooms & realtime

| ID     | Status  | Notes                                                                                                                                                                                                                                                          |
| ------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T04-01 | Built   | WS schemas, 30 s tickets (`WS_TICKET_TTL_MS`; plan said 60 s, Owner to confirm), 6-char codes, hashed invite secret, rate limits                                                                                                                               |
| T04-02 | Built   | RoomDO state machine, 2–12, ready/start, settings lock, host transfer, TTL                                                                                                                                                                                     |
| T04-03 | Defect  | Hibernation, checkpoints, alarms; state reloaded after wake (KI-EMU-02); update forwarded before durable save (KI-REV-03)                                                                                                                                      |
| T04-04 | Built   | Shared start, QUESTION/ACK/LOCKED/REVEAL, first valid answer, no early key                                                                                                                                                                                     |
| T04-05 | Partial | Settlement inbox, unique match id, retry with canonical hash; dead-letter alerting needs monitoring                                                                                                                                                            |
| T04-06 | Partial | Lobby UI, share link, `/r/:code` page + AASA/assetlinks; real Universal/App Links need domain + builds                                                                                                                                                         |
| T04-07 | Partial | Session-bound room and queue ticket renewal, room snapshots, and durable reconnect state implemented in the Phase 2 proposal. Device and staged eviction evidence remains open.                                                                                |
| T04-08 | Built   | Friend reward rules, valid-match ratio, 50/day cap, rematch limit                                                                                                                                                                                              |
| T04-09 | Built   | 6 emotes, cooldown, cap, block/report, per-player mute in the lobby                                                                                                                                                                                            |
| T04-10 | Partial | Invite token, TTL, socket replacement, 8 KiB inbound limit (tested in room and queue); 12-player downstream cost measured in `downstream.test` (≤ 52 KB per player per match). Lock notices are batched per 200 ms in rooms of 3+ (1v1 at once); staging check |

## T05 — Ranked

| ID     | Status  | Notes                                                                                                                                                                                     |
| ------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T05-01 | Partial | Phase 2 re-checks queue hours and season, commits both activity locks, and recovers the same handoff. Local tests passed. Owner approval and staged verification remain open (KI-REV-02). |
| T05-02 | Built   | 10-question rules, speed buckets, combo/climax, boundary tests                                                                                                                            |
| T05-03 | Built   | Elo, K32, one transaction, season bound at start, soft reset                                                                                                                              |
| T05-04 | Built   | Forfeit, no-show, void → no rating change, idempotent settlement                                                                                                                          |
| T05-05 | Partial | Ranked screens; result breakdown polish                                                                                                                                                   |
| T05-06 | Partial | Ties, cache, page size; EXPLAIN on real volume; guests and banned players off every board (KI-RULE-01)                                                                                    |
| T05-07 | Defect  | Simulation misses the 5 pp gate at 600 ms (KI-FAIR-01); needs ADR 0009 decision and real-network tests                                                                                    |
| T05-08 | Built   | Rulesets per answer mode, tier thresholds, season rollover job                                                                                                                            |

## T06 — Shop & live ops

| ID     | Status       | Notes                                                                                                      |
| ------ | ------------ | ---------------------------------------------------------------------------------------------------------- |
| T06-01 | Built        | Items, price versions, quotes, inventory, equipment                                                        |
| T06-02 | Done (local) | Atomic purchase; `economy.db` 100 concurrent purchases → one order, one charge                             |
| T06-03 | Partial      | Shop, revive sheet, 再來一局 with real cost and balance; device review outstanding                         |
| T06-04 | Partial      | Cosmetic art assets; server only sends resource ids                                                        |
| T06-05 | Partial      | Shop/config publish via CMS; projections with stale cursor and tombstones                                  |
| T06-06 | Built        | Request → approve → execute, limits, audit, idempotency                                                    |
| T06-07 | Built        | Flags (purchases, ranked, revive, emotes, rooms, maintenance…); in-flight behaviour tested for kill switch |

## T07 — IAP, account & compliance

| ID     | Status         | Notes                                                                                                                         |
| ------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| T07-01 | Owner/External | App Store / Play products, store keys (STORE_PURCHASE_SETUP.md)                                                               |
| T07-02 | Built          | Webhook auth, environment check, inbox, unique transaction                                                                    |
| T07-03 | Partial        | App polls balance after purchase; pending/deferred flows need sandbox testing                                                 |
| T07-04 | Defect         | Refund → debt, no rewrite; refund arriving before its purchase is ignored (KI-REV-05)                                         |
| T07-05 | Partial        | In-app deletion, tombstone, de-identification; external deletion web page and auth session revocation at Supabase outstanding |
| T07-06 | Owner/External | Privacy policy, terms, ratings, data safety, refund/support policy — legal review                                             |

## T08 — QA, security, performance, beta

| ID     | Status         | Notes                                                                                                                     |
| ------ | -------------- | ------------------------------------------------------------------------------------------------------------------------- |
| T08-01 | Partial        | All automated suites pass from a clean checkout; Maestro device flows not written                                         |
| T08-02 | Partial        | Threat model + tests for IDOR (solo), RLS, JWT, signatures, webhook, rate limits, secrets, SCA; external pentest not done |
| T08-03 | Owner/External | Fault injection needs staging                                                                                             |
| T08-04 | Owner/External | Load tests need staging and budget                                                                                        |
| T08-05 | Owner/External | Network/device matrix                                                                                                     |
| T08-06 | Owner/External | Backups/restore drill need hosted DBs                                                                                     |
| T08-07 | Owner/External | **3,000–5,000 verified questions, 12–15 topics** — editorial work                                                         |
| T08-08 | Owner/External | TestFlight / Play closed testing                                                                                          |
| T08-09 | Owner/External | Dashboards/alerts need hosting                                                                                            |

## T09 — Release & operations

| ID     | Status         | Notes                                                                              |
| ------ | -------------- | ---------------------------------------------------------------------------------- |
| T09-01 | Owner/External | Production environment, DNS, secrets (startup refuses unsafe prod config — tested) |
| T09-02 | Owner/External | Store metadata, screenshots, review accounts                                       |
| T09-03 | Owner/External | Store submission                                                                   |
| T09-04 | Partial        | Feature flags and kill switches exist; rollout process is operational              |
| T09-05 | Owner/External | Runbooks and on-call                                                               |
| T09-06 | Not started    | P1 roadmap                                                                         |

## DBL — Database lifecycle and data minimisation (Owner decision 2026-12-12)

Branch `claude/db-lifecycle-dbl`. Principles: data minimisation, single source of truth, bounded growth; no player
results, achievements, best scores, finance or entitlements lost. Inventory: [DATABASE_INVENTORY.md](DATABASE_INVENTORY.md).

| ID     | Status         | Notes                                                                                                                                                                                                                                                                                                                                         |
| ------ | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DBL-01 | Built          | Inventory of every table and other data store with a class (KEEP, COMPACT, AGGREGATE, TTL, CACHE, REMOVE) and a reason for every KEEP; `docs/database_inventory.csv`                                                                                                                                                                          |
| DBL-02 | Built          | `solo_question_plan` kept only while needed, slim rows; migration 0029, ADR 0022                                                                                                                                                                                                                                                              |
| DBL-03 | Built          | `solo_answers` and plans deleted 7 days after settlement, typed text at most 7 days; R2 answer archive removed (bucket untouched, cleanup plan in OWNER_SETUP_REQUIRED); ended classic runs compacted; 0030                                                                                                                                   |
| DBL-04 | Built          | `match_plans` store choices only and are deleted 7 days after settlement (14 if never settled); Room DO state deleted 24 h after the room ends; closed rooms 30 days                                                                                                                                                                          |
| DBL-05 | Built          | Expired unused quotes 7 days, dated `daily_counters` 8 days, `stat_events` 30 days (shown not to be the only settle-once guard)                                                                                                                                                                                                               |
| DBL-06 | Built          | CMS acknowledges its projection cursor; acknowledged rows deleted after 14 days; full resync endpoint; solo runs no longer projected                                                                                                                                                                                                          |
| DBL-07 | Built          | Ordinary `activity_lock_events` 90 days; admin events and held players kept; append-only guard kept, least-privilege policy                                                                                                                                                                                                                   |
| DBL-08 | Done (code)    | Directus retention env added to `directus-env.ts` (`RETENTION_ENABLED`, activity 90d, revisions 30d, flow logs 30d; checked against official docs 2026-12-12); read-only report `infra/directus/checks/retention_report.sql` still to run on staging                                                                                          |
| DBL-09 | Built          | `analytics.topic_answers` 30 days, then `analytics.question_daily` (no player ids); corrections table; nightly consistency check                                                                                                                                                                                                              |
| DBL-10 | Built          | Owner 2026-12-12: the game API (`ka_api`) can no longer DELETE game result tables; history purge goes through `cleanup.purge_solo_runs` / `cleanup.purge_matches`, owned by the NOLOGIN role `ka_cleanup`, which re-check every rule (settled 7+ days, retention, reports, support, holds, analytics); migration 0032                         |
| DBL-11 | Built          | Superseded by P0-10: `analytics.topic_runs` rows are now removed 30 days after the day, leaving per-player daily rows and counters                                                                                                                                                                                                            |
| DBL-12 | Owner/External | Decide: how long closed reports, support requests and released holds are kept (proposal 1 year); `ops.projection_resyncs` 90 days                                                                                                                                                                                                             |
| DBL-13 | Owner/External | Restore gap: account deletion requests made after the backup are lost if the live database cannot be read; decide where else to record them                                                                                                                                                                                                   |
| DBL-14 | Not started    | After merge: apply 0029 and 0030 on staging, run `security_validation.sql`, watch the first cleanup ticks and `ops.job_runs`                                                                                                                                                                                                                  |
| DBL-15 | Built (off)    | Retention V3 (Owner 2026-12-12, issue #15): history 14 days solo/ranked, 7 days friend rooms, shared 20-match limit, closed rooms 7 days, topic detail 14 days, exposure 30 days; typed text kept while a hold or open report names the run. Behind `flags.retentionV3` (off) and migration 0038; activation is OWNER_FINAL_CHECKLIST item 17 |

## P0 — Database minimisation V2 (Owner request 2026-12-12)

Branch `refactor/p0-database-minimization-v2` (builds on DBL above), migration 0031, ADR 0023. Audit:
[DB_MINIMIZATION_AUDIT.md](DB_MINIMIZATION_AUDIT.md); benchmark, cost model, migration plan and deployment report sit
beside it.

| ID    | Status          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-01 | Built           | Per-table audit with A/B/C/D classes and dependency analysis before any delete                                                                                                                                                                                                                                                                                                                                                     |
| P0-02 | Built           | Settlement replay reads the permanent `ops.settlement_inbox` receipt, so `match_plans` are only needed while a match is pending or active                                                                                                                                                                                                                                                                                          |
| P0-03 | Built           | Solo history: newest 20 runs within 30 days per player; runs still needed by plans, analytics or holds are kept                                                                                                                                                                                                                                                                                                                    |
| P0-04 | Built           | Analytics attempt numbers and nightly reconcile no longer depend on solo run rows                                                                                                                                                                                                                                                                                                                                                  |
| P0-05 | Built           | Ranked summary (peak, current and best streak) on `ratings`; per-match rating change on `match_players`; backfilled and verified in 0031; `rating_history` no longer written. Elo formula, ranking rules, rewards and leaderboard order unchanged                                                                                                                                                                                  |
| P0-06 | Built           | Match history: newest 20 within 30 days; a shared match is deleted only when no participant keeps it; reported matches kept                                                                                                                                                                                                                                                                                                        |
| P0-07 | Owner/External  | Support tickets: `POST /v1/support` returns `SUPPORT_MOVED` with `hello@codegi.org`; Owner 2026-12-12 adopts it once a test mail arrives. Read-only check `supabase/checks/support_requests_open_review.sql` flags open tickets with payment, unrefunded entry, store refund, open report or hold; the Owner closes them before a later migration drops `ops.support_requests`. The repo Directus schema has no support collection |
| P0-08 | Built           | `question_exposures` keep a fixed count (200 global, 100 per topic) with equivalence tests and config limits                                                                                                                                                                                                                                                                                                                       |
| P0-09 | Partial         | Local benchmark: about 20 SQL round trips and 8 KB written per question; targets (3–5 SQL, ≤ 2 KB) not met                                                                                                                                                                                                                                                                                                                         |
| P0-10 | Built           | Owner 2026-12-12: `analytics.topic_runs` kept 30 days, then frozen into `analytics.topic_player_daily` (one row per player, topic, day and filter key) plus per-player attempt counters; every metric and trend proven identical, monthly players are distinct, not summed; migration 0032. Topic leaderboard removal is a later step                                                                                              |
| P0-11 | Built           | Unused quotes deleted 24 hours after expiry (was 7 days); quotes referenced by a spend kept                                                                                                                                                                                                                                                                                                                                        |
| P0-12 | Built           | Owner 2026-12-12: option A on Free (no Supabase Pro). Daily encrypted backup to R2 can run from the Owner's computer (`services/backup/local`, catch-up after the computer was off) with a free watchdog alert (`BACKUP_MODE=local`). Real R2, Supabase and the Windows scheduler not yet tried. Option D after a Pro upgrade                                                                                                      |
| P0-13 | Prepared, Owner | Removal migration written and tested but not applied: `supabase/prepared/0036_retire_rating_history_and_support_requests.sql` (also retires `ops.support_requests`, P0-07). It refuses to run while a ticket is open or a summary is short of its history. Owner runs `supabase/checks/retire_tables_precheck.sql` after 0031/0032 are in production, then follows `docs/RETIRE_RATING_HISTORY_AND_SUPPORT_GUIDE.md`               |
| P0-14 | Not started     | After merge: production steps in DB_MINIMIZATION_DEPLOYMENT_REPORT.md (blocked here: no credentials, Project Ref unconfirmed, no restore test)                                                                                                                                                                                                                                                                                     |

## Plan IDs from §14.2, §17, §18 and §19.8 not listed above

Details per ID are in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md).

| Work state              | IDs                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Built                   | T02A-V13-02, T02B-V13-02, T03-V13-04, T02A-V14-02                                                                                                                                                                                                                                                                                                                                                                                                               |
| Partial                 | T01-V13-01, T01-V13-02, T00-V13-01, T00-V13-02, T00-V13-03, T02A-V13-01, T02B-V13-01, T02B-V13-03, T03-V13-01, T03-V141-01, T03-V13-02, T03-V13-03, T04-V13-01, T05-V13-01, T06-V13-01, T08-V13-01, T00-V14-01, T00-V14-02, T02A-V14-01, T02A-V14-03, T02B-V14-01, T03-V14-01, T04-V14-01, T05-V14-01, T05-V14-02, T06-V14-01, T00-V15-01, T01-V15-01, T02A-V15-01, T02B-V15-01, T03-V15-01, T04-V15-01, T06-V15-01, T07-V15-01, T06-11, T06-12, T07-07, T08-12 |
| Partial                 | T05-V15-01 (Phase 2 pairing tested locally; Owner approval, device and rollout checks open)                                                                                                                                                                                                                                                                                                                                                                     |
| Built, not verified     | T01-V14-01 (IME on devices, KI-UX-03)                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Owner/External          | T07-V13-01, T08-V13-02, T09-V13-01, T08-V14-01, T09-V14-01, T00-V15-02, T08-V15-01, T09-V15-01, T08-11, T09-07                                                                                                                                                                                                                                                                                                                                                  |
| Not started (P1, gated) | T06-08, T06-09, T06-10, T07-08, T08-10, T10-01, T10-V15-01                                                                                                                                                                                                                                                                                                                                                                                                      |

## Next code work (priority order)

1. Review ADR 0015 for the locally tested KI-REV-02 and KI-EMU-04 proposal. Verify the device and rollout gates.
2. KI-REV-03 server side: persist room state before forwarding updates, and the terminal state with settlement.
   Verify reconnect and staged hibernation with real devices.
3. ~~KI-REV-01 publication version identity, with a two-release regression test.~~ Done (ADR 0017).
4. ~~KI-REV-05 refund-before-purchase ordering~~ Done (0011); official offer-code entry in the app.
5. ~~KI-REV-07 readiness quotas~~ Done (validity window 0009, verification age 0017, quotas 2026-12-11).
6. ~~KI-REV-06 reward breakdown on reload~~ Done (0010); KI-REV-08 pending grants (effective time done).
7. ~~Tests the plan asks for: 100 concurrent purchases (T06-02), cross-midnight counters (T02B-05, T03-06), "change a
   timer, old run unchanged" (T01-12), pool shortage charges nothing (T03-V13-01), WS frame size (T04-10).~~ Done
   2026-12-11; T04-10 still needs a staging run.
8. ~~Directus `origin` field and a loader that creates CMS drafts only (KI-QB-01)~~ Done 2026-12-11; typed config
   forms (KI-CMS-01).
9. ~~Guest tutorial (KI-UX-01)~~ Done 2026-12-11 (five questions on the phone); the remaining KI-CFG keys.
10. ~~Merge the friend-room rules and the board ban filter (KI-RULE-01)~~ Signed off and merged 2026-12-11; decide ADR 0014.

## 2026Q4 — Rebrand, UI redesign and economy rework (Owner 2026-12-12)

Branch `feature/full-rebrand-ui-economy-corgi-v1`; report in
[IMPLEMENTATION_REPORT_UI_REBRAND.md](https://github.com/TzuChunHsu/quizman/blob/8bbf48bab6aec2c45471ec06aa3a68f943f75103/docs/IMPLEMENTATION_REPORT_UI_REBRAND.md).

| ID         | Task                                                                     | Status                                                                                                  |
| ---------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| LIVEOPS-01 | Player-facing rename, server and app, no mixing                          | Built                                                                                                   |
| LIVEOPS-02 | 靈感 v2, revive rework, PURE board, topic board removal                  | Built                                                                                                   |
| LIVEOPS-03 | Purge `economy.ad_sessions` older than 90 days (restrictive policy)      | Built · 0034 (+0035 deleted players' supply), local hold and least-privilege tests passed               |
| LIVEOPS-04 | Directus view for ad, pass and pack metrics                              | Built · HMAC aggregate, ana_liveops, access 0004. Hosted roles unverified                               |
| LIVEOPS-05 | Rewarded ads: server, config, app buttons                                | Built                                                                                                   |
| LIVEOPS-06 | Ad SDK in the app (ADR + dependency review + AdMob account)              | Built · disabled by default. Owner account, native build and SSV pending                                |
| LIVEOPS-07 | Club pass, starter pack, gem packs (server + 儲值與禮包 page)            | Built                                                                                                   |
| LIVEOPS-08 | Store products in App Store / Play                                       | Owner/External                                                                                          |
| LIVEOPS-09 | App UI: palette, dark mode, home Bento, 造型館, revive/low-Sparks sheets | Built · live system theme. Device visual review pending                                                 |
| LIVEOPS-10 | Battle stage: spotlight card and light-bar countdown                     | Built · spotlight, countdown and streak. Device review pending                                          |
| LIVEOPS-11 | Vertical share-card image                                                | Built · portrait PNG and text fallback. Device share pending                                            |
| LIVEOPS-12 | Trial migration 0033 on staging                                          | Owner/External                                                                                          |
| LIVEOPS-13 | Create item `frame-geo-neon-corgi` in Directus                           | Built · seeded as a draft; the pack is not offered until it is published. Owner approves art and rights |

## Database optimization V4

The Owner authorized DBOPT-01 through DBOPT-22 on 2026-12-13. The [V4 ledger](DATABASE_OPTIMIZATION_V4.md) records evidence, activation limits, and pending acceptance by task. DBOPT-10 extends [Issue #15](https://github.com/TzuChunHsu/quizman/issues/15).

## V6 — Database architecture

The Owner's V6 brief authorizes DB-01–DB-12 as a redesign workstream, not automatic hosted migrations or changes to economic or moderation semantics. Follow [the V6 evidence and rollout tracker](DATABASE_ARCHITECTURE_V6.md). The first increment covers DB-03 opening evidence, DB-12 exposure deletion, and DB-04/05 read-only backlog observability. Separate prototype data is not a production migration.

## ASSET — Cosmetic asset management (Owner specification v2, 2026-12-17)

The Owner asked on 2026-12-17 for ASSET-01 to ASSET-17 to be implemented. Everything sits behind `flags.cosmeticAssets`
(off). Design: [ADR 0029](adr/0029-cosmetic-asset-delivery.md); Owner setup and operation:
[COSMETIC_ASSETS.md](COSMETIC_ASSETS.md). The specification numbers the migration 0053 and the access file 0009; both
numbers were taken, so the migration is `0056_cosmetic_asset_versions.sql` and the access file is
`0011_cosmetic_assets.json`. Its `KI-SHOP-03` was taken too and is recorded as KI-SHOP-04.

| ID        | Group | Task                                                                                  | Owner sign-off      |
| --------- | ----- | ------------------------------------------------------------------------------------- | ------------------- |
| ASSET-01  | A     | ADR 0029, this table, KI-SHOP-04; type registry in `@ka/shared`; CMS and app copies   | ADR acceptance      |
| ASSET-02  | A     | Config keys and flag; `wrangler.toml` binding block; Owner setup doc                  | —                   |
| ASSET-03  | B     | `storeMedia` purpose `cosmetic` → `COSMETIC_BUCKET`, cache metadata, registry checks  | —                   |
| ASSET-04  | B     | Migration 0056, schema probe, upgrade-path test                                       | Apply to hosted     |
| ASSET-05  | C     | Manifest schema, release validation and publish                                       | —                   |
| ASSET-06  | D     | Directus collection, access 0011, versioning, immutability, size report               | —                   |
| ASSET-07  | D     | Rendering job queue (lease, heartbeat, retries, concurrency 1)                        | —                   |
| ASSET-08  | D     | `ka_shop_items.asset_version`, manifest emission, retired items stay with owners      | **Yes (§10.3)**     |
| ASSET-09  | E     | API payloads, `/v1/shop/items/:itemId/art`, ETag coverage, revocation filter          | —                   |
| ASSET-10  | E     | Usage aggregate `/internal/analytics/cosmetics` and `ana_cosmetic_usage`              | —                   |
| ASSET-11  | F     | Release preview: new assets, art swaps on owned items (high-risk), unsupported types  | **Yes (§10.4)**     |
| ASSET-12  | G     | App: server art, host allowlist, render parameters, download policy, bundled defaults | —                   |
| ASSET-13  | H     | Revocation: actions, archive copy, shared-hash rule, purge                            | —                   |
| ASSET-14  | H     | Bulk import tool through the Directus API (dry run, idempotent, drafts only)          | —                   |
| ASSET-15  | I     | Checklist (COSMETIC_TYPE_ENABLEMENT.md); first type `title` drawn by the app          | per type            |
| ASSET-15a | I     | Enable `emote_pack` per the checklist (follow-up, not started)                        | per type            |
| ASSET-15b | I     | Enable `profile_background` per the checklist (follow-up, not started)                | per type            |
| ASSET-15c | I     | Enable `battle_background` per the checklist (follow-up, not started)                 | per type            |
| ASSET-15d | I     | Enable `vs_banner` per the checklist (follow-up, not started)                         | per type            |
| ASSET-15e | I     | Enable `answer_effect` per the checklist (follow-up, not started)                     | per type            |
| ASSET-15f | I     | Enable `victory_animation` per the checklist (follow-up, not started)                 | per type            |
| ASSET-15g | I     | Enable `bundle` per the checklist (follow-up, not started)                            | per type            |
| ASSET-16  | J     | `cosmetics` backup target and `restore-cosmetics` (R2 drill not run: no bucket yet)   | Drill evidence      |
| ASSET-17  | J     | Audio masters removed; `art/output/` removal waits for import and drill (§17)         | Approved 2026-12-17 |

## IAP — Self-hosted in-app purchases (Owner approval 2026-12-17)

Replace RevenueCat step by step, behind flags that default to off. Plan and decisions:
[ADR 0030](adr/0030-self-hosted-iap-apple-verification.md).

| ID     | Task                                                                               | Status                                                                                                                  |
| ------ | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| IAP-01 | Apple verifier in the Worker, CI vectors in workerd, ADR, top-up and provider keys | Merged (PR #58). Deployed OCSP and CPU check pending: Owner runs the CMS self-test                                      |
| IAP-02 | Provider-neutral transaction service over the existing grant, dedup and refunds    | Merged (PR #60, ADR 0031). Migration 0057 local and CI only until the Owner authorizes the hosted migration             |
| IAP-03 | Sandbox allow-list, test identities, App Review access, AppTransaction POC         | Done (ADR 0032): tester list (0058), Owner actions, routing, AppTransaction check. App Review choice open for the Owner |
| IAP-04 | App Store Server API, signed transactions, Server Notifications V2                 | Done (ADR 0032): Server API client, `/webhooks/apple`, notification inbox. Owner sets the Apple key and URL             |
| IAP-05 | expo-iap in the app, finish after grant, interrupted-purchase recovery             | Done (ADR 0032), linked only in the `native-iap` EAS profile. That native build is compiled and tested in IAP-08        |
| IAP-06 | Outbox retries, refunds and scheduled reconciliation                               | Done (ADR 0032): held retries with backoff, hourly notification history, refunds through notifications                  |
| IAP-07 | Directus IAP views and controls                                                    | Done (ADR 0032): three read-only Owner collections; changes go through admin actions                                    |
| IAP-08 | Sandbox and TestFlight acceptance, deployed checks                                 | Owner/External                                                                                                          |
| IAP-09 | Remove RevenueCat, add Google Play (ADR 0040)                                      | Done 2026-12-22, in code                                                                                                |

## SOC — Friends and 好友集結大作戰 (Owner request 2026-12-18)

Behind `flags.friends` and `flags.referrals` (default off) and migration 0059 (local and CI only until the Owner
authorizes the hosted migration). Design: [docs/SOCIAL_SYSTEM.md](SOCIAL_SYSTEM.md), [ADR 0033](adr/0033-friends-and-referrals.md).

| ID     | Task                                                                         | Status                                         |
| ------ | ---------------------------------------------------------------------------- | ---------------------------------------------- |
| SOC-01 | Permanent friend codes (Web Crypto, immutable, backfill job)                 | Done                                           |
| SOC-02 | Friend requests, acceptance, removal, limits, rate limits, blocking          | Done                                           |
| SOC-03 | App: 我的好友碼 card, 好友 screen (friends, requests, add, blocked), privacy | Done                                           |
| SOC-04 | Presence and room invitations between friends                                | Done                                           |
| SOC-05 | Account deletion and pruning                                                 | Done                                           |
| SOC-06 | Referral binding: preview, confirm, 7-day window, cycle checks               | Done                                           |
| SOC-07 | `/f/CODE` links, AASA and App Links, welcome field 推薦邀請碼（選填）        | Done. Device test of Universal Links: Owner    |
| SOC-08 | Campaign, qualification, mail rewards, milestones, velocity review           | Done. First real campaign needs Owner approval |
| SOC-09 | CMS: campaign drafts, reports, review queue, admin actions                   | Done                                           |

## REL — Phase 0–8 review (Owner request 2026-12-18)

Owner request: verify each proposal, adopt what is worthwhile, skip the rest with a reason. Evidence and verdicts:
[docs/RELEASE_COMPLETION_MATRIX.md](RELEASE_COMPLETION_MATRIX.md).

| ID     | Task                                                                               | Status                                                                 |
| ------ | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| REL-01 | Release completion matrix with evidence columns, no percentages                    | Done                                                                   |
| REL-02 | Read-only audit of the hosted game database against repository 0055                | Done: identical apart from CR line endings in three functions          |
| REL-03 | Draft-only research AI identity (CMS access 0015, API-only role)                   | Done. The Owner creates the user and token by hand                     |
| REL-04 | Google Play native billing                                                         | Deferred with plan: [IAP_GOOGLE_PLAY_PLAN.md](IAP_GOOGLE_PLAY_PLAN.md) |
| REL-05 | Seeded 600 ms fairness re-run                                                      | Done: reproduced; KI-FAIR-01 still open (Owner, ADR 0025)              |
| REL-06 | Manual GitHub Actions workflow for EAS store builds ([EAS_BUILD.md](EAS_BUILD.md)) | In review. Needs the Owner secret EXPO_TOKEN                           |

## AIQ — AI questions live (Owner decision 2026-12-19)

[ADR 0038](adr/0038-ai-questions-live.md).

| ID     | Task                                                                                  | Status          |
| ------ | ------------------------------------------------------------------------------------- | --------------- |
| AIQ-01 | `flags.aiQuestionsLive`: CMS auto-approves AI text imports, API accepts, never ranked | Built · PR open |
| AIQ-02 | Owner turns the switch on in the CMS (功能開關) and publishes a release               | Owner           |
| AIQ-03 | Decide before public launch whether the switch stays on                               | Owner           |

## Release preparation

- REL-CLEAN-01 (in review) — Retire superseded handoffs and verification snapshots. Preserve historical evidence in Git.

## Mobile release review

- WELCOME-01 (in review) — Sign-in screen redesign (Owner request 2026-12-22): full-height stage art, provider buttons in their own colours with their marks, Apple first on iOS, 馬上開玩 at the bottom. Link buttons share the same component. No native run yet.
- MOB-95 (in review) — Sign-in, navigation, settings, match and reward UI, shop image recovery, room topic validation and question reporting.
- SOLO-95 (in review) — Ten-question sessions alongside survival. Five questions per stage, three correct answers required for stage income. No survival leaderboard entry.
- OPS-95 (manual) — Review question reports by question ID and context. Verify the correction and check prior reports before awarding the first eligible linked reporter fifteen gems through official mail. Record the report ID in the approval evidence. No automatic payouts.

## MUS — Licensed soundtrack (Owner request 2026-12-23)

| ID     | Status | Task                                                                                                                          |
| ------ | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| MUS-01 | Built  | Replace the six synthesised music loops with the Kevin MacLeod tracks the Owner chose, and credit them in the app (CC BY 4.0) |

## DUEL-TXT — Text questions in 極限攻防 (Owner request 2026-12-22)

[ADR 0041](adr/0041-duel-text-questions.md).

| ID          | Task                                                                                                    | Status                       |
| ----------- | ------------------------------------------------------------------------------------------------------- | ---------------------------- |
| DUEL-TXT-01 | One rule for ranked 極限攻防: topic tagged `duel` + approved typed question, picture or text; no switch | In review                    |
| DUEL-TXT-02 | Large, evenly wrapped text questions with a gold blank on all match screens                             | In review, no native run yet |
| DUEL-TXT-03 | The topic picker offers eight random ready topics per match                                             | In review                    |

## Adaptive ranked rivals

T05-01, T05-03, T05-04, T05-05 and T05-07 — [Adaptive AI opponents](adr/0047-ranked-rivals.md). Both tracks support opt-in practice when open, with shop-only rival outfits. Ranking and economy approval, device validation and human calibration remain open.

## OWN-1230 — Owner review of 2026-12-30

| ID          | Status | Task                                                                                                                                                                                                                                |
| ----------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OWN-1230-01 | Built  | Host changes the settings and the game mode of an open friend room; members stay seated and confirm 準備 again                                                                                                                      |
| OWN-1230-02 | Built  | 對戰紀錄 on the player page and history page: 30 days kept on the phone, copied from the server after every match                                                                                                                   |
| OWN-1230-03 | Built  | Reward dialog opens on the tap and shakes until the receipt arrives; the daily chest row keeps one size in every state                                                                                                              |
| OWN-1230-04 | Built  | Sounds play in the frame they belong to: players wait rewound, page cues are preloaded, one fanfare per settlement                                                                                                                  |
| OWN-1230-05 | Built  | New 讓我考考你 opening on one timeline; full avatar in the home HUD; 保存 key in the wardrobe; poster names centred; copy fixes                                                                                                     |
| OWN-1230-06 | Built  | 取名字: a new player is asked for a name once, on the lobby after the first sign-in, before the other welcome windows                                                                                                               |
| OWN-1230-07 | Built  | Remove art, snapshot documents and styles that nothing refers to any more; the home hint says what the red button does                                                                                                              |
| OWN-1230-08 | Done   | 逛三園 pays as a friend room; 經典十題 3 a right answer; survival never pays less than its answers; two free name changes                                                                                                           |
| OWN-1230-09 | Built  | Tabs open with content ready; sheets fade their shade; the storage note on the match log is gone                                                                                                                                    |
| OWN-1230-10 | Built  | 檢舉玩家 and 封鎖 on every player page, CMS page 玩家檢舉 with a decision, nickname filter with an Owner word list                                                                                                                  |
| OWN-1230-11 | Built  | 402 prompts over 65 characters get a shorter wording once, answers untouched; writing rules for new questions, checked on import                                                                                                    |
| OWN-1231-01 | Built  | Pre-submission review: return to a running match after the app was closed, terms on the sign-in page, no store page while nothing can be bought, restore purchases, privacy manifest data types, update button, tablet topic covers |
| OWN-1231-02 | Built  | Email sign-in and binding with a 6-digit code (ADR 0051); hidden until the Owner connects the mail sender and publishes `auth.providers.email`                                                                                      |
| OWN-1231-03 | Built  | Supabase sign-in data of a deleted account goes after 14 days (ADR 0050, migration 0073); the app names the date from which the same method works again                                                                             |
| OWN-1231-04 | Built  | A deleted account can be restored for 14 days by signing in again; a mail names the last moment and the support address (ADR 0050)                                                                                                  |
| OWN-0101-01 | Built  | 設定總覽: all settings on one CMS page with Chinese names, search, one save and the publish (docs/SETTINGS_BOARD.md)                                                                                                                |

## FIN and PUSH — 決勝時刻, one more game and push notifications (Owner request 2026-12-31)

| ID      | Status | Task                                                                                                                                     |
| ------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| FIN-01  | Built  | 最終題 and 決勝局 called out across the screen before the clock starts, house lights down, heartbeat in the last three seconds           |
| FIN-02  | Built  | 逆轉勝 for a win from behind in 快答 and 極限攻防; a clean sheet or a star won on the last answer in solo games                          |
| FIN-03  | Built  | One line over 再排一場 and 再挑戰: wins to the next tier, the winning streak, the next star                                              |
| PUSH-01 | Built  | Migration 0074, device registration, scheduled sending with receipts ([ADR 0049](adr/0049-push-notifications.md)). Off until switched on |
| PUSH-02 | Built  | CMS 推播通知 and 推播設定: texts, times, audience, limits, test send, results, main switch                                               |
| PUSH-03 | Built  | App: permission asked once after a game, 設定 → 通知, a tap opens the room or page                                                       |
| PUSH-04 | Open   | Owner: Apple push key, Firebase project, privacy policy and store forms ([steps](PUSH_NOTIFICATIONS.md)), then a test on real phones     |
