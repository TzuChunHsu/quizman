# Requirement traceability (v1.5 plan §14, §17, §18, §19.8)

All 157 checklist IDs of the v1.5 candidate plan (83 in §14.1, 25 in §14.2, 22 in §17, 14 in §18, 13 in §19.8),
with the audit status on 2026-12-10, the evidence, and what is missing. Since 2026-12-11 the full plan is in
[specifications/](specifications/Knowledge_Arena_v1.5_Complete_Development_Plan.md); requirement text here is
abbreviated. Work status for planning is in [TASKS.md](TASKS.md); defects are in
[KNOWN_ISSUES.md](KNOWN_ISSUES.md).

**No ID is Owner-approved.** A status describes the implementation and its evidence only.

| Status          | Meaning                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------- |
| PASS            | Every acceptance criterion of the row is covered by a passing automated test or recorded local evidence in this repo |
| PARTIAL         | Implemented; some criteria covered, others missing or needing staging, devices or people (listed)                    |
| FAIL            | A known defect contradicts the requirement (from a test or the code review; see the KI id)                           |
| NOT IMPLEMENTED | No code or artefact, or only documentation/placeholders; includes Owner/external work                                |
| NOT VERIFIED    | Code exists but nothing has exercised it against the acceptance criteria                                             |

Totals: PASS 25 · PARTIAL 84 · FAIL 6 · NOT IMPLEMENTED 41 · NOT VERIFIED 1.

## §14.1 T00 — Product freeze & design

| ID     | P   | Requirement (short)                                | Status          | Evidence → gap                                                                                                                        |
| ------ | --- | -------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| T00-01 | P0  | One active product spec, change log, ADR status    | PARTIAL         | `PRODUCT_PLAN.md` pointer, ADRs 0001–0014 proposed → plan kept out (repo public), no change log/issue template                        |
| T00-02 | P0  | Locale, region, age, modes, guest rights sign-off  | PARTIAL         | Guest rights decided 2026-12-11 (`GUEST_POLICY.md`) → locale, region, age, modes sign-off                                             |
| T00-03 | P0  | `GAME_RULES.md` + golden fixtures (118/2900/17200) | PASS            | `GAME_RULES.md`; `classic.test.ts`, `pvp.test.ts`                                                                                     |
| T00-04 | P0  | Scoring simulation incl. RTT, late arrival         | PARTIAL         | `reports/simulation.md` (fixed seed) → late-arrival/correlation models missing; RTT gate missed (KI-FAIR-01)                          |
| T00-05 | P0  | `ECONOMY.md`, caps, budget, inflation              | PARTIAL         | `ECONOMY.md`, archetype simulation → budget/inflation targets, sign-off                                                               |
| T00-06 | P0  | Wireframes / clickable prototype                   | PARTIAL         | Working screens with campus theme (`UI_DESIGN.md`), rendered on an Android emulator → no wireframes/prototype, no physical-device run |
| T00-07 | P0  | Architecture ADRs, threat model                    | PASS            | ADRs, `THREAT_MODEL.md`, `ARCHITECTURE.md`, `SECURITY_AUDIT.md`                                                                       |
| T00-08 | P0  | Budget, content plan, accounts, Directus licence   | NOT IMPLEMENTED | Owner (KI-CMS-03)                                                                                                                     |

## §14.1 T01 — Foundation

| ID     | P   | Requirement (short)                                 | Status          | Evidence → gap                                                                                      |
| ------ | --- | --------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------- |
| T01-01 | P0  | Private repo, workspace, strict TS, lint, lockfiles | PARTIAL         | All checks pass from clean install → repository is **public** (KI-SEC-03)                           |
| T01-02 | P0  | Expo dev build boots on real devices                | PARTIAL         | Emulator APK built and ran (Codex) → no physical device, no iOS build                               |
| T01-03 | P0  | Hono + zod, requestId, errors, health, 4xx          | PARTIAL         | API tests → staging smoke                                                                           |
| T01-04 | P0  | Supabase local + staging, migrations, RLS, roles    | PARTIAL         | Migrations, RLS test, rebuild from empty → staging                                                  |
| T01-05 | P0  | Hyperdrive transaction POC, Taiwan latency          | NOT IMPLEMENTED | Needs Cloudflare + hosted Postgres                                                                  |
| T01-06 | P0  | Directus compose, own DB, Access/MFA, backup        | PARTIAL         | Separate DB, pinned image, no game-DB credential → Access/Tunnel, MFA, restore drill, patched image |
| T01-07 | P0  | One-question release POC with replay/rollback       | PARTIAL         | `reports/e2e-publish.txt`, `ops.db` → staging run                                                   |
| T01-08 | P0  | CI checks, scans, staging/prod approval             | PARTIAL         | `.github/workflows/ci.yml` → branch protection, deploy approvals, image scan in CI                  |
| T01-09 | P0  | R2 drafts/public assets, signed upload, MIME/size   | PARTIAL         | Signed media URLs tested → R2, upload signing, file checks                                          |
| T01-10 | P0  | Native OAuth/IAP SDK spike, domains, sandbox        | NOT IMPLEMENTED | Devices/accounts                                                                                    |

