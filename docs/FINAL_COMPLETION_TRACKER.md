# Final completion tracker

Tracks the Owner's final production and polish spec of 2026-12-12 (sections §0–§27, ids `FS-xx` below) and every
row of the requirement matrix that is not PASS. Kept by the integration task; update the row in the same PR that
changes it.

- Detailed per-requirement evidence for the v1.5 plan stays in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md).
- Defects are in [KNOWN_ISSUES.md](KNOWN_ISSUES.md); Owner-only steps are in [OWNER_FINAL_CHECKLIST.md](OWNER_FINAL_CHECKLIST.md).
- Screens are in [SCREEN_INVENTORY.md](SCREEN_INVENTORY.md).

Status values are the matrix values (PASS, PARTIAL, FAIL, NOT IMPLEMENTED, NOT VERIFIED, OWNER ACTION REQUIRED).
**No native device run, staging run or store build was made by this task.** Anything that needs one says so; it is
never reported as PASS.

## Merge log (main)

Main runs CI and submits Worker builds through the configured Cloudflare pipeline. Promoted production versions follow the owner deployment policy. The hosted `quizman-staging` database reported migration 0026. SQL migration and feature activation follow the release checklist.

| PR  | Merge   | Content                                                           | CI + Workers Builds                            |
| --- | ------- | ----------------------------------------------------------------- | ---------------------------------------------- |
| #13 | 5d3e069 | Full-project integration (merged by the Owner)                    | green                                          |
| #14 | 696ee47 | Integration follow-up                                             | green                                          |
| #17 | f29def1 | Category Survival bank format and engine                          | green                                          |
| #20 | a257b83 | Friend-room shared entry, flag off                                | green                                          |
| #21 | d00f55f | AI-draft question and category banks, one format                  | green                                          |
| #22 | 5454b91 | Launch art on main, category covers                               | green                                          |
| #23 | c09ec59 | 2–8 players for every eligible survival bank                      | green                                          |
| #24 | a1bb280 | Entry quotes bound to rooms, original game audio                  | green                                          |
| #25 | 6324609 | Larger draft bank, art delivery check, benchmark fix              | green                                          |
| #26 | 97b025d | Motion-aware feedback, accessible invites                         | green                                          |
| #27 | 716dbf6 | Serialized room entry payments, room expiry                       | green                                          |
| #28 | 230e8b2 | Category Survival rooms, server side, flag off                    | green (4 builds)                               |
| #29 | 73ecd77 | Category Survival app screens                                     | green (4 builds)                               |
| #30 | 9294177 | 75 launch cosmetics as draft shop rows, 11-type shop tests        | green (4 builds)                               |
| #33 | 67f772c | Retention V3 behind migration 0038 and a default-off flag         | Deployment unverified in the V4 review         |
| #32 | c4ae8f6 | SBOM and CMS image scanning                                       | GitHub CI passed; Workers dashboard unverified |
| #34 | 578edf2 | V4 hosted inventory, media handling and health report             | CI passed; public health reachable             |
| #35 | bd78411 | Batched release publishing and local indexed selection experiment | PR CI passed; live build check separate        |
| #36 | 77b9a2d | Match exposure race fix, cost and retention evidence              | PR CI passed; live build check separate        |

## Final spec sections

