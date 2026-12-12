# 測試報告：保存期限、UNLOGGED 限流、深層名次快照（2026-12-12）

依 Owner 2026-12-11 的四項決定實作：

1. 保存期限縮短：核准 → 已實作（出題紀錄 30 天、作答明細 180 天後封存到私有 R2、打字原文維持 30 天）。
2. 限流表改 UNLOGGED：有條件核准 → 已實作，只限短期 API 限流計數。
3. 深層名次快照：核准 → 已實作（前 1,000 名即時，其他最多延遲 5 分鐘）。
4. 備份改每週：不核准 → 沒有改，維持每日加密備份與 R2 儲存，沒有啟用任何計費資源。

本報告的數字分兩種：**本機量測**（本機 PostgreSQL 16，實際跑出來的）與**估算**（依量測的每單位成本加上假設算出來的）。每一處都會標明。沒有對共用的 Cloudflare 帳號、Hyperdrive 或 Supabase 發出任何壓測流量，也沒有宣稱支援任何玩家人數。

## 1. 交付內容

| 項目                | 位置                                                                                                                              |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 新 migration        | `supabase/migrations/0028_retention_ephemeral_limits_rank_snapshots.sql`（只新增，沒有改動已套用的 0001–0027）                    |
| Migration Bundle    | `supabase/bundle/apply_migrations.sql`（含 0027、0028；已套用的部分會略過，可重複執行）                                           |
| Security Validation | `supabase/checks/security_validation.sql`（新增 3 項檢查，§4）                                                                    |
| 程式                | `services/api/src/jobs/tasks.ts`、`jobs/archive.ts`、`lib/ratelimit.ts`、`services/leaderboards.ts`、`routes/public.ts`、`env.ts` |
| App                 | `apps/mobile/app/leaderboard.tsx`：前 1,000 名以外的名次顯示「名次更新於 HH:MM」                                                  |
| 量測工具            | `services/api/bench/rank-snapshots.ts`、`bench/crash-unlogged.ts`、`bench/load.ts`（新增 WAL 與限流表 A/B）                       |
| 文件                | `DATA_RETENTION_POLICY.md`、`CAPACITY_AND_COST_MODEL.md`、`PERFORMANCE_BENCHMARK.md` §8、`SCALING_ROADMAP.md`                     |

0028 新增的資料表：`ops.rate_limits_ephemeral`（UNLOGGED）、`ops.job_cursors`、`ops.archive_batches`（API 角色不能刪除）、`game.leaderboard_rank_snapshots`、`game.leaderboard_rank_samples`，以及 `game.solo_runs` 的「已結束局」索引。全部開啟並強制 RLS，權限只給 `ka_api`；營運唯讀角色可以查詢游標與封存批次紀錄。

## 2. 自動化測試

全部在本機 PostgreSQL 16 上執行，每個測試檔自建一個資料庫並套用全部 migration。

### 2.1 保存期限（`services/api/test/scheduler.db.test.ts`）

- 30 天內的出題紀錄全部保留；30 到 90 天之間只保留出題程式還會讀到的列；超過 90 天的刪除。清理前後 `recentExposure`（出題時讀取的內容）逐筆相同。
- 分頁游標：每次處理固定人數，記住位置，走到底從頭開始。
- 0028 套用前：只跑原本的 90 天規則，限流全部寫入持久表。

### 2.2 作答封存（`services/api/test/archive.db.test.ts`）

- 結束超過 180 天的局：寫入 R2、讀回驗證、刪除、完整還原後逐列相同；局結果與 180 天內的局不受影響。
- 讀回內容不符：一列都不刪，第 5 次失敗後批次標記 FAILED，封存暫停。
- 寫入後資料庫的列又被改：一列都不刪，之後重試成功。
- 排程步驟；沒有綁定儲存空間時不做任何事。
- 公開的媒體網址即使簽章正確，也不會回傳 `archive/` 開頭的檔案（404）。

### 2.3 深層名次（`services/api/test/rank-snapshots.db.test.ts`，2,600 名玩家，含訪客、停權、刪除帳號與微秒差的同分）

