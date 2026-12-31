# Economy catalog (operations-ready §4, launch)

The launch catalog as data lives in `packages/shared/src/catalog-seed.ts`. `pnpm catalog:seed` writes it into
`infra/directus/schema/seed-items.json`; CMS setup then creates missing rows and fills empty fields of rows that are
still drafts (`fill`). A value the Owner already typed, and any approved row, is never overwritten. Nothing reaches
players until the Owner approves the rows and publishes a release. A unit test (`catalog-seed.test.ts`) keeps the file
in step with the tables and checks every rule below.

Principles (Owner, §0): 汪鑽 buy cosmetics, revives and 靈感 only. No pay-to-win, no gacha, no fake discounts and no
countdown pressure. The one lucky draw in the game is the free daily chest, with its chances shown (docs/MISSIONS.md);
nothing that can be bought is random. Daily discounts are real (the same price is charged at quote and purchase all day) and are off
until the Owner sets `shop.rotation.dailyDiscountSlots` and `dailyDiscountPct`.

## Prices by type and rarity (Owner-approved starting prices)

| Type               | Common                       | Rare         | Epic     | Legendary                |
| ------------------ | ---------------------------- | ------------ | -------- | ------------------------ |
| avatar             | 300 柯基幣 (經典柯基 free)   | 1,200 柯基幣 | 200 汪鑽 | achievement-only         |
| frame              | 300 柯基幣 (經典銀環 free)   | 1,500 柯基幣 | 260 汪鑽 | 680 汪鑽, or achievement |
| nameplate          | 300 柯基幣 (經典編輯 free)   | 1,500 柯基幣 | 260 汪鑽 | 680 汪鑽, or achievement |
| title              | 200 柯基幣 (我來考考你 free) | 800 柯基幣   | —        | —                        |
| emote pack         | 400 柯基幣                   | 1,800 柯基幣 | 260 汪鑽 | —                        |
| profile background | 400 柯基幣                   | 1,500 柯基幣 | 220 汪鑽 | 480 汪鑽                 |
| battle background  | 450 柯基幣                   | 1,600 柯基幣 | 240 汪鑽 | 500 汪鑽                 |
| VS banner          | 400 柯基幣                   | 1,800 柯基幣 | 280 汪鑽 | 680 汪鑽                 |
| answer effect      | 400 柯基幣                   | 1,600 柯基幣 | 240 汪鑽 | 480 汪鑽                 |
| victory animation  | 700 柯基幣                   | 2,500 柯基幣 | 380 汪鑽 | 680 汪鑽                 |
| tug-of-war animal  | 600 柯基幣                   | 1,800 柯基幣 | 320 汪鑽 | 680 汪鑽                 |

Home themes were retired on 2026-12-21 (Owner; migration 0063): not sold, not stored, not in the app.

The December 27 personal cosmetic reduction applies through the existing CMS launch action and subsequent release publication.
It targets original version-one prices, including the nine imported common profile scenes and six matching theme sets.
Changed prices, retired rows and changed set compositions are preserved. A price change increments the quote version.

## Shelves

| Section   | Items                                                  | Rule                                                                                                                       |
| --------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| PERMANENT | common cosmetics, shop titles                          | always listed                                                                                                              |
| ROTATION  | rare (weight 10), epic (6) and legendary (3) cosmetics | daily (6 slots), weekly (3) and featured (2) shelves from config `shop.rotation`, the same for every player all Taipei day |
| BUNDLE    | the two outfits and the six themes                     | always listed                                                                                                              |
| EVENT     | none at launch                                         | for limited events with `available_from` / `available_to`                                                                  |

Every item stays in the full catalog (`sections.all`); the shelves only feature it. An owned item shows 已擁有 and
cannot be bought again; a retired item stays with its owners.

## Bundles

Priced at about 75% of their parts, in 汪鑽. Parts priced in 柯基幣 count at 10 柯基幣 per 汪鑽 for this sum only
(a planning figure, not an exchange the game offers; **Owner to confirm**).

