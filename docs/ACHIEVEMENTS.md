# Achievements

Definitions: the CMS collection `ka_achievements` (成就與任務 → 成就), published with each release into
`content.release_catalogs` (`ACHIEVEMENTS`). Until an approved row exists, the built-in catalog in
`packages/shared/src/achievements.ts` (`ACHIEVEMENTS`) is used, so an old release keeps working. Evaluation and
claiming: `services/api/src/services/stats.ts`; counters: `services/api/src/services/player-counters.ts`; storage:
`game.player_awards` (unlocks) and `game.achievement_claims` (claims, migration 0060).

## Rules

- Each definition has a stable id, version, category, rarity, zh-TW title and description, badge asset id, `hidden`
  flag, one condition `{ metric, scope, target }` and an optional reward `{ coins, credits, gems, items }`.
- Conditions use the fixed metric whitelist (`METRICS`) over the statistics scopes in `PLAYER_STATISTICS.md`, plus the
  0060 counters (`survivalGames`, `streakBreaks`, `loginStreakBest`, `activeDays`, `missionsCompleted`,
  `weeklyMissionsCompleted`, `ownedCosmetics`). No SQL, no scripts, no free-form rules.
- `catalogProblems()` runs on the built-in catalog (unit test, API start) and on every published catalog (release
  ingest). It rejects unknown metrics or scopes, duplicate ids, empty rewards that are not `null`, rewards above
  `REWARD_LIMITS`, reward items missing from the release, and any change to the condition of one of the 16 original
  achievements (`LEGACY_ACHIEVEMENT_IDS`), which can never be removed either.
- Evaluation runs after each counted settlement, in the same transaction. The primary key `(user_id, award_id)` is
  the unlock key, so an achievement unlocks exactly once.
- Rewards are claimed, not pushed (flag `achievementRewards`, default off): `POST /v1/me/achievements/:awardId/claim`
  and `POST /v1/me/achievements/claim-all`, both with `Idempotency-Key`. A claim pays through the ledgers with
  `source_type = 'ACHIEVEMENT'` and a per-player `source_id`, so a replay pays nothing. Players who unlocked before
  rewards existed can claim later. A guest claim that contains 汪鑽 is refused with `GUEST_NOT_ALLOWED` (link an
  account first); everything else pays guests normally.
- Legendary cosmetics are achievement-only (`LEGENDARY_ACHIEVEMENT_ITEMS`, KI-SHOP-01): the shop rows are
  `unlock_only`, carry no price and cannot list `SHOP` as a channel; release validation enforces it.

## Reward tiers (operations-ready §1, Owner-approved)

| Rarity    | Reward                                                                |
| --------- | --------------------------------------------------------------------- |
| common    | 50–100 柯基幣                                                         |
| rare      | 200–300 柯基幣 or 10 汪鑽                                             |
| epic      | 30 汪鑽 or an exclusive cosmetic (some add a title)                   |
| legendary | an achievement-only cosmetic (冠軍柯基, 連勝終結, 榮耀冠冕, 知識王者) |

## Showcase (NEW-PROF-06)

- The player picks up to `SHOWCASE_SLOTS` (3) unlocked achievements; `PUT /v1/me/showcase` checks every id against the
  active catalog and the player's unlocks. Milestone tiers cannot be shown.

## Badge art

Every definition names `badge-<id>`. The art is original and drawn from code (licence `QuizMan 原創`):
`python3 tools/art/ops_art.py` writes the 51 badges and the 36 new title emblems to the git-ignored `art/ops/` with a
manifest; art reaches the game only through the CMS, never through git. Rights approval stays with the Owner
(`docs/ASSET_RIGHTS.md`). Until a badge is approved the app shows the rarity icon.

## Launch set (catalog-seed, 51 achievements; CMS drafts until the Owner approves them)

