# Question bank status

Last updated: 2026-12-12 (draft bank version 2).

Nothing in this document is reviewed content. Every item below is an **AI draft** (`origin: AI_DRAFT`), carries no
reviewer and no verification date, is licensed `TBD-ai-draft`, and is blocked from publication by the validators until
a named human reviewer approves it in the CMS. Synthetic and test content remains permanently unpublishable
(KI-QB-02 is still open: the game still has no reviewed question bank).

## Summary

| Bank                                   | Location                                  | Count                        | State              |
| -------------------------------------- | ----------------------------------------- | ---------------------------- | ------------------ |
| Quiz question drafts                   | `content/question-bank/ai-drafts/*.json`  | 144 questions, 6 topics      | AI_DRAFT           |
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
Every row has a 4-option MC variant and a TEXT variant (canonical, aliases, negatives), `rankedEligible: false`, and an unverified source.
31 rows include reference URLs. The other 113 still need links. A source URL does not establish review or licensing.

| Topic slug        | zh-TW    | Category          | EASY | NORMAL | HARD | Total |
| ----------------- | -------- | ----------------- | ---: | -----: | ---: | ----: |
| `taiwan-culture`  | 台灣文化 | `history_culture` |    9 |     10 |    6 |    25 |
| `world-geography` | 世界地理 | `geography`       |    7 |     10 |    6 |    23 |
| `natural-science` | 自然科學 | `science`         |    8 |      9 |    7 |    24 |
| `food-and-drink`  | 美食飲品 | `life`            |    8 |     11 |    5 |    24 |
| `sports`          | 運動     | `sports`          |    6 |     12 |    7 |    25 |
| `technology`      | 科技     | `technology`      |    6 |      9 |    8 |    23 |

Automated checks that already ran on every draft: schema, 4 distinct MC options, answer not in the prompt, TEXT key
collisions (same matcher as the server), wrong MC option not accepted by the TEXT key, exact and near-duplicate prompts
(also against `tools/question-bank/samples`), one fact family per question, topic exists, and the AI_DRAFT gate
(`verifiedAt`/`reviewer` null, `rankedEligible` false, `TBD` licence). `manifest.json` pins a SHA-256 per file and the
bank version (`bankVersion: 2`); `run drafts --write-manifest` refreshes it after an edit.

Known content caveats for reviewers: `ai-tw-016` (number of recognised Indigenous peoples) and `ai-geo-007` (longest river)
depend on current or disputed facts; `ai-geo-017`, `ai-sci-010` and `ai-tech-007` need wording checked against the source.

Publication note: a topic tier needs at least max(60, 3N) fact families before it can publish, so these 23–25 question
topics are review material and seed content, not a publishable tier yet.

Images: all drafts are `promptType: TEXT`; no image questions were drafted. All six draft topics reference matching topic covers. These associations do not authorize release.

## Category Survival answer bank

All eligible categories support 2–8 players. The editorial targets are 100/60/40 for open sets.
Closed sets require exact completeness.