- 沒有快照時即時計算，並登記這個排行榜需要快照。
- 重建後，每一個位置的名次都和公開榜順序一致：前 1,000 名即時，以下從快照推算。
- 第 1,000 名與第 1,001 名分別落在即時與快照兩側，名次正確。
- 玩家自己的新分數立刻反映在名次上（用自己即時的分數，從最近的取樣點往下數）。
- 不會使用超過 5 分鐘的快照，超過時改回即時計算，下次重建會更新。
- 只重建「10 分鐘內有人查過深層名次、且快照超過 4 分鐘」的排行榜，不會每 5 分鐘無條件重算全部。
- 停權、刪除帳號與訪客沒有名次，也不會佔走別人的名次。快照建立後才被停權的玩家，在下次重建前（最多 5 分鐘）可能讓排在後面的玩家名次多算 1 名；重建後立即正確。前 1,000 名不受影響（即時計算）。
- 排位賽季、經典規則版本、作答方式、主題與難度各自分開，不混算。
- API 回傳名次與更新時間（`rankAsOf`、`rankRealtime`）。

App 的文字邏輯在 `apps/mobile/src/lib/leaderboard.test.ts`：只有前 1,000 名以外才顯示更新時間。

### 2.4 Bundle 與安全檢查（`services/api/test/hosted-setup.db.test.ts`）

- Bundle 套用全部 migration、可重複執行、通過全部安全檢查；已套用的 migration 被改動時整個停止。
- 把冪等鍵表改成 UNLOGGED，或給 API 角色刪除封存紀錄的權限，安全檢查都會抓到。

### 2.5 整體檢查結果

`pnpm format:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm config:coverage`、`pnpm test:db` 全部通過（結果見 §8）。App 的依賴沒有安裝在這台機器上，App 的測試是另外單獨執行。

## 3. 資料庫異常重啟測試（本機量測）

工具：`pnpm --filter @ka/api bench:crash`。在 `/var/tmp` 建立一個暫時的 PostgreSQL（不碰任何共用或雲端資料庫），套用全部 migration，寫入資料後以 `pg_ctl -m immediate` 模擬當機，再重啟。

| 檢查                                                            | 結果 |
| --------------------------------------------------------------- | ---- |
| 當機前寫入 UNLOGGED 限流（3 列、共 8 次）                       | 通過 |
| PostgreSQL 執行了當機復原（log：automatic recovery）            | 通過 |
| UNLOGGED 限流在重啟後清空（0 列）                               | 通過 |
| 持久限流（訪客開局、改暱稱）重啟前後完全相同                    | 通過 |
| 錢包餘額與 revision 重啟前後完全相同                            | 通過 |
| 帳本重啟前後完全相同                                            | 通過 |
| 每日計數重啟前後完全相同                                        | 通過 |
| 冪等鍵重啟前後完全相同                                          | 通過 |
| 封存批次紀錄重啟前後完全相同                                    | 通過 |
| 重啟後安全檢查全部通過（23 項）                                 | 通過 |
| UNLOGGED 限流從 1 重新計數                                      | 通過 |
| UNLOGGED 限流超過上限仍會拒絕                                   | 通過 |
| 持久限流保留計數，超過上限照樣拒絕                              | 通過 |
| 重啟後用同一個來源重送獎勵，不會重複發放（餘額 500、帳本 1 筆） | 通過 |

結論：異常重啟只會讓短期 API 限流歸零，等於最多多允許一個時間窗（1 到 10 分鐘）的請求；這些請求照常經過伺服器判題、截止時間、Revision 與冪等檢查。金幣、購買、獎勵、每日額度、冪等與重要防濫用限流都不受影響。

## 4. 安全檢查新增的項目

`supabase/checks/security_validation.sql`：

- `tables.unlogged_only_flood_limits`：整個資料庫只有 `ops.rate_limits_ephemeral` 可以不是持久表。
- `tables.critical_logged`：錢包、帳本、遊玩額度帳本與狀態、每日計數、商店交易、商店訂單、提前退款、退款調整、扣額度、冪等鍵、持久限流、稽核紀錄、審批紀錄、封存批次、單人局、主題獎勵、關卡領取，都必須存在且是持久表。
- `archive_batches.no_delete`：API 角色不能刪除封存批次紀錄（0028 套用前這項自動通過）。

受影響的限流與理由見 `DATA_RETENTION_POLICY.md`「限流：哪些是 UNLOGGED，哪些保持持久化」。

## 5. 前後比較

