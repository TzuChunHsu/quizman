# 資料保存期限政策

最後更新：2026-12-12（加入 0029 單人題目計畫）。

本文件列出每張會隨玩家數成長的資料表：保存多久、誰會讀它、怎麼清理或封存。Owner 在 2026-12-11 核准了三項變更（下文「已實作」，migration 0028），2026-12-12 決定單人題目計畫只在需要時保存（下文第 4 項，migration 0029，[ADR 0022](adr/0022-bounded-solo-plan-lifecycle.md)）。其餘項目維持原狀，列在最後一節當作提案，沒有改程式。所有資料表與其他資料（Directus、R2、備份等）的完整清冊在 [DATABASE_INVENTORY.md](DATABASE_INVENTORY.md)。

## 不得刪除的資料

以下資料在任何清理或封存中都不會被刪除，因為它們是金錢、退款、稽核或玩家紀錄的依據：

- `economy.ledger`、`economy.play_credit_ledger`、`economy.wallets`、`economy.play_credit_lots`（AGENTS.md：只能附加）
- `ops.audit_log`、`ops.action_approvals`、`ops.admin_action_requests`、`ops.owner_confirmations`、`ops.grant_clawbacks`、`economy.clawback_items`
- `economy.store_transactions`、`economy.store_event_inbox`、`economy.refund_adjustments`、`economy.early_refunds`、`economy.shop_orders`、`economy.entry_spends`、`economy.credit_exchanges`
- 玩家戰績摘要與排行榜依據：`game.solo_runs`（每局結果、分數、星數、結算明細）、`game.matches`、`game.match_players`、`game.rating_history`、`game.personal_bests`、`game.ratings`、`game.topic_progress`、`game.topic_rewards`、`game.level_claims`、`game.player_stats`、`game.player_awards`（成就）
- 長期統計：`analytics.topic_runs`、`analytics.topic_answers`、`analytics.topic_daily`（Owner 要求保留）
- `game.mail_campaigns`、`game.mail_recipients`、`game.mail_state`（領取紀錄是發放與追回的依據）

刪除帳號仍走既有的 `ops.account_deletion_jobs` 流程，不受本文件影響。

## 已實作（Owner 核准 2026-12-11、2026-12-12）

### 1. 出題紀錄 `game.question_exposures`：90 天 → 30 天

- **規則**：30 天內的紀錄全部保留。30 到 90 天之間的紀錄，只要出題程式還會讀到就保留，讀不到的才刪。超過 90 天的照舊刪除。
- **為什麼不影響防重複抽題**：出題時只讀每位玩家最新的 `pool.recentGlobal` 筆（預設 50），以及同主題、同作答方式、同難度最新的 `pool.recentPerTopic` 筆（預設 30）（`services/api/src/services/plans.ts` 的 `recentExposure`）。清理只刪「比這些都舊」的列，同時間的列一律保留。所以出題程式讀到的內容，和舊的 90 天規則下完全相同；停玩超過 90 天的玩家，紀錄照舊全部清掉。
- **做法**：`services/api/src/jobs/tasks.ts` 的 `pruneExposures`。依 user_id 順序每次處理 2,000 位玩家，用 `ops.job_cursors` 記住上次的位置，下一分鐘從那裡繼續，走到底再從頭開始。每批最多 5,000 列，每分鐘最多 10 頁、8 秒。90 天規則每分鐘照舊執行。
- **套用前**：0028 還沒貼上時，只跑原本的 90 天規則，程式照常運作。
- **測試**：`services/api/test/scheduler.db.test.ts`。清理前後 `recentExposure` 的結果逐筆相同；30 天內保留、出題還會讀的保留、超過 90 天的刪除；分頁游標與從頭開始；0028 套用前的退回行為。

### 2. 詳細作答紀錄 `game.solo_answers`：結束超過 180 天的局，先封存到私有 R2，確認後才刪除

