# Implementation audit — 2026-12-10

For the Owner and reviewers. It checks the repository against the v1.5 candidate plan, verifies the work Codex did
on `dev/windows-local-verification` (`6f6c80b`), and records what this audit changed on `audit/v15-stabilization`.
Every result below was observed by running the command; nothing is reported from a template. No item is
Owner-approved, and no production or paid resource was touched.

Companion documents: [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md) (all 157 plan IDs),
[KNOWN_ISSUES.md](KNOWN_ISSUES.md), [SECURITY_AUDIT.md](SECURITY_AUDIT.md),
[CONFIGURATION_MATRIX.md](CONFIGURATION_MATRIX.md), [DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md),
[QUESTION_IMPORT_SPEC.md](QUESTION_IMPORT_SPEC.md), [UI_DESIGN.md](UI_DESIGN.md),
[LOCAL_SETUP_WINDOWS.md](LOCAL_SETUP_WINDOWS.md), [TASKS.md](TASKS.md).

Status values: **PASS**, **PARTIAL**, **FAIL**, **NOT IMPLEMENTED**, **NOT VERIFIED** (defined in
REQUIREMENT_TRACEABILITY.md).

## 1. Summary

| Area                     | Status          | Main reason                                                                                                |
| ------------------------ | --------------- | ---------------------------------------------------------------------------------------------------------- |
| Automated checks         | PASS            | All repo commands exit 0 (§10)                                                                             |
| Game rules (engine)      | PASS            | Golden fixtures and v1.5 defaults match the plan (§3)                                                      |
| Friend-room v1.5 rules   | FAIL on main    | TEXT 40/80 % thresholds, pressure-trial scope, banned players on boards; fixes on unmerged branches (§3.3) |
| Economy                  | PARTIAL         | Values match; credit-policy timing and refund ordering open (KI-REV-05, KI-REV-08)                         |
| Security invariants      | PARTIAL         | 1–5, 7, 8 pass; 6 scope undecided (ADR 0014); 9 boards (§4)                                                |
| Directus / configuration | PARTIAL         | 234 keys: 212 read, 22 documented as no-effect; one JSON override per group, no typed forms (§5)           |
| Ranked fairness          | FAIL            | Simulation misses the 5 pp gate at 600 ms; gate not relaxed (§6)                                           |
| Realtime robustness      | FAIL            | Matchmaker defect open (KI-REV-02); reconnect fixed on the client, server ordering open (KI-REV-03)        |
| Mobile UI                | PARTIAL         | Campus redesign built, unit-tested and walked through on the Android emulator; no physical device (§7)     |
| Content                  | NOT IMPLEMENTED | No reviewed question bank; synthetic content only (KI-QB-02)                                               |
| Devices, staging, stores | NOT IMPLEMENTED | Need accounts, hardware and Owner decisions                                                                |

Traceability totals for the 157 plan IDs: PASS 25 · PARTIAL 84 · FAIL 6 · NOT IMPLEMENTED 41 · NOT VERIFIED 1.

## 2. Codex's work, verified

Codex committed `6f6c80b` on `dev/windows-local-verification` (pushed with `[skip ci]`) and left a review in
`docs/V15_CODE_REVIEW.md`. This audit re-ran every automated check on that commit before changing anything:

| Check                                    | Result on `6f6c80b`                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `pnpm format:check`, `lint`, `typecheck` | exit 0                                                                                            |
| `pnpm test`                              | exit 0, 116 tests                                                                                 |
| `pnpm test:db`                           | exit 0, 36 tests in 6 files                                                                       |
| `pnpm config:coverage`                   | exit 0, but printed "configuration coverage 100%" for a group-level check (misleading; fixed, §5) |
| Mobile `tsc`, `vitest`                   | exit 0, 11 tests                                                                                  |
| gitleaks, full history                   | no leaks                                                                                          |