## §14.1 T02-A — Content / Directus

| ID      | P   | Requirement (short)                                   | Status          | Evidence → gap                                                                                       |
| ------- | --- | ----------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------------------- |
| T02A-01 | P0  | CMS collections rebuildable                           | PASS            | `bootstrap.mjs`, 18 collections verified on 12.7.0 (Codex)                                           |
| T02A-02 | P0  | Staff roles + MFA, negative tests                     | NOT IMPLEMENTED | `schema/roles.json` describes them; policies not created or tested (KI-CMS-02)                       |
| T02A-03 | P0  | CSV/JSON import, AI-draft schema, duplicates, sources | PARTIAL         | `qb:import-csv`, validator, `origin` field, tests → no CMS loader, origin lost in CMS (KI-QB-01)     |
| T02A-04 | P0  | Review, batch publish, immutable manifest, rollback   | PASS (local DB) | CAS/rollback/replay tested; edit identity fixed (KI-REV-01, ADR 0017, `publish-identity.db.test.ts`) |
| T02A-05 | P0  | Release query, selection, exposure, retirement        | PARTIAL         | `selection.test.ts`, `POOL_UNAVAILABLE` → validity window/verification age ignored (KI-REV-07)       |
| T02A-06 | P0  | 100 verified questions, 5 topics                      | NOT IMPLEMENTED | 10 unverified samples + synthetic content only (KI-QB-02)                                            |
| T02A-07 | P1  | Content stats and report queue                        | NOT IMPLEMENTED | P1                                                                                                   |

## §14.1 T02-B — Identity, economy, ops

| ID      | P   | Requirement (short)                           | Status  | Evidence → gap                                                                                                        |
| ------- | --- | --------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| T02B-01 | P0  | Google/Facebook/Apple login, JWT checks, PKCE | PARTIAL | JWT issuer/aud/expiry checks tested → provider login (buttons + PKCE exist) never run against providers or on devices |
| T02B-02 | P0  | Profiles, nicknames, guests, linking          | PARTIAL | Nickname/guest tests, existing-account link choice (`account-link.test.ts`) → multi-device and OAuth device test      |
| T02B-03 | P0  | Wallet/ledger, 100 concurrent, reconciliation | PASS    | `economy.db` (100 concurrent exchanges, Σdelta = balance − debt)                                                      |
| T02B-04 | P0  | Idempotency store, same key/different payload | PARTIAL | Store tested → header scope on other routes (KI-REV-04, ADR 0014)                                                     |
| T02B-05 | P0  | Settlement contract, Taipei day counters      | PARTIAL | Day-key boundary unit test → no DB cross-midnight concurrency test                                                    |
| T02B-06 | P0  | Ops projection, restricted admin action       | PARTIAL | Projection/tombstone, ban via approval → stale projection must not authorise payments untested                        |

## §14.1 T03 — Single player

| ID     | P   | Requirement (short)                                   | Status  | Evidence → gap                                                                                                                                 |
| ------ | --- | ----------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| T03-01 | P0  | Pure engine, golden 118                               | PASS    | `classic.test.ts`                                                                                                                              |
| T03-02 | P0  | REST run lifecycle, revision, deadlines, locks        | PARTIAL | `solo.db` (replay, wrong id, timeout, IDOR); emulator classic run after fixing the client `REVEAL`/timeout handling (KI-EMU-01) → multi-device |
| T03-03 | P0  | Solo UI on iOS/Android                                | PARTIAL | Screens + campus report card → no device run of the current UI                                                                                 |
| T03-04 | P0  | Results, first clear/3 stars, XP, PB, single reward   | PARTIAL | `solo.db` → finished-run reload lacks reward breakdown (KI-REV-06)                                                                             |
| T03-05 | P0  | Revive 30/60, 120 s, atomic, races                    | PASS    | `solo.db`, engine tests; price now server-only                                                                                                 |
| T03-06 | P0  | Checkpoint every 3 levels, caps, cross-day, replay    | PARTIAL | Engine + `solo.db` → cross-day DB test missing                                                                                                 |
| T03-07 | P0  | Timeouts, idle sweep, one active run, pool exhaustion | PASS    | `solo.db`, `economy.db` (50 concurrent creates → 1 run)                                                                                        |
| T03-08 | P0  | Fever/audio/haptics, loading/error, offline           | PARTIAL | Fever badge, haptics, states → no audio assets (KI-UX-04), device run                                                                          |

