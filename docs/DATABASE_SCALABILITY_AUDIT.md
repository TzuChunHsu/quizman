# 資料庫擴展、效能與成本審查（2026-12-11）

範圍：`supabase/migrations/0001`–`0027`、`services/api`（Workers + Hyperdrive + postgres.js）、`services/realtime`（Durable Objects）、排程。架構不變：Cloudflare Workers、Durable Objects、Hyperdrive、Supabase PostgreSQL、R2、Directus。已套用的 migration 沒有修改；資料庫變更只新增 `0027`。

**證據的環境**：本文件所有數字都來自本機——同一台機器上的 PostgreSQL 16、在 Node 程序內執行的 API（不是 Workers）、模擬玩家。沒有對 Cloudflare 或 Supabase 做任何壓測。這些數字可以比較改動前後，但**不能直接換算成正式環境能支援多少玩家**；正式容量要在獨立的 staging 帳號量測（`PERFORMANCE_BENCHMARK.md` §6）。

相關文件：`PERFORMANCE_BENCHMARK.md`（量測方法與原始數字）、`DATA_RETENTION_POLICY.md`、`CAPACITY_AND_COST_MODEL.md`、`SCALING_ROADMAP.md`、`PRODUCTION_MONITORING.md`。

## 摘要

| #   | 發現                                                    | 風險 | 狀態                          |
| --- | ------------------------------------------------------- | ---- | ----------------------------- |
| 1   | 每答一題約 32 次資料庫往返、資料庫送出約 40 KB          | 高   | 已修復（20 次、8 KB）         |
| 2   | 題庫、題目內容、設定每次請求重新查詢                    | 高   | 已修復（依 releaseId 快取）   |
| 3   | 出題的最近曝光查詢、主題曝光沒有合適索引                | 中   | 已修復（查詢合併 + 0027）     |
| 4   | 曝光、限流、冪等鍵清理一次刪除全部，部分沒有索引        | 高   | 已修復（分批 + 0027）         |
| 5   | 排程沒有互斥、沒有預算、失敗沒有紀錄                    | 高   | 已修復（租約 + ops.job_runs） |
| 6   | 賽季重置逐列寫入                                        | 中   | 已修復（成批寫入）            |
| 7   | 分析游標只用 finished_at，同時結束的局可能略過          | 中   | 已修復（含微秒精度）          |
| 8   | 排行榜同分排序沒有完整索引                              | 中   | 已修復（0027）                |
| 9   | 個人名次以泛用執行計畫掃描整個排行榜與所有玩家          | 高   | 已修復（先讀自己再計數）      |
| 10  | 排位佇列的「上一個對手」表無上限，會讓佇列存檔超過 2 MB | 高   | 已修復（上限 1,000）          |
| 11  | 配對每次 tick 兩兩比較，排隊人數平方成長                | 中   | 已修復（排序鏈結串列）        |
| 12  | 每位在線玩家每分鐘在 `ops.rate_limits` 新增一列         | 中   | 已修復（0028，UNLOGGED）      |
| 13  | 多張表沒有保存期限                                      | 中   | 本 PR（0028–0030，見 §13）    |
| 14  | 限量大額信件領取在活動列上排隊並每次 `count(*)`         | 中   | 提案（金錢路徑，需簽核）      |
| 15  | 大額追回在單一交易內逐位玩家處理                        | 中   | 提案（金錢路徑，需簽核）      |
| 16  | 中後段名次在百萬玩家時仍需 160–200 ms                   | 低   | 提案（快照，產品決定）        |
| 17  | 公開排行榜深頁用 OFFSET                                 | 低   | 提案（keyset 分頁）           |
| 18  | 閒置局掃描每分鐘重選同一批                              | 低   | 提案                          |
| 19  | 分析 attempt_no 用關聯子查詢                            | 低   | 提案                          |
| 20  | RoomDO 每次狀態變更寫整份狀態                           | 低   | 觀察                          |
| 21  | 方案上限：Workers/Hyperdrive Free、Supabase Free        | 高   | Owner 決定                    |

## 已修復

### 1. 單人模式每題的資料庫往返與流量

