# Economy catalog (operations-ready §4, launch)

The launch catalog as data lives in `packages/shared/src/catalog-seed.ts`. `pnpm catalog:seed` writes it into
`infra/directus/schema/seed-items.json`; CMS setup then creates missing rows and fills empty fields of rows that are
still drafts (`fill`). A value the Owner already typed, and any approved row, is never overwritten. Nothing reaches
players until the Owner approves the rows and publishes a release. A unit test (`catalog-seed.test.ts`) keeps the file
in step with the tables and checks every rule below.

Principles (Owner, §0): 汪鑽 buy cosmetics, revives and 靈感 only. No pay-to-win, no gacha, no fake discounts and no
countdown pressure. Daily discounts are real (the same price is charged at quote and purchase all day) and are off
until the Owner sets `shop.rotation.dailyDiscountSlots` and `dailyDiscountPct`.

## Prices by type and rarity (Owner-approved starting prices)

| Type               | Common                       | Rare         | Epic     | Legendary        |
| ------------------ | ---------------------------- | ------------ | -------- | ---------------- |
| avatar             | 300 柯基幣 (經典柯基 free)   | 1,200 柯基幣 | 180 汪鑽 | achievement-only |
| frame              | 300 柯基幣 (經典銀環 free)   | 1,500 柯基幣 | 220 汪鑽 | achievement-only |
| nameplate          | 300 柯基幣 (經典編輯 free)   | 1,500 柯基幣 | 220 汪鑽 | achievement-only |
| title              | 200 柯基幣 (我來考考你 free) | 800 柯基幣   | —        | —                |
| emote pack         | 400 柯基幣                   | 1,800 柯基幣 | 260 汪鑽 | —                |
| profile background | 500 柯基幣                   | 2,000 柯基幣 | 300 汪鑽 | —                |
| battle background  | —                            | 2,200 柯基幣 | 320 汪鑽 | —                |
| VS banner          | 400 柯基幣                   | 1,800 柯基幣 | 280 汪鑽 | —                |
| answer effect      | 600 柯基幣                   | 2,400 柯基幣 | 350 汪鑽 | —                |
| victory animation  | —                            | 2,500 柯基幣 | 380 汪鑽 | —                |

Home themes were retired on 2026-12-21 (Owner; migration 0063): not sold, not stored, not in the app.

## Shelves

| Section   | Items                                          | Rule                                                                                                                       |
| --------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| PERMANENT | common cosmetics, shop titles                  | always listed                                                                                                              |
| ROTATION  | rare (weight 10) and epic (weight 6) cosmetics | daily (6 slots), weekly (3) and featured (2) shelves from config `shop.rotation`, the same for every player all Taipei day |
| BUNDLE    | the two bundles                                | always listed                                                                                                              |
| EVENT     | none at launch                                 | for limited events with `available_from` / `available_to`                                                                  |

Every item stays in the full catalog (`sections.all`); the shelves only feature it. An owned item shows 已擁有 and
cannot be bought again; a retired item stays with its owners.

## Bundles

Priced at about 75% of their parts, in 汪鑽. Parts priced in 柯基幣 count at 10 柯基幣 per 汪鑽 for this sum only
(a planning figure, not an exchange the game offers; **Owner to confirm**).

| Bundle                                              | Parts                                                | Sum      | Price        |
| --------------------------------------------------- | ---------------------------------------------------- | -------- | ------------ |
| 午夜舞台黑金套組 `bundle-midnight-stage-black-gold` | 4 epic items (180 + 220 + 220 + 260 汪鑽)            | 880 汪鑽 | **660 汪鑽** |
| 都會柯基精選套組 `bundle-urban-corgi-premium`       | 1 epic + 3 rare (180 汪鑽 + 4,200 柯基幣 ≈ 600 汪鑽) | 600 汪鑽 | **450 汪鑽** |

幾何霓虹柯基 (`frame-geo-neon-corgi`) is the 首儲大禮包 frame and is never sold alone (its row has an end date in the
past, so the shelf never lists it).

## Paid products

`docs/MONETIZATION_PLAN.md` lists them; they are edited in the CMS collection `ka_store_products`.

## Review of the whole economy (2026-12-22)

