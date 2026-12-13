# Category Survival (逛三園)

Status: server side complete behind `flags.categorySurvival` (off). Open items: KI-CS-01..04 in
[KNOWN_ISSUES.md](KNOWN_ISSUES.md). Owner policy P4 (docs/OWNER_DECISIONS.md) and the
Owner's 2026-12-12 spec, sections 23–26.

This document grows with the feature. Section 1 (the answer-bank format) is fixed now so content can be drafted in
parallel; later sections describe the room flow, realtime protocol, data model and tests.

## 1. Answer bank format

The format is defined in [content/category-bank/FORMAT.md](../content/category-bank/FORMAT.md): one JSON file per
category under `content/category-bank/categories/<id>.json`, with accepted answers (canonical, synonyms, aliases,
variants), confusables, banned values, provenance (`origin`, `sources`, `license`), human review state and the
publication gate. The 40 launch categories (2,974 answers) are AI drafts: `origin: AI_DRAFT`, `review: UNREVIEWED`,
`publishStatus: DRAFT`, `enabled: false`. Status and Owner steps: [QUESTION_BANK_STATUS.md](QUESTION_BANK_STATUS.md).

| Piece                                      | Where                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Authoring schema, capacity, gate, bundle   | `tools/question-bank/src/category-bank.ts`; run `pnpm cs:validate` (`--bundle <out.json>`) |
| Runtime types, normalisation, index, judge | `packages/game-engine/src/category-bank.ts` (the tools re-export the same judge)           |
| Capacity policy                            | `content/category-bank/capacity-policy.json`                                               |

Judging rules (deterministic, server only):

- A submission is normalised with the category's matcher `profile` (`default-v1` today, the same pipeline as typed
  quiz answers: NFKC, whitespace and approved punctuation handling, Latin case folding, approved Taiwan variant map).
- Every accepted value maps to exactly one answer id; collisions are a validation error and `buildCategoryIndex`
  refuses an ambiguous bank, so 番茄 and 西紅柿 count as one answer.
- Result: `VALID` (unused id), `DUPLICATE` (id already used in this game) or `INVALID` with reason
  `NOT_IN_CATEGORY`, `CONFUSABLE`, `BANNED`, `EMPTY` or `MALFORMED`. No fuzzy, prefix or substring matching and no
  live AI judgement. A rejection never resets the turn timer.
- Input limits are the shared typed-answer limits (64 scalars, 256 bytes; control and invisible characters rejected).
- The bank and unused answers are never sent to clients. Clients receive only the canonical text of accepted answers,
  and banned text is never echoed to other players.
- A room can use a category only when `bankPlayable` passes: `PUBLISHED`, `enabled`, `origin: HUMAN` with a named
  reviewer, not test data, and a nonempty bank with complete closed sets. Every published, eligible category supports 2–8 players. AI drafts can
  never be played until a person has reviewed and taken over the list.
- Cover and icon art ids follow `cs-cover-<id>` / `cs-icon-<id>` (art from the launch art workstream); a missing id
  falls back to `cs-cover-default`.

## 2. Room flow (server)

Category Survival is a friend-room mode. It uses the existing friend-room size limit (never raised) and the shared
entry (one consenting payer per game, Owner policy P3 in [OWNER_DECISIONS.md](OWNER_DECISIONS.md)).

1. **Create.** `POST /v1/rooms` with `mode: "CATEGORY_SURVIVAL"`. The API checks the flag, the turn length against
   `survival.turnSecondsOptions` (default `survival.defaultTurnSeconds`, 15 s), the size against
   `min(room.maxPlayers, survival.maxPlayers)` and that the category is published (or `random` with at least one
   published bank). Settings are fixed for the room. `GET /v1/survival/categories` gives the host the picker: names,
   art ids and the largest room each bank can serve, never an answer.
2. **Start.** The host starts as in a quiz room (everyone ready, shared entry `HELD` if required). The room DO asks
   `POST /internal/category-banks/pin` for one bank for the players present. The API applies `bankPlayable`
   (published, enabled, human-reviewed, not test data, 2–8 players) and
   picks at random for `random`. The DO keeps the bank in its own storage (`csBank`) and builds the judge index in
   memory (rebuilt after hibernation). A refusal (4xx) refunds the entry and returns the room to the lobby; other
   errors are retried from the alarm.
