# 資料保存期限政策

最後更新：2026-12-12（Owner 最終資料最小化政策，migration 0030，PR #10）。

**原則（Owner 2026-12-12）**：沒有長期價值的資料，在完成必要用途後直接刪除，不搬到 R2 繼續保存。先前核准的「作答明細滿 180 天後封存至 R2」已取消。每張表的分類（KEEP、COMPACT、AGGREGATE、TTL、CACHE、REMOVE）、保存理由與清理方式在 [DATABASE_INVENTORY.md](DATABASE_INVENTORY.md)；容量與費用的四情境比較在 [CAPACITY_AND_COST_MODEL.md](CAPACITY_AND_COST_MODEL.md) §10。

## 不得刪除的資料

以下資料在任何清理中都不會被刪除，因為它們是金錢、退款、稽核或玩家紀錄的依據。資料庫也擋住：API 角色對這些表沒有 DELETE 權限，或有只能附加的觸發器。

- `economy.wallets`、`economy.play_credit_lots`
- **例外（Owner 2026-12-23，ADR 0044，migration 0069）**：`economy.ledger`、`economy.play_credit_ledger` 會到期。儲值、月卡、退款相關的列永久保存，其他汪鑽的列保留 120 天，其他柯基幣與靈感的列保留 14 天；到期後只由 `cleanup.purge_ledgers` 刪除，玩家在保留標記下則不刪
- `ops.audit_log`、`ops.action_approvals`、`ops.admin_action_requests`、`ops.owner_confirmations`、`ops.grant_clawbacks`、`economy.clawback_items`
- `economy.store_transactions`、`economy.store_event_inbox`（舊版 RevenueCat，0072 僅移除空表）、`economy.refund_adjustments`、`economy.early_refunds`、`economy.shop_orders`、`economy.entry_spends`、`economy.credit_exchanges`，以及**已使用**的報價
- 玩家戰績與排行榜依據：`game.solo_runs`（每局結果、分數、星數、結算明細；已結束經典局只刪進行中的引擎欄位，見 DBL-03）、`game.matches`、`game.match_players`、`game.rating_history`、`game.personal_bests`、`game.ratings`、`game.topic_progress`、`game.topic_rewards`、`game.level_claims`、`game.player_stats`、`game.player_awards`（成就）
- 結算只做一次的依據：`game.solo_runs.settled_at`、`ops.settlement_inbox`
- 長期統計：`analytics.topic_player_daily`、`analytics.topic_player_tiers`、`analytics.topic_players`（主題每人每日彙總與計數，0032）、`analytics.topic_daily`、`analytics.question_daily`（每題每日彙總，沒有玩家欄位）、`analytics.question_daily_corrections`
- 管理員、反作弊與安全紀錄：`ops.audit_log`（只能附加）、`analytics.exclusions`（作弊排除）、`ops.data_holds`、`game.activity_lock_events` 中由管理員寫入的事件
- `game.mail_campaigns`、`game.mail_recipients`、`game.mail_state`（領取紀錄是發放與追回的依據）

刪除帳號仍走既有的 `ops.account_deletion_jobs` 流程，不受本文件影響。

推播通知（0074，ADR 0049）：`game.push_sends` 保留 14 天，`game.push_devices` 在登出、刪除帳號、Apple 或 Google 回報失效，或 180 天沒開 App 時刪除；每則通知的累計數字留在 `game.push_rules`。

## 共同保護：申訴、客服與保留標記

所有會刪除「一局」或「一場對戰」明細的清理，在下列任一情況成立時都不刪，**不論已經過多久**：

- `ops.data_holds` 有一筆未解除的保留標記，指向這一局、這場對戰（0030 新增 `MATCH`），或其中一位玩家；
- `game.reports` 有一筆狀態是 OPEN 或 TRIAGED 的檢舉，`context_id` 是這一局或這場對戰；
- `ops.support_requests` 有一筆不是 RESOLVED、CLOSED、REJECTED 的客服單，`context_ids` 包含這一局或這場對戰。

先前版本只看 90 天內的檢舉與客服單；0030 起取消這個期限，尚未結案的案件會一直保護它指向的資料（Owner §10）。

**競態**：清理交易先取得排他的清理鎖（advisory lock），再以 `FOR UPDATE SKIP LOCKED` 鎖住要刪的局（正在遊玩或結算的局會被跳過），兩個鎖都拿到後重新檢查全部條件才刪。檢舉、客服單與保留標記在寫入時由 0030 的觸發器以共享模式取得同一把鎖，所以在「決定刪除」和「實際刪除」之間送出的申訴，一定會被重新檢查看到。測試：`services/api/test/lifecycle.db.test.ts`。

### 新增與解除保留標記（Owner 在 Supabase SQL 編輯器執行）

API 只能讀保留標記，不能新增、修改或刪除。