## §14.1 T04 — Rooms & realtime

| ID     | P   | Requirement (short)                                 | Status  | Evidence → gap                                                                                                                                                                                                                                                   |
| ------ | --- | --------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T04-01 | P0  | WS schemas, tickets, codes, invite hash, rate limit | PASS    | `matches.db`, `ops.db` rate limiter                                                                                                                                                                                                                              |
| T04-02 | P0  | Room state machine 2–12, host transfer, TTL         | PASS    | `room-core.test.ts`                                                                                                                                                                                                                                              |
| T04-03 | P0  | Durable checkpoints, hibernation, alarms            | PARTIAL | Phase 2 saves state, effects and alarm before fan-out (`room-do.test.ts`, unit level, KI-REV-03); NOT VERIFIED under real eviction or staging                                                                                                                    |
| T04-04 | P0  | Shared start, LOCKED/REVEAL, no early key           | PASS    | `room-core.test.ts` (both locked → immediate REVEAL, LOCKED has no content)                                                                                                                                                                                      |
| T04-05 | P0  | Settlement inbox, unique match, retry, dead-letter  | PARTIAL | Inbox + unique id tested → dead-letter alerting, PG pause/DO restart drills                                                                                                                                                                                      |
| T04-06 | P0  | Lobby UI, share link, Universal/App Links, fallback | PARTIAL | Lobby, invite page, AASA/assetlinks tests → real links need domain + builds                                                                                                                                                                                      |
| T04-07 | P0  | 30 s reconnect, seq, host offline                   | PARTIAL | Core reconnect tests; ticket renewal (`matches.db` reconnect tickets), full snapshot and sequence fix (realtime + mobile tests); emulator reconnect after a realtime restart → host offline and multi-player reconnect on devices; server save ordering (T04-03) |
| T04-08 | P0  | Friend rewards, valid match, 50/day                 | PASS    | `matches.db`, room-core                                                                                                                                                                                                                                          |
| T04-09 | P0  | 6 emotes, cooldown, cap, mute/block/report          | PASS    | `room-core.test.ts`; `shouldShowEmote` (mute) in mobile tests; block/report routes                                                                                                                                                                               |

## §14.1 T05 — Ranked

| ID     | P   | Requirement (short)                              | Status  | Evidence → gap                                                                                                                                                         |
| ------ | --- | ------------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T05-01 | P0  | Matchmaker queue, widening, cancel race, no bots | PARTIAL | Phase 2 checks season, release and schedule each tick before pairing and persists the handoff (`matchmaker-do.test.ts`, KI-REV-02); NOT VERIFIED on staging or devices |
| T05-02 | P0  | 10-question rules, speed boundaries, max 17,200  | PASS    | `pvp.test.ts` boundaries 2,999/3,000/…                                                                                                                                 |
| T05-03 | P0  | Elo 1000/K32, one transaction, season binding    | PASS    | `elo.test.ts`, `matches.db` settlement                                                                                                                                 |
| T05-04 | P0  | Forfeit, no-show, void, idempotent settlement    | PASS    | `room-core.test.ts`, `matches.db`                                                                                                                                      |
| T05-05 | P0  | Ranked UI, result breakdown                      | PARTIAL | Ranked screen, per-mode cards with schedule → breakdown polish, device run                                                                                             |
| T05-06 | P0  | Leaderboards, ties, cache, EXPLAIN               | PARTIAL | Ties/cache, guests off every board → EXPLAIN on real volume; banned filter on `proposal/boards-skip-banned` (KI-RULE-01)                                               |
| T05-07 | P0  | Fairness evaluation against the T00 gate         | FAIL    | Simulation 5.39/5.20 pp > 5.00 pp at 600 ms (KI-FAIR-01); gate not relaxed; ADR 0009 open                                                                              |

## §14.1 T06 — Shop & live ops

| ID     | P   | Requirement (short)                          | Status  | Evidence → gap                                                                                                                         |
| ------ | --- | -------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| T06-01 | P0  | Items, price versions, quotes, inventory     | PASS    | `economy.db`                                                                                                                           |
| T06-02 | P0  | Atomic purchase, 100 concurrent → one charge | PASS    | `economy.db.test.ts`: 100 concurrent purchases → one order, one charge, ledger invariant; key replay consistent (local DB, 2026-12-11) |
| T06-03 | P0  | Shop/revive UX, prices with balance, replay  | PARTIAL | Shop, revive sheet, 再來一局 with real cost → device review                                                                            |
| T06-04 | P0  | Cosmetics and effects, server sends ids only | PARTIAL | Ids only, effects switchable → art (KI-UX-05)                                                                                          |
| T06-05 | P0  | Shop/config publish, projections             | PARTIAL | Local publish + projections → staging                                                                                                  |
| T06-06 | P0  | Ban/compensation request → approve → execute | PASS    | `ops.db` admin tests (API side)                                                                                                        |
| T06-07 | P0  | Feature flags, rollback, in-flight behaviour | PASS    | `ops.db` kill-switch tests                                                                                                             |

