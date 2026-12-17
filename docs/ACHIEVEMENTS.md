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

## Showcase (NEW-PROF-06)

- The player picks up to `SHOWCASE_SLOTS` (3) of their own unlocked achievements on 我的 → 查看全部成就與展示; the
  profile shows them in that order under 展示中. Milestone tiers cannot be shown.
- `PUT /v1/me/showcase` checks every id against the definitions and the player's `player_awards` rows; `GET
/v1/me/achievements` returns `showcase` and drops any id that is no longer defined or unlocked. Stored in
  `game.profiles.showcase` (migration 0019, CHECK at most 3); account deletion clears it.
- The 成就 screen lists every achievement by category with unlocked/total per category, its state (已解鎖 / 進行中 /
  未開始), progress and unlock date. Hidden achievements stay `???` with no progress until unlocked.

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
| topic_mastery_1  | TOPIC     | rare   | nineStarMasteries ≥ 1 (TOPIC)    |        |
| ranked_first_win | RANKED    | common | wins ≥ 1 (RANKED)                |        |
| ranked_wins_10   | RANKED    | rare   | wins ≥ 10 (RANKED)               |        |
| room_first       | SOCIAL    | common | games ≥ 1 (ROOM)                 |        |
| room_10          | SOCIAL    | rare   | games ≥ 10 (ROOM)                |        |
| questions_5000   | GROWTH    | epic   | questions ≥ 5000 (ALL)           |        |

Titles and thresholds are proposals for Owner review. Badge art is not drawn yet (`iconAssetId` empty).

## Not done yet

- Directus management of definitions (NEW-PROF-09): definitions are code for now; moving them to CMS needs a
  collection with the same whitelist validation.
- 9-star mastery badge (NEW-PROF-07) and cosmetics (NEW-PROF-08): NOT IMPLEMENTED. The 9-star badge depends on the
  v1.5 plan's exact rule, which is OWNER ACTION REQUIRED.
- The showcase is visible only to the player. There is no public player card yet (rooms and leaderboards show a
  nickname or alias only). When one is added, it should carry only each shown achievement's id, title, category,
  rarity and badge, never progress, unlock times or locked achievements, and it should follow the anonymous
  leaderboard setting. Whether other players may see a showcase at all is a privacy decision for the Owner.
- Existing players' achievements are evaluated on their next counted game, not by the migration.

Nine-star mastery requires three stars at Easy, Normal and Hard on the same topic and answer mode. Earlier ruleset stars
count, but multiple versions of the same difficulty count once. Existing progress is evaluated at the next new settled
game; this addition does not rewrite historical settlements or issue any reward.