```sql
-- 保留一局單人局（case_ref 填檢舉或客服單號，可留空）
INSERT INTO ops.data_holds (subject_type, subject_id, reason, case_ref, created_by)
VALUES ('SOLO_RUN', '<run_id>', '玩家申訴第 3 題判定', '<案件編號>', 'owner');

-- 保留一場對戰
INSERT INTO ops.data_holds (subject_type, subject_id, reason, case_ref, created_by)
VALUES ('MATCH', '<match_id>', '對戰判定申訴', '<案件編號>', 'owner');

-- 保留某位玩家的所有局、對戰與一般鎖定事件
INSERT INTO ops.data_holds (subject_type, subject_id, reason, case_ref, created_by)
VALUES ('USER', '<user_id>', '安全調查', '<案件編號>', 'owner');

-- 解除（下一圈清理會刪除已超過保存期限的明細）
UPDATE ops.data_holds SET released_at = now(), released_by = 'owner'
WHERE hold_id = '<hold_id>' AND released_at IS NULL;

-- 目前有效的保留
SELECT * FROM ops.data_holds WHERE released_at IS NULL ORDER BY created_at;
```

## 各類資料的保存規則（0030）

除非另外註明，清理由排程每 10 分鐘執行一次（題目計畫與社交資料 30 分鐘，帳本與分析明細 60 分鐘，見 [SERVER_LOAD.md](SERVER_LOAD.md)），每句最多刪 5,000 列、每次最多 10 句，並有時間預算；積壓會在之後的排程逐步清完，不會形成長交易或長時間鎖表。資料庫也用 RESTRICTIVE 的 DELETE 政策限制 API 角色只能刪到期的列（`supabase/checks/security_validation.sql` 檢查）。0030 還沒套用時，這些清理都不做任何事。

### DBL-03 單人作答明細 `game.solo_answers` 與題目計畫 `game.solo_question_plan`：結算後 7 天刪除

- **刪除條件（全部成立才刪）**：
  1. 局已結束且結算已寫入（`state = FINISHED` 且 `settled_at` 有值），或已取消且入場費已退還；
  2. 結算（或取消）超過 7 天；
  3. 主題局的分析事實已寫入（`analytics.topic_runs`），或那一天已凍結進每人每日彙總（0032）；
  4. 沒有任何申訴、客服單或保留標記指向它（上一節）。
- **為什麼 `settled_at` 代表其他條件都完成**：單人局結算在同一個交易裡寫入分數、獎勵、成就與里程碑、最高分（排行榜讀它）與玩家統計，最後寫 `settled_at`。所以 `settled_at` 有值，代表分數、獎勵、成就、排行榜與個人最佳都已更新；分析彙總由分析事實（第 3 點）保證。
- **打字答案原文**：最多保存 7 天（`TYPED_ANSWER_RETENTION_DAYS`，先前是 30 天），之後清空；局結算後 7 天整列刪除。
- **保留**：`game.solo_runs` 的結果、分數、星數、結算明細，以及歷史、戰績、最高分、成就、獎勵、帳本、分析事實與彙總。
- **COMPACT**：已結束的經典局在同一個交易裡刪除引擎狀態中只在遊玩時使用的 `segment`、`levelMultTenths`、`pendingLevelClear`（每局約少 30 位元組到數百位元組，隨關卡數增加）。局的 API、歷史、戰績與個人最佳讀不到這些欄位，測試比對清理前後的回應完全相同。
- **不影響**：進行中或尚未結算的局（遊戲重連）、未完成的局、客服調查（保留標記）。
- **做法**：`services/api/src/jobs/lifecycle.ts` 的 `purgeSoloRuns`。依 run_id 順序每頁 1,000 局，每個交易最多 100 局，每次最多 10 頁、6 秒。

### 後台的對戰列表 `ops_matches`：只留最新 20,000 筆

這張表是給後台看的副本，每場對戰一列。超過 20,000 筆時，同步工作會刪掉最舊的列（`list-defaults.js` 的 `MATCH_ROWS_KEPT`）。正式紀錄 `game.matches` 在遊戲資料庫，不受影響。

### R2 作答封存：停用，提供清理計畫

- 已移除：`services/api/src/jobs/archive.ts`（封存寫入、讀回驗證、還原）、排程中的封存步驟、`ARCHIVE_BUCKET` 等相關設定與測試。
- **保留**：`ops.archive_batches`（API 角色只能讀，0030 收回新增與修改權限），作為已封存檔案的清冊；財務備份、災難復原備份與媒體儲存都沒有改。
- **沒有刪除任何 R2 物件，也不刪整個 Bucket。** 已封存的檔案只在 `quizman-media-staging` 的 `archive/solo_answers/v1/` 前綴下。安全清理計畫在 `OWNER_SETUP_REQUIRED.md`「R2 作答封存清理」：先用 `ops.archive_batches` 列出清冊，比對前綴下的物件，確認沒有保留標記後，由 Owner 只刪這個前綴。
- 依目前的程式，正式環境是否已有封存檔案取決於 0028 是否已套用且封存已執行；清冊查詢會回答這一點。

