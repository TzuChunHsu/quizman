# Missions (operations-ready §3)

Daily and weekly missions, fully configured in the CMS and settled on the server.

## Where things live

| Part                            | Place                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mission pool                    | CMS `ka_missions` (成就與任務 → 每日／每週任務), published into `content.release_catalogs` (`MISSIONS`)                                                                     |
| Counts, chests, weekly rotation | config group `missions` (`dailyCount`, `weeklyCount`, `chestNeeds`, `dailyChest`, `dailyChestLuck`, `weeklyChest`, `weeklyDesignatedItems`, `weeklyDuplicateCoins`, `seed`) |
| Switch                          | flag `missions` (default off)                                                                                                                                               |
| Server                          | `services/api/src/services/missions.ts`                                                                                                                                     |
| Storage                         | migration 0060: `game.mission_boards`, `game.mission_progress`, `game.mission_events`, `game.player_counters`                                                               |
| Contract                        | `packages/shared/src/missions.ts` (`MissionDefZ`, `dealMissions`, `missionCounts`)                                                                                          |

## Rules

- Each player gets `dailyCount` (3) missions per Taipei day and `weeklyCount` (3) per ISO week, dealt by weight from
  the pool with a deterministic seed (`sha256(missions:<seed>:<user>:<period>)`), at most one mission per metric and
  scope. A board never changes once dealt, and two devices see the same board.
- A board runs from easy to hard: the first mission asks for at most 1.5 games of effort a day (12 a week), the second
  3 (16), the third 4 (24), see `missionEffort` and `BOARD_STEPS`. A mission that needs a friend (`roomGames`, scope
  `ROOM`, 逛三園) is dealt only to a player who has one, and one that cannot be done at all is never dealt.
- Progress comes only from server events: settled solo, ranked and room games, recorded 逛三園 games, rewarded ads
  verified by the ad network's server callback, and classic revives used without 汪鑽. `game.mission_events` keeps
  each event key once, so a retried settlement counts once.
- Metrics: `games`, `correct`, `typedCorrect`, `topicStars`, `rankedWins`, `roomGames`, `survivalGames`,
  `rewardedAds`, `freeRevives`, `streakBreaks`; scopes `ANY`, `CLASSIC`, `TOPIC`, `RANKED`, `ROOM`.
- Claims: `POST /v1/me/missions/:missionId/claim` and `POST /v1/me/missions/chest/claim`, both with `{ periodKey }`
  and `Idempotency-Key`. Ledger source `MISSION` / `MISSION_CHEST` with source id `<period>:<mission>:<user>` /
  `<period>:<user>`, so a replay pays nothing. The current and the previous period can be claimed; older ones answer
  `EXPIRED`.
- A chest opens after `chestNeeds` (2) missions of its board, so one bad mission does not spoil the day. A board keeps
  the number it was dealt with.
- The daily chest pays 100 柯基幣 and 2 汪鑽. Its 柯基幣 are sometimes more: `dailyChestLuck` gives 5 % for five times and
  25 % for twice the amount. The chance is written on the page before the chest is opened, the chest is free, it cannot
  be bought or retried, and the draw is fixed by player and day, so a retried request pays the same. 汪鑽 are never
  multiplied.
- The weekly chest (20 汪鑽) adds a
  designated cosmetic from a fixed rotation (week number modulo the list, never a lottery); a player who already owns
  it gets `weeklyDuplicateCoins` instead.
- Guests can play missions. A mission marked `guests: false` (ranked) is never dealt to a guest. Guests get the
  柯基幣, 靈感 and items of a claim; 汪鑽 are withheld (`gemsWithheld` in the answer) until the account is linked.
- `GET /v1/me/missions` returns both boards with progress, end times (next Taipei midnight, next Monday) and the
  number of claimable rewards (the home red dot).

## Reward bands (Owner-approved)

| Reward             | Value                                    |
| ------------------ | ---------------------------------------- |
| One daily mission  | 40–80 柯基幣 or 1 靈感                   |
| Daily chest        | 100 柯基幣 (25 % × 2, 5 % × 5) + 2 汪鑽  |
| One weekly mission | 200–400 柯基幣                           |
| Weekly chest       | 20 汪鑽 + the week's designated cosmetic |

`pnpm simulate` writes `reports/operations-economy.md` with the resulting income.

## Launch pool (catalog-seed, 22 daily + 13 weekly; CMS drafts until approved)

