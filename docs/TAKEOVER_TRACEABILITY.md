# Takeover traceability matrix (Owner spec of 2026-12-17, Option A)

Single matrix for the 2026-12-17 takeover spec. It reconciles [V5_V6_HANDOFF](V5_V6_HANDOFF.md),
[FINAL_COMPLETION_TRACKER](FINAL_COMPLETION_TRACKER.md), [V5_IMPLEMENTATION_TRACKER](V5_IMPLEMENTATION_TRACKER.md),
[DATABASE_ARCHITECTURE_V6](DATABASE_ARCHITECTURE_V6.md), [KNOWN_ISSUES](KNOWN_ISSUES.md),
[OWNER_ACTION_REQUIRED](OWNER_ACTION_REQUIRED.md) and the area documents linked per row. Older per-requirement rows
stay in [REQUIREMENT_TRACEABILITY](REQUIREMENT_TRACEABILITY.md). Update the row in the same commit that changes it.

Rules: documentation alone is not implementation, and a green CI run for an older commit is not evidence for a newer
one. Evidence below names the test or file; "isolated" means local PostgreSQL 16 or CI, never a hosted database.

| Class                        | Meaning                                                                       |
| ---------------------------- | ----------------------------------------------------------------------------- |
| IMPLEMENTED AND VERIFIED     | Code exists and an automated test on this branch exercises the criterion      |
| IMPLEMENTED BUT NOT VERIFIED | Code exists; nothing exercises it yet                                         |
| PARTIALLY IMPLEMENTED        | Some of the requirement exists; the gap is listed                             |
| NOT IMPLEMENTED              | No code                                                                       |
| FAILED                       | A test or measurement contradicts the requirement                             |
| OWNER ACTION REQUIRED        | Engineering is done; the rest needs Owner accounts, devices, money, decisions |
| EXPLICITLY OUT OF SCOPE      | Excluded by the spec (§17)                                                    |