| Bundle                                              | Parts                                                | Sum      | Price        |
| --------------------------------------------------- | ---------------------------------------------------- | -------- | ------------ |
| 午夜舞台黑金套組 `bundle-midnight-stage-black-gold` | 4 epic items (200 + 260 + 260 + 260 汪鑽)            | 980 汪鑽 | **740 汪鑽** |
| 都會柯基精選套組 `bundle-urban-corgi-premium`       | 1 epic + 3 rare (200 汪鑽 + 4,200 柯基幣 ≈ 620 汪鑽) | 620 汪鑽 | **470 汪鑽** |

Six themes (`THEME_SETS`, 2026-12-25) follow the same discount. A set whose parts all cost 柯基幣 is sold for 柯基幣
(`bundlePrice`): 放學後校園 1,500, 復古電視台 1,500, 巷口早餐店 1,200 and 海島夏天 6,800 柯基幣. 雪夜溫泉 costs 840 and 金龍殿堂
2,120 汪鑽. A player who has some of the parts pays only for the others.

汪掌桂冠 (`frame-geo-neon-corgi`) is the 首儲大禮包 frame and is never sold alone (its row has an end date in the
past, so the shelf never lists it).

## Paid products

`docs/MONETIZATION_PLAN.md` lists them; they are edited in the CMS collection `ka_store_products`.

## Review of the whole economy (2026-12-22, second pass: priced for revenue)

What the live CMS really holds, read on 2026-12-22:

| Shelf                 | Items on sale | Cost of everything |
| --------------------- | ------------- | ------------------ |
| 柯基幣 (common, rare) | 406           | 288,100 柯基幣     |
| 汪鑽 (epic)           | 114           | 24,880 汪鑽        |
| Legendary, 汪鑽       | **0 of 96**   | none could be got  |

Findings and what changed:

1. **Nothing expensive was for sale.** 93 legendary frames and nameplates were drawn, approved and locked. Fourteen now
   open: twelve at 680 汪鑽 and two only in 皇家典藏箱. The rest come out a few a month, which gives payers a reason to
   return. Three legendary items stay achievement-only.
2. **The 柯基幣 catalog is five times larger than this file said** (it said 52,700). Free players cannot run out, so the
   柯基幣 side can stay generous and carry the ads: free 柯基幣 ad 40 → 60 and 2 → 3 a day, doubled result 2 → 3 a day.
3. **汪鑽 were given away too fast to the players most likely to pay.** A player with 18 games a day got 685 a month
   free, more than the NT$170 pack. Ranked chests, the daily chest and the daily 汪鑽 ad pay a little less: 533 now. A
   normal player goes from 205 to 170.
4. **Epic prices rise a little** (avatar 180 → 200, frame and nameplate 220 → 260, animals 280 → 320), so the NT$100
   pack buys one with little left over.

| Player                       | 柯基幣 a day | Free 汪鑽 a month | What that buys                                                       |
| ---------------------------- | ------------ | ----------------- | -------------------------------------------------------------------- |
| normal, 4–5 games, a few ads | 406          | 170               | a common item a day or a rare one every 4 days; an epic in 5–8 weeks |
| heavy, 18 games, every ad    | 1,429        | 533               | a rare item a day; two epics a month, or a legendary in 6 weeks      |
| normal with the monthly pass | 506          | 1,370             | two legendaries, or five epics, a month                              |

These are model figures (`reports/operations-economy.md`, seed 20261218, 84 days), not player data.

### Third pass (2026-12-24, before the store test)

Playing the game against the live config showed three faults that the model had hidden:

1. **經典十題 paid no 柯基幣 at all**, and no XP either when a half had fewer than three right answers. It is the main key
   of the home page. It now pays 2 柯基幣 for every right answer and XP in proportion.
2. **A topic that was already cleared paid nothing**, so practice was worth nothing. It now pays the same 2 a right
   answer. A 生存挑戰 that ends before its first chest does too.