### DBL-04 對戰計畫 `game.match_plans`、房間與即時狀態

- **對戰計畫**：結算後 7 天刪除；從未結算的對戰在計畫建立後 14 天刪除（房間只會重試幾分鐘，不可能更晚才結算）。申訴、客服單、`MATCH` 或玩家的保留標記會延長保存（`purgeMatchPlans`）。
- **不重複保存內容**：0030 起計畫只存選擇（題目變體、選項順序、規則版本），題目內容、答案鍵與規則從不可變的版本表重建；重試會拿到相同的題目、選項與答案鍵，媒體網址重新簽發。舊格式的計畫照常讀取。
- **Room Durable Object**：已結束（FINISHED、ABORTED）的房間只在需要時保留狀態（重連時的最終畫面、結算與鎖定事件的重試）；結束 24 小時後、沒有待重試的工作時，刪除整份引擎狀態，只留一個「已結束時間」的標記，房間不能再被開啟（`services/realtime/src/room-do.ts`，`PURGE_AFTER_MS`）。對戰結果在 API 資料庫。
- **WebSocket 票證與房間票證守衛**：在房間結束與清除時一併清掉過期項目；票證本身是短效簽章，不存資料庫。
- **Matchmaker（queue-v2）**：只保存排隊中的票證，配對或逾時後就移除；沒有長期資料。
- **已關閉的房間 `game.rooms`**：關閉超過 30 天刪除（邀請碼隨之失效；邀請碼本身有到期時間）。

### DBL-05 暫存資料

| 資料                                                                           | 保存                 | 備註                                                   |
| ------------------------------------------------------------------------------ | -------------------- | ------------------------------------------------------ |
| 過期且未使用的報價（`entry_quotes`、`price_quotes`、`credit_exchange_quotes`） | 過期後 7 天          | 已使用的報價是財務紀錄，保留。過期報價本來就不能再使用 |
| 已關閉的房間                                                                   | 30 天                | 見 DBL-04                                              |
| 每日計數 `economy.daily_counters`                                              | 日期鍵超過 8 天      | 只刪日期型的列；`once` 型（一次性發放標記）永久保留    |
| 限流                                                                           | 依時間窗             | 持久表 1 天；UNLOGGED 表 1 小時（下節）                |
| 出題紀錄                                                                       | 30 天                | 見下方「出題紀錄」                                     |
| `game.stat_events`                                                             | 30 天                | 下方證明                                               |
| 冪等鍵 `ops.idempotency_keys`                                                  | 7 天（`expires_at`） | 不變                                                   |

**`stat_events` 不是防止重複結算的唯一依據（證明）**：`recordStats()` 只在兩個地方被呼叫，都在結算交易內：

1. 單人局結算：在局的列鎖下先檢查 `solo_runs.settled_at`，已結算就直接回傳先前的結算結果（0030 起明確寫在 `settle()` 開頭）。`settled_at` 永久保存。
2. 對戰結算：在 `ops.settlement_inbox` 的列鎖下比對 `match_id` 與內容雜湊，已處理過就回傳先前的結果；`game.matches` 的主鍵也擋住第二次寫入。`settlement_inbox` 永久保存。

分析回補（`/analytics/backfill`）不呼叫 `recordStats()`。所以刪除 30 天前的 `stat_events` 不會讓舊遊戲再次累積戰績或發放獎勵；測試在刪除 `stat_events` 後重送作答，同一局不會被計算兩次（`lifecycle.db.test.ts`）；對戰結算重送由既有的結算測試涵蓋。

**冪等紀錄涵蓋的情境**：

- 客戶端重試：冪等鍵 7 天，遠長於客戶端重試的時間。
- 商店 Webhook 重送與退款：`iap_store_notifications`、`iap_transaction_events`、`store_transactions`、`refund_adjustments` 永久保存。
- 對戰結算重播：`settlement_inbox` 永久保存。
- 單人結算重播：`settled_at` 永久保存。
- 一次性發放：`daily_counters` 的 `once` 列永久保存；錢包變動以唯一的 source id 寫入帳本。
- 備份還原：見下方「備份與還原」。

### DBL-06 投影 outbox `ops.projection_outbox`：CMS 確認後 14 天刪除