| 項目                                   | 改動前                  | 改動後                                 | 類別                                        |
| -------------------------------------- | ----------------------- | -------------------------------------- | ------------------------------------------- |
| 100 萬玩家，中段名次查詢               | 147 ms                  | 3.4 ms                                 | 本機量測                                    |
| 100 萬玩家，後段名次查詢               | 163 ms                  | 2.8 ms                                 | 本機量測                                    |
| 重建一個 70 萬人排行榜快照             | —                       | 0.86 秒（每 4–5 分鐘、只限有人查的榜） | 本機量測                                    |
| 每次作答限流的 WAL                     | 211 位元組              | 40 位元組                              | 本機量測（pgbench）                         |
| 1,000 位模擬在線玩家，每題 WAL         | 4,721 位元組            | 4,581 位元組（−3%）                    | 本機量測（模擬負載，單次）                  |
| 500 位模擬在線玩家，每題 WAL           | 4,889 位元組            | 4,895 位元組（無差異）                 | 本機量測（模擬負載，單次）                  |
| 作答封存檔大小                         | 資料庫內每列 171 位元組 | R2 每列約 40 位元組                    | 本機量測                                    |
| 12 個月資料庫大小（5,000 DAU）         | 153 GB                  | 136 GB（−11%）                         | **估算**（`CAPACITY_AND_COST_MODEL.md` §6） |
| 24 個月資料庫大小（5,000 DAU）         | 297 GB                  | 257 GB（−14%）                         | **估算**                                    |
| 第 12 個月月費，上 Pro 後（5,000 DAU） | 311 美元                | 280 美元（−10%）                       | **估算**（`CAPACITY_AND_COST_MODEL.md` §5） |

量測細節與重跑方式在 `PERFORMANCE_BENCHMARK.md` §8。

**誠實說明改善幅度**：名次查詢的改善很大；寫入量與容量的改善有限。資料庫的永久成長有一半以上來自 `game.solo_question_plan`（每局整份題目計畫），這一項不在核准範圍內，列為 `DATA_RETENTION_POLICY.md` 提案 1。月費最大的一項是每日完整備份的流出量，這是保留每日備份的結果。

## 6. 部署與相容性

- 程式在 0028 套用前後都能運作：以 `to_regclass` 檢查資料表是否存在（每個 Worker 實例最多每 5 分鐘查一次），沒有就沿用原本的規則。Workers Builds 從 main 部署時不需要等 migration。
- **Owner 要做的事**：在 Supabase SQL 編輯器貼上 `supabase/bundle/apply_migrations.sql`，再執行 `supabase/checks/security_validation.sql`，每一項都要是 pass。
- 封存檔存在 API Worker 已綁定的私有 bucket `quizman-media-staging` 的 `archive/` 之下，不需要新綁定或新服務。

## 7. 與 CMS Container 修復任務沒有衝突

- CMS 任務改動的檔案（`f9e5eec`）：`services/cms/*`、`docs/OWNER_SETUP_REQUIRED.md`、`docs/TEST_PLAN.md`、`docs/adr/0019-directus-on-cloudflare-containers.md`。
- 本任務的提交沒有改動以上任何檔案，也沒有改動 `services/cms/wrangler.toml`。
- CMS 使用自己的資料庫（quizman-cms）與自己的 bucket（`quizman-cms-media`）；作答封存用的是遊戲 API 的 `quizman-media-staging`，兩者不共用。
- 0028 只動遊戲資料庫的 `ops`、`game` schema，不碰 CMS 資料庫。

## 8. 檢查結果（2026-12-12，本機）

| 檢查                                               | 結果                                                 |
| -------------------------------------------------- | ---------------------------------------------------- |
| `pnpm format:check`、`pnpm lint`、`pnpm typecheck` | 通過                                                 |
| `pnpm test`（不需資料庫的單元測試）                | 通過（各套件全數通過，含 CMS 65 項、realtime 61 項） |
| `pnpm config:coverage`                             | 通過                                                 |
| `pnpm test:db`（本機 PostgreSQL）                  | 30 個測試檔、227 項全部通過                          |
| App 名次文字（單獨執行）                           | 3 項通過                                             |
| `bench:crash` 異常重啟                             | 14 項全部通過                                        |

## 9. 沒有做的事

- 沒有對 Cloudflare、Hyperdrive 或 Supabase 做任何壓測，沒有影響 Songla。
- 沒有開通任何付費資源，沒有啟用計費的備份容器。
- 沒有修改任何已套用的 migration，沒有刪除財務、退款、稽核或玩家戰績資料。
- 沒有宣稱支援特定玩家人數。真實雲端測試的計畫仍在 `PERFORMANCE_BENCHMARK.md` §6，需要 Owner 另外核准。
