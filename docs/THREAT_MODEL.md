# Threat model

Scope: mobile app, API Worker, realtime DOs, game DB, Directus CMS, invite Worker, RevenueCat webhook. Method: list
assets and trust boundaries, then each threat with its control and the test that proves it. Status column:
**tested** = automated test in this repo; **designed** = implemented but proof needs a deployed environment or a human.

## Assets

Wallet balances and ledgers; purchases and refunds; ratings and leaderboards; answer keys of unrevealed questions;
player PII (auth identity, nickname, reports); admin powers; signing secrets; content and config releases.

## Trust boundaries

1. App ↔ API / realtime (the internet; the client is untrusted).
2. Realtime DO ↔ API (service HMAC key).
3. CMS ↔ API (publish HMAC key; the CMS has no DB access).
4. RevenueCat ↔ API (webhook auth header).
5. API ↔ DB (`ka_api` role; RLS for Supabase client roles).

## Threats and controls

| #   | Threat                                                      | Control                                                                                                       | Status / evidence                                                                                                     |
| --- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1   | Client forges score, balance, price or reward               | Server computes everything; bodies are strict zod objects without such fields                                 | tested (`solo.db`, `economy.db`)                                                                                      |
| 2   | Replay / double-submit grants twice                         | Idempotency keys + unique source ids per ledger component                                                     | tested (100 concurrent exchanges capped at 5; 20 concurrent purchases → 1 order; 50 concurrent run creations → 1 run) |
| 3   | Answer leakage before reveal                                | Answer keys stay server-side; WS `QUESTION` has no key; `PLAYER_LOCKED` carries no content                    | tested (`room-core.test`, `solo.db`)                                                                                  |
| 4   | Timing abuse (late answers, deadline extension)             | Server receive time; deadline fixed when opened; revision checks                                              | tested (`solo.db`, engine boundary tests)                                                                             |
| 5   | IDOR on runs, rooms, inventory                              | Every query scoped by the authenticated user id; foreign ids → NOT_FOUND                                      | tested for solo runs (`solo.db` IDOR test); other resources rely on the same user-scoped queries                      |
| 6   | Supabase anon/authenticated roles read private tables       | No grants + RLS on private schemas                                                                            | tested (`ops.db` RLS test)                                                                                            |
| 7   | `service_role` token used against the API                   | API rejects tokens whose role ≠ authenticated                                                                 | tested (`ops.db`)                                                                                                     |
| 8   | Forged internal call (settle a fake match, publish content) | HMAC over method/path/query/body hash, 5-min window, split keys (ADR 0004)                                    | tested (`ops.db` signature tests)                                                                                     |
| 9   | CMS user forges approver identity                           | Approvers from Directus-stamped `ka_release_approvals.user_created`; creator excluded; 2 for high-risk groups | tested E2E (`reports/e2e-publish.txt`)                                                                                |
| 10  | Support grants unlimited currency                           | Admin policies with amount limits and approval counts; approver ≠ requester; audit append-only                | tested (`ops.db` admin tests)                                                                                         |
| 11  | Forged or replayed store webhook                            | Constant-time auth compare, environment check, inbox, unique store transaction                                | tested (`economy.db` IAP test)                                                                                        |
| 12  | Refund after spending                                       | `reverseWithDebt`; debt blocks paid spending; ledger never rewritten                                          | tested (`economy.db`)                                                                                                 |
| 13  | Room enumeration / uninvited join                           | 31⁶ codes, 20 joins/min, invite token hashed, blocks hidden as NOT_FOUND, ticket bound to user+room, 30 s     | join/blocks tested (`matches.db`); rate limiter tested (`ops.db`)                                                     |
| 14  | WS abuse (oversized frames, spam, emote flood)              | 8 KiB limit and strict schemas in `room-do.ts`; emote cooldown and cap                                        | emote rules tested (`room-core.test`); frame-size check not yet tested (needs a DO test harness)                      |
| 15  | Rating manipulation (win trading, rematch farming)          | Rematch reward limit, matchmaking avoids immediate rematch, valid-answer ratio                                | tested in part (`matchmaker-core.test`); abuse analytics designed                                                     |
| 16  | Predictable randomness                                      | Web Crypto + rejection sampling; `Math.random` not used in formal logic                                       | tested (`topic-xp.test` covers the CSPRNG helpers); code review                                                       |
| 17  | Secrets in repo or app bundle                               | gitleaks in CI; only the Supabase anon key and RevenueCat public keys in the app                              | tested (CI job, local scan clean)                                                                                     |
| 18  | Vulnerable dependencies                                     | OSV-Scanner in CI, pinned versions, Dependabot                                                                | tested (scan clean except 2 accepted build-time issues)                                                               |
| 19  | Text-matching bypass (homoglyphs, invisible characters)     | NFKC normalisation, invisible-character removal, explicit negatives                                           | tested (`matcher.test`)                                                                                               |
| 20  | Account deletion leaves PII in the CMS                      | TOMBSTONE projection; deletion job; de-identified ledgers kept                                                | tested (`ops.db` projection/tombstone)                                                                                |
| 21  | CMS exposed to the internet                                 | Cloudflare Access/Tunnel, no public origin, MFA                                                               | **designed** — needs hosting (T01-06)                                                                                 |
| 22  | DoS / cost blow-up                                          | Per-user rate limits; queue/room caps; Cloudflare limits and budget alerts                                    | rate limits tested; alerts **designed** (T08-09)                                                                      |
| 23  | Supply-chain attack via CI                                  | Actions pinned by SHA, read-only token, no secrets in PR workflows                                            | in CI config                                                                                                          |

## Residual risks for the Owner

- Directus licence limits (seats and collections) seen on an unlicensed 12.7 instance; production needs a licence
  decision (TASKS T00-08).
- Hosted pieces (Access, backups, monitoring, Hyperdrive) are unproven until accounts exist.
- Penetration test by a third party before payments go live (recommended, not done).