- CMS 每次拉取並儲存後，回報已儲存到的游標（`POST /internal/ops/projection/ack`），記在 `ops.projection_consumers`。游標不能超過已寫入的最新一列。
- 只刪「游標小於等於每一個讀取端已確認的游標，而且寫入超過 14 天」的列。沒有讀取端登記時一列都不刪；尚未同步、未確認、重試失敗的列永遠不會被刪。
- **完整重建**：`POST /internal/ops/projection/resync`（entity 為 player、match、purchase、report），排程從來源表為每個實體重新寫一列 UPSERT 或 TOMBSTONE，CMS 用正常的拉取就能回到目前狀態。用於 CMS 投影遺失或從舊備份還原。紀錄在 `ops.projection_resyncs`。
- 單人局不再寫投影列：CMS 從來沒有儲存它們（沒有對應的 `ops_runs` 集合），只會讓 outbox 成長。
- CMS 端需要呼叫確認端點；`ka-publish` 擴充已加上（`services/cms/src/extension-files.generated.ts` 隨之重新產生）。

### DBL-07 `game.activity_lock_events`：一般事件 90 天

- 這張表只記錄「玩家目前在哪一局」的鎖定狀態變化（玩家、即時伺服器、結算、逾時回收寫入）。超過 90 天、不是管理員寫入、而且該玩家沒有保留標記的事件才會刪除；管理員寫入的事件（`actor = 'admin'`）永久保存。停權、反作弊、財務與安全紀錄不在這張表：管理員操作在 `ops.audit_log`，作弊排除在 `analytics.exclusions`，財務在帳本，三者都不受清理影響。
- `source_event_id` 用來擋即時伺服器的重送；重送來自房間自己的待送清單，房間結束 24 小時後整份狀態刪除（DBL-04），所以 90 天涵蓋所有重送。
- **沒有放寬只能附加的限制**：守衛觸發器仍禁止修改，也禁止刪除 90 天內、管理員寫入或有保留標記的列；只放行符合上述條件的 DELETE。API 角色另有 RESTRICTIVE 政策，只能刪到期的列。

### DBL-09 分析：逐題明細 30 天，之後只留每日彙總

- `analytics.topic_answers`（逐題、有局與玩家關聯）只保留 30 天。之前先把那一天的資料彙總進 `analytics.question_daily`，並把「明細起點」往後移，再分批刪除。明細起點之前不會重新產生明細，也不會用不完整的明細覆蓋已凍結的彙總。
- **`analytics.question_daily`**：每天 × 主題 × 題目變體 × 作答方式 × 難度 × 版本 × 訪客 × 第一次作答 × 測試資料一列，含題目與題目版本、題型（圖片、圖片＋文字、其他），以及出現、作答、答對、答錯、逾時、跳過、作答時間總和與次數、各選項選擇次數。**沒有玩家或局的欄位**。
- CMS 繼續提供：遊玩、完成、通過與通過率（`topic_runs` 與 `topic_daily`）；每題答對率、平均作答時間、選項分布、難度；依題型（圖片選擇、圖片打字、其他）；每日、每週、每月與全部期間。
- **冪等與修正**：彙總以「刪除該天該主題的所有列，再從明細重算」寫入，重複執行結果相同。取消的局與有效的作弊排除（使用者或局）不計入。明細已刪除後才發現的排除，由每晚的一致性檢查（`reconcile` 的 `questionDaily`）比對 `topic_runs` 與彙總的作答與答對總數，列出不一致的日子；修正寫入只能附加的 `analytics.question_daily_corrections`（API 角色只能讀），讀取時與彙總相加。題目版本更新會產生新的題目版本，彙總以版本分開記錄。
- **語意變更**：圖片題的答對率與題目指標改為以「每題的題型」篩選，而不是「整局是否含圖片題」。
- 禁止把玩家可識別的逐題作答資料永久保存在其他地方：沒有任何匯出或封存。
- 做法：`services/api/src/services/analytics.ts` 的 `purgeTopicAnswers`（每 5 分鐘的分析排程）、`refreshQuestionDaily`、`checkQuestionDaily`。測試：`analytics-detail.db.test.ts`。

### P0-10 主題局紀錄：30 天後只留每人每日彙總（Owner 2026-12-12，0032）

- `analytics.topic_runs`（每局一列）保留 30 天，和逐題明細同一天凍結。凍結前先把那一天寫進 `analytics.topic_player_daily`：每天 × 玩家 × 主題 × 模式 × 難度 × 版本 × 訪客 × 測試資料 × 是否首次挑戰 × 題型一列，記錄開始、完成、通過、星數、作答與答對數、最少通過次數。局的作弊排除在建立時就排除；玩家的作弊排除在查詢時套用，所以之後加上的玩家排除也會套到已凍結的日子。
- `analytics.topic_player_tiers`、`analytics.topic_players`：每人每主題（與難度）的累計局數與首次通過日。「第幾次挑戰」從這裡接著算，不必保留舊局。
- 保留的指標：不重複挑戰人數、挑戰次數、通關率、首次通關率、三星率、題目答對率、難度分布，以及日、週、月趨勢。每週、每月的不重複人數用 `count(DISTINCT user_id)` 計算，**不是**把每天的人數相加。測試 `topic-aggregate.db.test.ts` 證明 18 種篩選與日週月趨勢和舊算法逐項相同，凍結後仍相同。
- 主題排行榜由 Owner 取消；移除畫面與 API 是後續工作（尚未做）。
- 刪帳時這三張表和其他分析資料一樣依 `ops.account_deletion_jobs` 處理。