| Category                  | zh-TW        | Difficulty | Set            | Answers | Confusables | Capacity    |
| ------------------------- | ------------ | ---------- | -------------- | ------: | ----------: | ----------- |
| `animals`                 | 動物         | EASY       | open           |     167 |           7 | CAPACITY_OK |
| `anime`                   | 動畫         | HARD       | open           |      51 |           3 | CAPACITY_OK |
| `birds`                   | 鳥類         | NORMAL     | open           |      63 |           3 | CAPACITY_OK |
| `board-games`             | 桌遊         | HARD       | open           |      42 |           1 | CAPACITY_OK |
| `breakfast`               | 早餐         | NORMAL     | open           |      64 |           1 | CAPACITY_OK |
| `chemical-elements`       | 化學元素     | HARD       | closed 118     |     118 |           3 | CAPACITY_OK |
| `clothing`                | 服裝         | NORMAL     | open           |      63 |           2 | CAPACITY_OK |
| `convenience-store-items` | 便利商店商品 | NORMAL     | open           |      63 |           3 | CAPACITY_OK |
| `countries`               | 國家         | EASY       | open           |     196 |          12 | CAPACITY_OK |
| `desserts`                | 甜點         | NORMAL     | open           |      72 |           1 | CAPACITY_OK |
| `dinosaurs`               | 恐龍         | HARD       | open           |      51 |           7 | CAPACITY_OK |
| `drinks`                  | 飲料         | NORMAL     | open           |      65 |           3 | CAPACITY_OK |
| `flowers`                 | 花卉         | NORMAL     | open           |      69 |           1 | CAPACITY_OK |
| `fruits`                  | 水果         | EASY       | open           |     100 |           5 | CAPACITY_OK |
| `furniture`               | 家具         | HARD       | open           |      44 |           4 | CAPACITY_OK |
| `gemstones`               | 寶石         | HARD       | open           |      42 |           2 | CAPACITY_OK |
| `home-appliances`         | 家電         | NORMAL     | open           |      61 |           2 | CAPACITY_OK |
| `hotpot-ingredients`      | 火鍋料       | NORMAL     | open           |      65 |           2 | CAPACITY_OK |
| `human-organs`            | 人體器官     | HARD       | open           |      43 |           2 | CAPACITY_OK |
| `iced-desserts`           | 冰品         | HARD       | open           |      43 |           2 | CAPACITY_OK |
| `insects`                 | 昆蟲         | NORMAL     | open           |      64 |           6 | CAPACITY_OK |
| `japan-cities`            | 日本城市     | NORMAL     | open           |      93 |           6 | CAPACITY_OK |
| `movies`                  | 電影         | HARD       | open           |      51 |           1 | CAPACITY_OK |
| `mrt-stations`            | 捷運站       | NORMAL     | open, volatile |     118 |           2 | CAPACITY_OK |
| `musical-instruments`     | 樂器         | NORMAL     | open           |      64 |           1 | CAPACITY_OK |
| `night-market-food`       | 夜市美食     | EASY       | open           |     103 |           1 | CAPACITY_OK |
| `occupations`             | 職業         | EASY       | open           |     102 |           3 | CAPACITY_OK |
| `programming-languages`   | 程式語言     | HARD       | open           |      44 |           3 | CAPACITY_OK |
| `sea-creatures`           | 海洋生物     | NORMAL     | open           |      72 |           4 | CAPACITY_OK |
| `singers`                 | 歌手         | HARD       | open, volatile |      42 |           0 | CAPACITY_OK |
| `sports`                  | 運動         | NORMAL     | open           |      69 |           1 | CAPACITY_OK |
| `stationery`              | 文具         | NORMAL     | open           |      63 |           2 | CAPACITY_OK |
| `taiwan-attractions`      | 台灣景點     | NORMAL     | open           |      89 |           3 | CAPACITY_OK |
| `taiwan-counties`         | 台灣縣市     | EASY       | closed 22      |      22 |           7 | CAPACITY_OK |
| `taiwan-snacks`           | 台灣小吃     | NORMAL     | open           |      86 |           2 | CAPACITY_OK |
| `trees`                   | 樹木         | NORMAL     | open           |      63 |           2 | CAPACITY_OK |
| `us-states`               | 美國州       | NORMAL     | closed 50      |      50 |           6 | CAPACITY_OK |
| `vegetables`              | 蔬菜         | EASY       | open           |     103 |           5 | CAPACITY_OK |
| `vehicles`                | 交通工具     | NORMAL     | open           |      61 |           1 | CAPACITY_OK |
| `world-capitals`          | 世界首都     | NORMAL     | open           |     133 |           7 | CAPACITY_OK |

All 40 categories: `origin: AI_DRAFT`, `review.status: UNREVIEWED`, `publishStatus: DRAFT`, `enabled: false`,
`version: 1`, `license: TBD-ai-draft`, cover and icon IDs checked against the art manifest.

Reviewer attention points:

- Simplified-Chinese `variants` were generated with OpenCC 1.1.9 (`t2s`, `tw2sp`) at authoring time; check them.
- Answers with a `note` flag disputed membership (番茄 as a fruit), variety names (文旦, 愛文芒果), or political
  wording (台灣/中國 in `countries`, 耶路撒冷 in `world-capitals`) that needs an operations decision.
- `taiwan-counties` is `CAPACITY_OK` (22 answers, 2–8 players).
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