| ID    | Requirement (short)                                        | Files / assets                                                                                                                | Evidence                                             | Status                | Remaining → next step                                                                                                                       |
| ----- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| FS-01 | Completion tracker over every non-PASS row                 | this file                                                                                                                     | —                                                    | PARTIAL               | Keep rows current per PR.                                                                                                                   |
| FS-02 | Real design skills, original art, brand palette            | `apps/mobile/src/theme.ts`, `docs/UI_REBRAND_GUIDE.md`, `art/`                                                                | mobile tsc + vitest                                  | PARTIAL               | Design tokens doc; native screenshots.                                                                                                      |
| FS-04 | Screen inventory for every route                           | `docs/SCREEN_INVENTORY.md`                                                                                                    | route scan 2026-12-13                                | PARTIAL               | Rank-up, room replay, low-power mode and Phase 2 try-on are in main. Native screenshots remain.                                             |
| FS-05 | Game feedback system, ~34 events, dedupe-safe              | `apps/mobile/src/lib/feedback.ts`, `feedback.test.ts`                                                                         | mobile tests and gameplay validation                 | PARTIAL               | Native audio and haptic checks remain. See [gameplay validation](GAMEPLAY_FEEDBACK_VALIDATION.md).                                          |
| FS-06 | Stage FX never delay answers; static fallbacks             | `QuestionView`, `campus`, `results` (reduce motion)                                                                           | unit tests                                           | NOT VERIFIED          | Low-power and reduced-motion presentation are wired. Frame pacing and battery usage require device measurements.                            |
| FS-07 | ≥ 25 SFX and music loops                                   | `apps/mobile/assets/audio`, `docs/AUDIO_ASSET_CATALOG.md`                                                                     | 47 cues on main (#24)                                | PARTIAL               | Bundled outcome, combo and reward cues connected. Native listening check remains.                                                           |
| FS-08 | 84 shop art items, corgi frame kept                        | `art/manifest.json`, `docs/GAME_ART_CATALOG.md`                                                                               | manifest check in CI (#25)                           | PARTIAL               | Phase 2 try-on and avatar, frame and nameplate rendering are integrated. [Archive verification and CDN gates](PHASE2_COSMETICS.md).         |
| FS-09 | Shop backend for 11 types, drafts unpriced                 | `tools/art/shop_seed.py`, `seed-items.json`, `shop-catalog.db.test.ts`                                                        | PR #30: DB tests 11 types, bundle, slot fit          | PARTIAL               | Prices are the Owner's; achievement titles need unlock path (KI-SHOP-01); emote packs unusable (KI-SHOP-04).                                |
| FS-10 | Economy values unchanged                                   | `packages/shared` config defaults, `docs/ECONOMY.md`                                                                          | golden tests                                         | PASS                  | —                                                                                                                                           |
| FS-11 | 7 IAP + 5 rewarded ad slots stay off                       | `docs/ADS_AND_IAP_INTEGRATION_STATUS.md`                                                                                      | flag tests                                           | OWNER ACTION REQUIRED | Store, RevenueCat and AdMob accounts.                                                                                                       |
| FS-12 | Question bank: AI_DRAFT only, no fake review               | `docs/QUESTION_BANK_STATUS.md`                                                                                                | bank format tests (#21, #25)                         | PARTIAL               | Human review (KI-QB-02, KI-CS-01); question child task adds drafts by PR.                                                                   |
| FS-13 | Retention V3 (Issue #15)                                   | [PR #33](https://github.com/TzuChunHsu/quizman/pull/33)                                                                       | Migration 0038 and flag gating                       | PARTIAL               | Verify game and CMS restoration, approve activation, and check scheduler evidence. Category Survival retention is tracked by KI-CS-03.      |
| FS-14 | Fix KI-REV-02/03/04, KI-EMU-04, KI-FAIR-01, KI-UX-01/02/03 | see rows below                                                                                                                | —                                                    | PARTIAL               | See "Spec §14 issues".                                                                                                                      |
| FS-15 | Typed CMS forms                                            | `infra/directus` (`ka_config` JSON per group)                                                                                 | config check on save                                 | PARTIAL               | Typed per-key forms (KI-CMS-01).                                                                                                            |
| FS-16 | Security, SBOM, public-repo exposure                       | `docs/SECURITY_AUDIT.md`, CI gitleaks, OSV and SBOM                                                                           | CI security job on #32 and #34                       | PARTIAL               | Public repo (KI-SEC-03), private bank source (KI-CS-05), upstream image findings.                                                           |
| FS-17 | Maestro / native QA                                        | `docs/DEVICE_TEST_PLAN.md`                                                                                                    | Maestro source and YAML parsing, no device run       | PARTIAL               | Run the tutorial and low-power flows on installed Android and iOS test builds.                                                              |
| FS-18 | Store prep, never submit                                   | `docs/STORE_LAUNCH_PREP.md`                                                                                                   | docs                                                 | OWNER ACTION REQUIRED | Accounts, legal texts, IDs.                                                                                                                 |
| FS-19 | Maintained docs list                                       | this file, SCREEN_INVENTORY, GAME_ART_CATALOG, AUDIO_ASSET_CATALOG, ASSET_RIGHTS, QUESTION_BANK_STATUS, OWNER_FINAL_CHECKLIST | —                                                    | PARTIAL               | Still to write: UI_VISUAL_QA_REPORT, MOTION_AND_FEEDBACK_SPEC; refresh FINAL_PROJECT_AUDIT.                                                 |
| FS-23 | Category Survival (逛三園)                                 | engine (#17, #23), rooms (#28), app (#29)                                                                                     | engine, room DO, API DB tests; 13 mobile logic tests | PARTIAL               | Terminal standings recover on reconnect. Reviewed banks, persisted history and device run remain. In-progress spectator joins are deferred. |
| FS-24 | Friend rooms: one player pays one entry                    | #20, #24, #27                                                                                                                 | DB tests incl. concurrent payers                     | PARTIAL               | Flag off until Owner turns it on; device run.                                                                                               |

## Spec §14 issues

| Issue      | State on main                                                                                  | Status          | Next step                                                |
| ---------- | ---------------------------------------------------------------------------------------------- | --------------- | -------------------------------------------------------- |
| KI-REV-02  | Availability checked at pairing, locks converted together, handoff persisted; local tests pass | NOT VERIFIED    | Staged DO eviction test (needs staging).                 |
| KI-REV-03  | Ticket renewal, full snapshot, save-before-fan-out; unit and emulator evidence                 | NOT VERIFIED    | Real eviction on staging.                                |
| KI-REV-04  | Revive price removed; header scope on other routes waits for ADR 0014                          | PARTIAL         | Owner decision on ADR 0014.                              |
| KI-EMU-04  | Queue tickets renewed with the session; missed handoff recovered; local tests                  | NOT VERIFIED    | Native device on a weak network.                         |
| KI-FAIR-01 | 5.39 pp MC / 5.20 pp TEXT at 600 ms vs 5.00 pp gate; gate not relaxed; opt-in RTT limit built  | FAIL            | Owner decides on `matchmaking.maxRttMs` (ADR 0025).      |
| KI-UX-01   | Phone-only practice tutorial exists, skippable and replayable                                  | PARTIAL         | Device run.                                              |
| KI-UX-02   | No 9-star mastery badge                                                                        | NOT IMPLEMENTED | Original badge art + cosmetic id; can be drawn in-house. |
| KI-UX-03   | IME first-return behaviour unverified (survival box uses submit-on-return guard)               | NOT VERIFIED    | D-IME-01..04 on devices.                                 |

## Requirement matrix: non-PASS rows by what unblocks them

Counts from [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) on 2026-12-13 (169 non-PASS rows).

| Unblocked by                       | Examples                                                                                                                                                                                                                                            | Who              |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Staging environment run            | T01-03/04/07, NEW-MAIL-01, NEW-ANALYTICS-01/06/07, Q4-04-01..07, T05-01, T04-03                                                                                                                                                                     | Owner            |
| Native device or emulator run      | T01-02, T03-02/03/04/08, NEW-TOPIC-05/06, Q4-07-01..04, Q4-11-02/03, T01-V14-01                                                                                                                                                                     | Owner device     |
| Owner decision or sign-off         | T00-02/05/10, ADR 0014, ADR 0025, NEW-MAIL-02/03, NEW-ANALYTICS-02..04, economy approvals                                                                                                                                                           | Owner            |
| Accounts, money, legal             | T07-01/06, Q4-09-01, Q4-10-01, Q4-12-01, Q4-15-01, stores                                                                                                                                                                                           | Owner            |
| Reviewed content                   | KI-QB-02, T08-07, T08-V13-02, KI-CS-01                                                                                                                                                                                                              | Editors          |
| Engineering this task can still do | SBOM (T01-V13-01), image scan in CI (T01-V13-02), typed CMS forms (KI-CMS-01, T02A-08), 22 unread config keys (T06-11), 9-star badge (KI-UX-02), hosted Retention V3 verification, Maestro flows, rank-up and personal-best moments, low-power mode | Integration task |

The last row is the work queue for this task.

See the [Database optimization V4 ledger](DATABASE_OPTIMIZATION_V4.md) for DBOPT-01 through DBOPT-22.