- **範圍**：只封存「已結束（FINISHED／CANCELLED）且結束超過 180 天」的局的作答明細。`game.solo_runs` 的結果、分數、星數與結算明細不動，戰績、最高分、成就、排行榜都不受影響。
- **順序（每批最多 200 局）**：
  1. 在 `ops.archive_batches` 建一筆批次紀錄（局清單、狀態 PENDING）。
  2. 把作答明細寫成 gzip 壓縮的 NDJSON，存到 R2 的 `archive/solo_answers/v1/年/月/批次編號.ndjson.gz`。檔案第一行是標頭（格式版本、資料表、批次、列數、局清單），之後每行一列。
  3. **從 R2 讀回檔案**，檢查 SHA-256、標頭與列數。
  4. 在同一個交易裡鎖住這些列，比對資料庫現在的內容和檔案內容是否完全相同（雙向比對加列數），相同才刪除；刪除的列數也要相符，否則整個交易取消。
  5. 批次標記為 PURGED，記下列數、雜湊與檔案大小。
- **失敗時**：任何一步出錯都不刪資料，批次記一次失敗，下一分鐘重試。同一批失敗 5 次就標記 FAILED，封存整個暫停，等人處理（排程紀錄會看到）。讀回不符、檔案被改、寫入後資料庫內容又變了，都屬於這種情況，測試都有涵蓋。
- **存放位置**：API Worker 的 `MEDIA_BUCKET`（私有的 `quizman-media-staging`），前綴 `archive/`。若之後另綁一個 `ARCHIVE_BUCKET`，程式會改用它。公開的 `/v1/media/:key` 一律拒絕 `archive/` 開頭的路徑（測試涵蓋）。沒有新增任何付費服務；封存檔每列約 40 位元組（§「還原」下方的量測），在 R2 免費額度內（每月 10 GB，整個帳號共用）。
- **打字答案原文**：維持 30 天後清空（`TYPED_ANSWER_RETENTION_DAYS`，沒有改）。封存時原文早已清空，封存檔不含原文。
- **測試**：`services/api/test/archive.db.test.ts`（封存、讀回驗證、刪除、完整還原後逐列相同；讀回不符不刪且第 5 次後暫停；寫入後資料變動不刪、之後重試成功；排程步驟；公開路徑拒絕 `archive/`）。

### 3. 限流計數分成持久與 UNLOGGED 兩張表

不改保存期限，只改儲存方式。短期 API 限流計數放在 UNLOGGED 的 `ops.rate_limits_ephemeral`，每分鐘清掉超過 1 小時的列。下一節列出受影響的限流。

### 4. 單人題目計畫 `game.solo_question_plan`：結算或取消後 7 天刪除，不封存（Owner 決定 2026-12-12）

- **保存期間**：遊戲進行中、斷線重連、尚未結算、主題局尚未完成分析投影，以及結算或取消後 7 天（一般除錯與客服）。之後直接刪除，**不封存到 R2**。
- **延長保存**：以下任一情況會保留，直到情況結束：
  - `ops.data_holds` 有一筆未解除的保留標記，指向這一局或這位玩家；
  - 90 天內有一筆狀態是 OPEN 或 TRIAGED 的檢舉，`context_id` 是這一局；
  - 這位玩家 90 天內的客服單，`context_ids` 裡有這一局。
- **不受影響**：每局結果、分數、星數、結算明細（`solo_runs`）、作答明細（`solo_answers`）、統計、最高分、成就、獎勵與分析事實。測試逐筆比對清理前後相同。
- **精簡欄位**：0029 起新寫入的列不再複製 `question_id`、`difficulty`、`category`，也不再寫沒有人讀的 `nonce`；讀取時從不可變的題目版本表取得（0009 禁止修改與刪除），不會因內容更新而改變舊題目的判定。`fact_family_id` 仍寫入，因為「同一局不重複事實家族」的唯一鍵需要它。
- **做法**：`services/api/src/jobs/plan-lifecycle.ts` 的 `purgeSoloPlans`，每分鐘的排程步驟。依 run_id 順序每頁 1,000 局，每分鐘最多 10 頁、6 秒，每次最多走完一圈；每句刪除最多 5,000 列。0029 套用前這一步不做任何事。
- **測試**：`services/api/test/plan-lifecycle.db.test.ts`（9 項）。