3. **The daily chest opened about once a week for a normal player.** The model dealt every board from the same three
   missions, which hid it. With the dealing fixed, a normal player finished all three on 13 of 84 days. A chest now opens
   after two of three missions, a board runs from easy to hard, and missions that need a friend go only to players who
   have one: 48 of 84 days.

| Player | 柯基幣 a day | Free 汪鑽 a month | Daily chest   | Weekly chest    |
| ------ | ------------ | ----------------- | ------------- | --------------- |
| normal | 515          | 214               | 48 of 84 days | 3.4 of 12 weeks |
| heavy  | 1,599        | 533               | every day     | every week      |

### Fourth pass (2026-12-30, Owner: balance the modes)

1. **逛三園 paid nothing**, although it is one of the friend-room games. It now pays what a friend room pays (20 for a sole
   first place, 5 for the others, 10 XP) under the same limits (60 柯基幣 a day, the same pair twice a day), and counts
   toward 今日進度. A player takes part once one of their answers was accepted.
2. **經典十題 pays 3 柯基幣 a right answer** (`tenExtraCoinsPerCorrect`), at most 30. It costs 1 靈感 and, unlike a topic or
   a survival run, has no star or chest reward on top.
3. **A 生存挑戰 never pays less than its right answers do** (2 each). After the three daily chests, clearing three levels
   paid nothing while losing earlier paid something.

The model does not count the third change: it only raises runs after the daily chests are used up.

| Player | 柯基幣 a day | Free 汪鑽 a month | Daily chest   | Weekly chest    |
| ------ | ------------ | ----------------- | ------------- | --------------- |
| normal | 524          | 215               | 48 of 84 days | 3.4 of 12 weeks |
| heavy  | 1,637        | 533               | every day     | every week      |

A new player who plays every day had (third pass) 605 柯基幣 after the first day (two common items), 1,759 after three and 4,622
after seven.

## Free 汪鑽

About 180 汪鑽 a month is the design target for a player who logs in most days (`OPS_BUDGET.freeGemsPer30Days`). Raise it
before raising anything else if new players leave without ever owning an epic item.

## Daily 柯基幣 budget (§3)

Target: 400–550 柯基幣 a day for a normal player and at most 1,650 for a heavy one. At 1,600 a day the live 柯基幣
catalog still lasts about six months.

## Rewards for playing

| Source                  | Amount (default config)                                                                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Every solo game         | 2 柯基幣 per correct answer (`rewards.tenCoinsPerCorrect`), 3 in 經典十題 (`+ tenExtraCoinsPerCorrect`); a survival run pays its chests or this, whichever is more |
| Ranked and friend match | a win pays more than a draw and a draw more than a loss (`rewards.rankedWin/Draw/Loss`, `friendWin/friendMatch`); 逛三園 pays as a friend match                    |
| Levels                  | 40 柯基幣 a level; every fifth level 200 柯基幣 and 10 汪鑽 (`xp.levelCoins`, `xp.milestone*`)                                                                     |
| Weekly ranked chests    | bronze, silver, gold, then a repeating chest (`rewards.rankedChests`)                                                                                              |
| Ranked season           | by the highest tier reached, see below                                                                                                                             |

### Level rewards (`xp`)

Every level pays 40 柯基幣 and every fifth level 200 with 10 汪鑽. Every third level up to 30 (`itemEvery`) also pays a cosmetic
that is never sold (`itemRewards`), an animal and a title in turn: 柴犬 (3), 出道新星 (6), 石虎 (9), 寶藏獵人 (12),
台灣黑熊 (15), 舞台常客 (18), 水獺 (21), 答題老江湖 (24), 小熊貓 (27), 活傳說 (30). The next one is always on screen, at most
three levels away.

### Tug-of-war animals

26 animals ship with the app: 5 level rewards, 2 that come only with a store product (黃金獵犬 with the first purchase, 黑貓
with the club pass), 15 for sale, and four cats that stay drafts until they are redrawn sitting (賓士貓, 布偶貓, 暹羅貓 and
無毛貓, ART_REQUESTS A2). Common 600 and rare 1,800 柯基幣, epic 320 汪鑽.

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
