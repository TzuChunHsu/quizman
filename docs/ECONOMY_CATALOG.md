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
| home theme         | —                            | 2,500 柯基幣 | 380 汪鑽 | 680 汪鑽         |

Collector home themes (知識王者, 初代紀念) come only from an achievement or an event.

## Shelves

| Section   | Items                                          | Rule                                                                                                                       |
| --------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| PERMANENT | common cosmetics, shop titles, home themes     | always listed                                                                                                              |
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

幾何霓虹柯基 (`frame-geo-neon-corgi`) is the 破冰首儲包 frame and is never sold alone (its row has an end date in the
past, so the shelf never lists it).

## Paid products (unchanged, `docs/MONETIZATION_PLAN.md`)

| Product                                 | Reference price               | Content                                                                                             |
| --------------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------- |
| 破冰首儲包 `quizman.starter.icebreaker` | NT$33                         | 150 汪鑽 + 10 靈感 + 幾何霓虹柯基 frame, once                                                       |
| 俱樂部月卡 `quizman.club.30d`           | NT$120                        | 100 汪鑽 now + 12 汪鑽 a day for 30 days (about 460 汪鑽), larger 靈感 cap, 3 ad-free tickets a day |
| 汪鑽 100 / 330 / 600 / 1,250 / 2,700    | NT$33 / 100 / 170 / 330 / 670 | 100 汪鑽 ≈ NT$33                                                                                    |

## Free 汪鑽

About 210 汪鑽 a month is the design target for a player who logs in most days. `reports/operations-economy.md`
(`pnpm simulate`) gives the modelled figures: weekly supply, the daily chest of the missions (3 汪鑽), the weekly chest
(20 汪鑽), the daily 汪鑽 ad (5) and epic and rare achievements.

## Daily 柯基幣 budget (§3)

Target: a normal player earns about 300–450 柯基幣 a day, a heavy player at most about 800. The latest model run
(`reports/operations-economy.md`, seed 20261218, 84 days):

| Profile                                | 柯基幣 per day   | Free 汪鑽 per 30 days |
| -------------------------------------- | ---------------- | --------------------- |
| normal (≈ 4–5 games, a few ads)        | 320 (within)     | 150                   |
| heavy (≈ 18 games, every ad placement) | 1,108 (**over**) | 415                   |

The heavy player is over the band mostly from sources that existed before this work: ranked rewards (≈ 270 a day up to
the 600 cap) and the result-doubling and free-coin ads (≈ 260 a day). Missions and achievements add ≈ 375. Bringing a
heavy player under 800 needs an Owner decision on existing economy values, for example `rewards.rankedDailyCap`
600 → 300 or `shop.ads.placements.resultCoinsDouble.perDay` 3 → 1. Nothing was changed without that decision.

## Titles (40)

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

Two titles need an Owner step before players can get them: 考考你好夥伴 (`title-quiz-buddy`) is meant for the
破冰首儲包, which changes a paid product (add it to `shop.products[0].itemIds` only after approval), and 新生報到
(`title-welcome`) rides on the welcome mail draft. Event, code and referral titles are given by the campaign or event
that the Owner creates.

## Acquisition channels

Every cosmetic lists where it can be obtained (`acquisition`, shown on the item page): `SHOP`, `ACHIEVEMENT`,
`MISSION`, `EVENT`, `REDEEM`, `MAIL`, `STARTER_PACK`, `LEVEL`, `REFERRAL`. The weekly chest's eight designated items
(`missions.weeklyDesignatedItems`) also list `MISSION`. Unlock-only items cannot list `SHOP`, carry a price or sit on
a shelf; the release validation refuses that.