#### 新增與解除保留標記（Owner 在 Supabase SQL 編輯器執行）

API 只能讀保留標記，不能新增、修改或刪除。

```sql
-- 保留一局（case_ref 填檢舉或客服單號，可留空）
INSERT INTO ops.data_holds (subject_type, subject_id, reason, case_ref, created_by)
VALUES ('SOLO_RUN', '<run_id>', '玩家申訴第 3 題判定', '<案件編號>', 'owner');

-- 保留某位玩家的所有局
INSERT INTO ops.data_holds (subject_type, subject_id, reason, case_ref, created_by)
VALUES ('USER', '<user_id>', '安全調查', '<案件編號>', 'owner');

-- 解除（下一圈清理會刪除已過 7 天的題目計畫）
UPDATE ops.data_holds SET released_at = now(), released_by = 'owner'
WHERE hold_id = '<hold_id>' AND released_at IS NULL;

-- 目前有效的保留
SELECT * FROM ops.data_holds WHERE released_at IS NULL ORDER BY created_at;
```

#### 本機量測（負載測試資料，23,080 列題目計畫；不是正式環境）

指令：`PLAN_BENCH_URL=postgres://…127.0.0.1…/<副本> pnpm --filter @ka/api bench:plans`（只接受本機資料庫）。

| 項目                       | 舊格式（複製欄位） | 新格式（0029 起） | 差異 |
| -------------------------- | ------------------ | ----------------- | ---- |
| 每列平均（pg_column_size） | 211 位元組         | 148 位元組        | −30% |
| 每列含索引（VACUUM 後）    | 340 位元組         | 273 位元組        | −20% |
| 寫入 WAL（每列）           | 468 位元組         | 402 位元組        | −14% |
| 寫入 23,080 列耗時         | 104 ms             | 73 ms             |      |

一次完整清理（時間設在最後一次結算後 8 天，主題局先完成分析投影）：

- 刪除 7,735 列（739 局，全部符合條件的局），耗時 62 ms，2 次呼叫（第二次確認沒有剩下的）。
- WAL 5.1 MB，每刪一列約 659 位元組（清理前做了 CHECKPOINT，包含每頁第一次修改的完整頁面寫入）。
- 剩下 15,345 列，全部屬於 1,450 局尚未結束的局（負載測試中途停止的局；`sweepRuns` 取消後 7 天會被清掉）。
- 一般 VACUUM 不會把空間還給作業系統，但會讓之後的寫入重複使用，所以資料表大小停在「進行中＋7 天內結束的局」的量，不再隨累計局數成長。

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
- `archive_batches.no_delete`：API 角色不能刪除封存批次紀錄。

資料庫異常重啟的測試見 `docs/RETENTION_RANK_LIMITS_TEST_REPORT.md` §3。

## 還原封存的作答紀錄

1. 在 `ops.archive_batches` 找到批次，取得 `object_key` 與 `content_sha256`。
2. 從 R2 下載檔案，例如 `wrangler r2 object get quizman-media-staging/<object_key> --file batch.ndjson.gz`。
3. 用 `services/api/src/jobs/archive.ts` 的 `restoreArchiveObject(sql, 檔案內容, content_sha256)` 寫回。它會先檢查雜湊、標頭與列數，再以 `ON CONFLICT DO NOTHING` 寫回 `game.solo_answers`，重複執行不會產生重複列。
4. 只想查詢、不寫回時，用 `readArchiveObject` 解開即可。

測試裡封存後完整還原，逐列內容與封存前相同。檔案大小（本機量測，負載測試產生的 17,333 列作答）：資料庫內每列約 171 位元組（含索引），gzip 後的封存檔每列約 40 位元組。

## 會成長的資料表（現況）