- **位置**：`services/api/src/services/solo.ts` 的 `openNext`（654 行起）、`submitAnswer`（718 行起）、`insertPlan`（113 行）；`judge.ts`、`content.ts`。
- **問題**：開題時分別查詢計畫列、題目內容、選項、再寫曝光；作答時重讀計畫、先前作答、題目、答案別名。每題約 32 次往返，題目內容每題重送。
- **修復**（`e39c6a5`）：開題用一個 CTE 同時開題並寫入曝光；作答一次讀出計畫與先前作答；計畫改成多列一次寫入；題目內容由不可變快取提供（見 #2）。伺服器判題、作答時限、revision、Idempotency-Key、獎勵計算都沒改，正確答案仍只在揭曉後回傳。
- **證據**：`bench:solo`（本機，同一份資料，舊版用 `c3d3384` 的工作樹）：選擇題每題 32.3 → 20.0 次往返、資料庫送出 39.1 → 8.05 KB；打字題 31.1 → 19.8 次、44.15 → 8.05 KB。模擬每次往返 2 ms 延遲時，作答 P50 86 → 39 ms。`pnpm test:db` 全部通過（28 個檔案、208 個測試）。
- **殘留風險**：開局（createRun）仍要約 24 次往返並送出約 190 KB（一次規劃整局，選項清單）；每局一次，影響小於每題。

### 2. 不可變內容的快取

- **位置**：新檔 `services/api/src/services/variant-cache.ts`；`plans.ts` 的 `poolRows`（81 行）、`loadCandidates`（158 行）；`config-provider.ts`。
- **問題**：每次出題都重查題庫候選，每次請求都重查設定。
- **修復**：內容表有觸發器保證發布後不可變，所以依 releaseId 快取在每個 Worker 實例的記憶體（LRU：題目 5,000 筆、題庫 6 萬列），不用付費快取。**緊急下架與版本回滾仍即時生效**：`revokedQuestionIds`（153 行）每次都重讀，下架名單與上架時間在每次使用快取時過濾；換版本時 releaseId 改變，自然用新快取。
- **證據**：`test/solo.db.test.ts`（下架題目不再出現）與 `test/ops.db.test.ts`（版本回滾）全部通過。
- **殘留風險**：每個 Worker 實例第一次載入題庫時較慢（本機主題局冷啟動 P95 約 100 ms）。

### 3. 最近曝光查詢

- **位置**：`plans.ts` 的 `recentExposure`（179 行）；`0027` 的 `exposures_recent_topic`。
- **修復**：兩次查詢合併為一次 LATERAL 查詢，主題分支有專用部分索引。
- **證據**：`EXPLAIN ANALYZE`，一位有 3,030 筆曝光的玩家、整表 100 萬列：1.0 ms，主題分支使用 `exposures_recent_topic`。

### 4. 清理工作分批

- **位置**：`services/api/src/jobs/tasks.ts`（`PRUNE_BATCH`、`inBatches`）；`0027` 的 `exposures_age`（BRIN）、`rate_limits_window`、`idempotency_keys_expiry`。
- **問題**：`DELETE … WHERE exposed_at < …` 一次刪除所有過期列，`rate_limits` 與 `idempotency_keys` 依時間刪除卻沒有索引（全表掃描）。積壓大時會長時間鎖住、產生大量 WAL。
- **修復**（`daadd18`）：每批 5,000 列、每次排程最多 10 批，用 `ctid` 選列並在外層再檢查條件。保存期限沒變（曝光 90 天、限流 1 天、冪等鍵到期即刪、打字原文 30 天）。
- **證據**：`test/scheduler.db.test.ts`：51,234 列積壓兩輪清完，未過期的列保留。

### 5. 排程租約、預算與紀錄

- **位置**：`tasks.ts` 的 `runScheduled`；`0027` 的 `ops.job_runs`。
- **問題**：上一輪還沒跑完時下一輪會同時開始；任一步驟很慢會拖住後面所有步驟；失敗只在日誌裡。
- **修復**：5 分鐘租約（上一輪未完成就跳過並記錄）、40 秒預算（超過的步驟標記 SKIPPED，下一輪再跑）、每步驟的結果、耗時、連續失敗次數寫入 `ops.job_runs`。0027 尚未套用時排程照常執行，只是沒有租約（日誌提醒）。
- **證據**：`test/scheduler.db.test.ts`（租約忙碌跳過、過期租約接手、超過預算、刪除 `ops.job_runs` 後仍可執行）。`pnpm runtime:smoke` 在 workerd 中執行排程處理器通過。

### 6. 賽季重置

