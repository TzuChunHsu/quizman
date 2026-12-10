# Task status (honest)

Source: plan §14. Per the plan, **no task is "done" until an Owner approves it with evidence**, so nothing here is
marked done. Legend:

- **Built**: implemented here with passing automated tests or local evidence; awaiting Owner review.
- **Partial**: some of the acceptance criteria are met; the gap is listed.
- **Owner/External**: needs a person, an account, a device, money or a legal decision. Code cannot finish it.
- **Not started**

Evidence commands are in [TEST_PLAN.md](TEST_PLAN.md). Last full verification: 2026-12-10.

## T00 — Product freeze & design

| ID     | Status         | Notes                                                                                                                                                                                                                                    |
| ------ | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T00-01 | Partial        | Candidate plan stored as `docs/PRODUCT_PLAN.md` with status _candidate_; Owner approval, change log and issue template outstanding                                                                                                       |
| T00-02 | Owner/External | Locale zh-TW / region TW are config defaults; age rating, name, guest rights, MVP sign-off are Owner decisions                                                                                                                           |
| T00-03 | Built          | `docs/GAME_RULES.md` + golden fixtures (118, 2,900, 17,200; speed 2,999/3,000 ms; Elo 1016/984)                                                                                                                                          |
| T00-04 | Partial        | Fixed-seed simulation of scoring variants, ability mixes and RTT (`reports/simulation.md`); **RTT gate missed at 600 ms (5.39 pp MC, 5.20 pp TEXT)** → ADR 0009 needs a decision; late-arrival and correlated-answer models not included |
| T00-05 | Partial        | `docs/ECONOMY.md`, archetype simulation; budget/inflation targets and sign-off outstanding                                                                                                                                               |
| T00-06 | Owner/External | No wireframes/prototype; functional screens exist (`docs/UIUX.md`)                                                                                                                                                                       |
| T00-07 | Built          | ADRs 0001–0010 (proposed), `docs/THREAT_MODEL.md`, `docs/ARCHITECTURE.md`                                                                                                                                                                |
| T00-08 | Owner/External | Budget, content plan, tester recruiting, developer accounts; **Directus licence (seat/collection limits observed)**                                                                                                                      |
| T00-09 | Owner/External | Market research, competitor play-tests, interviews                                                                                                                                                                                       |
| T00-10 | Partial        | All new rules implemented as config with golden tests; Owner review of each value outstanding                                                                                                                                            |
| T00-11 | Owner/External | Platform policy matrix for codes; custom codes stay off (`docs/REDEMPTION.md`)                                                                                                                                                           |

## T01 — Foundation

| ID     | Status         | Notes                                                                                                                                                                                                                                |
| ------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T01-01 | Built          | pnpm workspace, TS strict, ESLint/Prettier, lockfiles, `AGENTS.md`. Repo visibility (plan says private) is the Owner's setting                                                                                                       |
| T01-02 | Partial        | Expo Router app typechecks and unit-tests; **no dev build on a real iOS/Android device**                                                                                                                                             |
| T01-03 | Built          | Hono + zod contracts, request id, error envelope, health, validation 4xx; staging smoke needs an account                                                                                                                             |
| T01-04 | Built (local)  | Migrations, private schemas, RLS/GRANT, runtime vs migrator roles, rebuild from empty (`seed:dev`); staging Supabase needs an account                                                                                                |
| T01-05 | Owner/External | Hyperdrive + Taiwan latency POC needs Cloudflare + hosted Postgres                                                                                                                                                                   |
| T01-06 | Partial        | Directus compose with its own Postgres, digest-pinned; CMS has no game DB credential. Access/Tunnel, MFA, backup/restore drill not done                                                                                              |
| T01-07 | Built (local)  | One-question release E2E: approval → signed publish → validate → CAS activate → replay (`reports/e2e-publish.txt`); API tests cover wrong hash, out-of-order, rollback. Staging run outstanding                                      |
| T01-08 | Partial        | CI (lint, typecheck, tests, DB tests, coverage, gitleaks, OSV), Dependabot. Branch protection, staging manual deploy and prod approval need repo/account settings                                                                    |
| T01-09 | Partial        | Signed media URLs implemented and tested at API level; R2 buckets, upload signing and MIME/size checks need an account                                                                                                               |
| T01-10 | Owner/External | Native OAuth/IAP SDK spike on devices, associated domains, sandbox accounts                                                                                                                                                          |
| T01-11 | Built (local)  | Admin actions: trusted actor from `ops.staff`, approvals, scope, audit (tests); CMS → API forwarding in hook. Break-glass drill outstanding                                                                                          |
| T01-12 | Built          | Config schema/registry/defaults, public DTO, dry-run validate, unknown/out-of-range rejected (tests). Runs store the release + config hash they started with; a dedicated "change a timer, old run unchanged" test is still to write |