Codex's Windows evidence (`reports/windows-local-verification.md`) — emulator APK build and launch, local login,
smoke games, Directus publish — was read but not re-run, except where this audit started the stack again (§8).
Codex's nine review findings were checked against the code; all nine describe real code paths. They are tracked as
KI-REV-01…09. Two were fixed here (§11), and two partly (KI-REV-06; KI-REV-03 on the client and through the new
reconnect-ticket endpoint, with the server's save ordering still open).

Codex's ADR 0013 deliberately left the friend-room rule and leaderboard edits out of its branch pending Owner
sign-off. This audit keeps that separation (§3.3).

## 3. Game rules and economy

### 3.1 Engine defaults vs v1.5

| Rule (plan)                                                                                | Code default                                        | Test                                               | Status              |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------- | -------------------------------------------------- | ------------------- |
| MC ranked: 10 × 15 s, 1000 base, speed +200/+100 at 3/7 s, combo, ×1.5/×2                  | `RANKED_MC_RULES`                                   | `pvp.test.ts` (2,900; 17,200)                      | PASS                |
| TEXT ranked: 10 × 20 s, 1000 base, +100 < 8 s, +50 < 16 s, last ×1.5 base only, max 11,500 | `RANKED_TEXT_RULES` (`BASE_ONLY`)                   | `pvp.test.ts`                                      | PASS                |
| Ties are draws, no millisecond tie-break                                                   | room-core / settlement                              | `room-core.test.ts`                                | PASS                |
| Both locked → immediate reveal                                                             | `room-core.ts`                                      | `room-core.test.ts`                                | PASS                |
| Classic: 5 per level, 3 lives, level 1 = 118                                               | `DEFAULT_CLASSIC_RULES`                             | `classic.test.ts`                                  | PASS                |
| Checkpoint every 3 levels: 60 + 30 + 30 + 30 (max 150); 3/day, 300 cap                     | `checkpoint`, `rewards.dailyChests/dailyChestCoins` | `classic.test.ts`, `solo.db`                       | PASS                |
| First three stars → 1 credit, once per tier, daily cap 2, pending if full                  | `rewards.firstThreeStarCredit`                      | `solo.db` (added here; pending-when-full untested) | PARTIAL (KI-REV-08) |
| Credits: 5 free, 20 reserve, 1 per 60 min, 1 per solo game, rooms/ranked free              | `DEFAULT_CREDIT_POLICY`, `entryCost`                | `credits.test.ts` (3,599 s / 3,600 s)              | PASS                |
| Exchange 100 stickers or 10 exam papers → 1 credit                                         | `exchangeOffers`                                    | `economy.db`                                       | PASS                |
| Revive 30/60 gems, 120 s                                                                   | `classic.revive`                                    | `solo.db`, engine                                  | PASS                |

### 3.2 Economy invariants

Integer amounts, unique source ids, append-only ledgers and the ledger identity Σdelta = balance − debt are tested
(`economy.db`, `ops.db`). Open: refund before purchase (KI-REV-05), credit-policy effective time and whole-amount
pending grants (KI-REV-08), paid/free coin lots (T02B-08), and the plan's 100-concurrent purchase test (the current
test uses 20).

### 3.3 Friend-room rules (Owner sign-off required)