- **位置**：`tasks.ts` 的 `rolloverSeason`。
- **修復**：每 5,000 位玩家一次 `INSERT … SELECT FROM unnest(...) ON CONFLICT DO NOTHING`，同一個交易內完成；軟重置公式仍是 `@ka/game-engine` 的 `softReset`。
- **證據**：12,345 名玩家 × 2 模式，結果與逐列計算一致；再執行一次不重複重置。

### 7. 分析游標

- **位置**：`services/api/src/services/analytics.ts` 的 `ingestTopicRuns`。
- **問題**：游標只有 `finished_at`，一批剛好在同一時間結束的局被切開時，後半段要等「補漏」才會處理。修正後又發現第二個問題：游標經過 JS `Date` 只剩毫秒，資料庫的時間有微秒，相等條件永遠不成立，同一批局會被重複讀取。
- **修復**（`daadd18`、`84e59be`）：游標改為 `(finished_at, run_id)`，run_id 存在 `job_state.last_result`（不改表結構）；時間以文字傳遞、在 SQL 轉型，保留微秒。
- **證據**：`test/analytics.db.test.ts` 的同時結束測試使用微秒時間，舊程式得到 12（重複），新程式 6（正確）。

### 8–9. 排行榜與個人名次

- **位置**：`services/api/src/services/leaderboards.ts`；`0027` 的 `pb_board_order`、`topic_board_order`。
- **問題**：(a) 索引沒有包含同分排序欄位，翻頁要排序；(b) 名次查詢把「自己的分數」放在同一個語句裡，postgres.js 不用預備語句時 PostgreSQL 也會因為參數未知而選擇掃描整個排行榜與所有玩家資料的計畫。
- **修復**（`daadd18`、`fab608c`）：索引包含完整排序；名次先讀自己的列（不在榜上就回傳 null），再以自己的分數為參數計數。過濾條件（賽季、規則版本、作答模式分開；排除訪客、封鎖、已刪除）、同分順序、回傳格式都不變。**自己的最佳成績與積分仍是即時正確**，沒有快取。時間戳以 `::text::timestamptz` 傳遞——直接 `::timestamptz` 會經過 JS Date 而失去微秒，新的測試抓到了這個問題。
- **證據**：`bench:leaderboard`，100 萬玩家（30% 訪客）：名次前段 322–575 ms（舊）→ 2.5 ms，中段 → 161 ms，末段 → 185 ms；第一頁 10.7 → 1.2 ms（經典）、34.7 → 0.9 ms（主題）。新測試 `test/leaderboards.db.test.ts`「rank agrees with the public page order on every row」：240 位玩家（含訪客、封鎖、已刪除、只差微秒的同分）每個人的名次都等於公開榜上的位置；故意改壞時間精度時測試失敗。
- **殘留風險**：見 #16、#17。

### 10–11. 排位配對

- **位置**：`services/realtime/src/matchmaker-core.ts`（`LAST_OPPONENT_LIMIT`、`rememberPairs`、`findPairs`、`matchTick` 150 行）、`matchmaker-do.ts`。
- **問題**：(a) 「避免連續配到同一人」的對手表永遠不刪，它和佇列存在同一個 DO 儲存值裡，大約 1.3 萬場配對後會超過 2 MB 的單值上限，之後佇列存檔失敗，排位停擺；(b) 每次 tick 對所有排隊玩家兩兩比較。
- **修復**（`8dcee90`）：對手表只保留最近 1,000 位（超過 1,000 場以前的對手不太可能還在佇列裡）；配對改為依積分排序的雙向鏈結串列，從每張票往外找，結果與原演算法相同。
- **證據**：屬性測試：3,000 個隨機佇列，新舊演算法配對結果完全一致（故意改變同分規則時測試會失敗）。`bench/match-tick.ts`：排隊 1,000 人 27.5 → 1.0 ms、5,000 人 600 → 5.2 ms。realtime 測試 7 個檔案、61 個測試通過。
- **殘留風險**：仍是每種作答模式一個 DO；分片設計見 `SCALING_ROADMAP.md` §5。

## 提案（未修改程式）

### 12. 限流表寫入量

`services/api/src/lib/ratelimit.ts` 以 upsert 計數，作答限流（`routes/player.ts:385`）讓每位在線玩家每分鐘新增一列。1 萬人同時在線約每天 1,400 萬列新增與刪除。選項與建議見 `DATA_RETENTION_POLICY.md`「限流表寫入量」。風險：表膨脹、autovacuum 負擔、WAL 與備份量。

### 13. 保存期限