## §14.1 T07 — IAP, account, compliance

| ID     | P   | Requirement (short)                            | Status          | Evidence → gap                                                                                                  |
| ------ | --- | ---------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------- |
| T07-01 | P0  | Store SKUs, RevenueCat mapping                 | NOT IMPLEMENTED | Accounts (placeholders in `app.json`)                                                                           |
| T07-02 | P0  | Webhook auth, inbox, unique transaction        | PASS            | `economy.db` IAP test                                                                                           |
| T07-03 | P0  | Pending/deferred/cancel, purchase status query | PARTIAL         | App polls balance → sandbox flows                                                                               |
| T07-04 | P0  | Refunds incl. refund-before-purchase, debt     | FAIL            | Debt path tested; refund before purchase ignored (KI-REV-05, code review)                                       |
| T07-05 | P0  | Delete account, external page, session revoke  | PARTIAL         | In-app deletion, tombstone → web deletion page, Supabase session revocation, typed-answer retention (KI-SEC-04) |
| T07-06 | P0  | Privacy, terms, ratings, data safety           | NOT IMPLEMENTED | Legal/Owner                                                                                                     |

## §14.1 T08 — QA, security, performance, beta

| ID     | P   | Requirement (short)                          | Status          | Evidence → gap                                                                                |
| ------ | --- | -------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------- |
| T08-01 | P0  | All suites + Maestro device flows            | PARTIAL         | All automated suites pass → Maestro/device flows ([DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md)) |
| T08-02 | P0  | Security tests, critical/high block release  | PARTIAL         | `SECURITY_AUDIT.md`; open High items and image findings block release                         |
| T08-03 | P0  | Realtime fault injection                     | NOT IMPLEMENTED | Staging                                                                                       |
| T08-04 | P0  | Load 100 → 1,000 → 5,000 CCU                 | NOT IMPLEMENTED | Staging + budget                                                                              |
| T08-05 | P0  | RTT/weak network/devices/accessibility       | NOT IMPLEMENTED | Device plan written, not run                                                                  |
| T08-06 | P0  | Backup/restore drills, RPO/RTO               | NOT IMPLEMENTED | Hosted DBs                                                                                    |
| T08-07 | P0  | 3,000–5,000 reviewed questions, 12–15 topics | NOT IMPLEMENTED | Editorial (KI-QB-02)                                                                          |
| T08-08 | P0  | TestFlight / Play closed testing             | NOT IMPLEMENTED | Stores                                                                                        |
| T08-09 | P0  | Dashboards and alerts                        | NOT IMPLEMENTED | Hosting                                                                                       |

## §14.1 T09 — Release & operations

| ID     | P   | Requirement (short)                          | Status          | Evidence → gap                                                             |
| ------ | --- | -------------------------------------------- | --------------- | -------------------------------------------------------------------------- |
| T09-01 | P0  | Production environment, secrets, smoke       | NOT IMPLEMENTED | Unsafe production config is refused at startup (unit test); no environment |
| T09-02 | P0  | Store metadata, screenshots, review accounts | NOT IMPLEMENTED | Owner                                                                      |
| T09-03 | P0  | Store submission, compatible migrations      | NOT IMPLEMENTED | Forward-only checksummed migrations exist                                  |
| T09-04 | P0  | Staged rollout, kill switches                | PARTIAL         | Flags/kill switches tested → rollout process                               |
| T09-05 | P0  | Operations runbooks                          | NOT IMPLEMENTED | Owner                                                                      |
| T09-06 | P1  | P1 roadmap                                   | NOT IMPLEMENTED | P1                                                                         |

## §14.2 Additions

