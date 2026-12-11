# Configuration behaviour (per key)

`docs/CONFIGURATION_MATRIX.md` (generated) proves **wiring**: a runtime file reads the key. It does not prove that
every allowed value behaves correctly. This page tracks behaviour evidence per config group.

Status vocabulary: PASS (a test sets non-default values of the keys and checks the effect), PARTIAL (only defaults
or some keys are exercised), NOT VERIFIED (no behaviour test found). "Evidence" lists test files that exercise the
group; it was assembled by reading test names and a text search on 2026-12-11 and needs a per-key review.

| Group                       | Evidence                                                                                                                    | Status               |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| global                      | `guards.ts` paths through API DB tests (maintenance, mode availability)                                                     | PARTIAL              |
| classic                     | `packages/game-engine` classic tests, `solo.db.test.ts`                                                                     | PARTIAL              |
| topic                       | `solo.db.test.ts` (stars, first three-star coins); `enabledAnswerModesDefault` non-default in `publish-identity.db.test.ts` | PARTIAL              |
| pvp                         | `services/realtime/src/room-core.test.ts` (scoring, climax, speed)                                                          | PARTIAL              |
| room                        | `room-core.test.ts`, `room-do.test.ts`, `ops.db.test.ts`; `inviteTtlMs` non-default in `matches.db.test.ts`                 | PARTIAL              |
| matchmaking                 | `matchmaker-core.test.ts`, `matchmaker-do.test.ts`                                                                          | PARTIAL              |
| ranked                      | `matchmaker-do.test.ts`, `releases` pool gate in DB tests                                                                   | PARTIAL              |
| rating                      | `packages/game-engine` Elo tests                                                                                            | PARTIAL              |
| tiers, xp                   | game-engine unit tests                                                                                                      | NOT VERIFIED per key |
| rewards, credits            | `economy.db.test.ts`, `solo.db.test.ts`, `ops.db.test.ts`                                                                   | PARTIAL              |
| pool                        | `pool-validity.db.test.ts` (validity window; `verificationDays` 90/365 with volatile and stable questions)                  | PARTIAL              |
| text                        | `classic.test.ts` (judging); `defaultProfile` non-default and the allowed-profile rule in `publish-identity.db.test.ts`     | PARTIAL              |
| shop                        | `economy.db.test.ts`                                                                                                        | PARTIAL              |
| emotes                      | `room-core.test.ts`                                                                                                         | PARTIAL              |
| user                        | nickname rules in API DB tests                                                                                              | NOT VERIFIED per key |
| leaderboard                 | none found                                                                                                                  | NOT VERIFIED         |
| flags                       | `flags.customRedeem` intentionally unread (no custom redemption route)                                                      | NOT VERIFIED         |
| resources, ui, presentation | `apps/mobile/src/lib/remote-config.test.ts`, `campus.test.ts`                                                               | PARTIAL              |
| ops                         | `ops.db.test.ts`                                                                                                            | PARTIAL              |

Next step: for each READ key, add one test that sets a non-default value and checks the effect, then mark the row
PASS. Keys listed as NOT READ in the matrix have no behaviour by definition (see `known-gaps.ts`).