原本 `ops.projection_outbox`、`game.stat_events`、`economy.entry_quotes`、`credit_exchange_quotes`、`price_quotes`、`game.solo_question_plan`、`analytics.*` 沒有清理，本機負載測試中每答一題資料庫增加約 2 KB（含索引）。

2026-12-12 更新：0028（出題紀錄 30 天、限流 UNLOGGED）、0029（單人題目計畫 7 天）與 0030（Owner 最終資料最小化政策：作答明細 7 天且不封存、對戰計畫 7 天、暫存資料、`stat_events` 30 天、一般鎖定事件 90 天、outbox 確認後 14 天、分析明細 30 天後只留彙總）已實作在 PR #10，尚未合併、尚未套用到雲端。規則與保護在 `DATA_RETENTION_POLICY.md`；每張表的分類在 `DATABASE_INVENTORY.md`；四情境的容量與費用估算在 `CAPACITY_AND_COST_MODEL.md` §10（估算，不是量測）。

### 14. 限量大額信件領取

`services/api/src/services/mail.ts` 的 `claimCap`（344 行附近）：有上限的信件，每次領取都 `SELECT … FOR UPDATE` 鎖住活動列，再 `count(*)` 已領取人數。大量玩家同時領取時全部排隊，且每次計數成本隨已領人數成長。建議：活動列加一個已領取計數欄位，以 `UPDATE … SET claimed = claimed + 1 WHERE claimed < max RETURNING` 原子遞增；鎖順序維持「活動 → 錢包」，與追回一致，避免死結。依 AGENTS.md 屬金錢路徑，需 Owner 簽核後才改。

### 15. 大額追回

`services/api/src/services/clawback.ts` 的 `executeClawback`（191 行）：所有受影響玩家在同一個交易內逐位處理，並逐列寫入 `economy.clawback_items`。人數多時交易很長、持有很多錢包鎖，失敗就整批重來。建議：改為背景工作，每批數百位玩家一個交易，進度記錄在 `ops.grant_clawbacks`，可重試、可續跑；每位玩家的追回仍以唯一來源 id 寫入帳本，重跑不會重複扣。同樣需要 Owner 簽核。

### 16. 深層名次

`count(*)` 必須走過排在前面的所有列，所以名次越後面越慢（100 萬玩家時中段 161 ms）。選項：前 1,000 名即時計算，之後的名次用每 5 分鐘的快照，或顯示「前 x%」。這是產品行為的改變，等 Owner 決定。

### 17. 公開排行榜深頁

公開排行榜用 `LIMIT … OFFSET …`，第 1 萬名附近約 40 ms。建議加一個游標參數（分數、時間、user_id）做 keyset 分頁，舊參數保留相容。不改規則，可在下一輪做。

### 18. 閒置局掃描

`solo.ts` 的 `sweepRuns`（882 行）每分鐘以 `FOR UPDATE` 選出最多 200 個閒置局。建議改 `FOR UPDATE SKIP LOCKED`，避免和玩家自己的請求互等。

### 19. 分析的 attempt_no

分析建立事實表時，每一列用關聯子查詢 `count(*)` 計算第幾次嘗試。建議改用視窗函數 `row_number() OVER (PARTITION BY user_id, topic_id … ORDER BY started_at, run_id)`。只影響分析排程，不影響玩家。

### 20. RoomDO 寫入

`services/realtime/src/room-do.ts` 每次狀態變更寫入整份房間狀態（每場約 50 次）。以 DO 定價（每月內含 5,000 萬次寫入列）這在預估規模內不是成本問題；若帳單中 DO 寫入佔比變高，再改為只寫變動的部分。重連與結算一致性依賴目前的完整存檔，改動時要保留。

## 連線管理

- `quizman_api` 角色：連線上限 40，`statement_timeout` 15 秒、`lock_timeout` 5 秒、`idle_in_transaction_session_timeout` 20 秒（`docs/DATABASE.md`）。這次沒有調整任何逾時。
- 本機負載測試以「所有 API 程序合計最多 25 條連線」模擬 Hyperdrive 上限（`PERFORMANCE_BENCHMARK.md` §3）。在 25 條連線下，所有負載等級都沒有出現鎖等待，最長交易不到 160 ms，也沒有任何 5xx 或連線失敗；延遲上升的原因是整台 4 核心測試機的 CPU 用滿（API 程序、模擬玩家與 PostgreSQL 同機），不是連線不夠或鎖競爭。
- 建議 Hyperdrive origin 上限 25（之前是 60）：60 超過 `quizman_api` 的 40，也接近 Supabase Nano/Micro 的直連上限 60，連線過多在小規格資料庫上反而變慢。調整在 Hyperdrive 主控台，由 Owner 操作。
- Hyperdrive Free 方案約 20 條 origin 連線、每天 10 萬次查詢；以每題約 20 次查詢計，每天約只夠 5,000 題。

