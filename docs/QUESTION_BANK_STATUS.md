# Question bank status

Last updated: 2026-12-12 (content branch `content/question-bank-and-category-answer-drafts`).

Nothing in this document is reviewed content. Every item below is an **AI draft** (`origin: AI_DRAFT`), carries no
reviewer and no verification date, is licensed `TBD-ai-draft`, and is blocked from publication by the validators until
a named human reviewer approves it in the CMS. Synthetic and test content remains permanently unpublishable
(KI-QB-02 is still open: the game still has no reviewed question bank).

## Summary

| Bank                                   | Location                                  | Count                        | State              |
| -------------------------------------- | ----------------------------------------- | ---------------------------- | ------------------ |
| Quiz question drafts                   | `content/question-bank/ai-drafts/*.json`  | 121 questions, 6 topics      | AI_DRAFT           |
| Draft topics                           | `content/question-bank/topics.json`       | 6                            | DRAFT              |
| Category Survival (逛三園) answer bank | `content/category-bank/categories/*.json` | 40 categories, 2,974 answers | AI_DRAFT, disabled |

Checks (run from the repo root):

```bash
pnpm --filter @ka/question-bank run drafts       # 0 errors; warnings = UNVERIFIED / no source URL
pnpm --filter @ka/question-bank run categories   # 0 errors; warnings = AI_DRAFT / volatile
pnpm --filter @ka/question-bank test             # includes tests over the committed data
```

## Quiz question drafts

Format: the existing `AuthoringQuestionZ` schema (`tools/question-bank/src/validate.ts`), one JSON array per topic.
Every row has a 4-option MC variant and a TEXT variant (canonical, aliases, negatives), `rankedEligible: false`, and a
`待查證：…` source placeholder naming where a reviewer should check the fact.

| Topic slug        | zh-TW    | Category          | EASY | NORMAL | HARD | Total |
| ----------------- | -------- | ----------------- | ---: | -----: | ---: | ----: |
| `taiwan-culture`  | 台灣文化 | `history_culture` |    7 |      8 |    6 |    21 |
| `world-geography` | 世界地理 | `geography`       |    6 |      9 |    5 |    20 |
| `natural-science` | 自然科學 | `science`         |    6 |      8 |    6 |    20 |
| `food-and-drink`  | 美食飲品 | `life`            |    6 |      9 |    5 |    20 |
| `sports`          | 運動     | `sports`          |    5 |      9 |    6 |    20 |
| `technology`      | 科技     | `technology`      |    6 |      8 |    6 |    20 |

Automated checks that already ran on every draft: schema, 4 distinct MC options, answer not in the prompt, TEXT key
collisions (same matcher as the server), wrong MC option not accepted by the TEXT key, exact and near-duplicate prompts
(also against `tools/question-bank/samples`), one fact family per question, topic exists, and the AI_DRAFT gate
(`verifiedAt`/`reviewer` null, `rankedEligible` false, `TBD` licence). `manifest.json` pins a SHA-256 per file and the
bank version (`bankVersion: 1`); `run drafts --write-manifest` refreshes it after an edit.

Known content caveats for reviewers: `ai-tw-016` (number of recognised Indigenous peoples) and `ai-geo-007` (longest river)
depend on current or disputed facts; `ai-geo-017`, `ai-sci-010` and `ai-tech-007` need wording checked against the source.

Publication note: a topic tier needs at least max(60, 3N) fact families before it can publish, so these 20-question
topics are review material and seed content, not a publishable tier yet.

Images: all drafts are `promptType: TEXT`; no image questions were drafted. Each topic needs a cover (`coverAssetId`
is `null`).

## Category Survival answer bank

Format proposal: `content/category-bank/FORMAT.md`. Capacity policy proposal: open sets need EASY 100 / NORMAL 60 /
HARD 40 answers (and at least 12 players × 3 turns = 36); closed sets must be complete.

