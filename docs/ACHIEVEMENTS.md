# Achievements

Definitions: the CMS collection `ka_achievements` (成就與任務 → 成就), published with each release into
`content.release_catalogs` (`ACHIEVEMENTS`). Until an approved row exists, the built-in catalog in
`packages/shared/src/achievements.ts` (`ACHIEVEMENTS`) is used. Evaluation and
claiming: `services/api/src/services/stats.ts`; counters: `services/api/src/services/player-counters.ts`; storage:
`game.player_awards` (unlocks) and `game.achievement_claims` (claims, migrations 0060 and 0062).

## Rules

- Each definition has a stable id, version, category, rarity, zh-TW title and description, badge asset id, `hidden`
  flag, one condition `{ metric, scope, target }` and an optional reward `{ coins, credits, gems, items }`.
- Conditions use the fixed metric whitelist (`METRICS`) over the statistics scopes in `PLAYER_STATISTICS.md`, plus the
  0060 counters (`survivalGames`, `streakBreaks`, `loginStreakBest`, `activeDays`, `missionsCompleted`,
  `weeklyMissionsCompleted`, `ownedCosmetics`), plus `dailyChests`, `perfectSolo`, `survivalAnswers`, `survivalWins`, `bestStreak`, `typedCorrect` and `soloGames`. No SQL, no scripts, no free-form rules.
- `catalogProblems()` runs on the built-in catalog (unit test, API start) and on every published catalog (release
  ingest). It rejects unknown metrics or scopes, duplicate ids, empty rewards that are not `null`, rewards above
  `REWARD_LIMITS`, reward items missing from the release, and any change to the condition of one of the 120 built-in
  achievements, which can never be removed either.
- Evaluation runs after each counted settlement, in the same transaction. The primary key `(user_id, award_id)` is
  the unlock key, so an achievement unlocks exactly once.
