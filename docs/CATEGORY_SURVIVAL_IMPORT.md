# Importing Category Survival (逛三園) categories in the CMS

This is the Owner's path from a spreadsheet or a JSON file to a category players can pick. The CMS keeps every save
as a new draft revision; nothing in the CMS changes what rooms play. Section 4 puts
the saved categories online.

Open **題庫管理** in Directus, then **逛三園**.

## 0. Many categories at once

In **題目匯入**, upload one zip of category files (`<id>.json`) in 「圖檔包或逛三園題庫包」 (Owner only). Every category is
stored as its next draft revision, all or none; unchanged ones are skipped. Then continue with section 4.

## 1. Bring the category in

Either:

- **匯入完整分類 JSON**: a file in the bank format ([content/category-bank/FORMAT.md](../content/category-bank/FORMAT.md)),
  for a category that is not in the CMS yet. Review status, publish status and `enabled` in the file are ignored; the
  CMS always stores an unreviewed draft. To change a category that already exists, open it and append a CSV instead.
- **新增分類**: type a new id (lower-case letters, digits and hyphens, at most 48 characters; `random` and `custom` are
  reserved), then fill in 分類, 英文, 範圍, 來源, 授權 and 作者.

## 2. Add answers from a CSV

Use **下載答案 CSV 範本** or [content/category-bank/templates/answers-template.csv](../content/category-bank/templates/answers-template.csv)
([filled example](../content/category-bank/templates/answers-example-fruits.csv)). Save it as UTF-8 CSV.

| Column      | Required | Meaning                                                       |
| ----------- | -------- | ------------------------------------------------------------- |
| `canonical` | Yes      | The zh-TW name shown in results.                              |
| `synonyms`  | No       | Other zh-TW names for the same answer, separated by `\|`.     |
| `aliases`   | No       | English names or symbols, separated by `\|`.                  |
| `variants`  | No       | Simplified Chinese and regional spellings, separated by `\|`. |

**追加答案 CSV** adds every row to the open category with the next unused answer ids. The whole file is refused,
and nothing is added, when a row has the wrong number of columns, a header is unknown, a value repeats anything
already in the category (after width and case folding, so `ＰＩＮＥＡＰＰＬＥ` equals `pineapple`), or the category
would pass 2,000 answers.

## 3. Save

**儲存分類與答案** stores a new revision. If someone saved the same category after you opened it, the save is refused
(「已有新版，請重新載入分類」); reopen the category and apply your change again. Removed answers keep their ids
retired, so game logs stay readable.

## 4. Put them online, take one down

In **題目匯入**, create a new row (Owner only, [ADR 0042](adr/0042-survival-one-tick-publishing.md)):

- **逛三園主題全部上架**: the newest saved revision of every category goes live, AI drafts included. No review of each
  answer and no content release. The report counts what is new, what was already live, and names any category the game
  refused with the reason. Ticking it again after an edit publishes only what changed.
- **逛三園下架主題**: names (or ids) of categories to take out. Running games finish. A later 「全部上架」 puts them
  back unless they are named here in the same row.

Players see the change when they open the room form again. The mode itself needs `flags.categorySurvival`, and AI
categories need `flags.aiQuestionsLive`, both in the active content release; the report says so when they are off.

The older route (**核准已儲存版本並匯出上架檔**, then [PRIVATE_CATEGORY_BANKS.md](PRIVATE_CATEGORY_BANKS.md)) is only for
an environment that serves banks from a private R2 bucket.

## Topic categories (大類) do not apply here

Question topics belong to one of seven fixed top-level categories (大類): 生活 `life`, 地理 `geography`, 科學 `science`,
歷史文化 `history_culture`, 娛樂 `entertainment`, 運動 `sports`, 科技 `technology`. The 大類 groups topics in the app, ranked
matches mix questions by 大類 weight (生活 20%, 科技 and 運動 10% each, the rest 15%), and a question CSV is refused when its `category` column disagrees with the topic it is imported
into. A 逛三園 category is a set of accepted answers judged on its own, so it has no 大類.