| id                 | 分類       | 稀有度    | 名稱         | 條件                               | 獎勵                                                                          |
| ------------------ | ---------- | --------- | ------------ | ---------------------------------- | ----------------------------------------------------------------------------- |
| first_exam         | NEWCOMER   | common    | 第一次考試   | games ≥ 1 (ALL)                    | 50 柯基幣                                                                     |
| first_ten_right    | NEWCOMER   | common    | 漸入佳境     | correct ≥ 10 (ALL)                 | 50 柯基幣                                                                     |
| first_ranked       | NEWCOMER   | common    | 排位初登場   | games ≥ 1 (RANKED)                 | 60 柯基幣                                                                     |
| first_survival     | NEWCOMER   | common    | 逛三園新手   | survivalGames ≥ 1 (ALL)            | 60 柯基幣                                                                     |
| first_mission      | NEWCOMER   | common    | 任務新手     | missionsCompleted ≥ 1 (ALL)        | 60 柯基幣                                                                     |
| first_collect      | NEWCOMER   | common    | 第一件收藏   | ownedCosmetics ≥ 1 (ALL)           | 50 柯基幣                                                                     |
| right_100          | KNOWLEDGE  | common    | 百題通       | correct ≥ 100 (ALL)                | 80 柯基幣、百題達人 (`title-hundred-right`)                                   |
| right_1000         | KNOWLEDGE  | rare      | 千題達人     | correct ≥ 1000 (ALL)               | 250 柯基幣、千題學霸 (`title-thousand-right`)                                 |
| right_5000         | KNOWLEDGE  | epic      | 人體百科     | correct ≥ 5000 (ALL)               | 30 汪鑽、人形百科 (`title-human-encyclopedia`)                                |
| right_10000        | KNOWLEDGE  | legendary | 知識王者     | correct ≥ 10000 (ALL)              | 知識王者 (`home-theme-knowledge-champion`)、知識王者 (`title-knowledge-king`) |
| typist_100         | KNOWLEDGE  | rare      | 一字不差     | correct ≥ 100 (TOPIC:TEXT_ENTRY)   | 200 柯基幣                                                                    |
| typist_500         | KNOWLEDGE  | epic      | 鍵盤神手     | correct ≥ 500 (TOPIC:TEXT_ENTRY)   | 30 汪鑽、打字快手 (`title-typist`)                                            |
| classic_level_5    | CLASSIC    | common    | 五關過關     | bestLevels ≥ 5 (CLASSIC)           | 80 柯基幣                                                                     |
| classic_level_10   | CLASSIC    | rare      | 十關不倒     | bestLevels ≥ 10 (CLASSIC)          | 250 柯基幣                                                                    |
| classic_level_15   | CLASSIC    | rare      | 十五關達陣   | bestLevels ≥ 15 (CLASSIC)          | 10 汪鑽                                                                       |
| classic_level_20   | CLASSIC    | legendary | 鐵人考生     | bestLevels ≥ 20 (CLASSIC) · hidden | 冠軍柯基 (`avatar-corgi-champion`)、鋼鐵考生 (`title-iron-examinee`)          |
| classic_games_50   | CLASSIC    | common    | 經典常客     | games ≥ 50 (CLASSIC)               | 100 柯基幣                                                                    |
| classic_games_200  | CLASSIC    | rare      | 經典老手     | games ≥ 200 (CLASSIC)              | 300 柯基幣                                                                    |
| three_star_1       | TOPIC      | common    | 三星全對     | threeStarTiers ≥ 1 (TOPIC)         | 60 柯基幣                                                                     |
| three_star_10      | TOPIC      | rare      | 模範生       | threeStarTiers ≥ 10 (TOPIC)        | 250 柯基幣、模範生 (`title-model-student`)                                    |
| three_star_30      | TOPIC      | epic      | 三星收藏家   | threeStarTiers ≥ 30 (TOPIC)        | 30 汪鑽                                                                       |
| topic_mastery_1    | TOPIC      | rare      | 九星精通     | nineStarMasteries ≥ 1 (TOPIC)      | 10 汪鑽                                                                       |
| topic_mastery_5    | TOPIC      | epic      | 五科精通     | nineStarMasteries ≥ 5 (TOPIC)      | 30 汪鑽、九星考生 (`title-nine-star`)                                         |
| topic_games_50     | TOPIC      | common    | 主題探索者   | games ≥ 50 (TOPIC)                 | 100 柯基幣                                                                    |
| ranked_first_win   | RANKED     | common    | 初嚐勝利     | wins ≥ 1 (RANKED)                  | 80 柯基幣                                                                     |
| ranked_wins_10     | RANKED     | rare      | 排位常勝     | wins ≥ 10 (RANKED)                 | 250 柯基幣、排位常客 (`title-ranked-regular`)                                 |
| ranked_wins_50     | RANKED     | epic      | 排位強者     | wins ≥ 50 (RANKED)                 | 30 汪鑽                                                                       |
| ranked_wins_100    | RANKED     | legendary | 榮耀加冕     | wins ≥ 100 (RANKED)                | 榮耀冠冕 (`frame-glory-crown`)                                                |
| ranked_games_100   | RANKED     | rare      | 排位百戰     | games ≥ 100 (RANKED)               | 300 柯基幣                                                                    |
| streak_breaker_1   | RANKED     | common    | 終結者登場   | streakBreaks ≥ 1 (ALL)             | 80 柯基幣                                                                     |
| streak_breaker_10  | RANKED     | legendary | 連勝終結     | streakBreaks ≥ 10 (ALL)            | 連勝終結 (`nameplate-streak-breaker`)、連勝終結者 (`title-streak-ender`)      |
| room_first         | SOCIAL     | common    | 同學會       | games ≥ 1 (ROOM)                   | 60 柯基幣                                                                     |
| room_10            | SOCIAL     | rare      | 班上風雲人物 | games ≥ 10 (ROOM)                  | 200 柯基幣、班上風雲人物 (`title-class-star`)                                 |
| room_50            | SOCIAL     | epic      | 揪團達人     | games ≥ 50 (ROOM)                  | 30 汪鑽                                                                       |
| survival_10        | SOCIAL     | rare      | 逛三園常客   | survivalGames ≥ 10 (ALL)           | 200 柯基幣                                                                    |
| survival_50        | SOCIAL     | epic      | 逛三園達人   | survivalGames ≥ 50 (ALL)           | 30 汪鑽、逛三園達人 (`title-park-walker`)                                     |
| login_3            | GROWTH     | common    | 三天打卡     | loginStreakBest ≥ 3 (ALL)          | 60 柯基幣                                                                     |
| login_7            | GROWTH     | rare      | 一週全勤     | loginStreakBest ≥ 7 (ALL)          | 200 柯基幣                                                                    |
| login_30           | GROWTH     | epic      | 全勤獎       | loginStreakBest ≥ 30 (ALL)         | 30 汪鑽、全勤考生 (`title-attendance`)                                        |
| active_days_30     | GROWTH     | rare      | 老朋友       | activeDays ≥ 30 (ALL)              | 300 柯基幣                                                                    |
| active_days_100    | GROWTH     | epic      | 百日同行     | activeDays ≥ 100 (ALL)             | 30 汪鑽                                                                       |
| missions_10        | GROWTH     | common    | 使命必達     | missionsCompleted ≥ 10 (ALL)       | 100 柯基幣                                                                    |
| missions_100       | GROWTH     | rare      | 任務專家     | missionsCompleted ≥ 100 (ALL)      | 10 汪鑽                                                                       |
| missions_500       | GROWTH     | epic      | 任務大師     | missionsCompleted ≥ 500 (ALL)      | 30 汪鑽                                                                       |
| weekly_missions_10 | GROWTH     | rare      | 週週有收穫   | weeklyMissionsCompleted ≥ 10 (ALL) | 300 柯基幣                                                                    |
| questions_1000     | GROWTH     | common    | 題海入門     | questions ≥ 1000 (ALL)             | 100 柯基幣                                                                    |
| questions_5000     | GROWTH     | epic      | 學海無涯     | questions ≥ 5000 (ALL)             | 30 汪鑽                                                                       |
| games_200          | GROWTH     | rare      | 身經百戰     | games ≥ 200 (ALL)                  | 300 柯基幣                                                                    |
| collect_5          | COLLECTION | common    | 小小收藏     | ownedCosmetics ≥ 5 (ALL)           | 80 柯基幣                                                                     |
| collect_20         | COLLECTION | rare      | 衣櫃滿滿     | ownedCosmetics ≥ 20 (ALL)          | 250 柯基幣                                                                    |
| collect_50         | COLLECTION | epic      | 收藏家       | ownedCosmetics ≥ 50 (ALL)          | 30 汪鑽、收藏家 (`title-collector`)                                           |