| 資料表                          | 每次寫入                  | 保存                                             | 狀態                 |
| ------------------------------- | ------------------------- | ------------------------------------------------ | -------------------- |
| `game.question_exposures`       | 每題 1 列                 | 30 天（出題還會讀的列最多 90 天）                | 已實作               |
| `game.solo_answers`             | 每題 1 列                 | 180 天後封存到私有 R2 再刪；打字原文 30 天後清空 | 已實作               |
| `game.solo_question_plan`       | 每局建立時寫入整局題目    | 結算或取消後 7 天；有保留時延長；不封存          | 本 PR（0029）        |
| `game.solo_runs`                | 每局 1 列                 | 永久（玩家紀錄）                                 | 不變                 |
| `analytics.*`                   | 每題或每局 1 列           | 永久（Owner 要求保留長期統計）                   | 不變                 |
| `game.stat_events`              | 每次結算每位玩家 1 列     | 永久                                             | 不變（提案 2）       |
| `economy.entry_quotes` 等報價表 | 每次報價 1 列             | 永久                                             | 不變（提案 3）       |
| `ops.projection_outbox`         | 每局、每場對戰、每筆購買  | 永久                                             | 不變（提案 4）       |
| `ops.rate_limits`               | 低頻動作每人每時間窗 1 列 | 1 天，分批刪除                                   | 不變                 |
| `ops.rate_limits_ephemeral`     | 作答、房間票證、排隊      | 1 小時，分批刪除；資料庫異常重啟會清空           | 已實作               |
| `ops.idempotency_keys`          | 每個需要冪等的請求 1 列   | 到 `expires_at`，分批刪除                        | 不變                 |
| `ops.archive_batches`           | 每 200 局 1 列            | 永久（封存的稽核紀錄，API 角色不能刪）           | 新增                 |
| `game.leaderboard_rank_samples` | 每個排行榜每 100 名 1 列  | 每次重建時整批替換                               | 新增（深層名次快照） |

## 清理與封存的共同做法

- **分批**：每批最多 5,000 列，每次排程最多 10 批（`PRUNE_BATCH`、`PRUNE_MAX_BATCHES`），以 `ctid` 選列並在外層再檢查一次條件。排程有 5 分鐘租約與 40 秒預算（`ops.job_runs`），積壓會在之後的排程逐步清完，不會一次鎖住資料表。
- **套用前後都能運作**：程式以 `to_regclass` 檢查 0028 的資料表是否存在，沒有就沿用原本的規則。

## 尚未核准的提案（沒有改程式）

以下仍是提案（Task ID 見 `docs/TASKS.md` 的 DBL 群組），每項都需要 Owner 同意才會改程式：

1. ~~`game.solo_question_plan`~~：Owner 2026-12-12 決定，已實作（上文第 4 項）。
2. **`game.stat_events`**：30 天後刪除（結算重送的時間窗遠小於 30 天）。
3. **過期報價**：刪除過期超過 7 天且沒有被扣額度、兌換或訂單參照的報價。
4. **`ops.projection_outbox`**：先記錄讀取端已讀到哪裡，再刪除更舊且超過 14 天的列。
5. **`game.activity_lock_events`**：90 天。
6. **`game.match_plans`**：對戰題目計畫（含答案鍵）在結算後 7 天刪除，沿用第 4 項的保留標記（DBL-04）。
7. **`game.rooms`**：關閉超過 30 天的房間刪除（目前只改狀態，會無限成長）（DBL-05）。
8. **`economy.daily_counters`**：7 天前的每日計數刪除（DBL-05）。
9. **`game.solo_answers` 與 R2 作答封存**：題目計畫刪除後，作答明細只剩局與題號，已無法對應題目版本；題目層級的長期資料在 `analytics.topic_answers`。依新原則「不將無價值資料搬到 R2 後永久保存」，需要 Owner 決定：維持 180 天封存、封存檔設定期限，或改成與題目計畫一致後直接刪除（DBL-03）。
10. **`analytics.topic_answers`**：逐題明細保留 180 天，之後只保留每題每日聚合（DBL-09；先前決定為永久保留）。

## 分區（partitioning）

目前不建議做：在每日活躍玩家 1 萬人以下，分批刪除已足夠；改成分區表需要重建主鍵與外鍵。之後要做時，依「新表 → 雙寫 → 回填 → 切換讀取 → 舊表保留一個版本週期」進行，每一步先在本機與 staging 跑過。