| ID      | P   | Requirement (short)                                        | Status          | Evidence → gap                                                                                                                                                        |
| ------- | --- | ---------------------------------------------------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T00-09  | P0  | Market research, competitor play-tests, interviews         | NOT IMPLEMENTED | Owner                                                                                                                                                                 |
| T00-10  | P0  | Review all new rules with golden fixtures                  | PARTIAL         | Rules as config + golden tests → Owner review per value                                                                                                               |
| T00-11  | P0  | Platform policy matrix for codes                           | NOT IMPLEMENTED | Owner/legal; custom codes off                                                                                                                                         |
| T01-11  | P0  | Restricted admin action from Directus form                 | PARTIAL         | API approvals/audit tested → Directus form trigger, break-glass drill                                                                                                 |
| T01-12  | P0  | Config schema, public DTO, dry-run, version compat         | PARTIAL         | Schema/registry tests, unknown keys rejected → "change a timer, old run unchanged" test missing                                                                       |
| T02A-08 | P0  | §07.2 config collections, typed forms, key mapping         | PARTIAL         | Key-level coverage + `CONFIGURATION_MATRIX.md` → JSON override per group, no typed per-key forms (KI-CMS-01)                                                          |
| T02A-09 | P0  | Verification expiry, capacity check, denylist              | PARTIAL         | Denylist, validator expiry, placeholder publish gate → selection ignores verification age (KI-CFG-06)                                                                 |
| T02B-07 | P1  | Custom redemption codes                                    | NOT IMPLEMENTED | P1, no route (invariant 8)                                                                                                                                            |
| T02B-08 | P0  | Source lots, free/paid, refund debt, reservations          | PARTIAL         | Free/reserve, debt, reservations → paid/free coin lots not separated                                                                                                  |
| T03-09  | P0  | XP, levels, milestones, 60 levels / 4 h caps               | PASS            | `topic-xp.test.ts`, `classic.test.ts` (safety cap)                                                                                                                    |
| T03-10  | P0  | Tutorial, settings (audio, haptics, motion, text, privacy) | PARTIAL         | Settings incl. text size; reduce motion now applied → no tutorial (KI-UX-01), device accessibility runs                                                               |
| T04-10  | P0  | Invite token, TTL, socket replacement, payload limits      | PARTIAL         | Token/TTL/replacement → 12-player downstream cost not measured; frame-size test missing                                                                               |
| T05-08  | P0  | Rulesets per mode, tiers, season close, soft reset         | PASS            | `elo.test.ts`, `matches.db`, rollover job                                                                                                                             |
| T06-08  | P1  | Directus redemption menu                                   | NOT IMPLEMENTED | P1, gated                                                                                                                                                             |
| T06-09  | P1  | Batch code generation                                      | NOT IMPLEMENTED | P1, gated                                                                                                                                                             |
| T06-10  | P1  | App redemption entry                                       | NOT IMPLEMENTED | P1, gated (no screen by design)                                                                                                                                       |
| T06-11  | P0  | All launch settings editable, 100 % P0 coverage            | PARTIAL         | 212/234 keys read; 22 listed as KI-CFG → typed forms, behaviour per key                                                                                               |
| T06-12  | P0  | Ops projections, metrics, alerts                           | PARTIAL         | Projections with cursor/tombstone → analytics, alerts                                                                                                                 |
| T07-07  | P0  | Official offer codes (Apple/Google) sandbox                | PARTIAL         | Server returns offer metadata → no app flow, no sandbox (KI-REV-05)                                                                                                   |
| T07-08  | P1  | Custom code compliance gate                                | NOT IMPLEMENTED | P1                                                                                                                                                                    |
| T08-10  | P1  | Code-guessing/race security tests                          | NOT IMPLEMENTED | P1                                                                                                                                                                    |
| T08-11  | P0  | Market beta and usability                                  | NOT IMPLEMENTED | Owner                                                                                                                                                                 |
| T08-12  | P0  | Config end-to-end acceptance per key                       | PARTIAL         | Key-level static gate → per-key behaviour, Directus outage, scheduled publish drills                                                                                  |
| T09-07  | P0  | Launch announcements, campaign runbooks                    | NOT IMPLEMENTED | Owner                                                                                                                                                                 |
| T10-01  | P1  | Daily challenges, missions, achievements, friends          | PARTIAL         | Achievements, milestones and player stats server-side (`stats.db.test.ts`, local DB); rewards null pending Owner; daily challenges, missions, friends NOT IMPLEMENTED |

## §17 v1.3 additions

