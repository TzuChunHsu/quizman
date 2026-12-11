# Achievements (handoff D, NEW-PROF-03)

Definitions: `packages/shared/src/achievements.ts` (`ACHIEVEMENTS`, `ACHIEVEMENTS_VERSION`). Evaluation:
`services/api/src/services/stats.ts`. Storage: `game.player_awards` (`kind = 'ACHIEVEMENT'`).

## Rules

- Each definition has a stable id, version, category, rarity, zh-TW title and description, badge asset id,
  `hidden` flag and one condition `{ metric, scope, target }`.
- Conditions use a fixed whitelist of metrics (`games`, `questions`, `correct`, `wins`, `bestScore`, `bestLevels`,
  `threeStarTiers`) over the statistics scopes in `PLAYER_STATISTICS.md`. No SQL, no scripts, no free-form rules.
- Evaluation runs after each counted settlement, in the same transaction. The primary key `(user_id, award_id)` is
  the grant key, so an achievement unlocks exactly once.
- Hidden achievements show `???` and no progress until unlocked.
- `definitionProblems()` (unit-tested) rejects duplicate ids, unknown metrics, non-positive targets and any reward.

## Rewards: OWNER ACTION REQUIRED

Every definition has `reward: null`. Unlocking records the achievement and grants nothing. Adding coin, ticket or
cosmetic rewards changes the economy budget and needs Owner approval (see `OWNER_DECISIONS.md`). When approved, a
reward must be granted through the ledger with `source_type = 'ACHIEVEMENT'` and `source_id = award_id`.

## Current set (version 1)

| id               | Category  | Rarity | Condition                        | Hidden |
| ---------------- | --------- | ------ | -------------------------------- | ------ |
| first_exam       | NEWCOMER  | common | games ≥ 1 (ALL)                  |        |
| first_ten_right  | NEWCOMER  | common | correct ≥ 10 (ALL)               |        |
| right_100        | KNOWLEDGE | common | correct ≥ 100 (ALL)              |        |
| right_1000       | KNOWLEDGE | rare   | correct ≥ 1000 (ALL)             |        |
| typist_100       | KNOWLEDGE | rare   | correct ≥ 100 (TOPIC:TEXT_ENTRY) |        |
| classic_level_5  | CLASSIC   | common | bestLevels ≥ 5 (CLASSIC)         |        |
| classic_level_10 | CLASSIC   | rare   | bestLevels ≥ 10 (CLASSIC)        |        |
| classic_level_20 | CLASSIC   | epic   | bestLevels ≥ 20 (CLASSIC)        | yes    |
| three_star_1     | TOPIC     | common | threeStarTiers ≥ 1               |        |
| three_star_10    | TOPIC     | rare   | threeStarTiers ≥ 10              |        |
| ranked_first_win | RANKED    | common | wins ≥ 1 (RANKED)                |        |
| ranked_wins_10   | RANKED    | rare   | wins ≥ 10 (RANKED)               |        |
| room_first       | SOCIAL    | common | games ≥ 1 (ROOM)                 |        |
| room_10          | SOCIAL    | rare   | games ≥ 10 (ROOM)                |        |
| questions_5000   | GROWTH    | epic   | questions ≥ 5000 (ALL)           |        |

Titles and thresholds are proposals for Owner review. Badge art is not drawn yet (`iconAssetId` empty).

## Not done yet

- Directus management of definitions (NEW-PROF-09): definitions are code for now; moving them to CMS needs a
  collection with the same whitelist validation.
- Showcase (NEW-PROF-06), 9-star mastery badge (NEW-PROF-07) and cosmetics (NEW-PROF-08): NOT IMPLEMENTED. The
  9-star badge depends on the v1.5 plan's exact rule, which is OWNER ACTION REQUIRED.
- Existing players' achievements are evaluated on their next counted game, not by the migration.