| Category                  | zh-TW        | Difficulty | Set            | Answers | Confusables | Capacity         | Max players |
| ------------------------- | ------------ | ---------- | -------------- | ------: | ----------: | ---------------- | ----------: |
| `animals`                 | 動物         | EASY       | open           |     167 |           7 | CAPACITY_OK      |          12 |
| `anime`                   | 動畫         | HARD       | open           |      51 |           3 | CAPACITY_OK      |          12 |
| `birds`                   | 鳥類         | NORMAL     | open           |      63 |           3 | CAPACITY_OK      |          12 |
| `board-games`             | 桌遊         | HARD       | open           |      42 |           1 | CAPACITY_OK      |          12 |
| `breakfast`               | 早餐         | NORMAL     | open           |      64 |           1 | CAPACITY_OK      |          12 |
| `chemical-elements`       | 化學元素     | HARD       | closed 118     |     118 |           3 | CAPACITY_OK      |          12 |
| `clothing`                | 服裝         | NORMAL     | open           |      63 |           2 | CAPACITY_OK      |          12 |
| `convenience-store-items` | 便利商店商品 | NORMAL     | open           |      63 |           3 | CAPACITY_OK      |          12 |
| `countries`               | 國家         | EASY       | open           |     196 |          12 | CAPACITY_OK      |          12 |
| `desserts`                | 甜點         | NORMAL     | open           |      72 |           1 | CAPACITY_OK      |          12 |
| `dinosaurs`               | 恐龍         | HARD       | open           |      51 |           7 | CAPACITY_OK      |          12 |
| `drinks`                  | 飲料         | NORMAL     | open           |      65 |           3 | CAPACITY_OK      |          12 |
| `flowers`                 | 花卉         | NORMAL     | open           |      69 |           1 | CAPACITY_OK      |          12 |
| `fruits`                  | 水果         | EASY       | open           |     100 |           5 | CAPACITY_OK      |          12 |
| `furniture`               | 家具         | HARD       | open           |      44 |           4 | CAPACITY_OK      |          12 |
| `gemstones`               | 寶石         | HARD       | open           |      42 |           2 | CAPACITY_OK      |          12 |
| `home-appliances`         | 家電         | NORMAL     | open           |      61 |           2 | CAPACITY_OK      |          12 |
| `hotpot-ingredients`      | 火鍋料       | NORMAL     | open           |      65 |           2 | CAPACITY_OK      |          12 |
| `human-organs`            | 人體器官     | HARD       | open           |      43 |           2 | CAPACITY_OK      |          12 |
| `iced-desserts`           | 冰品         | HARD       | open           |      43 |           2 | CAPACITY_OK      |          12 |
| `insects`                 | 昆蟲         | NORMAL     | open           |      64 |           6 | CAPACITY_OK      |          12 |
| `japan-cities`            | 日本城市     | NORMAL     | open           |      93 |           6 | CAPACITY_OK      |          12 |
| `movies`                  | 電影         | HARD       | open           |      51 |           1 | CAPACITY_OK      |          12 |
| `mrt-stations`            | 捷運站       | NORMAL     | open, volatile |     118 |           2 | CAPACITY_OK      |          12 |
| `musical-instruments`     | 樂器         | NORMAL     | open           |      64 |           1 | CAPACITY_OK      |          12 |
| `night-market-food`       | 夜市美食     | EASY       | open           |     103 |           1 | CAPACITY_OK      |          12 |
| `occupations`             | 職業         | EASY       | open           |     102 |           3 | CAPACITY_OK      |          12 |
| `programming-languages`   | 程式語言     | HARD       | open           |      44 |           3 | CAPACITY_OK      |          12 |
| `sea-creatures`           | 海洋生物     | NORMAL     | open           |      72 |           4 | CAPACITY_OK      |          12 |
| `singers`                 | 歌手         | HARD       | open, volatile |      42 |           0 | CAPACITY_OK      |          12 |
| `sports`                  | 運動         | NORMAL     | open           |      69 |           1 | CAPACITY_OK      |          12 |
| `stationery`              | 文具         | NORMAL     | open           |      63 |           2 | CAPACITY_OK      |          12 |
| `taiwan-attractions`      | 台灣景點     | NORMAL     | open           |      89 |           3 | CAPACITY_OK      |          12 |
| `taiwan-counties`         | 台灣縣市     | EASY       | closed 22      |      22 |           7 | CAPACITY_LIMITED |           7 |
| `taiwan-snacks`           | 台灣小吃     | NORMAL     | open           |      86 |           2 | CAPACITY_OK      |          12 |
| `trees`                   | 樹木         | NORMAL     | open           |      63 |           2 | CAPACITY_OK      |          12 |
| `us-states`               | 美國州       | NORMAL     | closed 50      |      50 |           6 | CAPACITY_OK      |          12 |
| `vegetables`              | 蔬菜         | EASY       | open           |     103 |           5 | CAPACITY_OK      |          12 |
| `vehicles`                | 交通工具     | NORMAL     | open           |      61 |           1 | CAPACITY_OK      |          12 |
| `world-capitals`          | 世界首都     | NORMAL     | open           |     133 |           7 | CAPACITY_OK      |          12 |

All 40 categories: `origin: AI_DRAFT`, `review.status: UNREVIEWED`, `publishStatus: DRAFT`, `enabled: false`,
`version: 1`, `license: TBD-ai-draft`, `coverAssetId`/`iconAssetId` null.

Reviewer attention points:

- Simplified-Chinese `variants` were generated with OpenCC 1.1.9 (`t2s`, `tw2sp`) at authoring time; check them.
- Answers with a `note` flag disputed membership (番茄 as a fruit), variety names (文旦, 愛文芒果), or political
  wording (台灣/中國 in `countries`, 耶路撒冷 in `world-capitals`) that needs an operations decision.
- `taiwan-counties` is `CAPACITY_LIMITED` (22 answers, at most 7 players).
- `mrt-stations` (Taipei Metro only) and `singers` are volatile and need periodic re-review; `singers` names real
  people.
- `chemical-elements` 104–118 use rare characters (e.g. 𨧀, 鿬) that some keyboards and fonts cannot produce; the
  element symbols are accepted as aliases.
- `programming-languages` accepts HTML/CSS pending a reviewer decision (noted on the answers).

Art needs: 40 covers and 40 icons for the categories, plus 6 topic covers.

## Human review steps (owner)

1. Pick reviewers (name and role) for each topic/category; AI cannot be the reviewer.
2. Fact-check each draft against a real source, replace the `待查證` text with the source and URL, and set a licence.
3. Import into the CMS (questions via the existing CSV path; categories via the bundle) and approve there, which
   records `reviewer` and `reviewedAt`.
4. For categories: confirm capacity, set art, mark `APPROVED`, then `PUBLISHED` and `enabled`.
5. Bump `version` / `bankVersion` on every later content edit.

## Import notes for the integration owner

- Questions: create the six topics in Directus first, then import with the existing `qb:import-csv` flow
  or load the JSON directly; origin stays `AI_DRAFT`. Validate with `pnpm qb:drafts`.
- Categories: `pnpm cs:validate` checks every category; `pnpm cs:validate --bundle <out.json>` writes a versioned
  bundle with a content hash per category. The server judge is `buildCategoryIndex` / `judgeCategory` in
  `@ka/game-engine` (re-exported by `@ka/question-bank`, so authoring checks and the server use one rule). Never send
  the bank or aliases to the client.
- Taken into the integration branch on 2026-12-12; all content stays `AI_DRAFT`, `DRAFT` and disabled.