| Question                                   | Finding                                                                                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does free income stay in budget?           | Normal player 394 柯基幣 a day (target 300–450) and 205 汪鑽 a month (target about 210). An 18-game-a-day player gets 1,303, 3 over the 1,300 guide       |
| What did rewards for all achievements add? | About 11 柯基幣 a day and 11 汪鑽 a month for a normal player                                                                                             |
| Is there enough to buy?                    | 27 more products are drafts with prices; 30 older drafts wait for art. A normal player needs months for the 柯基幣 goods, so no new free source is needed |
| Is paid clearly better than free?          | A month of the pass is 1,200 汪鑽, about 6 times what a normal player earns free, at 3 times the value of a plain pack                                    |
| Largest risk                               | The doubled first purchase and the packs let one player collect about 12,500 汪鑽 once. Keep adding epic products every month                             |

## Free 汪鑽

About 210 汪鑽 a month is the design target for a player who logs in most days. `reports/operations-economy.md`
(`pnpm simulate`) gives the modelled figures: weekly supply, the daily chest of the missions (3 汪鑽), the weekly chest
(20 汪鑽), the daily 汪鑽 ad (5) and epic and rare achievements.

## Daily 柯基幣 budget (§3)

Target: a normal player earns about 300–450 柯基幣 a day and a heavy player at most about 1,300, so 18 games a day buy
the whole 柯基幣 catalog (about 52,700) in a little under one 60-day season. The latest model run
(`reports/operations-economy.md`, seed 20261218, 84 days):

| Profile                                | 柯基幣 per day | Free 汪鑽 per 30 days | Days to buy every 柯基幣 item |
| -------------------------------------- | -------------- | --------------------- | ----------------------------- |
| normal (≈ 4–5 games, a few ads)        | 383 (within)   | 194                   | about 138                     |
| heavy (≈ 18 games, every ad placement) | 1,290 (within) | 673                   | about 41                      |

The heavy profile sits at the limit. If the catalog does not grow each season, lower `rewards.rankedDailyCap` or
`shop.ads.placements.resultCoinsDouble.perDay` before adding another source.

## Rewards for playing

| Source                  | Amount (default config)                                                                                          |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 經典十題                | 2 柯基幣 per correct answer (`rewards.tenCoinsPerCorrect`), at most 20 a game                                    |
| Ranked and friend match | a win pays more than a draw and a draw more than a loss (`rewards.rankedWin/Draw/Loss`, `friendWin/friendMatch`) |
| Levels                  | 40 柯基幣 a level; every fifth level 200 柯基幣 and 10 汪鑽 (`xp.levelCoins`, `xp.milestone*`)                   |
| Weekly ranked chests    | bronze, silver, gold, then a repeating chest (`rewards.rankedChests`)                                            |
| Ranked season           | by the highest tier reached, see below                                                                           |

### Level rewards (`xp`)

Every level pays 40 柯基幣 and every fifth level 200 with 10 汪鑽. Every third level up to 30 (`itemEvery`) also pays a cosmetic
that is never sold (`itemRewards`), an animal and a title in turn: 柴犬 (3), 出道新星 (6), 石虎 (9), 寶藏獵人 (12),
台灣黑熊 (15), 舞台常客 (18), 水獺 (21), 答題老江湖 (24), 小熊貓 (27), 活傳說 (30). The next one is always on screen, at most
three levels away.

### Tug-of-war animals

26 animals ship with the app: 5 level rewards, 2 that come only with a store product (黃金獵犬 with the first purchase, 賓士貓
with the club pass) and 19 for sale. Common 600 and rare 1,800 柯基幣, epic 280 汪鑽.

### Ranked season rewards (`rewards.season`)

One reward per player and season, for the better of the two answer modes, after at least 10 games. The highest tier
reached counts, so a late drop never takes a reward away; LEGEND is the top of 宗師 on the last day.

| Tier | 柯基幣 | 汪鑽 | Items               |
| ---- | ------ | ---- | ------------------- |
| 銅   | 100    | 0    |                     |
| 銀   | 300    | 10   |                     |
| 金   | 600    | 20   | season frame        |
| 白金 | 1,000  | 40   | season frame        |
| 鑽石 | 1,500  | 70   | frame and nameplate |
| 大師 | 2,200  | 110  | frame and nameplate |
| 宗師 | 3,000  | 160  | frame and nameplate |
| 傳奇 | 4,000  | 240  | frame and nameplate |

`frame-ranked-season` and `nameplate-ranked-season` must be approved and published before a season ends; until then the
reward pays only the currencies. Their art ships with the app.

## Titles (45)