## autovacuum 與膨脹

- 會被大量更新或刪除的表：`ops.rate_limits`（每分鐘新增、每天刪除）、`game.solo_runs`（每題更新 revision）、`game.question_exposures`（每天刪除過期列）、`ops.idempotency_keys`。
- 分批刪除讓 autovacuum 有機會在批次之間回收；建議上線後依 `PRODUCTION_MONITORING.md` §2 觀察 `n_dead_tup`。若 `solo_runs` 膨脹明顯，可考慮設定 `fillfactor`（讓 HOT 更新留在同一頁），這需要新 migration，先觀察再決定。

## 清理後的資料庫健康（0030，Owner §10）

0030 起有更多表進入「每天新增、每天刪除」的固定窗口：`solo_answers`、`solo_question_plan`、`match_plans`、`analytics.topic_answers`、`stat_events`、`activity_lock_events`、報價、`daily_counters`、`rooms`、`projection_outbox`。

- **批次與鎖**：每句最多 5,000 列（單人局每交易最多 100 局），以 `ctid` 或主鍵選列並在外層重查條件；單人與對戰清理設 `lock_timeout = 2s`，遇到正在遊玩或結算的局以 `SKIP LOCKED` 跳過。排程租約 5 分鐘、預算 40 秒（`ops.job_runs`），不會形成長交易。
- **索引**：0030 為每個清理條件加索引：三張報價表 `(expires_at) WHERE used_at IS NULL`、`daily_counters(day_key)`、`stat_events(applied_at)`、`activity_lock_events(at)`、`rooms(expires_at) WHERE status = 'CLOSED'`、`match_plans(created_at)`、`analytics.topic_answers(day)`，以及爭議檢查用的 `support_requests.context_ids` GIN 索引。
- **WAL**：刪除每列另寫約 100 位元組到 650 位元組的 WAL（含每頁第一次修改的整頁寫入）；第 12 個月約比原始多一成（`CAPACITY_AND_COST_MODEL.md` §10 表 B）。Supabase 不直接依 WAL 計費。
- **膨脹**：刪除留下的空間不會還給作業系統，但之後的寫入會重複使用，表大小停在「窗口內」的量。不建議定期 `VACUUM FULL`（會鎖表）；只有在大量積壓第一次清完後，如果表大小明顯超過窗口，才考慮在離峰時用 `pg_repack`（需要 Owner 同意）。
- **監控**：`ops.job_runs.consecutive_failures` 大於 0 表示某個清理連續失敗（`PRODUCTION_MONITORING.md`）；清理不會在失敗時刪資料。

Owner 可以在 Supabase SQL 編輯器執行以下唯讀查詢：

```sql
-- 清理的表：存活列、dead tuple、上次 autovacuum
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze
FROM pg_stat_user_tables
WHERE relname IN ('solo_answers', 'solo_question_plan', 'match_plans', 'topic_answers', 'stat_events',
                  'activity_lock_events', 'entry_quotes', 'price_quotes', 'credit_exchange_quotes',
                  'daily_counters', 'rooms', 'projection_outbox', 'question_exposures')
ORDER BY n_dead_tup DESC;

-- 很少被使用的索引（上線一段時間後再看，避免誤判）
SELECT schemaname, relname, indexrelname, idx_scan, pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE schemaname IN ('game', 'economy', 'ops', 'analytics')
ORDER BY idx_scan, pg_relation_size(indexrelid) DESC
LIMIT 30;

-- 清理排程的狀態
SELECT name, last_status, consecutive_failures, last_finished_at FROM ops.job_runs ORDER BY name;
```

## 這次沒有做的事

- 沒有修改已套用的 migration；沒有刪除或改寫任何玩家資料。
- 沒有對 Cloudflare 或 Supabase 做壓測，沒有開通付費資源，沒有碰 Songla。
- 金錢路徑（#14、#15）、產品行為（#16）只寫方案。保存期限（#13）依 Owner 2026-12-11 與 2026-12-12 的決定實作在 PR #10，尚未合併，沒有執行正式資料清除。