Branch: `feat/database-architecture-v6` (PR #52). Baseline at takeover: `8f9dd5a` (29 commits ahead of main
`40156d6`; PR #51 `19e2c9a` is an ancestor).

## §4 Custom redemption codes

| Requirement                                                                           | Class                               | Evidence / gap                                                                                                                          |
| ------------------------------------------------------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Public reusable, limited, single-use generated, bulk generation                       | IMPLEMENTED AND VERIFIED            | `redemption.db.test.ts` (drafts, batches ≤10,000, uniqueness)                                                                           |
| Purposes event / new-player / community / partner (+compensation)                     | IMPLEMENTED AND VERIFIED            | `RedeemDraftZ`; NEW_PLAYER age window tested                                                                                            |
| Request → independent approval → activate; pause; cancel                              | IMPLEMENTED AND VERIFIED            | admin `redeem_*` actions; self-approval and edited-draft refusals tested; solo mode blocked                                             |
| Dates, total and per-player limits, eligibility, budgets                              | IMPLEMENTED AND VERIFIED            | every rejection reason tested with fresh players; DB CHECKs refuse over-issuance                                                        |
| Reward preview, usage stats, abuse monitoring                                         | PARTIALLY IMPLEMENTED               | stats route (counts, pace, budgets left, batches, locked players); admin request preview uses server facts. No dashboard panel yet (§7) |
| Emergency pause wins races                                                            | IMPLEMENTED AND VERIFIED            | pause-first race test                                                                                                                   |
| Versioned HMAC, raw code never stored or logged                                       | IMPLEMENTED AND VERIFIED            | key rotation test; raw-code scan of audit, idempotency, admin requests, codes, redemptions                                              |
| Never trust client rewards, balances, actor ids or roles                              | IMPLEMENTED AND VERIFIED            | body is `{code}` only; strict schema                                                                                                    |
| Mobile entry, normalisation, confirm, success/failure, history, retry, account switch | IMPLEMENTED AND VERIFIED (logic)    | `redeem.logic.test.ts`; `app/redeem.tsx`. Native device run: OWNER ACTION REQUIRED                                                      |
| 100 and 1,000 concurrent real-flow redemptions, zero over-issuance or duplicates      | IMPLEMENTED AND VERIFIED            | authenticated `/v1/me/redeem` through RLS, 100 on a 40-use code, 1,000 across 200 single-use codes and a 600-limit public code          |
| Response loss, retries                                                                | IMPLEMENTED AND VERIFIED            | idempotent replay test; mobile keeps the key on network failure                                                                         |
| Recovery after restore                                                                | PARTIALLY IMPLEMENTED               | economy schema is in the backup; a restore drill with redemption rows is not yet run (§11)                                              |
| Directus campaign workflow                                                            | IMPLEMENTED BUT NOT VERIFIED (live) | `ka_redeem_campaigns`, `/quizman/redeem/*` routes, access 0005; `node --test` only. Real Directus run open                              |
| Store policy separated, iOS denied, no gems                                           | IMPLEMENTED AND VERIFIED            | iOS/missing-platform refusals tested; Apple 3.1.1 and Google Play Payments cited in REDEMPTION.md                                       |
| Platform authority beyond a client header                                             | OWNER ACTION REQUIRED               | ADR 0027 says an asserted platform is not sufficient; Owner decides or approves a verifiable signal                                     |
| Production activation                                                                 | OWNER ACTION REQUIRED               | flag off, 0048 not hosted, no HMAC secret                                                                                               |

## §5 Announcements

| Requirement                                                                               | Class                        | Evidence / gap                                     |
| ----------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------------- |
| Lobby preview, keyset paging, release-aware ETag, read receipts (0047)                    | IMPLEMENTED AND VERIFIED     | handoff; announcement DB tests                     |
| Typed categories, priority/pinning, schedule/expiry, audience, platform/version targeting | IMPLEMENTED AND VERIFIED     | 0049; `announcements-v2.db.test.ts`                |
| Emergency withdrawal across releases and rollback; restore with second person             | IMPLEMENTED AND VERIFIED     | `announcements-v2.db.test.ts`                      |
| Banner, center, pinned shelf, detail, urgent dialog, media and safe actions (app)         | IMPLEMENTED BUT NOT VERIFIED | `announcements.test.ts`, mobile tsc; no device run |
| Directus fields, save validation, audience preview line, approval via release             | IMPLEMENTED BUT NOT VERIFIED | `announcements.test.js`; no real Directus run      |
| Migration 0049 on hosted database                                                         | OWNER ACTION REQUIRED        | additive; not applied                              |

## §6 Reward mailbox

| Requirement                                                  | Class                        | Evidence / gap                                                        |
| ------------------------------------------------------------ | ---------------------------- | --------------------------------------------------------------------- |
| Shared campaigns, claim, Claim All, history, badge counts    | IMPLEMENTED AND VERIFIED     | mail DB tests; `GET /v1/me/mail/history`; `mail-v2.db.test.ts`        |
| Official/event/compensation/individual/global/targeted types | IMPLEMENTED AND VERIFIED     | kinds plus USER_LIST, broadcasts and COHORT (0050)                    |
| Campaign budget, preview, scheduling, cancel, reports        | IMPLEMENTED AND VERIFIED     | 0050 spend counter; `campaignStats` preview and report; DB tests      |
| Directus campaign fields, report line, access 0006           | IMPLEMENTED BUT NOT VERIFIED | `mail.test.js`; real Directus run open                                |
| App reward history and used-up budget message                | IMPLEMENTED BUT NOT VERIFIED | `mail.test.ts`; device run open                                       |
| Concurrency, response loss, repeat delivery, deletion        | IMPLEMENTED AND VERIFIED     | `mail-v2.db.test.ts` (24 concurrent claims vs budget, replay, freeze) |
| Rollback of a mistaken reward                                | IMPLEMENTED AND VERIFIED     | `grant_clawback` (clawback DB tests)                                  |
| Backup and restore drill with mail data                      | NOT IMPLEMENTED              | §11                                                                   |
| Migration 0050 on hosted database                            | OWNER ACTION REQUIRED        | additive; not applied                                                 |

## §7 Directus admin and LiveOps

| Requirement                                                       | Class                                    | Evidence / gap                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard with exact DAU/MAU, estimates marked                    | IMPLEMENTED AND VERIFIED (local runtime) | 0051 activity days and aggregate, job, signed route, `ana_activity`, dashboard 「活躍玩家」, access 0007; DB and hook tests; real Directus 12.7 run reads the LATEST row through the signed API with 精確 / 估計（下限） labels (`services/api/test/directus-liveops.cms.test.ts`, CI step). Hosted render needs 0051 applied                                                                         |
| Typed schema-driven config editors with validation and rollback   | IMPLEMENTED AND VERIFIED (local runtime) | `ka_config_fields`: 299 typed fields generated from the zod schema (`config-fields.json`, CI staleness gate), bounds, choices, required reason, "use default" reset; API whole-config check still applies. Real Directus run: allowed edit, out-of-range, missing reason, invalid combination and reset. Rollback = release rollback (existing)                                                       |
| Real Directus auth, least privilege for Owner and GameOps         | IMPLEMENTED AND VERIFIED (local runtime) | Real Directus 12.7 sign-in (Owner with TFA), GameOps refused on a high-risk group and on editor metadata, Owner allowed, Support refused on config, editor and analytics, Support limited to its request list and own profile. Hosted CMS check remains (KI-CMS-02)                                                                                                                                   |
| Directus has no Game DB credentials                               | IMPLEMENTED AND VERIFIED                 | signed `/internal/*` only (invariant 5)                                                                                                                                                                                                                                                                                                                                                               |
| Core licence permission limitation resolved without paid services | IMPLEMENTED AND VERIFIED (local runtime) | Directus without a licence refuses all 45 field, row and validation rules. `ka-publish` now installs the plain rows and enforces the declared rules itself (`src/guard.js`, 16 tests); with a licence the rules are native and the guard steps aside. Real Core run passes. The Grant licence is still needed for more than 25 collections and 3 seats (KI-CMS-03)                                    |
| Migration 0051 on hosted database                                 | OWNER ACTION REQUIRED                    | additive; not applied                                                                                                                                                                                                                                                                                                                                                                                 |
| Extension packaging rehearsal                                     | IMPLEMENTED AND VERIFIED                 | CI starts real Directus 12.7 from exactly the embedded files the CMS Worker syncs to R2 (hook, schema and the candidate review module) and exercises login, the signed review and export routes and App bundling (`e2e-candidate-review.mjs`, `DIRECTUS_FIXTURE_FROM_EMBED=1`); sync of both managed folders unit-tested. The first hosted container start after an authorized deploy is OWNER ACTION |

## §8–§9 Category Survival V2 and anti-repetition

| Requirement                                                                | Class                        | Evidence / gap                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Consensus → candidate → Directus review                                    | IMPLEMENTED AND VERIFIED     | moderation bridge tests, real Directus check (handoff)                                                                                                                                                                                                                                                                                                                                                                                                      |
| Approved bank → versioned private R2 artifact → new rooms; pinned versions | IMPLEMENTED AND VERIFIED     | Directus hand-off export (Owner-only, audited, read-only) → `merge-candidates` next version → `export-private-banks` with prior manifest → digest switch by a human. Real PG test candidate-export.db.test.ts closes the loop (new rooms pin v4, v3 still exact-resolvable, candidates untouched); CLI chain test merge-candidates-cli.test.ts. Upload to the hosted private R2 and the digest switch stay OWNER ACTION REQUIRED; no auto-publish by design |
| Anti-repetition audit                                                      | IMPLEMENTED AND VERIFIED     | `audit:repetition` model audit of the production selector and bounds test on five seeds (repetition-audit.test.ts); report in reports/anti-repetition-audit.md; real-PG exposure paths in v5-postgres.db.test.ts. Room familiarity trade-off at high seen share recorded for the Owner                                                                                                                                                                      |
| Themes via catalog through cold start                                      | IMPLEMENTED BUT NOT VERIFIED | Catalog, purchase, equip and reset on real PG (v5-postgres); mobile cache restore-on-restart unit test (v5-mobile.test.ts). Native cold-start witness on both platforms is OWNER ACTION REQUIRED (device)                                                                                                                                                                                                                                                   |

## §10 Database DB-01..DB-12

Per-item classes and evidence are in [DATABASE_ARCHITECTURE_V6, "Status by item"](DATABASE_ARCHITECTURE_V6.md#status-by-item-2026-12-17).
All figures are synthetic and local; no hosted benchmark has been run.

| Class                        | Items                      |
| ---------------------------- | -------------------------- |
| IMPLEMENTED AND VERIFIED     | DB-03, DB-07, DB-08, DB-10 |
| IMPLEMENTED BUT NOT VERIFIED | DB-04, DB-11 (hosted gate) |
| PARTIALLY IMPLEMENTED        | DB-01, DB-05, DB-06, DB-12 |
| NOT IMPLEMENTED              | DB-02, DB-09 (by decision) |

## §11 Account deletion and disaster recovery

| Requirement                                        | Class                    | Evidence / gap                                                                                                                    |
| -------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Atomic tombstone and scrub                         | IMPLEMENTED AND VERIFIED | deletion DB tests                                                                                                                 |
| Durable deletion intent, realtime access fence     | IMPLEMENTED AND VERIFIED | account-deletion-boundary, realtime-deletion-chain DB tests                                                                       |
| Supabase Auth user deletion and session revocation | OWNER ACTION REQUIRED    | needs an approved project-scoped credential; app JWTs are already denied by the Game API                                          |
| Restore cannot revive private data                 | IMPLEMENTED AND VERIFIED | dr-deletion-replay.db.test.ts: production backup job, Owner restore tool, signed journal, replay, deletion job on the real schema |
| Journal export cadence, storage and key custody    | OWNER ACTION REQUIRED    | OWNER_ACTION_REQUIRED.md §2                                                                                                       |
| Hosted restore drill                               | OWNER ACTION REQUIRED    | isolated non-production target only; never the live database                                                                      |

## §12 Ranked fairness

| Requirement                                | Class                                 | Evidence / gap                                                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Legacy ranked at 600 ms within 5.00 pp     | FAILED                                | MC 5.39, text 5.20 (KI-FAIR-01); pinned by ranked-fairness-gate.test.ts, threshold unchanged                                                                                                                                  |
| `fairness-v1` candidate within 5.00 pp     | IMPLEMENTED AND VERIFIED (simulation) | MC 4.66, text 4.03 rerun on every test run (ranked-fairness-gate.test.ts); baseline report byte-identical on 2026-12-17; resolver and default-off checks (ranked-scoring.test.ts); friend rooms unchanged (room-core.test.ts) |
| Current ranked version kept until approved | IMPLEMENTED AND VERIFIED              | `ranked.scoringVersion` absent by default; only an Owner-approved release opts in                                                                                                                                             |
| Real network and device acceptance         | OWNER ACTION REQUIRED                 | Taiwan 600 ms run on devices                                                                                                                                                                                                  |

## §13 AdMob and RevenueCat

| Requirement                                                                                                | Class                    | Evidence / gap                                                                                                        |
| ---------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Server side: SSV signature, unit binding, one transaction per session, reward recovery                     | IMPLEMENTED AND VERIFIED | ssv.test.ts, admob-ssv.test.ts, liveops.db.test.ts (AdMob transaction per bound session), liveops-ops.db.test.ts      |
| Server side: store webhook grant, replay, refund first or simultaneous, refund debt, club and starter pack | IMPLEMENTED AND VERIFIED | economy.db.test.ts, liveops.db.test.ts on real PostgreSQL                                                             |
| AdMob dashboard SSV verification, RevenueCat sandbox purchase/restore/refund on devices                    | OWNER ACTION REQUIRED    | sandbox accounts and registered test devices; ADS_AND_IAP_INTEGRATION_STATUS.md. Live ads and real purchases stay off |

## §14 CI

| Requirement                                             | Class                        | Evidence / gap                                                                                                                                                                                                           |
| ------------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| checks, security, mobile, android, ios on the final SHA | PARTIALLY IMPLEMENTED        | 8f9dd5a: four passed, ios in progress at takeover; re-run on each push                                                                                                                                                   |
| Docker Hub PostgreSQL pull authentication               | OWNER ACTION REQUIRED        | The CI PostgreSQL image is pinned by digest and pulled anonymously; no rate-limit failure was seen in the takeover runs. Authenticated pulls need an Owner-created Docker Hub access token stored as a repository secret |
| iOS architecture, timing, caching                       | IMPLEMENTED BUT NOT VERIFIED | Run 8f9dd5a compiled arm64 and x86_64 (611 compile tasks each, xcodebuild 29 min 43 s). The compile check now builds arm64 only on the Apple silicon runner; EAS store builds are unaffected. No cache was added         |

## §15–§16 Migrations, deployment and store

| Requirement                                         | Class                    | Evidence / gap                                                                                      |
| --------------------------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------- |
| Game migrations 0041–0044, 0046–0051 on isolated PG | IMPLEMENTED AND VERIFIED | `pnpm test:db` (73 files); bundle check                                                             |
| 0045 kept out of the bundle                         | IMPLEMENTED AND VERIFIED | synthetic-only script                                                                               |
| CMS access 0004/0005 upgrade from a CMS at 0003     | IMPLEMENTED AND VERIFIED | access.test.js upgrade tests; real Directus 12.7 in CI applies access 0001–0008 on a fresh database |
| Hosted migration, hosted CMS access, deployment     | OWNER ACTION REQUIRED    | OWNER_ACTION_REQUIRED.md §2, §6, §7                                                                 |
| Store readiness                                     | OWNER ACTION REQUIRED    | STORE_LAUNCH_PREP.md; not claimed                                                                   |

## §17 Exclusions

Spectator, Topic Voting, co-op, word chain, paid loading themes, offline, V7, market pools, unapproved economy or
scoring changes and paid infrastructure: **EXPLICITLY OUT OF SCOPE.** Category Survival consensus voting stays in scope.