| id                       | 週期   | 名稱            | 條件                    | 獎勵                 | 權重 | 訪客 |
| ------------------------ | ------ | --------------- | ----------------------- | -------------------- | ---- | ---- |
| daily-games-1            | DAILY  | 暖身一下        | games ≥ 1 (ANY)         | 40 柯基幣            | 20   | 可   |
| daily-games-3            | DAILY  | 連玩三場        | games ≥ 3 (ANY)         | 50 柯基幣            | 15   | 可   |
| daily-games-5            | DAILY  | 今天手感好      | games ≥ 5 (ANY)         | 80 柯基幣            | 8    | 可   |
| daily-classic-2          | DAILY  | 經典闖關        | games ≥ 2 (CLASSIC)     | 50 柯基幣            | 10   | 可   |
| daily-classic-3          | DAILY  | 經典三連        | games ≥ 3 (CLASSIC)     | 70 柯基幣            | 6    | 可   |
| daily-topic-2            | DAILY  | 主題挑戰        | games ≥ 2 (TOPIC)       | 50 柯基幣            | 10   | 可   |
| daily-topic-3            | DAILY  | 主題三連        | games ≥ 3 (TOPIC)       | 70 柯基幣            | 6    | 可   |
| daily-correct-20         | DAILY  | 答對 20 題      | correct ≥ 20 (ANY)      | 60 柯基幣            | 12   | 可   |
| daily-correct-30         | DAILY  | 答對 30 題      | correct ≥ 30 (ANY)      | 1 靈感               | 8    | 可   |
| daily-correct-40         | DAILY  | 答對 40 題      | correct ≥ 40 (ANY)      | 80 柯基幣            | 6    | 可   |
| daily-classic-correct-15 | DAILY  | 經典答對 15 題  | correct ≥ 15 (CLASSIC)  | 50 柯基幣            | 8    | 可   |
| daily-topic-correct-15   | DAILY  | 主題答對 15 題  | correct ≥ 15 (TOPIC)    | 50 柯基幣            | 8    | 可   |
| daily-typed-10           | DAILY  | 打字答對 10 題  | typedCorrect ≥ 10 (ANY) | 60 柯基幣            | 8    | 可   |
| daily-typed-20           | DAILY  | 打字答對 20 題  | typedCorrect ≥ 20 (ANY) | 1 靈感               | 4    | 可   |
| daily-stars-3            | DAILY  | 摘下 3 顆星     | topicStars ≥ 3 (TOPIC)  | 60 柯基幣            | 8    | 可   |
| daily-stars-6            | DAILY  | 摘下 6 顆星     | topicStars ≥ 6 (TOPIC)  | 1 靈感               | 4    | 可   |
| daily-ranked-games-2     | DAILY  | 排位兩場        | games ≥ 2 (RANKED)      | 60 柯基幣            | 6    | 不可 |
| daily-ranked-win-1       | DAILY  | 排位贏一場      | rankedWins ≥ 1 (ANY)    | 70 柯基幣            | 5    | 不可 |
| daily-room-1             | DAILY  | 揪朋友玩        | roomGames ≥ 1 (ANY)     | 60 柯基幣            | 5    | 可   |
| daily-survival-1         | DAILY  | 逛三園          | survivalGames ≥ 1 (ANY) | 60 柯基幣            | 5    | 可   |
| daily-ad-1               | DAILY  | 看支廣告領獎    | rewardedAds ≥ 1 (ANY)   | 40 柯基幣            | 4    | 可   |
| daily-revive-1           | DAILY  | 再來一次        | freeRevives ≥ 1 (ANY)   | 40 柯基幣            | 3    | 可   |
| weekly-games-20          | WEEKLY | 本週玩 20 場    | games ≥ 20 (ANY)        | 300 柯基幣           | 15   | 可   |
| weekly-games-35          | WEEKLY | 本週玩 35 場    | games ≥ 35 (ANY)        | 400 柯基幣、任務達人 | 6    | 可   |
| weekly-correct-200       | WEEKLY | 本週答對 200 題 | correct ≥ 200 (ANY)     | 300 柯基幣           | 12   | 可   |
| weekly-correct-400       | WEEKLY | 本週答對 400 題 | correct ≥ 400 (ANY)     | 400 柯基幣、每日勤學 | 6    | 可   |
| weekly-classic-10        | WEEKLY | 經典十場        | games ≥ 10 (CLASSIC)    | 300 柯基幣           | 10   | 可   |
| weekly-topic-10          | WEEKLY | 主題十場        | games ≥ 10 (TOPIC)      | 300 柯基幣           | 10   | 可   |
| weekly-typed-80          | WEEKLY | 打字答對 80 題  | typedCorrect ≥ 80 (ANY) | 300 柯基幣           | 8    | 可   |
| weekly-stars-20          | WEEKLY | 摘下 20 顆星    | topicStars ≥ 20 (TOPIC) | 300 柯基幣           | 8    | 可   |
| weekly-ranked-wins-5     | WEEKLY | 排位五勝        | rankedWins ≥ 5 (ANY)    | 400 柯基幣           | 6    | 不可 |
| weekly-streak-break-1    | WEEKLY | 終結連勝        | streakBreaks ≥ 1 (ANY)  | 300 柯基幣           | 3    | 不可 |
| weekly-room-5            | WEEKLY | 好友房五場      | roomGames ≥ 5 (ANY)     | 300 柯基幣           | 5    | 可   |
| weekly-survival-5        | WEEKLY | 逛三園五場      | survivalGames ≥ 5 (ANY) | 300 柯基幣           | 5    | 可   |
| weekly-ads-5             | WEEKLY | 看廣告五次      | rewardedAds ≥ 5 (ANY)   | 200 柯基幣           | 3    | 可   |