On `main`, TEXT friend rooms scale speed thresholds against the 20 s ranked limit (40 %/80 %) instead of v1.5's
25 s reference (32 %/64 %). The pressure trial (off by default) can apply to any room, counts PASS and does not use
v1.5's deadline formula. The classic and topic boards still list banned players; guests are already off every board
(guest policy). These are ranking and permission rules, so AGENTS.md requires a separate Owner sign-off. The fixes are
on two pushed branches with tests: `proposal/v15-room-rules-2` (room scoring and pressure trial, rebuilt from the plan
because the original `proposal/v15-room-rules` stayed on the Owner's computer) and
`proposal/boards-skip-banned` (ban filter on the classic and topic boards). Neither is merged. KI-RULE-01, KI-CFG-13.

Update 2026-12-11: guests are now off every board on `main` (Owner guest policy). Leaving banned players off the
classic and topic boards is on the pushed branch `proposal/boards-skip-banned`, waiting for the same sign-off; the room
rules are still only on the local proposal branch.

## 4. Security invariants

Details and evidence: [SECURITY_AUDIT.md §4](SECURITY_AUDIT.md#4-security-invariants).

| #   | Invariant                                        | Status                                                                                          |
| --- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| 1   | Client never sends score/balance/price/actor     | PASS (revive price removed in this audit)                                                       |
| 2   | Value changes in one transaction; append-only    | PASS                                                                                            |
| 3   | No answers before reveal                         | PASS                                                                                            |
| 4   | Web Crypto RNG only                              | PASS                                                                                            |
| 5   | No admin credential in app/CMS/repo              | PASS (local)                                                                                    |
| 6   | `Idempotency-Key` on mutating endpoints          | PARTIAL: six value-changing routes; scope decision in [ADR 0014](adr/0014-idempotency-scope.md) |
| 7   | Request → approval → execute → audit             | PASS (API); Directus policies not created                                                       |
| 8   | No custom redemption entry point                 | PASS                                                                                            |
| 9   | Guests cannot buy, rank or earn tradable rewards | PASS on server paths; board filtering pending (§3.3)                                            |

The project has known vulnerabilities (container images, two accepted build-tool advisories) and open High
defects; it is not vulnerability-free.

## 5. Directus and the 234 settings

- `pnpm config:coverage` now checks every key, not only groups. Result: 234 keys in 23 groups; 212 statically read
  by server or app code; 22 not read, each listed with an issue id in `known-gaps.ts` (KI-CFG-01…13). The gate fails
  on an unread key that is not listed and on a listed key that is now read. It generates
  [CONFIGURATION_MATRIX.md](CONFIGURATION_MATRIX.md) (key, default, range, Directus row, approvers, read-by, status).
  CI now also fails if the committed generated docs are stale.
- "Read" means wired, not behaviour-tested per value. Per-key behaviour tests remain T08-12.
- Directus stores config as one JSON override field per group. The hook asks the API's resolver on every save, so
  an out-of-range or unknown key is refused in the form with its path, and the API checks again at publish
  (KI-CMS-01). Typed per-key forms would need more collections or an interface
  extension; the free-licence limits seen on the unlicensed 12.7 instance and the licence eligibility are an Owner
  decision (KI-CMS-03). Nothing here works around licence terms.
- Roles: only `Administrator` exists locally. Independent approval was exercised with a second administrator; the
  staff policies are not created or negative-tested (KI-CMS-02).

## 6. Ranked fairness

`pnpm simulate --matches 20000 --seed 20261209` (Codex, reproducing the checked-in report): at 600 ms one-way RTT
the win-rate gap is 5.39 pp for MC and 5.20 pp for TEXT, against a 5.00 pp gate. **FAIL.** The gate was not
loosened and the approved scoring rules were not changed. Options are in [ADR 0009](adr/0009-rtt-fairness-gate.md)
(proposed): reduce speed-bonus weight, cap RTT by region, or accept with real-network evidence. Real-network tests
(T05-07, T08-05) have not been run.

## 7. Previously missing features

| Feature                             | Status now                                                                                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Facebook login                      | Button + Supabase OAuth/PKCE call exist; never run against the provider or on a device → NOT VERIFIED |
| Per-player mute                     | Built in the match lobby; emote filtering unit-tested                                                 |
| Text size                           | Built (profile setting, scaled fonts, capped)                                                         |
| Reduce motion                       | The switch existed but nothing read it; now applied to the exam stamp (the only animation)            |
| Topic leaderboard                   | Built (`/leaderboard`, topic kind)                                                                    |
| CSV importer                        | Built (`qb:import-csv`, spec in QUESTION_IMPORT_SPEC.md); no Directus loader                          |
| Guest tutorial                      | NOT IMPLEMENTED; the welcome text claiming one was corrected                                          |
| Mastery badge, audio, cosmetics art | NOT IMPLEMENTED (Owner assets)                                                                        |
| Custom redemption codes             | Intentionally absent (P1, invariant 8)                                                                |

UI design: the app now uses a campus exam theme (chalkboard headers, exam-paper sheets, red-pen grading, honour
sticker card, tab navigation). It is described in [UI_DESIGN.md](UI_DESIGN.md) and is a working design, not an
approved wireframe (T00-06).

### 7.1 Android emulator walkthrough (2026-12-10)

The redesigned app was run on the Android emulator (`emulator-5554`, 1080 × 2400) against the local stack. This is
emulator evidence only; it does not count as physical-device verification.

| Flow                     | Observed                                                                                                                          | Result                    |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Home, tabs               | Honour card, credits 🙌, tab bar; header and safe areas correct                                                                   | Works                     |
| Classic run              | Entry quote → exam stamp → question; answer judged with ○/✕ and explanation only after judging                                    | Works after fix KI-EMU-01 |
| Classic timeout          | Timer ran out → "時間到" banner, a life lost, next question offered                                                               | Works after fix KI-EMU-01 |
| Level clear, revive      | "過關！", score 0 → 100; revive offer showed the server price (💯 30)                                                             | Works                     |
| Report card              | Header "已交卷", 過 1 關, 100 分, 答對 3 題; rematch label shows the credits held before the charge                               | Works                     |
| Friend room (one player) | Create, lobby, chalkboard; start alone → "至少需要 2 位玩家才能開始。"                                                            | Works after fix KI-EMU-03 |
| Realtime restart         | Realtime stopped for about 8 s; the app renewed its ticket (`POST /internal/rooms/…/member 200`, then `/ws 101`); lobby recovered | Works after fix KI-EMU-02 |
| Leave and stale lock     | 離開 released the activity lock (no reservation left); a lock from a closed room no longer blocks a new room                      | Works after fix KI-EMU-03 |

Defects found and fixed during the walkthrough are KI-EMU-01…03 in [KNOWN_ISSUES.md](KNOWN_ISSUES.md). Not run on the
emulator: ranked queue and match, topic runs, purchases, a two-player room, Chinese IME input.

## 8. Local setup on Windows

Codex's scripts (`scripts/setup-dev.ps1`, `start-dev.ps1`, `check-health.ps1`, `stop-dev.ps1`) and
[LOCAL_SETUP_WINDOWS.md](LOCAL_SETUP_WINDOWS.md) start Postgres, Directus, the API (Node), realtime (wrangler local)
and Metro, with loopback-only development auth. The Android emulator ran the app (Codex, and this audit in §7.1).
Development auth keeps sessions in memory, so restarting the API signs the app out (KI-DEV-02). An emulator run
does not replace a physical device: all device acceptance remains open
([DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md)).

## 9. Question import

[QUESTION_IMPORT_SPEC.md](QUESTION_IMPORT_SPEC.md) documents the CSV columns, validator checks and origin rules.
This audit added a publish gate: in `enforce` mode (forced in staging and production) the API rejects any release
containing synthetic or placeholder content. No questions were generated.

## 10. Commands run on the final branch state

| Command                                                                 | Result                                                                                  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `pnpm format:check`                                                     | exit 0                                                                                  |
| `pnpm lint`                                                             | exit 0                                                                                  |
| `pnpm typecheck`                                                        | exit 0                                                                                  |
| `pnpm test`                                                             | exit 0 — engine 70, shared 11, API 11, realtime 17, question bank 9, invite web 3 (121) |
| `pnpm test:db` (Postgres in Docker)                                     | exit 0 — 41 tests in 6 files                                                            |
| `pnpm config:coverage`                                                  | exit 0 — 234 keys, 212 read, 22 listed gaps                                             |
| `apps/mobile`: `npx tsc --noEmit`, `npx vitest run`                     | exit 0 — 32 tests in 4 files                                                            |
| `node --test infra/directus/extensions/ka-publish/src/manifest.test.js` | 4 pass, 0 fail                                                                          |
| gitleaks (pinned), `--log-opts="--all -m"`                              | 13 commits, no leaks                                                                    |
| OSV-Scanner (pinned), both lockfiles                                    | 314 + 597 packages, 2 accepted advisories filtered, no other issues                     |

Not run: physical devices, iOS build, OAuth providers, IAP sandbox, staging, load, fault injection, container image
rescans.

## 11. Changes made in this audit (`audit/v15-stabilization`)

- Invariant 1: revive no longer accepts a client price (`ReviveReqZ` strict; DB test).
- Config coverage per key with documented gaps, generated matrix, honest output, CI staleness check.
- Classic unfinished-level progress counts all correct answers (engine `levelCorrect`; KI-REV-06 part).
- Placeholder/synthetic content cannot be published under `enforce` (unit tests).
- `/v1/me` returns today's milestone counters and caps (read-only; DB test); MATCH_START carries display rules.
- New DB test for the first-three-star credit refill (once per tier, daily cap 2), which had no test.
- Mobile: retries only for replay-safe requests; campus UI redesign with tab navigation; reduce motion applied; gold
  colour darkened to meet 4.5:1; welcome copy corrected; dead IME guard removed; 16 new logic tests.
- OSV config key renamed to the non-deprecated `effectiveUntil`.
- Solo run screen handles the server's `REVEAL` state and the answer timeout; it no longer freezes at 0 s
  (KI-EMU-01).
- Realtime: the room Durable Object reloads its state after hibernation before handling a message; `PONG`, `ERROR`
  and `SNAPSHOT` no longer advance the sequence number, so the client stops treating its own snapshot as a gap; a
  refused join sends `ERROR` and closes with 4003 instead of throwing a 500 (KI-EMU-02).
- New `POST /v1/rooms/{roomId}/ticket` (plan reconnect ticket): the API asks the room over the HMAC-signed
  `/internal/rooms/:id/member` route whether the caller is still a member, then signs a 30 s ticket. Rate-limited
  30 per minute. The mobile socket renews its ticket before each reconnect and stops on a final refusal (KI-REV-03,
  client side).
- Activity lock: a lock held by a closed or expired room is cleared before a new reservation; 離開 in a friend room
  calls `/leave`; a lock conflict returns `CONFLICT` with `details.reason = ACTIVITY_LOCKED` (KI-EMU-03).
- Invalid ids in `/rooms/:roomId/*` and block routes return `VALIDATION_FAILED` instead of `INTERNAL`.
- The app shows Chinese text for every API and room error code; raw server messages are no longer displayed.
- Documents listed at the top, ADR 0014, updated TASKS/UIUX.

## 12. Owner decisions needed

1. Sign off or reject `proposal/v15-room-rules-2` (friend-room scoring, pressure trial) and `proposal/boards-skip-banned` (banned players off the classic/topic boards).
2. ADR 0014: scope of the `Idempotency-Key` rule.
3. ADR 0009: fairness gate miss at 600 ms.
4. ADRs 0011–0013 (dev client, Windows dev auth, v1.5 gates).
5. Repository visibility: the plan requires private; GitHub shows **public**.
6. Directus licence and staff role matrix.
7. Content plan and budget for the reviewed question bank.
8. Review the new `POST /v1/rooms/{roomId}/ticket` endpoint. It issues a credential (a 30 s, reusable room ticket),
   which is a permissions change under AGENTS.md.
9. Review the stale-lock policy (KI-EMU-03): a room lock is released when the room is closed or past its expiry, and
   friend-room 離開 releases it immediately.