### DBL-08 Directus CMS 資料庫

不直接刪除 Directus 系統資料表。Directus 12.7.0 官方的保存設定（官方文件 Configuration › Logging › Log Retention，2026-12-09 讀取）：

| 變數                                                        | 預設       | 建議 |
| ----------------------------------------------------------- | ---------- | ---- |
| `RETENTION_ENABLED`                                         | false      | true |
| `ACTIVITY_RETENTION`（`directus_activity`，不含 Flow 紀錄） | 90d        | 90d  |
| `REVISIONS_RETENTION`（`directus_revisions`）               | 90d        | 30d  |
| `FLOW_LOGS_RETENTION`                                       | 90d        | 30d  |
| `RETENTION_BATCH`                                           | 500        | 不變 |
| `RETENTION_SCHEDULE`                                        | 每天 00:00 | 不變 |

- 社群回報第一次執行時，資料量很大的表可能逾時；建議先在 staging 試，必要時第一次手動分批清理。
- 已加入 `services/cms/src/directus-env.ts`（整合 PR，2026-12-12 重新核對官方文件）：`RETENTION_ENABLED=true`、activity 90d、revisions 30d、flow logs 30d；批次與排程用預設。尚未在真實 Directus 執行，第一次清理請先在 staging 試。
- `directus_sessions`：Directus 自己會清掉過期的 session。
- 其他項目（投影表 `ops_*` 由 API resync 重建、匯入暫存 `ka_question_imports` 建議 30 天清空 CSV 內容、分析報表 `ana_reports` 及其 CSV 建議 90 天、未被引用的媒體與 R2 孤兒檔案）先用唯讀報告確認數量：`infra/directus/checks/retention_report.sql`。報告只讀不寫，尚未在真實 Directus 資料庫執行。是否清理由 Owner 依報告決定。

### 出題紀錄 `game.question_exposures`：30 天（0028）

- **規則**：30 天內的紀錄全部保留。30 到 90 天之間的紀錄，只要出題程式還會讀到就保留，讀不到的才刪。超過 90 天的照舊刪除。
- **為什麼不影響防重複抽題**：出題時只讀每位玩家最新的 `pool.recentGlobal` 筆（預設 50），以及同主題、同作答方式、同難度最新的 `pool.recentPerTopic` 筆（預設 30）（`services/api/src/services/plans.ts` 的 `recentExposure`）。清理只刪「比這些都舊」的列，同時間的列一律保留。所以出題程式讀到的內容，和舊的 90 天規則下完全相同；停玩超過 90 天的玩家，紀錄照舊全部清掉。
- **做法**：`services/api/src/jobs/tasks.ts` 的 `pruneExposures`。依 user_id 順序每次處理 2,000 位玩家，用 `ops.job_cursors` 記住上次的位置，下一次從那裡繼續，走到底再從頭開始。每批最多 5,000 列，每分鐘最多 10 頁、8 秒。90 天規則每分鐘照舊執行。
- **套用前**：0028 還沒貼上時，只跑原本的 90 天規則，程式照常運作。
- **測試**：`services/api/test/scheduler.db.test.ts`。清理前後 `recentExposure` 的結果逐筆相同；30 天內保留、出題還會讀的保留、超過 90 天的刪除；分頁游標與從頭開始；0028 套用前的退回行為。

## V2 補充規則（0031，P0 資料庫最小化）

決策與證明見 [ADR 0023](adr/0023-p0-database-minimization-v2.md) 與 [DB_MINIMIZATION_AUDIT.md](DB_MINIMIZATION_AUDIT.md)。0031 套用前，下列規則都不會執行，程式照 0030 運作。

