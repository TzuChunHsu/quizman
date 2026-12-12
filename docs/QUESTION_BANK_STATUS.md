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
pnpm cs:validate                                 # 0 errors, 0 warnings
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

Format: `docs/CATEGORY_SURVIVAL.md` section 1, validated by `validateCategoryBank` in
`packages/game-engine/src/category-bank.ts`. Run `pnpm cs:validate`: 40 files, 0 errors, 0 warnings.

Every bank has `schemaVersion: 1`, `status: AI_DRAFT`, `source.kind: AI_DRAFT`, `reviewedBy: null`, `version: 1`,
`coverAssetId: cs-cover-<categoryId>` and `iconAssetId: cs-icon-<categoryId>` (art not made yet). `minPlayableAnswers`
is 40, except 20 for `taiwan-counties` (a closed list of 22). `source.notes` records the scope, the sources a reviewer
should check, whether the list is closed or volatile, and how the Simplified aliases were produced.

Answer ids are stable lower-case slugs: the English name where one exists, otherwise the pinyin of the canonical
name. Synonyms, Simplified forms and English names are aliases of one id. Plausible-but-wrong inputs are `disputed`
entries with `REJECT` and a reason; inappropriate inputs are `banned`.

`bankPlayable` needs max(minPlayableAnswers, players × 8) answers. All 40 banks support 5-player rooms except
`taiwan-counties` (2 players); a 6-player room needs 48 answers, which 32 banks meet.

| Category                  | zh-TW        | Difficulty | Answers | Disputed | Banned | Max players (8 per seat) |
| ------------------------- | ------------ | ---------- | ------: | -------: | -----: | -----------------------: |
| `animals`                 | 動物         | easy       |     167 |        7 |      1 |                       12 |
| `anime`                   | 動畫         | hard       |      51 |        3 |      0 |                        6 |
| `birds`                   | 鳥類         | medium     |      63 |        3 |      0 |                        7 |
| `board-games`             | 桌遊         | hard       |      42 |        1 |      0 |                        5 |
| `breakfast`               | 早餐         | medium     |      64 |        1 |      0 |                        8 |
| `chemical-elements`       | 化學元素     | hard       |     118 |        3 |      0 |                       12 |
| `clothing`                | 服裝         | medium     |      63 |        2 |      0 |                        7 |
| `convenience-store-items` | 便利商店商品 | medium     |      63 |        3 |      0 |                        7 |
| `countries`               | 國家         | easy       |     196 |       12 |      0 |                       12 |
| `desserts`                | 甜點         | medium     |      72 |        1 |      0 |                        9 |
| `dinosaurs`               | 恐龍         | hard       |      51 |        7 |      0 |                        6 |
| `drinks`                  | 飲料         | medium     |      65 |        3 |      0 |                        8 |
| `flowers`                 | 花卉         | medium     |      69 |        1 |      0 |                        8 |
| `fruits`                  | 水果         | easy       |     100 |        5 |      0 |                       12 |
| `furniture`               | 家具         | hard       |      44 |        4 |      0 |                        5 |
| `gemstones`               | 寶石         | hard       |      42 |        2 |      0 |                        5 |
| `home-appliances`         | 家電         | medium     |      61 |        2 |      0 |                        7 |
| `hotpot-ingredients`      | 火鍋料       | medium     |      65 |        2 |      0 |                        8 |
| `human-organs`            | 人體器官     | hard       |      43 |        2 |      0 |                        5 |
| `iced-desserts`           | 冰品         | hard       |      43 |        2 |      0 |                        5 |
| `insects`                 | 昆蟲         | medium     |      64 |        6 |      0 |                        8 |
| `japan-cities`            | 日本城市     | medium     |      93 |        6 |      0 |                       11 |
| `movies`                  | 電影         | hard       |      51 |        1 |      0 |                        6 |
| `mrt-stations`            | 捷運站       | medium     |     118 |        2 |      0 |                       12 |
| `musical-instruments`     | 樂器         | medium     |      64 |        1 |      0 |                        8 |
| `night-market-food`       | 夜市美食     | easy       |     103 |        1 |      0 |                       12 |
| `occupations`             | 職業         | easy       |     102 |        3 |      2 |                       12 |
| `programming-languages`   | 程式語言     | hard       |      44 |        3 |      0 |                        5 |
| `sea-creatures`           | 海洋生物     | medium     |      72 |        4 |      0 |                        9 |
| `singers`                 | 歌手         | hard       |      42 |        0 |      0 |                        5 |
| `sports`                  | 運動         | medium     |      69 |        1 |      0 |                        8 |
| `stationery`              | 文具         | medium     |      63 |        2 |      0 |                        7 |
| `taiwan-attractions`      | 台灣景點     | medium     |      89 |        3 |      0 |                       11 |
| `taiwan-counties`         | 台灣縣市     | easy       |      22 |        7 |      0 |                        2 |
| `taiwan-snacks`           | 台灣小吃     | medium     |      86 |        2 |      0 |                       10 |
| `trees`                   | 樹木         | medium     |      63 |        2 |      0 |                        7 |
| `us-states`               | 美國州       | medium     |      50 |        6 |      0 |                        6 |
| `vegetables`              | 蔬菜         | easy       |     103 |        5 |      0 |                       12 |
| `vehicles`                | 交通工具     | medium     |      61 |        1 |      0 |                        7 |
| `world-capitals`          | 世界首都     | medium     |     133 |        7 |      0 |                       12 |

Reviewer attention points:

- Simplified-character aliases were generated with OpenCC 1.1.9 (`t2s`, `tw2sp`) at authoring time; check them.
- Answers with a `note` flag disputed membership (番茄 as a fruit), variety names (文旦, 愛文芒果), or political
  wording (台灣/中國 in `countries`, 耶路撒冷 in `world-capitals`) that needs an operations decision.
- `mrt-stations` (Taipei Metro only) and `singers` change over time and need periodic re-review; `singers` names real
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
4. For categories: confirm capacity, add the art, set `source.kind` to `MIXED`, `reviewedBy`, and `status: APPROVED`.
5. Bump `version` / `bankVersion` on every later content edit.

## Import notes for the integration owner

- Questions: create the six topics in Directus first, then import with the existing `qb:import-csv` flow
  or load the JSON directly; origin stays `AI_DRAFT`.
- Categories: the files already follow `docs/CATEGORY_SURVIVAL.md` section 1, so the game engine can load them
  directly with `buildCategoryIndex`; they stay unplayable until `APPROVED`.
- Root `package.json` was not changed; add a `qb:drafts` alias there if wanted.