## T02-A — Content / Directus

| ID      | Status         | Notes                                                                                                                                       |
| ------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| T02A-01 | Built (local)  | 18 collections from `schema/collections.json` via `bootstrap.mjs` (verified on Directus 12.7.0)                                             |
| T02A-02 | Partial        | Role matrix documented (`schema/roles.json`); policies must be created in Directus and negative-tested; MFA                                 |
| T02A-03 | Partial        | `tools/question-bank` validator (structure, leaks, duplicates, near-duplicates, verification age). CSV import and AI-draft schema not built |
| T02A-04 | Built (local)  | Approval (2-person for high-risk), immutable manifest with content-derived ids, CAS, rollback, replay. Asset verification needs R2          |
| T02A-05 | Built          | Release query, selection by quota/category/difficulty, exposure, revocation, `POOL_UNAVAILABLE`                                             |
| T02A-06 | Owner/External | **100 human-verified questions / 5 topics not written.** Only 10 UNVERIFIED samples + synthetic test content                                |
| T02A-07 | Not started    | P1                                                                                                                                          |
| T02A-08 | Built          | Config rows per group in `ka_config`, typed validation server-side, layered resolve, release hash; coverage gate                            |
| T02A-09 | Partial        | Verification expiry in validator and server pool rules; denylist (`revoked_questions`); media licence review is human work                  |

## T02-B — Identity, economy & ops

| ID      | Status        | Notes                                                                                                                            |
| ------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| T02B-01 | Partial       | JWT via JWKS (issuer/aud/exp), PKCE + SecureStore in app (Google, Apple). Facebook and on-device staging login not done          |
| T02B-02 | Built         | Profiles, nickname rules, guest limits, upgrade without wallet merge                                                             |
| T02B-03 | Built         | Wallets/ledger/entitlements, integer amounts, unique sources; concurrency tests                                                  |
| T02B-04 | Built         | Idempotency store (actor, operation, key, payload hash, result)                                                                  |
| T02B-05 | Built         | Settlement contract, daily counters on Asia/Taipei day keys, audit/outbox                                                        |
| T02B-06 | Built (local) | Projection outbox + CMS pull with cursor and tombstones; ban via approved admin action                                           |
| T02B-07 | Not started   | P1 by design (no route)                                                                                                          |
| T02B-08 | Partial       | Free vs reserve credits, refund debt, daily reservations, day keys done; "source lots" for coins/gems not separated by paid/free |

## T03 — Single player

| ID     | Status  | Notes                                                                                    |
| ------ | ------- | ---------------------------------------------------------------------------------------- |
| T03-01 | Built   | Engine + golden tests                                                                    |
| T03-02 | Built   | REST run lifecycle, revision, deadlines, nonce/ids, row locks, IDOR test                 |
| T03-03 | Partial | Screens built; not run on devices                                                        |
| T03-04 | Built   | First clear / 3-star, XP, pure PB, leaderboard data, single settlement                   |
| T03-05 | Built   | Revive 30/60 gems, 120 s window, atomic, race-tested                                     |
| T03-06 | Built   | Chests every 3 levels, 3/day / 300 cap, auto-credit                                      |
| T03-07 | Built   | Timeouts, idle sweep, one active run, pool exhaustion                                    |
| T03-08 | Partial | Haptics/settings wired; audio assets and Fever presentation not produced                 |
| T03-09 | Built   | XP curve, milestones, 60-level / 4 h caps, topic versioned results                       |
| T03-10 | Partial | Settings exist; tutorial, text-size setting and device accessibility testing outstanding |