| id                        | 稱號           | Rarity    | Obtained from | Price        |
| ------------------------- | -------------- | --------- | ------------- | ------------ |
| title-quiz-you            | 我來考考你     | common    | DEFAULT       | 免費（預設） |
| title-studied-today       | 今天有讀書     | common    | SHOP          | 200 柯基幣   |
| title-almost-there        | 差一點就會了   | common    | SHOP          | 200 柯基幣   |
| title-i-know-this         | 這題我真的會   | rare      | SHOP          | 800 柯基幣   |
| title-mrt-map             | 捷運活地圖     | common    | SHOP          | 200 柯基幣   |
| title-night-market-foodie | 夜市美食家     | common    | SHOP          | 200 柯基幣   |
| title-boba-lover          | 珍奶續命       | common    | SHOP          | 200 柯基幣   |
| title-guess-master        | 猜題高手       | rare      | SHOP          | 800 柯基幣   |
| title-last-second         | 最後一秒才作答 | common    | SHOP          | 200 柯基幣   |
| title-calm-player         | 淡定作答       | rare      | SHOP          | 800 柯基幣   |
| title-trivia-fan          | 冷知識迷       | rare      | SHOP          | 800 柯基幣   |
| title-history-buff        | 歷史通         | rare      | SHOP          | 800 柯基幣   |
| title-movie-buff          | 電影迷         | common    | SHOP          | 200 柯基幣   |
| title-geography           | 地理小老師     | common    | SHOP          | 200 柯基幣   |
| title-hundred-right       | 百題達人       | common    | ACHIEVEMENT   | —            |
| title-thousand-right      | 千題學霸       | rare      | ACHIEVEMENT   | —            |
| title-human-encyclopedia  | 人形百科       | epic      | ACHIEVEMENT   | —            |
| title-knowledge-king      | 知識王者       | legendary | ACHIEVEMENT   | —            |
| title-typist              | 打字快手       | rare      | ACHIEVEMENT   | —            |
| title-iron-examinee       | 鋼鐵考生       | legendary | ACHIEVEMENT   | —            |
| title-model-student       | 模範生         | rare      | ACHIEVEMENT   | —            |
| title-nine-star           | 九星考生       | epic      | ACHIEVEMENT   | —            |
| title-ranked-regular      | 排位常客       | rare      | ACHIEVEMENT   | —            |
| title-streak-ender        | 連勝終結者     | epic      | ACHIEVEMENT   | —            |
| title-class-star          | 班上風雲人物   | rare      | ACHIEVEMENT   | —            |
| title-park-walker         | 逛三園達人     | rare      | ACHIEVEMENT   | —            |
| title-attendance          | 全勤考生       | epic      | ACHIEVEMENT   | —            |
| title-collector           | 收藏家         | epic      | ACHIEVEMENT   | —            |
| title-daily-diligent      | 每日勤學       | rare      | MISSION       | —            |
| title-mission-pro         | 任務達人       | rare      | MISSION       | —            |
| title-weekly-champion     | 週任務王       | rare      | MISSION       | —            |
| title-early-bird          | 早起考生       | rare      | EVENT         | —            |
| title-night-owl           | 夜貓考生       | rare      | EVENT         | —            |
| title-festival            | 節慶玩家       | rare      | EVENT         | —            |
| title-founder             | 初代考生       | limited   | EVENT         | —            |
| title-lucky               | 今天手氣好     | common    | EVENT         | —            |
| title-community           | 社群夥伴       | rare      | REDEEM        | —            |
| title-friend-maker        | 揪團王         | rare      | REFERRAL      | —            |
| title-welcome             | 新生報到       | common    | MAIL          | —            |
| title-quiz-buddy          | 考考你好夥伴   | rare      | STARTER_PACK  | —            |
| title-rookie-star         | 出道新星       | common    | LEVEL (6)     | —            |
| title-chest-hunter        | 寶藏獵人       | epic      | LEVEL (12)    | —            |
| title-stage-regular       | 舞台常客       | rare      | LEVEL (18)    | —            |
| title-quiz-veteran        | 答題老江湖     | epic      | LEVEL (24)    | —            |
| title-living-legend       | 活傳說         | epic      | LEVEL (30)    | —            |

考考你好夥伴 (`title-quiz-buddy`) comes with the first-purchase pack. 新生報到 (`title-welcome`) rides on the welcome mail draft. Event, code and referral titles are given by the campaign or event
that the Owner creates.

## Acquisition channels

Every cosmetic lists where it can be obtained (`acquisition`, shown on the item page): `SHOP`, `ACHIEVEMENT`,
`MISSION`, `EVENT`, `REDEEM`, `MAIL`, `STARTER_PACK`, `LEVEL`, `REFERRAL`, `SEASON`. The weekly chest's eight designated items
(`missions.weeklyDesignatedItems`) also list `MISSION`. Unlock-only items cannot list `SHOP`, carry a price or sit on
a shelf; the release validation refuses that.