| ID          | P   | Requirement (short)                                 | Status          | Evidence → gap                                                                                         |
| ----------- | --- | --------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------ |
| T00-V13-01  | P0  | Resource names, credit policy, topic tiers approved | PARTIAL         | Implemented as config defaults → Owner approval                                                        |
| T00-V13-02  | P0  | 30/90-day credit and two-coin simulation            | PARTIAL         | Archetype simulation → 30/90-day horizons, refunds, risk list                                          |
| T00-V13-03  | P0  | Content capacity plan and feasibility algorithm     | PARTIAL         | Pool gate per topic/mode/tier → editorial capacity plan                                                |
| T01-V13-01  | P0  | Upstream/licence check, SBOM, dependency scan       | PARTIAL         | `DEPENDENCY_REVIEW.md`, OSV → no SBOM generated                                                        |
| T01-V13-02  | P0  | CI dependency/secret/image scans                    | PARTIAL         | gitleaks + OSV in CI → image scanning not in CI                                                        |
| T02A-V13-01 | P0  | Three-tier bank, difficulty, fact family, dashboard | PARTIAL         | Schema + publish validation → capacity dashboard, legacy difficulty migration                          |
| T02A-V13-02 | P0  | Server-only selection, quotas, property tests       | PASS            | `selection.test.ts` (property tests, 10,000-run distribution checks)                                   |
| T02B-V13-01 | P0  | Credit state, lazy regen, free-first, migration     | PARTIAL         | `credits.test.ts` → policy effective time, pending grants (KI-REV-08)                                  |
| T02B-V13-02 | P0  | Exchange quotes, caps, refunds, 100 concurrent      | PASS            | `economy.db` (100 concurrent, idempotency conflict)                                                    |
| T02B-V13-03 | P0  | Resource/price config, compensation API             | PARTIAL         | Config + admin API → typed Directus forms                                                              |
| T03-V13-01  | P0  | Atomic charge + plan, no double charge, refund      | PARTIAL         | Charge once, cancel refunds once, 50 concurrent creates → no test that pool shortage charges nothing   |
| T03-V141-01 | P0  | Unit simplification regression (5 / 3600 s / 20)    | PARTIAL         | `credits.test.ts` (3599 s none, 3600 s one), exchange 100/10 → 1 → UI/quote units unverified on device |
| T03-V13-02  | P0  | Per-mode topic stars, first rewards, 9-star badge   | PARTIAL         | Stars and first rewards tested → no 9-star badge (KI-UX-02)                                            |
| T03-V13-03  | P0  | Exam stamp, balance/regen, replenish UI             | PARTIAL         | Stamp (skippable, before `/next`), balances, 補充 path → no sound, device run                          |
| T03-V13-04  | P0  | Deterministic rating chest, daily cap atomic        | PASS            | `classic.test.ts` checkpoint fixtures, `solo.db`                                                       |
| T04-V13-01  | P0  | 2–12 shared selection, exposure union, credits free | PARTIAL         | Shared plan per match → union/fallback tests for 12 players                                            |
| T05-V13-01  | P0  | Ranked quotas, speed fairness, no-contest on pool   | PARTIAL         | Quotas at planning → readiness mismatch (KI-REV-07), fairness gate (KI-FAIR-01)                        |
| T06-V13-01  | P0  | Directus credit/pool/display config, emergency stop | PARTIAL         | Config groups + flags → typed forms (KI-CMS-01)                                                        |
| T07-V13-01  | P0  | Store review of virtual entry resource, refunds     | NOT IMPLEMENTED | Owner/stores                                                                                           |
| T08-V13-01  | P0  | Network/drift/concurrency/day-boundary/old client   | PARTIAL         | Concurrency tests → network, drift and old-client tests                                                |
| T08-V13-02  | P0  | Bank capacity and calibration stress test           | NOT IMPLEMENTED | Needs a reviewed bank                                                                                  |
| T09-V13-01  | P0  | Rescan, rollback check, alerts before store         | NOT IMPLEMENTED | Release time                                                                                           |

## §18 v1.4 additions

| ID          | P   | Requirement (short)                                   | Status          | Evidence → gap                                                                     |
| ----------- | --- | ----------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------- |
| T00-V14-01  | P0  | Approve names, six prompt/answer combos, scoring      | PARTIAL         | Implemented as config → Owner approval                                             |
| T00-V14-02  | P0  | Per-mode scoring simulation incl. IME/latency         | PARTIAL         | Simulation covers MC/TEXT/RTT → no IME model; gate missed                          |
| T01-V14-01  | P0  | Native Chinese IME, keyboard covering, image POC      | NOT VERIFIED    | Text input exists → D-IME-01..04 not run (KI-UX-03)                                |
| T02A-V14-01 | P0  | Directus prompt types, variants, aliases, media       | PARTIAL         | Collections + publish validation → per-mode pool preview, invalid-mix tests in CMS |
| T02A-V14-02 | P0  | Matcher golden + property tests, no leaks             | PASS            | `matcher.test.ts`                                                                  |
| T02A-V14-03 | P0  | Per-mode pools, cross-mode dedup, media quota         | PARTIAL         | Per-mode pools, dedup → media weights unread (KI-CFG-08)                           |
| T02B-V14-01 | P0  | Display mapping, refund lots, copy clarity            | PARTIAL         | Display names from config, retired names absent → lot model (T02B-08)              |
| T03-V14-01  | P0  | Both solo modes, PASS/timeout, separate PBs           | PARTIAL         | `solo.db` covers both modes → six combos on devices                                |
| T04-V14-01  | P0  | Fixed answer-mode rooms, ACK privacy, image/reconnect | PARTIAL         | WS union, no raw text broadcast → image failure and reconnect (KI-REV-03)          |
| T05-V14-01  | P0  | Two queues, separate Elo/boards/seasons               | PARTIAL         | Separate ratings and boards → queue race issues (KI-REV-02)                        |
| T05-V14-02  | P0  | MC regression, TEXT 8/16 s, ×1.5, PASS, schedule      | PARTIAL         | Boundary tests, schedule window test → IME/network/media live tests                |
| T06-V14-01  | P0  | Directus §07.4 config, dashboards, alias reports      | PARTIAL         | Config groups → dashboards, alias/image report flows                               |
| T08-V14-01  | P0  | Per-mode pool counts, rights, IME, low-end devices    | NOT IMPLEMENTED | Needs bank + devices                                                               |
| T09-V14-01  | P0  | Public rules, screenshots, independent mode switch    | NOT IMPLEMENTED | Per-mode switches exist (`global.answerModeAvailability`); store work open         |