| 資料                                                                  | 保存                                   | 條件與保護                                                                                                                                                                      |
| --------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 單人局 `game.solo_runs`                                               | 每位玩家 30 天內最新 20 局             | 只刪已結算或已取消、結算超過 7 天、計畫與作答明細已清掉的局；未退款的取消局、主題挑戰還沒寫進分析的局、有申訴或保留標記的局都不刪。最佳成績、戰績統計、帳本都在別的表，不受影響 |
| 對戰 `game.matches`、`game.match_players`、舊的 `game.rating_history` | 每位玩家 30 天內最新 20 場             | 一場對戰要等**所有參賽者**都不再保留它才刪；計畫還在、結算未滿 7 天、有檢舉或保留標記都不刪。永久的結算收據 `ops.settlement_inbox` 不刪，結算重播改讀它                         |
| 排位摘要                                                              | 永久                                   | 最高分、目前連勝、最佳連勝改存在 `game.ratings`，每場評分變化存在 `game.match_players`；0031 由舊的 `rating_history` 回填並逐列驗證，之後不再寫 `rating_history`                |
| 過期且未使用的報價                                                    | 過期後 24 小時（原 7 天）              | 已被 `entry_spends` 引用的入場報價保留                                                                                                                                          |
| 出題紀錄 `game.question_exposures`                                    | 每位玩家最新 200 筆，同主題最新 100 筆 | 出題設定 `pool.recentGlobal`、`pool.recentPerTopic` 的上限改為 200、100，所以清理後出題結果和清理前相同（`scheduler.db.test.ts` 逐筆比對）；超過 90 天的照舊刪除                |
| 客服單 `ops.support_requests`                                         | 不再新增                               | `POST /v1/support` 回 `SUPPORT_MOVED`，App 改開電子郵件；舊單保留到 Owner 決定（V2-OD-05）                                                                                      |

資料庫另有限制政策：API 角色只能刪除結算超過 7 天的 `solo_runs`、`matches`、`match_players`、`rating_history`，就算程式出錯也刪不到最近的結果。

## 限流：哪些是 UNLOGGED，哪些保持持久化

Owner 條件：只有非關鍵、短期、可丟失的 API 限流計數可以用 UNLOGGED。

| 限流（bucket）      | 上限                 | 存放                                    | 理由                                                                                          |
| ------------------- | -------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
| `answer`            | 每人每分鐘 120 次    | `ops.rate_limits_ephemeral`（UNLOGGED） | 每題已有伺服器判題、截止時間、Revision 與冪等；計數遺失最多多送一個時間窗的請求，全部照常判題 |
| `room.ticket`       | 每人每分鐘 30 次     | UNLOGGED                                | 只發給已加入房間的玩家的即時連線票證                                                          |
| `queue`             | 每人每 10 分鐘 30 次 | UNLOGGED                                | 排位排隊票證；配對與結算由伺服器處理                                                          |
| `nickname`          | 每人每小時 10 次     | `ops.rate_limits`（持久）               | 防濫用                                                                                        |
| `guest.mail`        | 每個網路位址每小時   | 持久                                    | 訪客領信件，涉及經濟                                                                          |
| `guest.run`         | 每個網路位址每小時   | 持久                                    | 訪客開局，涉及經濟                                                                            |
| `room.create`       | 每人每 10 分鐘 10 次 | 持久                                    | 防濫用                                                                                        |
| `room.join`         | 每人與每位址每分鐘   | 持久                                    | 防止猜房間代碼                                                                                |
| `report`、`support` | 每人每小時、每天     | 持久                                    | 防濫用                                                                                        |

金幣、購買、獎勵、每日額度、冪等鍵與稽核紀錄完全不經過限流表，它們的資料表都保持持久化。`supabase/checks/security_validation.sql` 新增三項檢查：

- `tables.unlogged_only_flood_limits`：整個資料庫只有 `ops.rate_limits_ephemeral` 可以不是持久表。
- `tables.critical_logged`：錢包、帳本、遊玩額度帳本與狀態、每日計數、商店交易、商店訂單、提前退款、退款調整、扣額度、冪等鍵、持久限流、稽核紀錄、審批紀錄、封存批次、單人局、主題獎勵、關卡領取，都必須存在且是持久表。
- `archive_batches.no_delete`：API 角色不能刪除封存批次紀錄（0030 起也不能新增或修改）。

資料庫異常重啟的測試見 `docs/RETENTION_RANK_LIMITS_TEST_REPORT.md` §3。

## 清理排程的監控

- 每個排程步驟的結果與錯誤寫入 `ops.job_runs`；`consecutive_failures` 記錄同一步驟連續失敗的次數，查詢與每週檢查見 `PRODUCTION_MONITORING.md`。
- 清理失敗不刪任何資料；下一次排程重試。
- 索引、autovacuum、WAL 與膨脹的檢查見 `DATABASE_SCALABILITY_AUDIT.md`「清理後的資料庫健康」。

## 備份與還原

| 用途     | 內容                                                   | 保存                                                                                                         |
| -------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| 災難復原 | 每日 `pg_dump` 加密備份，存在私有 R2 `quizman-backups` | 每日 14 份、每週 8 份、每月 6 份，到期刪除（`services/backup`，`KEEP_DAILY`、`KEEP_WEEKLY`、`KEEP_MONTHLY`） |
| 財務稽核 | 帳本、商店交易、退款、扣額度、稽核紀錄                 | 在資料庫中永久保存；備份只是副本                                                                             |
| 一般歷史 | 不另外保存                                             | 沒有額外的歷史備份或封存                                                                                     |