## T04 — Rooms & realtime

| ID     | Status       | Notes                                                                                                     |
| ------ | ------------ | --------------------------------------------------------------------------------------------------------- |
| T04-01 | Built        | WS schemas, 60 s tickets, 6-char codes, hashed invite secret, rate limits                                 |
| T04-02 | Built        | RoomDO state machine, 2–12, ready/start, settings lock, host transfer, TTL                                |
| T04-03 | Partial      | Hibernation API, storage checkpoints, alarms implemented and typechecked; **not run under real eviction** |
| T04-04 | Built        | Shared start, QUESTION/ACK/LOCKED/REVEAL, first valid answer, no early key                                |
| T04-05 | Built        | Settlement inbox, unique match id, retry with canonical hash; dead-letter alerting needs monitoring       |
| T04-06 | Partial      | Lobby UI, share link, `/r/:code` page + AASA/assetlinks; real Universal/App Links need domain + builds    |
| T04-07 | Built (core) | Reconnect grace, resume by seq, host offline, server abort (core tests); device test outstanding          |
| T04-08 | Built        | Friend reward rules, valid-match ratio, 50/day cap, rematch limit                                         |
| T04-09 | Partial      | 6 emotes, cooldown, cap, block/report; per-player mute UI not built                                       |
| T04-10 | Built        | High-entropy invite token, TTL, socket replacement on reconnect, payload limits                           |

## T05 — Ranked

| ID     | Status         | Notes                                                                                      |
| ------ | -------------- | ------------------------------------------------------------------------------------------ |
| T05-01 | Built          | MatchmakerDO, ±100→±400, 60 s prompt, cancel, one activity per user, no bots               |
| T05-02 | Built          | 10-question rules, speed buckets, combo/climax, boundary tests                             |
| T05-03 | Built          | Elo, K32, one transaction, season bound at start, soft reset                               |
| T05-04 | Built          | Forfeit, no-show, void → no rating change, idempotent settlement                           |
| T05-05 | Partial        | Ranked screens; result breakdown polish                                                    |
| T05-06 | Partial        | Leaderboards with ties, cache, page size; `EXPLAIN` review on real data volume outstanding |
| T05-07 | Owner/External | Needs real-network tests; simulation gate missed (ADR 0009)                                |
| T05-08 | Built          | Rulesets per answer mode, tier thresholds, season rollover job                             |

## T06 — Shop & live ops

| ID     | Status         | Notes                                                                                                      |
| ------ | -------------- | ---------------------------------------------------------------------------------------------------------- |
| T06-01 | Built          | Items, price versions, quotes, inventory, equipment                                                        |
| T06-02 | Built          | Atomic purchase; 20 concurrent → 1 order                                                                   |
| T06-03 | Partial        | Shop/revive UX built; device review outstanding                                                            |
| T06-04 | Owner/External | Cosmetic art assets; server only sends resource ids                                                        |
| T06-05 | Built (local)  | Shop/config publish via CMS; projections with stale cursor and tombstones                                  |
| T06-06 | Built          | Request → approve → execute, limits, audit, idempotency                                                    |
| T06-07 | Built          | Flags (purchases, ranked, revive, emotes, rooms, maintenance…); in-flight behaviour tested for kill switch |

## T07 — IAP, account & compliance

| ID     | Status         | Notes                                                                                                                         |
| ------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| T07-01 | Owner/External | App Store / Play products, RevenueCat project and keys (placeholders in `app.json`)                                           |
| T07-02 | Built          | Webhook auth, environment check, inbox, unique transaction                                                                    |
| T07-03 | Partial        | App polls balance after purchase; pending/deferred flows need sandbox testing                                                 |
| T07-04 | Partial        | Refund → debt, no rewrite, no cross-account re-grant; real platform behaviour (transfer/alias) needs sandbox                  |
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

## Known gaps to fix in code next

1. DO integration tests (frame size, hibernation restore) with a Workers test pool.
2. Per-player mute in rooms; topic leaderboard screen; text-size setting; Facebook login.
3. Paid/free coin lots (T02B-08) if the Owner wants paid-origin tracking beyond gems.
4. CSV importer for the question bank.