## §19.8 v1.5 additions

| ID          | P   | Requirement (short)                                 | Status          | Evidence → gap                                                                                                                                          |
| ----------- | --- | --------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T00-V15-01  | P0  | Approve v1.5 rules; reproducible balance simulation | PARTIAL         | Simulation (fixed seed) → reversal/daily-flow/sensitivity outputs incomplete; Owner approval                                                            |
| T00-V15-02  | P0  | Content timing, rights ledger, prototypes, players  | NOT IMPLEMENTED | Owner/editorial                                                                                                                                         |
| T01-V15-01  | P0  | Directus/Workers/supply-chain POC, media, keyboard  | PARTIAL         | Local POC → media preload, keyboard, official offer SDK on devices                                                                                      |
| T02A-V15-01 | P0  | Per-mode pools, hint/alias collisions, rights       | PARTIAL         | Collision gate, placeholder gate → first-character hints unread (KI-CFG-10), rights review                                                              |
| T02B-V15-01 | P0  | Deterministic rewards, refill, pending entitlement  | PARTIAL         | Checkpoint; first-3-star refill (once per tier, cap 2) DB-tested here → pending-when-full untested, KI-REV-08, cross-midnight DB tests                  |
| T03-V15-01  | P0  | Both solo modes, red-pen report, progress separated | PARTIAL         | Report card, separated progress (fixed this audit) → reload reward breakdown (KI-REV-06), devices                                                       |
| T04-V15-01  | P0  | Dual lock reveal, no raw answers, 20 s, reconnect   | PARTIAL         | Immediate reveal and privacy tested → reconnect (KI-REV-03); pressure trial semantics (KI-RULE-01)                                                      |
| T05-V15-01  | P0  | Two queues, Taipei hours, closing race, TEXT ×1.5   | PARTIAL         | Queue closes when the API reports the schedule closed, checked every tick before pairing (`matchmaker-do.test.ts`); NOT VERIFIED on staging (KI-REV-02) |
| T06-V15-01  | P0  | Every config: form → publish → consumer → test      | PARTIAL         | Key-level matrix, sticker card, nameplate type → typed forms, 22 unread keys                                                                            |
| T07-V15-01  | P0  | Official codes, IAP, refunds, no custom-code route  | PARTIAL         | No custom-code route (verified) → official codes, refund order (KI-REV-05)                                                                              |
| T08-V15-01  | P0  | Content, wait times, IME, fairness, load            | NOT IMPLEMENTED | Staging/devices                                                                                                                                         |
| T09-V15-01  | P0  | Launch notices, per-mode switches, monitoring       | NOT IMPLEMENTED | Release time                                                                                                                                            |
| T10-V15-01  | P1  | Custom codes after approval, more content           | NOT IMPLEMENTED | P1                                                                                                                                                      |

## Owner addenda 2026-12-11

Brand brief ("QuizMan — Brand Positioning & Mature UI Refinement") and guest policy C. Status follows the rules
above: PARTIAL until Owner approval and device checks.