- 沒有啟用額外計費的 Backup Container；只改了保留份數。
- **還原步驟（補充）**：
  1. 還原前，如果目前的資料庫還能讀，先匯出 `ops.account_deletion_jobs` 與 `ops.data_holds`。
  2. 還原後，把備份時間之後的刪除帳號請求與保留標記寫回，執行刪除帳號工作。
  3. 讓保存期限清理照常執行：它們依時間判斷，會自動刪掉還原後已超過期限的明細，不會重新引入已刪除的資料太久。
  4. CMS 投影用 resync 重建（DBL-06）。
- **不會重複發放獎勵**：還原只會讓資料回到較早的狀態，不會讓同一筆結算或發放出現兩次；之後的重送由 `settled_at`、`settlement_inbox`、`iap_store_notifications`、`once` 計數與帳本唯一 source id 擋住。備份時間之後發生、但還原後遺失的交易，需要依商店與付款紀錄補回。
- **限制**：如果目前的資料庫完全無法讀取，備份時間之後的刪除帳號請求會遺失，需要 Owner 從客服紀錄補回。這是已知的缺口，列在 `TASKS.md`。

## 隱私權政策的保存期限文字（草稿，供隱私權頁面使用）

目前 repo 裡沒有隱私權頁面（`OWNER_SETUP_REQUIRED.md` 第二部分列為 Owner 待辦）。以下是依本政策寫的段落，上線前請由 Owner 確認後放到隱私權頁面：

> 我們只保存提供遊戲所需的資料，用途完成後就刪除：
>
> - 單人遊戲每一題的作答明細與題目安排，在該局結算後 7 天刪除；你在打字題輸入的文字最多保存 7 天。
> - 對戰的題目安排在對戰結算後 7 天刪除；已結束的房間在 30 天後刪除。
> - 用於題目品質分析的逐題紀錄保存 30 天，之後只保留不含玩家身分的每日統計。
> - 你的遊戲結果、分數、成就、排行榜紀錄、購買與帳本紀錄會在你的帳號存續期間保存，因為它們是遊戲進度與交易的依據；刪除帳號後，購買、退款與帳本紀錄會去識別化保存，作為對帳依據。
> - 如果你提出申訴、檢舉或客服案件，相關資料會保存到案件結束。
> - 資料庫的加密備份保存最多約 6 個月，用於災難復原；備份到期後刪除。
> - 刪除帳號後，帳號會立即停用，其他玩家看不到你的資料。14 天內用同一個方式登入可以恢復帳號；14 天後，個人資料（暱稱、設定、客服內容、打字答案）會被清除或匿名化，登入資料（Email、綁定的登入方式）會被刪除。訪客帳號無法恢復，資料立即清除。

## 分區（partitioning）

目前不建議做：在每日活躍玩家 1 萬人以下，分批刪除已足夠；改成分區表需要重建主鍵與外鍵。之後要做時，依「新表 → 雙寫 → 回填 → 切換讀取 → 舊表保留一個版本週期」進行，每一步先在本機與 staging 跑過。

## 2026Q4 新增資料（0033）

| 資料                      | 保存                                                                                       | 刪帳時                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `economy.ad_sessions`     | 90 天後刪除（0034 `cleanup.purge_ad_sessions`，排程每輪最多 5 萬列；有保留標記的玩家不刪） | 只存假名 user id；90 天後照常刪除                        |
| `economy.club_passes`     | 和其他購買紀錄一樣保存（退款、對帳需要）                                                   | 只存假名 user id，和帳本一樣保留                         |
| `economy.store_grants`    | 和購買紀錄一樣保存（退款要知道當初發了什麼）                                               | 只存假名 user id，和帳本一樣保留                         |
| `economy.supply_progress` | 每人一列，只存目前位置                                                                     | 刪帳後由排程刪除（0035 `cleanup.forget_deleted_supply`） |

廣告平台的回呼只存交易 id 與驗證結果，不存廣告 id 或裝置識別碼。

## 2026Q4 清除（0034、0035）與預備移除（0036，未套用）

- `supabase/migrations/0034_liveops_retention.sql`（廣告紀錄 90 天）與 `0035_deleted_supply_cleanup.sql`（刪帳玩家的
  補給進度）：清除函式都由 `ka_cleanup` 擁有，API 只能呼叫、不能直接刪除；RESTRICTIVE 政策另外擋住 90 天內的廣告紀錄與
  未刪帳玩家的補給進度。排程步驟在 `lifecycle.ts` 的 `pruneLifecycle`／`pruneDeletedSupply`；沒有 0035 時回報
  `deletedSupply: null` 並不刪任何東西。測試：`liveops-retention.db.test.ts`。
