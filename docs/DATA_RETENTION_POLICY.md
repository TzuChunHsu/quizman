# 資料保存期限政策（提案，2026-12-11）

本文件列出每張會隨玩家數成長的資料表：目前保存多久、誰會讀它、建議保存多久、怎麼清理。

**狀態：除了「已實作」欄寫明的項目，其餘都是提案，等 Owner 核准後才改程式。** 現行清理規則沒有因為這次審查而變長或變短；這次只把既有的清理改成分批執行（`services/api/src/jobs/tasks.ts`），避免一次刪幾百萬列鎖住資料表。

## 不得刪除的資料

以下資料在任何方案中都不會被清理或封存後刪除，因為它們是金錢、退款、稽核或玩家紀錄的依據：

- `economy.ledger`、`economy.play_credit_ledger`、`economy.wallets`、`economy.play_credit_lots`（AGENTS.md：只能附加）
- `ops.audit_log`、`ops.action_approvals`、`ops.admin_action_requests`、`ops.owner_confirmations`、`ops.grant_clawbacks`、`economy.clawback_items`
- `economy.store_transactions`、`economy.store_event_inbox`、`economy.refund_adjustments`、`economy.early_refunds`、`economy.shop_orders`、`economy.entry_spends`、`economy.credit_exchanges`
- `game.solo_runs`、`game.matches`、`game.match_players`、`game.rating_history`、`game.personal_bests`、`game.ratings`、`game.player_stats`、`game.player_awards`（玩家戰績與排行榜依據）
- `game.mail_campaigns`、`game.mail_recipients`、`game.mail_state`（領取紀錄是發放與追回的依據）

刪除帳號仍走既有的 `ops.account_deletion_jobs` 流程，不受本文件影響。

## 會成長的資料表

成長量以「每答一題」或「每玩一局」估算，數字來自本機負載測試（`docs/PERFORMANCE_BENCHMARK.md` §3）的資料庫成長量，包含索引。

| 資料表                           | 每次寫入                                | 誰會讀                                            | 現行保存                                                    | 建議                                                                                                | 狀態                                |
| -------------------------------- | --------------------------------------- | ------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `game.question_exposures`        | 每題 1 列                               | 出題避免重複（每人最近 ≤500 題、主題最近 N 題）   | 90 天，分批刪除                                             | 改為 30 天；出題只需要最近 500 題，30 天對每天玩 20 題的人已足夠                                    | 分批刪除已實作；天數待核准          |
| `game.solo_answers`              | 每題 1 列                               | 玩家歷史、申訴、分析重建                          | 永久；打字原文 30 天後清空（`TYPED_ANSWER_RETENTION_DAYS`） | 結束超過 180 天的局：作答明細封存到私有 R2 後刪除，`solo_runs` 保留結果                             | 提案                                |
| `game.solo_question_plan`        | 每局建立時一次寫入整局題目              | 進行中的局；結束後只供除錯                        | 永久                                                        | 結束超過 30 天即刪除（結果已在 `solo_answers` 與 `solo_runs`）                                      | 提案                                |
| `game.solo_runs`                 | 每局 1 列                               | 戰績、歷史、排行榜重算、分析                      | 永久                                                        | 永久保留（玩家紀錄）；若 180 天後封存作答明細，此表仍保留                                           | 不變                                |
| `analytics.topic_answers`        | 每題 1 列（主題模式）                   | 營運題目分析                                      | 永久                                                        | 保留 400 天明細，之後只留 `analytics.topic_daily` 彙總；明細可由 `game.solo_answers` 在保存期內重建 | 提案                                |
| `analytics.topic_runs`           | 每局 1 列（主題模式）                   | 營運分析                                          | 永久                                                        | 同上，400 天                                                                                        | 提案                                |
| `ops.projection_outbox`          | 每局、每場對戰、每筆購買、改暱稱各 1 列 | Directus 投影以游標讀取（`/internal/projection`） | 永久，沒有清理                                              | 刪除比「所有讀取端已確認的游標」更舊且超過 14 天的列；需要先記錄讀取端已讀到哪裡                    | 提案                                |
| `game.stat_events`               | 每次結算每位玩家 1 列（統計冪等）       | 結算時檢查是否已統計過                            | 永久，沒有清理                                              | 刪除 30 天前的列；結算重送的時間窗遠小於 30 天（局最長數十分鐘，對戰收件匣重試以分鐘計）            | 提案                                |
| `economy.entry_quotes`           | 每次開局前報價 1 列                     | 開局時核對報價                                    | 永久                                                        | 刪除「過期超過 7 天且沒有被 `entry_spends` 參照」的報價；被參照的保留（外鍵）                       | 提案                                |
| `economy.credit_exchange_quotes` | 每次兌換報價 1 列                       | 兌換時核對                                        | 永久                                                        | 同上，沒有被 `credit_exchanges` 參照才刪                                                            | 提案                                |
| `economy.price_quotes`           | 每次商店報價 1 列                       | 購買時核對                                        | 永久                                                        | 同上規則；先確認沒有外鍵參照                                                                        | 提案                                |
| `ops.rate_limits`                | 每位玩家每分鐘每種動作 1 列（`answer`） | 限流                                              | 1 天，分批刪除                                              | 見下方「限流表寫入量」；保存期不變                                                                  | 分批刪除已實作                      |
| `ops.idempotency_keys`           | 每個需要冪等的請求 1 列                 | 重送時回傳原結果                                  | 到 `expires_at`，分批刪除                                   | 不變                                                                                                | 分批刪除已實作（0027 補了到期索引） |
| `game.activity_lock_events`      | 每次進出活動鎖                          | 除錯                                              | 永久                                                        | 90 天                                                                                               | 提案                                |
| `ops.job_runs`                   | 每個排程步驟 1 列（覆寫，不成長）       | 監控                                              | 覆寫                                                        | 不變                                                                                                | 已實作（0027）                      |