| ID               | P   | Requirement (short)                                                                        | Status  | Evidence → gap                                                                                                                                                                                 |
| ---------------- | --- | ------------------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NEW-MAIL-01      | P0  | Mail tables, audiences, lazy delivery, frozen once sent                                    | PARTIAL | Migration 0020, `mail.ts`, `mail.db.test.ts` → staging migration run                                                                                                                           |
| NEW-MAIL-02      | P0  | Claim once through wallet/credits ledgers, no gems                                         | PARTIAL | `MAIL_REWARD` sources, concurrency + pending tests → Owner sign-off (money rule)                                                                                                               |
| NEW-MAIL-03      | P0  | Publish/cancel as admin actions with approvals and audit                                   | PARTIAL | `mail_publish` (server-read facts, 1–2 approvals), `mail_cancel`; DB tests → Owner sign-off on the thresholds                                                                                  |
| NEW-MAIL-04      | P0  | Directus drafts, decisions and status sync                                                 | PARTIAL | `ka_mail_campaigns`, `ops_admin_decisions`, ka-publish hook; live Directus 12.7 run 2026-12-11: draft → request → self-approval refused → second staff approves → PUBLISHED → staging          |
| NEW-MAIL-05      | P0  | App mailbox: envelope badge, list, claim, claim-all, remove                                | PARTIAL | `app/mail.tsx`, `mail.test.ts`, web-preview screenshots → native devices                                                                                                                       |
| NEW-MAIL-06      | P0  | Guests: notices only; kill switch `flags.officialMail`                                     | PARTIAL | Guest and kill-switch DB tests; old releases read the flag as off → guest attachments open (GUEST_POLICY.md)                                                                                   |
| NEW-TOPIC-01     | P0  | Per-topic cover + thumbnail in the release, validated, rollback-safe                       | PARTIAL | Migration 0021, `coverProblems`, `topics.db.test.ts`, manifest test → live Directus + R2 run                                                                                                   |
| NEW-TOPIC-02     | P0  | Upload, crop, compress and store covers from Directus                                      | PARTIAL | `media.js` hook, `/internal/media`, `media.db.test.ts`, live Directus 12.7 run → Owner R2 bucket + staging run                                                                                 |
| NEW-TOPIC-03     | P0  | Six formats and difficulties computed from the published pool                              | PARTIAL | `publicTopics()`, DB test with IMAGE_TEXT, MC-only and disabled tiers → real content                                                                                                           |
| NEW-TOPIC-04     | P0  | Extended `/v1/topics` DTO, backward compatible                                             | PARTIAL | `topicCatalog()`, legacy `tiers` kept, DB tests → Owner review of fields                                                                                                                       |
| NEW-TOPIC-05     | P0  | Topic list: search, sorts, category/format/progress filters, cards                         | PARTIAL | `topics.tsx`, `topics.logic.ts` tests, web-preview screenshots (iPhone 13, SE) → native devices                                                                                                |
| NEW-TOPIC-06     | P0  | Topic detail with 「讓我考考你！」 and cost confirmation                                   | PARTIAL | `app/topic/[topicId].tsx`, screenshots → native devices                                                                                                                                        |
| NEW-TOPIC-07     | P1  | Featured slot, show play count, pass rate admin-only by default                            | PARTIAL | `featured_rank`, `show_play_count`, `show_pass_rate` fields; count hidden below 10 and excluded accounts left out (DB tests); pass rate stays admin-only (analytics) → Owner policy to show it |
| NEW-ANALYTICS-01 | P0  | Incremental, idempotent facts from server records; backfill, late runs, refund corrections | PARTIAL | Migration 0023, `runAnalyticsJob`, `analytics.db.test.ts` (idempotent re-run, backfill, late pass, refunds) → staging run                                                                      |
| NEW-ANALYTICS-02 | P0  | Topic metrics with documented formulas; 樣本不足 below the minimum sample                  | PARTIAL | `topicMetrics`, [ANALYTICS_METRICS.md](ANALYTICS_METRICS.md), DB tests → Owner review of thresholds                                                                                            |
| NEW-ANALYTICS-03 | P0  | Filters: range, topic, mode, media, difficulty, guest, first-time, release                 | PARTIAL | `runWhere`, guest and Taipei cross-day/month distinct tests → Owner review                                                                                                                     |
| NEW-ANALYTICS-04 | P0  | Synthetic, test and cheating data left out; reversible exclusions as admin actions         | PARTIAL | `synthetic` flag, `analytics_exclude` / `analytics_include` (self-approval refused, DB test) → Owner sign-off on the policies                                                                  |
| NEW-ANALYTICS-05 | P0  | Question-level stats and anomaly flags; no automatic edits; answers admin-only             | PARTIAL | `questionMetrics`, flags, signed admin route only (service secret refused) → real content volume                                                                                               |
| NEW-ANALYTICS-06 | P0  | Directus dashboard, drill-down, custom reports with CSV                                    | PARTIAL | `ana_*` collections, 「主題營運分析」 Insights dashboard, `ana_reports`, `analytics.test.js`; live Directus 12.7 run 2026-12-11 → staging run                                                  |
| NEW-ANALYTICS-07 | P1  | Reconciliation, cost-aware queries, consent                                                | PARTIAL | Daily `reconcile` (repair test), 60k-run query test (~0.5 s), no client tracking → staging run                                                                                                 |