- `game.rating_history`、`ops.support_requests` 的移除 migration 已備妥但**不在 migrations 資料夾**：
  `supabase/prepared/0036_retire_rating_history_and_support_requests.sql`，操作順序見
  `docs/RETIRE_RATING_HISTORY_AND_SUPPORT_GUIDE.md`，唯讀檢查 `supabase/checks/retire_tables_precheck.sql`。

## Retention V3 (Owner approval 2026-12-12, issue #15, DBL-15): built, not active

Behind `flags.retentionV3` (default off, Owner + Security approval) and migration
`0038_retention_v3_history_cleanup.sql`. The server uses V3 only when both are present; otherwise every job keeps the
windows above (LEGACY). A runtime kill switch on `retentionV3` returns to LEGACY at once. Code:
`services/api/src/jobs/lifecycle.ts` (`RetentionPolicy`, `activeRetention`), tests:
`services/api/test/retention-v3.db.test.ts`.

| Data                                                                                                     | LEGACY (today)                        | V3                                                                               |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------------------------------------------------------- |
| Classic and topic solo history                                                                           | newest 20, at most 30 days            | newest 20, at most 14 days                                                       |
| Ranked history                                                                                           | newest 20 matches, at most 30 days    | at most 14 days, sharing the newest 20 with friend rooms                         |
| Friend-room history                                                                                      | same 20, at most 30 days              | at most 7 days, inside the shared 20                                             |
| Solo answer detail, typed text                                                                           | 7 days                                | 7 days; typed text stays while a hold or open report names the run (now in both) |
| Match plans                                                                                              | 7 days after settlement, 14 unsettled | unchanged                                                                        |
| Topic per-question detail                                                                                | 30 days, then daily aggregate         | 14 days, then daily aggregate (built before any delete)                          |
| Closed room rows                                                                                         | 30 days                               | 7 days                                                                           |
| Question exposure                                                                                        | count caps + 90 days                  | count caps + hard 30 days                                                        |
| Activity-lock events, ad sessions                                                                        | 90 days                               | unchanged (90 days)                                                              |
| Stats, bests, boards, levels, achievements, progress, accounts, wallets, entitlements, ledgers, receipts | kept                                  | kept                                                                             |

Rules that do not change: a row is kept for a player when it is among their newest 20 (counted over rows of every
age, and for matches over both kinds) **and** inside its own age window; it is deleted only after the 7-day settlement
floor, with no plan or answers left, no unrefunded entry, no hold, no open report or support request, topic runs
counted in the analytics, and (for a match) when no participant keeps it. Deletion happens on a later scheduler tick,
never at the exact expiry instant. No account is deleted automatically.

A player back after a long break may see a question again, because exposure rows older than 30 days are removed.

Activation gates, in order: (1) daily backup running and one full restore done (OWNER_FINAL_CHECKLIST items 1–2);
(2) 0038 applied on staging, `security_validation.sql` all true, a staging day with the flag on and `ops.job_runs`
clean; (3) 0038 on production; (4) the Owner turns the flag on (checklist item 17). Live row deletion does not shrink
PostgreSQL files at once: dead tuples are reused after autovacuum, and VACUUM FULL is not part of this plan, so the
bill may not drop right away. Production effect is not measured yet.

## V4 read-only evidence and proposals

Use [content retirement diagnostics](../tools/db-inventory/content-retirement.sql) for release ages, active and rollback references, a conservative set of game references, aggregate alias/media counts, and catalog foreign keys. The report is deliberately unable to authorize a deletion. It does not connect to Durable Object state, CMS drafts, incident holds, financial evidence, R2 object lists or older backup manifests. The absence of a visible reference is therefore not a garbage-collection decision.

The proposed policy preserves the current release, at least two prior verified releases and releases younger than 30 days. Also preserve pins from every active or unsettled session, retained history requiring reconstruction, appeals, reports, holds, financial/legal evidence, CMS sources and every retained database backup that can reference the media. Reconcile database and object manifests before creating a quarantine candidate. Recheck after a grace period and after any backup or release change. No deletion or quarantine action is scheduled.

The Directus Worker provisions its existing 90-day activity, 30-day revision and 30-day flow-log configuration in `directus-env.ts`. The hosted metadata snapshot contained 4 activity rows, 1 revision, and no import or analytics report rows. None crossed the corresponding age thresholds. The repository records an active Open Innovation Grant and requires the corresponding Directus license secret at container startup. Runtime application, flow-log retention and the active license inside Directus are separate hosted checks. [Directus dry-run counts](../infra/directus/checks/retention_v4_candidates.sql) measure what the proposed 30-day imported CSV and 90-day completed report windows might cover. Pending/failed imports, appeals and audit evidence require review. The scripts do not change the CMS projection, tombstone or acknowledgment behavior. Earlier backup snapshots can retain old records independently of live history.
