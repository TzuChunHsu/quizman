# ADR 0039: the Owner imports a whole question bank in one file, and AI multiple choice may be ranked

Status: accepted (Owner 2026-12-22). Owner decision: the 10,000-question bank is finished; "選擇題競技可以開啟 我要你直接幫我審核通過上架" (open ranked multiple choice; approve and list the bank directly), and the questions now in the database are test questions to be removed.

## Context

A pasted sheet stops at 500 rows and creates rows one by one. ADR 0038 kept every AI question out of ranked play, which left ranked multiple choice without a pool. The repository is public, so an answer bank must not be committed.

## Decision

1. `ka_question_imports` takes one uploaded CSV (`csv_file`, Owner only). The whole file is checked before anything is written, then written in parts of 400 rows, one transaction each. Importing the same file again continues where it stopped: questions already there are skipped.
2. Its questions are approved at once with the reviewer `Owner 批次核准`. That records who took the decision; it does not claim that a person checked each fact.
3. `retire_existing` sets the questions that were live before to `retired` and archives topics left empty. Nothing is deleted.
4. `flags.aiQuestionsRanked` (default **off**, high risk) lets AI multiple-choice questions be ranked while `aiQuestionsLive` is on. Typed AI questions never are (amended by [ADR 0041](0041-duel-text-questions.md): typed ones follow their topic). Questions readable in a ranked round (prompt up to 70 characters, options up to 16) are marked on import; the flag is the only switch (the separate `ranked_mc` tick was removed on 2026-12-23, because forgetting it silently kept new questions out of ranked play).
5. Missing topics are created from `official-topics.zh-TW.json` (40 topics, multiple choice only).
6. The release hash is computed piece by piece and the request text is dropped after parsing. Publishing 10,000 questions then needs about 70 MB of heap instead of about 100 MB; a Worker has 128 MB.

## Consequences

- Wrong facts can now decide a ranked game. Players report them from 復盤 (`docs/OPERATIONS_READY.md`), and turning either flag off and publishing removes them.
- Reviewed banks stay outside git. The file is kept by the Owner.

## Tests

`infra/directus/scripts/e2e-bank-import.mjs` (real Directus), `services/api/test/unit.test.ts` (ranked gate), `cosmetic-release.test.ts` (hash unchanged).

## Addition: one-tick launch and store products (Owner 2026-12-22)

- `launch_catalog` on the same page approves every draft that is ready (`src/launch.js`): shop items with a picture, store
  products whose items are on sale, all achievements and missions. It also turns on the flags they need. Items without
  art stay drafts and are counted in the report. Players see nothing until a release is published.
- `ka_store_products` is the form for everything sold for real money. Approved rows replace `shop.products` and the
  汪鑽 mapping of both stores in the manifest (`src/store-products.js`). An approved row's own 汪鑽 cannot change, because
  the SKU history is append-only; its bonus can.
- `flags.achievementRewards` and `flags.aiQuestionsRanked` default to on.