- Rewards are claimed, not pushed (flag `achievementRewards`, default on since 2026-12-22): `POST /v1/me/achievements/:awardId/claim`
  and `POST /v1/me/achievements/claim-all`, both with `Idempotency-Key`. A claim pays through the ledgers with
  `source_type = 'ACHIEVEMENT'` and a per-player `source_id`, so a replay pays nothing. The definition, version and release are frozen at unlock. A retired custom ID remains claimable and displayable. New releases must bump the definition version for edits other than sorting. Changing the condition requires a new ID. A guest claim that contains 汪鑽 is refused with `GUEST_NOT_ALLOWED` (link an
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

The 69 goals added later come in tracks of three steps and pay by step (`TRACK_REWARDS`): 50 柯基幣; 180 柯基幣 and 5
汪鑽; 400 柯基幣 and 20 汪鑽. No achievement is without a reward (unit test).

## Showcase (NEW-PROF-06)

- The player picks up to `SHOWCASE_SLOTS` (3) unlocked achievements; `PUT /v1/me/showcase` checks every id against the
  active catalog or earned snapshots and the player's unlocks. Milestone tiers cannot be shown.

## Badge art

A badge is an emblem in the frame of its difficulty (bronze, silver and blue, gold and violet, legendary), with the
number printed by the app. Every one of the 120 achievements has its own picture: 92 have an emblem of their own
(`OWN_EMBLEM` in `apps/mobile/src/lib/badge-art.ts`, files `own-<id>.webp`), and the other 28 use the emblem of their
group. An achievement added later in the CMS shows the emblem of its category.

## Version 3 rollout

Apply migration 0062 before deploying the API. In Directus run setup, review all 120 draft definitions and publish them together. Setup creates missing drafts and preserves existing values. For an existing collection, reconcile versions, metrics and scopes against the seed before approval. Use a clean prelaunch catalog for the corrected conditions. The 69 additional goals use category art. A draft made before they paid anything gets its reward at the next CMS setup.

## 51 goals with rewards

| id                 | 分類       | 稀有度    | 名稱         | 條件                               | 獎勵                                                                          |
| ------------------ | ---------- | --------- | ------------ | ---------------------------------- | ----------------------------------------------------------------------------- |
| first_exam         | NEWCOMER   | common    | 第一次考試   | soloGames ≥ 1 (ALL)                | 50 柯基幣                                                                     |
| first_ten_right    | NEWCOMER   | common    | 漸入佳境     | correct ≥ 10 (ALL)                 | 50 柯基幣                                                                     |
| first_ranked       | NEWCOMER   | common    | 排位初登場   | games ≥ 1 (RANKED)                 | 60 柯基幣                                                                     |
| first_survival     | NEWCOMER   | common    | 逛三園新手   | survivalGames ≥ 1 (ALL)            | 60 柯基幣                                                                     |
| first_mission      | NEWCOMER   | common    | 任務新手     | missionsCompleted ≥ 1 (ALL)        | 60 柯基幣                                                                     |
| first_collect      | NEWCOMER   | common    | 第一件收藏   | ownedCosmetics ≥ 1 (ALL)           | 50 柯基幣                                                                     |
| right_100          | KNOWLEDGE  | common    | 百題通       | correct ≥ 100 (ALL)                | 80 柯基幣、百題達人 (`title-hundred-right`)                                   |
| right_1000         | KNOWLEDGE  | rare      | 千題達人     | correct ≥ 1000 (ALL)               | 250 柯基幣、千題達人 (`title-thousand-right`)                                 |
| right_5000         | KNOWLEDGE  | epic      | 人體百科     | correct ≥ 5000 (ALL)               | 30 汪鑽、人形百科 (`title-human-encyclopedia`)                                |
| right_10000        | KNOWLEDGE  | legendary | 知識王者     | correct ≥ 10000 (ALL)              | 知識王者 (`home-theme-knowledge-champion`)、知識王者 (`title-knowledge-king`) |
| typist_100         | KNOWLEDGE  | rare      | 一字不差     | typedCorrect ≥ 100 (ALL)           | 200 柯基幣                                                                    |
| typist_500         | KNOWLEDGE  | epic      | 鍵盤神手     | typedCorrect ≥ 500 (ALL)           | 30 汪鑽、打字快手 (`title-typist`)                                            |
| classic_level_5    | CLASSIC    | common    | 五關過關     | bestLevels ≥ 5 (CLASSIC)           | 80 柯基幣                                                                     |
| classic_level_10   | CLASSIC    | rare      | 十關不倒     | bestLevels ≥ 10 (CLASSIC)          | 250 柯基幣                                                                    |
| classic_level_15   | CLASSIC    | rare      | 十五關達陣   | bestLevels ≥ 15 (CLASSIC)          | 10 汪鑽                                                                       |
| classic_level_20   | CLASSIC    | legendary | 闖關鐵人     | bestLevels ≥ 20 (CLASSIC) · hidden | 冠軍柯基 (`avatar-corgi-champion`)、鋼鐵選手 (`title-iron-examinee`)          |
| classic_games_50   | CLASSIC    | common    | 經典常客     | games ≥ 50 (CLASSIC)               | 100 柯基幣                                                                    |
| classic_games_200  | CLASSIC    | rare      | 經典老手     | games ≥ 200 (CLASSIC)              | 300 柯基幣                                                                    |
| three_star_1       | TOPIC      | common    | 三星全對     | threeStarTiers ≥ 1 (TOPIC)         | 60 柯基幣                                                                     |
| three_star_10      | TOPIC      | rare      | 模範生       | threeStarTiers ≥ 10 (TOPIC)        | 250 柯基幣、模範生 (`title-model-student`)                                    |
| three_star_30      | TOPIC      | epic      | 三星收藏家   | threeStarTiers ≥ 30 (TOPIC)        | 30 汪鑽                                                                       |
| topic_mastery_1    | TOPIC      | rare      | 九星精通     | nineStarMasteries ≥ 1 (TOPIC)      | 10 汪鑽                                                                       |
| topic_mastery_5    | TOPIC      | epic      | 五科精通     | nineStarMasteries ≥ 5 (TOPIC)      | 30 汪鑽、九星選手 (`title-nine-star`)                                         |
| topic_games_50     | TOPIC      | common    | 主題探索者   | games ≥ 50 (TOPIC)                 | 100 柯基幣                                                                    |
| ranked_first_win   | RANKED     | common    | 初嚐勝利     | wins ≥ 1 (RANKED)                  | 80 柯基幣                                                                     |
| ranked_wins_10     | RANKED     | rare      | 排位常勝     | wins ≥ 10 (RANKED)                 | 250 柯基幣、排位常客 (`title-ranked-regular`)                                 |
| ranked_wins_50     | RANKED     | epic      | 排位強者     | wins ≥ 50 (RANKED)                 | 30 汪鑽                                                                       |
| ranked_wins_100    | RANKED     | legendary | 榮耀加冕     | wins ≥ 100 (RANKED)                | 榮耀冠冕 (`frame-glory-crown`)                                                |
| ranked_games_100   | RANKED     | rare      | 排位百戰     | games ≥ 100 (RANKED)               | 300 柯基幣                                                                    |
| streak_breaker_1   | RANKED     | common    | 終結者登場   | streakBreaks ≥ 1 (ALL)             | 80 柯基幣                                                                     |
| streak_breaker_10  | RANKED     | legendary | 連勝終結     | streakBreaks ≥ 10 (ALL)            | 連勝終結 (`nameplate-streak-breaker`)、連勝終結者 (`title-streak-ender`)      |
| room_first         | SOCIAL     | common    | 好友開局     | games ≥ 1 (ROOM)                   | 60 柯基幣                                                                     |
| room_10            | SOCIAL     | rare      | 班上風雲人物 | games ≥ 10 (ROOM)                  | 200 柯基幣、班上風雲人物 (`title-class-star`)                                 |
| room_50            | SOCIAL     | epic      | 揪團達人     | games ≥ 50 (ROOM)                  | 30 汪鑽                                                                       |
| survival_10        | SOCIAL     | rare      | 逛三園常客   | survivalGames ≥ 10 (ALL)           | 200 柯基幣                                                                    |
| survival_50        | SOCIAL     | epic      | 逛三園達人   | survivalGames ≥ 50 (ALL)           | 30 汪鑽、逛三園達人 (`title-park-walker`)                                     |
| login_3            | GROWTH     | common    | 三天打卡     | loginStreakBest ≥ 3 (ALL)          | 60 柯基幣                                                                     |
| login_7            | GROWTH     | rare      | 連戰七日     | loginStreakBest ≥ 7 (ALL)          | 200 柯基幣                                                                    |
| login_30           | GROWTH     | epic      | 三十日不缺席 | loginStreakBest ≥ 30 (ALL)         | 30 汪鑽、天天登場 (`title-attendance`)                                        |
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

## 69 goals in tracks

| ID                 | Name       | Requirement                            |
| ------------------ | ---------- | -------------------------------------- |
| solo_10            | 獨立作答   | 完成單人挑戰10場。                     |
| solo_50            | 單人常客   | 完成單人挑戰50場。                     |
| solo_250           | 自成一派   | 完成單人挑戰250場。                    |
| perfect_1          | 零失誤     | 單人挑戰至少答滿10題且全對，累計1場。  |
| perfect_10         | 滴水不漏   | 單人挑戰至少答滿10題且全對，累計10場。 |
| perfect_50         | 完美主義者 | 單人挑戰至少答滿10題且全對，累計50場。 |
| type_right_10      | 落筆有據   | 打字玩法累計答對10題。                 |
| type_right_1000    | 鍵盤快手   | 打字玩法累計答對1000題。               |
| type_right_5000    | 下筆如神   | 打字玩法累計答對5000題。               |
| topic_choice_50    | 刪去法     | 主題挑戰選擇題累計答對50題。           |
| topic_choice_500   | 精準判斷   | 主題挑戰選擇題累計答對500題。          |
| topic_choice_5000  | 洞察先機   | 主題挑戰選擇題累計答對5000題。         |
| classic_chain_5    | 一鼓作氣   | 經典闖關單場連續答對5題。              |
| classic_chain_10   | 勢如破竹   | 經典闖關單場連續答對10題。             |
| classic_chain_20   | 連環正解   | 經典闖關單場連續答對20題。             |
| classic_right_50   | 穩紮穩打   | 經典闖關累計答對50題。                 |
| classic_right_500  | 闖關熟手   | 經典闖關累計答對500題。                |
| classic_right_2500 | 百戰成鋼   | 經典闖關累計答對2500題。               |
| classic_runs_5     | 初探賽道   | 完成經典闖關5場。                      |
| classic_runs_25    | 漸入佳境   | 完成經典闖關25場。                     |
| classic_runs_100   | 百場考驗   | 完成經典闖關100場。                    |
| topic_chain_3      | 切入重點   | 主題挑戰單場連續答對3題。              |
| topic_chain_5      | 熟門熟路   | 主題挑戰單場連續答對5題。              |
| topic_chain_10     | 專業領域   | 主題挑戰單場連續答對10題。             |
| topic_right_50     | 略知一二   | 主題挑戰累計答對50題。                 |
| topic_right_500    | 深入研究   | 主題挑戰累計答對500題。                |
| topic_right_2500   | 博學多聞   | 主題挑戰累計答對2500題。               |
| topic_runs_5       | 初選主題   | 完成主題挑戰5場。                      |
| topic_runs_25      | 主題探索者 | 完成主題挑戰25場。                     |
| topic_runs_100     | 百場專研   | 完成主題挑戰100場。                    |
| topic_type_10      | 手寫答案   | 主題挑戰打字累計答對10題。             |
| topic_type_50      | 專題筆記   | 主題挑戰打字累計答對50題。             |
| topic_type_250     | 寫出專業   | 主題挑戰打字累計答對250題。            |
| rank_right_50      | 迎戰       | 排位競技累計答對50題。                 |
| rank_right_500     | 強敵環伺   | 排位競技累計答對500題。                |
| rank_right_2500    | 臨場不亂   | 排位競技累計答對2500題。               |
| rank_games_5       | 新秀登場   | 完成排位競技5場。                      |
| rank_games_25      | 競技常客   | 完成排位競技25場。                     |
| rank_games_250     | 久經沙場   | 完成排位競技250場。                    |
| rank_break_3       | 攔截者     | 排位終結對手連勝3次。                  |
| rank_break_5       | 逆風阻擊   | 排位終結對手連勝5次。                  |
| rank_break_25      | 連勝剋星   | 排位終結對手連勝25次。                 |
| room_right_10      | 好友切磋   | 好友房累計答對10題。                   |
| room_right_100     | 聚會焦點   | 好友房累計答對100題。                  |
| room_right_500     | 壓軸好手   | 好友房累計答對500題。                  |
| room_sessions_5    | 再約一局   | 完成好友房對戰5場。                    |
| room_sessions_25   | 固定班底   | 完成好友房對戰25場。                   |
| room_sessions_100  | 百場之交   | 完成好友房對戰100場。                  |
| garden_win_1       | 留到最後   | 逛三園獲勝1場。                        |
| garden_win_10      | 園中常勝   | 逛三園獲勝10場。                       |
| garden_win_50      | 三園霸主   | 逛三園獲勝50場。                       |
| garden_words_10    | 接得上     | 逛三園完賽場次中累計通過10個答案。     |
| garden_words_100   | 詞庫充足   | 逛三園完賽場次中累計通過100個答案。    |
| garden_words_500   | 妙語連珠   | 逛三園完賽場次中累計通過500個答案。    |
| garden_runs_5      | 走逛三園   | 逛三園完賽5場。                        |
| garden_runs_25     | 熟悉園路   | 逛三園完賽25場。                       |
| garden_runs_100    | 百回遊園   | 逛三園完賽100場。                      |
| chests_1           | 開箱時刻   | 領取每日任務寶箱1次。                  |
| chests_7           | 七次收穫   | 領取每日任務寶箱7次。                  |
| chests_30          | 滿載而歸   | 領取每日任務寶箱30次。                 |
| weekly_done_1      | 每週起步   | 完成每週任務1次。                      |
| weekly_done_5      | 按表操課   | 完成每週任務5次。                      |
| weekly_done_50     | 持之以恆   | 完成每週任務50次。                     |
| days_played_3      | 再度回訪   | 累計活躍3天。                          |
| days_played_14     | 日積月累   | 累計活躍14天。                         |
| days_played_60     | 長期投入   | 累計活躍60天。                         |
| wardrobe_3         | 衣櫃起步   | 擁有3件非預設造型物品。                |
| wardrobe_10        | 搭配達人   | 擁有10件非預設造型物品。               |
| wardrobe_30        | 收藏成列   | 擁有30件非預設造型物品。               |