3. **Play.** `survivalLoaded` commits the entry, moves the lobby locks to `IN_MATCH`, shuffles the turn order on the
   server and shows the category for `survival.revealMs`. Each turn the current player sends `CS_SUBMIT {text}` or
   `CS_PASS`. The engine (`packages/game-engine/src/category-survival.ts`) judges deterministically against the pinned
   bank. A wrong or already-used answer is rejected and the player may try again (the timer keeps running; per-turn
   attempt and rate limits come from `config.survival`). A timeout, pass or leaving eliminates the player (`TIMEOUT`,
   `PASS`, `LEFT`; a lost connection counts as `LEFT` after the reconnect grace). Using up the bank or reaching
   `maxAcceptedAnswers` ends the game as a shared win. `FIRST_OUT` ends at the first elimination; `LAST_SURVIVOR` goes to a final duel
   between the last two and ends when one is left. Every change goes out as `CS_UPDATE {survival, events}`; the
   `SNAPSHOT` carries the same public view.
4. **End.** `MATCH_END {mode, status, standings}` with placements. No settlement and no reward is sent (rewards wait for
   the Owner); the locks end as `CANCELLED`, the room closes and the shared entry stays spent. Results are not stored
   yet (KI-CS-03).

## 3. Configuration (`ka_config#survival`)

| Key                  | Default        | Meaning                                             |
| -------------------- | -------------- | --------------------------------------------------- |
| `turnSecondsOptions` | 10, 15, 20, 30 | turn lengths the host can choose                    |
| `defaultTurnSeconds` | 15             | turn length when the host does not choose           |
| `maxPlayers`         | 8              | survival cap, never above `room.maxPlayers`         |
| `revealMs`           | 3000           | category reveal before the first turn               |
| `maxAttemptsPerTurn` | 12             | wrong or duplicate submissions allowed in one turn  |
| `minSubmitGapMs`     | 250            | minimum time between two submissions                |
| `maxAcceptedAnswers` | 400            | hard cap; reaching it ends the game as a shared win |
| `maxAnswerChars`     | 32             | longest submission                                  |

A release stored before this group existed loads these defaults, and its `flags.categorySurvival` reads as off.

## 3a. Mobile app (behind the flag)

- `app/room.tsx` asks `GET /v1/survival/categories`. Only when the answer says `enabled: true` does it show a
  玩法 selector (搶答比賽 / 逛三園). The survival form offers the outcome, the published turn lengths, seats from 2 up
  to the smallest of the room cap, 8 and the category's own cap, and the category chips (隨機 plus the catalog). It posts
  the `CreateSurvivalRoomReqZ` body built by `survivalRoomRequest`.
- `app/match/[roomId].tsx` shows a rules card in the lobby from `lobby.settings.survival`, skips the quiz rules on
  `MATCH_START {mode: 'CATEGORY_SURVIVAL'}`, renders `SurvivalStage` from `CS_UPDATE` (and `SNAPSHOT.survival` after a
  reconnect), sends `CS_SUBMIT` / `CS_PASS`, and shows the survival result from `MATCH_END {mode}`: rank, survived or
  not, accepted answers. No points and no rewards are shown, because none are granted.
- `src/components/survival.tsx`: category board, final-duel badge, spotlight with the server-clock countdown, turn
  order with who is out and why, my answer box (IME-safe return key, length cap), a two-tap pass, a short event
  ticker and the wall of accepted answers. Only my own refused guesses are shown to me; other players' refusals never
  appear or make a sound.
- `src/lib/survival.logic.ts` (tested in `survival.logic.test.ts`) parses the server view defensively and maps events
  to the `cs_*` sound cues in `src/lib/feedback.ts`, which follow the `soundAssetIds` allowlist and the hide-others
  setting. Room error messages for survival refusals are translated in `ws.logic.ts`.

## 4. Content pipeline

- `pnpm cs:validate` checks every bank (format, collisions, open-set size, art ids in `art/manifest.json`).
- `pnpm cs:bundle` writes `services/api/src/content/category-banks.generated.ts` with the published banks only; CI runs
  `pnpm cs:bundle --check` so the bundle never drifts from `content/`. Today it holds 0 of 40 banks.
- The bundle is source code, and the repository is public: a bundled bank would show every answer. The CLI refuses a
  non-empty bundle without `--accept-public-repo` (KI-CS-05); a private bank source is needed before publishing.

## 5. Tests

- Engine: `packages/game-engine/src/category-survival.test.ts`, `category-bank.test.ts`.
- Room rules: `services/realtime/src/room-core.test.ts` (Category Survival rooms).
- Room DO: `services/realtime/src/room-do.test.ts` (bank pin, hibernation, refusal and retry).
- API: `services/api/test/category-survival.db.test.ts` (settings, pin gate, catalog, routes).
- Config: `packages/shared/src/config/config.test.ts` (stored releases without the group).
