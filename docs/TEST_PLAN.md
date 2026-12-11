# Test plan

## Automated (runs locally and in CI)

| Suite              | Command                                                                   | Count (2026-12-11)  | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Game engine        | `pnpm --filter @ka/game-engine test`                                      | 70                  | classic scoring (118/300/104 fixtures), PvP scoring (2,900; boundaries 2,999/3,000 ms; max 17,200), Elo (1016/984, floor, soft reset), tiers, XP curve, credits regen/caps, question selection (quotas, dedup, category caps, no repeats), text matcher (NFKC, invisible chars, aliases, negatives), CSPRNG; property tests with fast-check                                                                                                                             |
| Shared             | `pnpm --filter @ka/shared test`                                           | 27                  | config schema bounds, cross-field rules, layered resolve, unknown/retired keys rejected                                                                                                                                                                                                                                                                                                                                                                                 |
| API unit           | `pnpm --filter @ka/api test`                                              | 12                  | nickname rules, room-settings validation, constant-time webhook auth, production refuses unsafe env (HS256, short secrets, sandbox store), pool gate forced to enforce in staging/prod                                                                                                                                                                                                                                                                                  |
| API DB integration | `pnpm test:db`                                                            | 65 (+12 unit rerun) | solo (14), publish identity (16), ops (9), economy (7), matches (6), activity lock (5), stats (5), pool validity (3): see below                                                                                                                                                                                                                                                                                                                                         |
| Realtime           | `pnpm --filter @ka/realtime test`                                         | 37                  | room state machine (10 questions scored server-side with answers hidden until reveal, first answer wins, late answers rejected, timeouts score 0, ties share rank, leave → forfeit, disconnect past grace → abandonment, no-show → NO_CONTEST, host-only start, capacity, emote cooldown/cap, host transfer, lobby TTL, empty text input), matchmaker (closest rating within range, widening to max, both windows must accept, prompt after 60 s, no immediate rematch) |
| Invite web         | `pnpm --filter @ka/invite-web test`                                       | 3                   | AASA/assetlinks, escaping, CSP/noindex                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Question bank      | `pnpm --filter @ka/question-bank test`                                    | 9                   | schema, leak and duplicate checks on the sample file                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Mobile logic       | `cd apps/mobile && npx vitest run`                                        | 40                  | server clock offset, duration format, WS backoff, seq tracking, error texts, profile record and history formatting, remote config                                                                                                                                                                                                                                                                                                                                       |
| CMS hook           | `node --test infra/directus/extensions/ka-publish/src/manifest.test.js`   | 7                   | deterministic manifest ids, drafts excluded, two-person rule, request signing                                                                                                                                                                                                                                                                                                                                                                                           |
| Config coverage    | `pnpm config:coverage`                                                    | 234 keys            | every key → CMS row → consumer reads it → test file exists; hook HIGH_RISK ⊇ registry                                                                                                                                                                                                                                                                                                                                                                                   |
| Static             | `pnpm lint`, `pnpm typecheck`, `pnpm format:check`, mobile `tsc --noEmit` | —                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Security           | CI: gitleaks (history), OSV-Scanner (both lockfiles)                      | —                   |                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

### DB integration detail

- **solo**: profile with 5 credits and no answer keys in payloads; one credit per run with idempotent replay and
  level 1 = 118; three wrong → revive offer → finish settles once; server-side timeout; cancel refunds once; guests
  blocked; topic 3 stars with first-clear/3-star coins once; text alias/near-miss/empty input; cross-user access → 404;
  stored settlement returned unchanged on reopen; typed answers cleared after 30 days and on account deletion.
- **publish identity**: content-hash question versions (edits need new ids, child ids never reused, re-review keeps
  the version, pre-0009 backfill, immutable rows); `text.defaultProfile` for variants without a profile;
  `topic.enabledAnswerModesDefault` for topics without answer modes.
- **economy**: IAP auth, grant once, refund → debt that blocks paid spending; refund before purchase is held and the
  purchase is recorded as refunded; 100 concurrent credit exchanges respect the daily cap (5) and never overdraw;
  100 concurrent purchases of one item → one order, 20 replays of one key → one consistent result; 50 concurrent run
  creations → one run and one credit; lazy credit regeneration to the cap.
- **matches**: room with crypto code, DO primed, friend joins by code; reconnect tickets (30 s) only for members;
  ranked ticket uses the server-side rating, shared plan, idempotent Elo-symmetric settlement, history and ranked
  summary; queue closed outside its schedule window; invite link expiry (`room.inviteTtlMs`) while the code still works.
- **activity lock**: one activity per user; concurrent room/queue/solo entry from four sessions → exactly one; lock
  hand-over to another device; expired lock reaped.
- **stats**: server statistics, achievements and milestones granted once in the settlement transaction; backfill;
  history keyset pages; best streak.
- **pool validity**: validity window and verification age (`pool.verificationDays`, volatile vs stable) for
  candidates and pool health; publish warning for questions past their age.
- **ops**: HMAC signatures (missing/wrong/stale), publish + CAS activation + rollback + replay/conflict, admin
  request → approval rules → execute + audit, kill-switch flags, ban effects, projection + tombstone, RLS for client
  roles, `service_role` token rejected, rate limiting.

## Local end-to-end evidence

- Directus → API release: `infra/directus/scripts/e2e-publish.mjs` → `reports/e2e-publish.txt` (no-approval refused,
  self-approval ignored, publish + activation, replay).
- Balance simulation: `pnpm simulate` → `reports/simulation.md` (fixed seed).

## Not automated yet (needs devices, accounts or people)

| Area                                            | Plan                                                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Native app on iOS/Android                       | EAS dev builds; Maestro flows for welcome → classic run → result, room join via link, purchase (sandbox) — T01-02, T08-01 |
| OAuth + IAP                                     | Sandbox accounts per platform; refund and re-purchase paths — T02B-01, T07-01..04                                         |
| Durable Objects under real hibernation/eviction | Staging fault injection: forced eviction mid-question, alarm redelivery, API outage during settlement — T04-03, T08-03    |
| Load                                            | k6/Artillery against staging, 100 → 1,000 → 5,000 CCU, cost per 1,000 matches — T08-04                                    |
| Network fairness                                | Real RTT groups (Taiwan, HK, JP, mobile 4G) to check ADR 0009 — T05-07, T08-05                                            |
| Backups                                         | Restore drill to an isolated project; ledger reconciliation — T08-06                                                      |
| Accessibility                                   | VoiceOver/TalkBack, font scaling, reduced motion — T03-10                                                                 |
| Beta                                            | TestFlight / Play closed testing with real players — T08-08                                                               |