## 清理與封存的做法

- **分批**：每批最多 5,000 列，每次排程最多 10 批（`PRUNE_BATCH`、`PRUNE_MAX_BATCHES`），以 `ctid` 選列並在外層再檢查一次條件，排程有 5 分鐘租約與 40 秒預算（`ops.job_runs`）。積壓會在之後的排程逐步清完，不會一次鎖住資料表。測試：`services/api/test/scheduler.db.test.ts`（51,234 列積壓分兩次清完，保留未過期的列）。
- **封存**：需要封存的表（`solo_answers`、`analytics.*`）先依「局結束日期」匯出成每日一個 NDJSON gzip 檔到私有 R2（與備份同一個 bucket 的 `archive/` 前綴），寫入成功並比對列數後才刪除。R2 寫入走現有的備份容器，不需要新的付費服務；R2 儲存費每 GB 每月 0.0185 美元。
- **還原**：封存檔附上建表欄位版本號；還原時匯入到暫存表再查詢，不回寫正式表。

## 限流表寫入量（需要決定）

`services/api/src/lib/ratelimit.ts` 每次作答都對 `ops.rate_limits` 做一次 upsert（`services/api/src/routes/player.ts:385`，每人每分鐘 120 次）。每位在線玩家每分鐘產生一列新資料，加上同一列的多次更新。估算：10,000 位同時在線玩家約每分鐘 10,000 列新增、每天約 1,400 萬列新增與刪除，會讓資料表膨脹並佔用自動清理（autovacuum）的時間。

選項（都不改限流規則本身）：

1. **維持現狀**，靠每天的分批刪除。成本最低，但寫入量與膨脹最大。
2. **把 `ops.rate_limits` 改成 UNLOGGED 表**（新 migration）。寫入不產生 WAL，Supabase 的備份與複寫量下降；資料庫當機重啟後限流計數歸零，這是可以接受的。
3. **作答限流改在記憶體或 Durable Object 計數**，資料庫只保留低頻動作（改暱稱、建房間）。最省資料庫，但限流變成「每個 Worker 實例」或要多一次 DO 呼叫。
4. **作答不另外限流**，因為每題已經有伺服器的作答時限與 revision 檢查，同一題不能重複作答。需要安全面同意。

建議先做選項 2，因為不改行為、只改儲存方式。這是架構變更，等 Owner 核准。

## 分區（partitioning）提案

`game.question_exposures`、`game.solo_answers`、`analytics.topic_answers` 在玩家數很大時適合依月份分區，刪除舊資料變成卸下一個分區，而不是逐列刪除。目前不建議做，因為：

- 依現有資料量（`docs/CAPACITY_AND_COST_MODEL.md`），在每日活躍玩家 1 萬人以下，分批刪除加 BRIN 索引已足夠。
- 改成分區表需要重建表與主鍵（主鍵要包含分區欄位），既有的唯一約束與外鍵要改寫。

如果之後要做，步驟是：新 migration 建立分區的新表 → 雙寫一段時間 → 回填 → 切換讀取 → 舊表改名保留一個版本週期作為回復手段。回復方式是切回舊表名稱。每一步都要在本機與 staging 先跑。

## 需要 Owner 核准的項目

1. `question_exposures` 保存期 90 天 → 30 天。
2. `solo_question_plan` 30 天、`stat_events` 30 天、過期報價 7 天的清理。
3. `projection_outbox` 的清理規則（需要先記錄讀取端進度）。
4. `solo_answers` 與 `analytics.*` 超過期限封存到私有 R2 後刪除（180 天、400 天）。
5. 限流表的選項（建議選項 2）。
6. 打字原文 30 天（已在 `OWNER_DECISIONS.md` #10 等待確認）。
