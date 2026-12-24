# 資料庫資產清冊（DBL-01，§9 最終分類）

## V4 hosted metadata sample (2026-12-13)

| Environment          | PostgreSQL database bytes | User tables sampled | Estimated live tuples | Estimated dead tuples |
| -------------------- | ------------------------: | ------------------: | --------------------: | --------------------: |
| QuizMan game staging |                14,677,683 |                  87 |                    27 |                    46 |
| QuizMan CMS          |                13,891,251 |                  62 |                   707 |                    27 |

[Hosted inventory CSV](../reports/database/hosted-inventory-2026-12-13.csv) contains table, index and TOAST bytes plus tuple stats. Table bytes include TOAST and auxiliary forks; the TOAST column is a subset. Database bytes include system and managed schemas. The CSV excludes managed auth, storage, vault, realtime and migration schemas from its per-table sample. Tuple counts come from PostgreSQL estimates and modifications are counters since the last reset. These nearly empty hosted databases establish deployed schema and allocation observations. They do not measure production throughput or future cardinality.

A later read-only check on 2026-12-13 confirmed PostgreSQL 17.12, migration 0026, no active game release and no question-bank registry. The CMS database reported access migration 0003 and no `pg_cron` extension. Its live tuple estimates included four activity rows and one revision. Deployed Directus retention and license checks need runtime evidence, and the sparse tables cannot validate cleanup throughput.

Run `psql -X -v ON_ERROR_STOP=1 -f tools/db-inventory/health.sql` against each database separately with an authorized read-only connection. It reports PostgreSQL sizes, cluster-wide WAL counters, autovacuum, old transactions, and replication-slot WAL where visible to the role. Use the Supabase dashboard for volume provision/physical usage and network bytes. Dead tuple cleanup can make relation pages reusable while allocated disk and billing stay the same. Use separate samples with matching statistics reset times for rates. See the [V4 ledger](DATABASE_OPTIMIZATION_V4.md) for workload gaps.

最後更新：2026-12-12 · 分支 `claude/db-lifecycle-dbl`（PR #10）· 遷移 0001–0030 · 決策：[DATA_RETENTION_POLICY.md](DATA_RETENTION_POLICY.md)、[ADR 0022](adr/0022-bounded-solo-plan-lifecycle.md)

Owner 2026-12-12 的最終原則：沒有長期價值的資料，在完成必要用途後直接刪除，不搬到 R2 繼續保存。玩家戰績、成就、最高分、財務與重要權益不因清理而遺失。

本文件逐一列出遊戲資料庫的 **98 張資料表**（附錄 A），以及遊戲資料庫以外的 **20 項資料**（附錄 B：Supabase Auth、Directus 自訂與系統 Collections、Durable Objects、R2、備份、Workers Logs、快取）。機器可讀版本：[database_inventory.csv](database_inventory.csv)（同樣的欄位，一列一項，另有 `keep_reason` 欄）。

## 0. 怎麼產生、證據與限制

- **自動部分**（欄位、主鍵、唯一鍵、外鍵、觸發器、RLS、角色權限、列數、表／索引／TOAST 容量、每列平均大小）：`tools/db-inventory/catalog.py` 讀取已遷移的 PostgreSQL 系統目錄。
- **讀寫位置**：同一支程式掃描 `services`、`packages`、`tools`、`infra/directus/extensions`、`supabase/checks`、`apps/invite-web`（不含測試與產生的檔案），依 SQL 動詞分成寫入與讀取。CMS 不直接讀遊戲資料庫，而是透過簽章的 `/internal/*` 路由。
- **人工部分**（目的、重複、可推導、保存期限、清理方式、隱私、分類、KEEP 的理由）：`tools/db-inventory/annotations.py`。
- **重新產生**：`PSQL=psql PGHOST=… PGDATABASE=… python3 tools/db-inventory/generate.py`。有資料表沒有說明、說明寫了不存在的表、分類不是六類之一、或 KEEP／COMPACT 沒有寫理由，程式都會失敗。
- **容量是本機負載測試資料**（負載測試資料庫的副本遷移到 0030，2,189 局、23,080 列題目計畫、318,495 列出題紀錄），不是正式環境的大小。正式環境沒有連線，也沒有查詢。
- **找不到讀取端不等於可以刪**：例如 `level_claims` 以 `INSERT … ON CONFLICT` 當冪等鍵；`credit_exchanges`、`shop_orders`、`refund_adjustments`、`audit_log` 是財務或稽核紀錄。

### 雲端實際套用到哪個遷移

- `OWNER_SETUP_REQUIRED.md` 記錄 0001–0026 已確認套用；**0027、0028 沒有確認紀錄**，0029、0030 是本 PR 新增。開發端沒有連到正式資料庫查詢（沒有權限，也不應該在這個任務裡連）。
- 所以程式在每一個中間狀態都照常運作：0030 不在時，所有新清理步驟不做任何事；0029、0028、0027 的退回行為不變（`to_regclass` 檢查，測試涵蓋）。
- Owner 可在 SQL 編輯器執行 `SELECT name FROM public.schema_migrations ORDER BY name;` 確認（`OWNER_SETUP_REQUIRED.md` A8）。
- 已套用的遷移沒有修改；0030 只往前新增。

## 1. 分類（Owner §9）

| 分類      | 張數   | 意思與資料表                                                                                                                                                                                                                                                                                                                                                                                           |
| --------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| KEEP      | 74     | 長期保存，**每張都寫了商業、功能或安全上的理由**（附錄 A 第 11 項「保留理由」）：帳本、錢包、購買、退款、稽核、玩家戰績與最高分、成就、主題進度與獎勵、信件、版本化題庫、設定、`analytics.topic_runs`／`topic_daily`／`question_daily`／修正表；`reports`、`support_requests`、`data_holds`（申訴與保留的依據；結案後保存期限待 Owner 決定，DBL-12）                                                   |
| COMPACT   | 1      | `game.solo_runs`：列永久保存（玩家紀錄），已結束經典局刪除只在遊玩中使用的引擎欄位                                                                                                                                                                                                                                                                                                                     |
| AGGREGATE | 1      | `analytics.topic_answers`：逐題明細 30 天，之後只留 `question_daily`                                                                                                                                                                                                                                                                                                                                   |
| TTL       | 16     | `solo_answers`、`solo_question_plan`（結算後 7 天）、`match_plans`（7 天）、`rooms`（關閉 30 天）、三張報價表（過期未用 7 天）、`daily_counters`（8 天）、`stat_events`（30 天）、`activity_lock_events`（一般事件 90 天）、`projection_outbox`（確認後 14 天）、`question_exposures`（30 天）、`idempotency_keys`、`rate_limits`、`rate_limits_ephemeral`、`projection_resyncs`（建議 90 天，DBL-12） |
| CACHE     | 6      | 可重建：`analytics.job_state`、`leaderboard_rank_samples`、`leaderboard_rank_snapshots`、`ops.job_cursors`、`ops.job_runs`、`ops.projection_consumers`                                                                                                                                                                                                                                                 |
| REMOVE    | 0 張表 | 附錄 B 的 R2 作答封存前綴 `archive/solo_answers/v1/` 標為 REMOVE（清理計畫在 `OWNER_SETUP_REQUIRED.md`，不刪整個 bucket）                                                                                                                                                                                                                                                                              |

KEEP 不等於「永遠不檢查」：附錄 A 每張 KEEP 表都寫了為什麼需要長期保存；如果理由消失（例如功能下線），應重新分類。

## 2. 本機資料中最大的資料表

| 資料表                       | 列數    | 表＋索引＋TOAST | 每列平均 | 處理                   |
| ---------------------------- | ------- | --------------- | -------- | ---------------------- |
| `game.question_exposures`    | 318,495 | 79.4 MB         | 132 B    | 30 天                  |
| `game.solo_question_plan`    | 23,080  | 8.3 MB          | 214 B    | 結算後 7 天            |
| `game.solo_runs`             | 2,189   | 4.0 MB          | 805 B    | 永久；已結束經典局壓縮 |
| `ops.idempotency_keys`       | 2,758   | 3.5 MB          | 966 B    | 到期刪除（7 天）       |
| `game.solo_answers`          | 17,333  | 2.9 MB          | 98 B     | 結算後 7 天，不封存    |
| `economy.play_credit_ledger` | 3,716   | 1.3 MB          | 148 B    | 永久（帳本）           |

## 3. 本 PR 做了什麼

- DBL-02（0029）：單人題目計畫結算後 7 天刪除、精簡欄位。
- DBL-03～07、DBL-09（0030）：見 `DATA_RETENTION_POLICY.md` 各節。作答封存已停用，相關程式與設定已移除。
- §9：每張表的六類分類與保留理由；`solo_runs` COMPACT。
- §11：備份改為每日 14、每週 8、每月 6 份。
- DBL-08：Directus 保存設定提案與唯讀報告 `infra/directus/checks/retention_report.sql`（CMS 任務負責設定值）。

## 4. 需要 Owner 決定的落差

1. **`analytics.topic_runs` 的 `user_id`（DBL-11）**：每局一列、沒有逐題答案，但永久保存玩家 id。選項：保留（現狀，用來算第幾次挑戰與排除）、或 400 天後清空 `user_id`（之後的挑戰次數凍結）。
2. **已結案的檢舉、客服單與已解除的保留標記（DBL-12）**：目前永久保存；建議結案後 1 年刪除。`ops.projection_resyncs` 建議 90 天。
3. **game／ops 結果表的 DELETE 權限（DBL-10）**：0006 對 `game`、`ops` 兩個 schema 整體授予 API 角色 DELETE；`solo_runs`、`matches`、`personal_bests`、`player_stats`、`settlement_inbox` 沒有程式會刪，建議收回作為多一層保護。屬於權限變更，需要 Owner 簽核。
4. **Supabase Auth**：刪除帳號時目前不刪登入帳號（`auth.users`），`auth.audit_log_entries` 由 Supabase 管理。是否在刪帳號時一併刪除登入帳號，需要 Owner 決定。
5. **還原時的刪帳號請求（DBL-13）**：目前的資料庫完全無法讀取時，備份時間之後的刪帳號請求會遺失。

<!-- generated: tables -->

## 附錄 A：每張資料表

大小與列數取自本機負載測試資料庫（不是正式環境）。讀寫位置由 `tools/db-inventory/catalog.py` 掃描程式碼（不含測試）。欄位編號對應 Owner 規格第 3 節的 20 項。

### `analytics.exclusions` — KEEP（維持）

1. **欄位**：exclusion_id bigint NOT NULL, kind text NOT NULL, target uuid NOT NULL, reason text NOT NULL, note text, request_id uuid, created_at timestamp with time zone NOT NULL, revoked_at timestamp with time zone, revoke_request_id uuid
2. **目的**：營運排除清單：讓測試帳號或可疑局不進入分析
3. **來源**：後台申請（analytics.ts）
4. **讀取**：services/api/src/services/analytics.ts:211,710; services/api/src/services/topics.ts:165
5. **寫入**：services/api/src/services/analytics.ts:462,467
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（排除決定的紀錄）（保留理由：安全與稽核：被排除的作弊或測試資料不可重新進入統計）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓被排除的資料重新進入統計
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：target 可能是 user_id
19. **財務／安全／排名／稽核**：稽核（排除理由）
20. **決策與證據**：KEEP，維持

### `analytics.job_state` — CACHE（維持）

1. **欄位**：name text NOT NULL, cursor_at timestamp with time zone NOT NULL, updated_at timestamp with time zone NOT NULL, last_result jsonb NOT NULL
2. **目的**：分析投影的游標
3. **來源**：analytics.ts
4. **讀取**：services/api/src/services/analytics.ts:191,233
5. **寫入**：services/api/src/services/analytics.ts:276,302,422
6. **寫入頻率**：每次投影 1 次 UPDATE
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：可由事實表重算
11. **長期保存**：否（只有幾列）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：遺失只會讓投影重跑
14. **保存期限**：固定列數
15. **清理條件**：無
16. **清理方式**：不需要
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：CACHE，維持

### `analytics.question_daily` — KEEP（本 PR（DBL-09））

1. **欄位**：day date NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, release_id text NOT NULL, guest boolean NOT NULL, first_attempt boolean NOT NULL, synthetic boolean NOT NULL, variant_id uuid NOT NULL, question_id uuid NOT NULL, question_version_id uuid NOT NULL, prompt_type text NOT NULL, shown integer NOT NULL, answered integer NOT NULL, correct integer NOT NULL, wrong integer NOT NULL, timeouts integer NOT NULL, passes integer NOT NULL, ms_sum bigint NOT NULL, ms_n integer NOT NULL, option_counts jsonb NOT NULL, built_at timestamp with time zone NOT NULL
2. **目的**：每日逐題彙總（不含玩家 ID）：答題數、正確率、平均時間、選項分布
3. **來源**：analytics.rebuild_question_daily（由明細重建）
4. **讀取**：services/api/src/services/analytics.ts:367,385,543
5. **寫入**：（程式內沒有）
6. **寫入頻率**：每 5 分鐘重建當日受影響的主題
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否（明細刪除後是唯一來源）
10. **可推導**：明細仍在的 30 天內可重建
11. **長期保存**：是：題目品質長期統計（保留理由：功能：逐題長期統計（正確率、時間、選項分布）的唯一來源，不含玩家 ID）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去逐題長期統計
14. **保存期限**：永久（不含個資）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，本 PR（DBL-09）；analytics-detail.db.test.ts

### `analytics.question_daily_corrections` — KEEP（本 PR（DBL-09））

1. **欄位**：correction_id bigint NOT NULL, day date NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, release_id text NOT NULL, guest boolean NOT NULL, first_attempt boolean NOT NULL, synthetic boolean NOT NULL, variant_id uuid NOT NULL, question_id uuid NOT NULL, question_version_id uuid NOT NULL, prompt_type text NOT NULL, shown integer NOT NULL, answered integer NOT NULL, correct integer NOT NULL, wrong integer NOT NULL, timeouts integer NOT NULL, passes integer NOT NULL, ms_sum bigint NOT NULL, ms_n integer NOT NULL, option_counts jsonb NOT NULL, reason text NOT NULL, created_by text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：明細刪除後的人工修正（帶正負號的差額）
3. **來源**：Owner 於 SQL 編輯器新增
4. **讀取**：services/api/src/services/analytics.ts:369,544
5. **寫入**：（程式內沒有）
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：修正的稽核紀錄（保留理由：稽核：人工修正的來源與理由）
12. **依賴**：觸發器：question_daily_corrections_append_only | RLS 強制（api_read:r） | 權限：ka_api=SELECT; quizman_api=SELECT
13. **清理影響**：刪除會讓報表回到修正前
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（append-only）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，本 PR（DBL-09）；analytics-detail.db.test.ts

### `analytics.topic_answers` — AGGREGATE（本 PR（DBL-09））

1. **欄位**：run_id uuid NOT NULL, question_index integer NOT NULL, user_id uuid NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, day date NOT NULL, question_id uuid NOT NULL, question_version_id uuid NOT NULL, variant_id uuid NOT NULL, prompt_type text NOT NULL, answer_kind text, option_id text, is_correct boolean NOT NULL, elapsed_ms integer
2. **目的**：每題作答事實（題目表現統計）
3. **來源**：analytics.ts 從 solo_answers＋plan 投影
4. **讀取**：services/api/src/services/analytics.ts:52,97,114,412,416,437,528,744,846,858
5. **寫入**：services/api/src/services/analytics.ts:131,334,436
6. **寫入頻率**：每題 1 列
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 32 kB、TOAST 8 kB
9. **重複**：與 game.solo_answers 重複（加上題目版本欄位）
10. **可推導**：在原始資料存在時可推導；原始資料清理後就不能
11. **長期保存**：否：30 天內提供逐題明細，之後只需要每日逐題彙總
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理會失去逐題歷史表現，主題層級統計不受影響
14. **保存期限**：30 天（台北日期）
15. **清理條件**：該日先重建每日逐題彙總並把明細界線移過該日，之後才刪
16. **清理方式**：排程每 5 分鐘一日一日處理，每批 5,000 列
17. **備份／封存**：不需要
18. **隱私／刪帳號**：含 user_id：30 天後刪除
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：AGGREGATE，本 PR（DBL-09）；analytics-detail.db.test.ts

### `analytics.topic_daily` — KEEP（維持）

1. **欄位**：day date NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, guest boolean NOT NULL, started integer NOT NULL, completed integer NOT NULL, passed integer NOT NULL, three_star integer NOT NULL, abandoned integer NOT NULL, cancelled integer NOT NULL, answered integer NOT NULL, correct integer NOT NULL, duration_ms bigint NOT NULL, credits_spent bigint NOT NULL, reward_coins bigint NOT NULL, players integer NOT NULL
2. **目的**：每主題每日聚合
3. **來源**：analytics.ts
4. **讀取**：services/api/src/services/analytics.ts:338
5. **寫入**：services/api/src/services/analytics.ts:156,160
6. **寫入頻率**：每 10 分鐘 UPSERT
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否（聚合）
10. **可推導**：可由 topic_runs 重算
11. **長期保存**：是（保留理由：功能：每日、每週、每月與全期主題統計的彙總來源（不含玩家 ID））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理會失去長期趨勢
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：無個資（players 為人數）
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持

### `analytics.topic_runs` — KEEP（本 PR（新增 prompt_types，讓媒體篩選不需要明細））

1. **欄位**：run_id uuid NOT NULL, user_id uuid NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, release_id text NOT NULL, day date NOT NULL, started_at timestamp with time zone NOT NULL, finished_at timestamp with time zone NOT NULL, outcome text NOT NULL, finish_reason text, question_count integer NOT NULL, answered integer NOT NULL, correct integer NOT NULL, timeouts integer NOT NULL, passes integer NOT NULL, stars integer NOT NULL, passed boolean NOT NULL, three_star boolean NOT NULL, duration_ms bigint NOT NULL, answer_ms_sum bigint NOT NULL, answer_ms_n integer NOT NULL, credits_spent integer NOT NULL, reward_coins bigint NOT NULL, guest boolean NOT NULL, attempt_no integer NOT NULL, topic_attempt_no integer NOT NULL, synthetic boolean NOT NULL, built_at timestamp with time zone NOT NULL, prompt_types text[] NOT NULL
2. **目的**：每局分析事實
3. **來源**：analytics.ts 從 solo_runs 投影
4. **讀取**：services/api/bench/plan-lifecycle.ts:109; services/api/src/jobs/lifecycle.ts:94,212; services/api/src/services/analytics.ts:175,218,254,257,319,339,362,384,471,599,691,693,744,776,846,858
5. **寫入**：services/api/src/services/analytics.ts:62,335
6. **寫入頻率**：每局 1 列
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 32 kB、TOAST 8 kB
9. **重複**：與 game.solo_runs 部分重複
10. **可推導**：solo_runs 存在時可推導
11. **長期保存**：是（提案待 Owner 確認）：首次遊玩、不重複玩家、首次通關次數與精通人數需要每局事實（保留理由：功能：不重複玩家、首次遊玩與首次通關需要逐局事實（逐題明細已改為 30 天））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理後無法重算 topic_daily 的長期資料
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：以 user_id 關聯（逐局，不含逐題作答）；是否在 400 天後移除 user_id 待 Owner 決定
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，本 PR（新增 prompt_types，讓媒體篩選不需要明細）；本 PR：synthetic 旗標在題目計畫清理後不會被改回（analytics.ts）

### `content.active_release` — KEEP（維持）

1. **欄位**：id smallint NOT NULL, release_id text NOT NULL, seq bigint NOT NULL, updated_at timestamp with time zone NOT NULL, updated_by text NOT NULL
2. **目的**：目前生效的發布版本（單列）
3. **來源**：releases.ts
4. **讀取**：services/api/scripts/seed-dev.ts:46; services/api/src/routes/internal.ts:165; services/api/src/services/config-provider.ts:41; services/api/src/services/matches.ts:434; services/api/src/services/releases.ts:667,708
5. **寫入**：services/api/src/services/releases.ts:671,673
6. **寫入頻率**：每次發布
7. **每列平均**：58 位元組（1 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：功能：目前生效的發布版本（單列））
12. **依賴**：FK (release_id) → content.releases(release_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：缺少會無法出題
14. **保存期限**：單列
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持

### `content.active_release_history` — KEEP（維持）

1. **欄位**：id bigint NOT NULL, from_release text, to_release text NOT NULL, reason text NOT NULL, actor text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：生效版本切換紀錄
3. **來源**：releases.ts
4. **讀取**：services/api/src/services/credits.ts:106
5. **寫入**：services/api/src/services/releases.ts:675
6. **寫入頻率**：每次發布或回滾
7. **每列平均**：61 位元組（1 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（稽核）（保留理由：稽核：何時切換到哪個版本）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去回滾與退款判斷依據（credits.ts 讀取）
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：actor 為員工 ID
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持

### `content.answer_aliases` — KEEP（維持）

1. **欄位**：variant_id uuid NOT NULL, value text NOT NULL
2. **目的**：填空題可接受的同義答案
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/src/services/variant-cache.ts:89
5. **寫入**：services/api/src/services/releases.ts:604
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：48 位元組（1440 列）
8. **容量**：表 80 kB、索引 88 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：FK (variant_id) → content.answer_variants(variant_id) | 觸發器：answer_aliases_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡

### `content.answer_negatives` — KEEP（維持）

1. **欄位**：variant_id uuid NOT NULL, value text NOT NULL
2. **目的**：填空題明確判錯的答案
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/src/services/variant-cache.ts:90
5. **寫入**：services/api/src/services/releases.ts:606
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：53 位元組（1440 列）
8. **容量**：表 88 kB、索引 104 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：FK (variant_id) → content.answer_variants(variant_id) | 觸發器：answer_negatives_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡

### `content.answer_variants` — KEEP（維持）

1. **欄位**：variant_id uuid NOT NULL, question_version_id uuid NOT NULL, prompt_version_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, ranked_eligible boolean NOT NULL, canonical_answer text, normalization_profile text, category_label text, length_hint_kind text, length_min integer, length_max integer
2. **目的**：作答變體：難度、作答方式、正確答案
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/bench/plan-lifecycle.ts:71,80; services/api/src/services/analytics.ts:88,94,139; services/api/src/services/releases.ts:569,579; services/api/src/services/solo.ts:116; services/api/src/services/variant-cache.ts:91
5. **寫入**：services/api/src/services/releases.ts:597
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：114 位元組（2880 列）
8. **容量**：表 344 kB、索引 136 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：FK (prompt_version_id) → content.prompt_versions(prompt_version_id) | FK (question_version_id) → content.question_versions(question_version_id) | 被引用：content.answer_aliases, content.answer_negatives, content.release_variants, content.variant_options, game.solo_question_plan | 觸發器：answer_variants_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡；本 PR 起題目計畫從這裡取難度

### `content.cosmetic_asset_versions` — KEEP（維持，0056）

1. **欄位**：asset_version_id uuid NOT NULL, asset_id text NOT NULL, version integer NOT NULL, item_type text NOT NULL, files jsonb NOT NULL, render jsonb NOT NULL, min_app_version text NOT NULL, rights_ref text NOT NULL, first_release_id text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：每個商城物品外觀素材的不可變版本（檔案雜湊、尺寸、大小與顯示參數）
3. **來源**：CMS 發布（releases.ts 的發布步驟寫入）
4. **讀取**：services/api/src/services/cosmetic-art.ts（商城與衣櫃的素材資訊）
5. **寫入**：services/api/src/services/releases.ts（INSERT … ON CONFLICT DO NOTHING）
6. **寫入頻率**：只在發布新素材版本時
7. **每列平均**：約 1 kB（每個物品每次改圖一列）
8. **容量**：數百到數千列
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：已擁有的物品要能顯示當時的圖
12. **依賴**：FK (first_release_id) → content.releases | 被引用：content.release_shop_items、content.cosmetic_revocations | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT | 觸發器禁止 UPDATE/DELETE
13. **清理影響**：刪除會讓已擁有的物品失去圖片
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份；圖檔另有外觀素材桶備份（ASSET-16）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：權利來源（rights_ref）稽核依據
20. **決策與證據**：KEEP，維持

### `content.cosmetic_revocations` — KEEP（維持，0056）

1. **欄位**：id bigint NOT NULL, asset_version_id uuid NOT NULL, action text NOT NULL, reason text NOT NULL, actor text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：外觀素材撤回／恢復的只增紀錄；content.cosmetic_revoked_now 列出目前撤回的版本
3. **來源**：後台撤回動作（Owner 確認）
4. **讀取**：services/api/src/services/cosmetic-art.ts（撤回清單快取 ≤60 秒）
5. **寫入**：services/api/src/services/cosmetic-revoke.ts
6. **寫入頻率**：很少（權利申訴時）
7. **每列平均**：約 200 位元組
8. **容量**：極少
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：撤回理由與時間是稽核依據
12. **依賴**：FK (asset_version_id) → content.cosmetic_asset_versions | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT | 觸發器禁止 UPDATE/DELETE
13. **清理影響**：刪除會讓撤回的圖重新出現
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持

### `content.disabled_topic_tiers` — KEEP（維持）

1. **欄位**：topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, reason text NOT NULL, disabled_by text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：暫停的主題難度
3. **來源**：admin.ts
4. **讀取**：services/api/src/services/solo.ts:551; services/api/src/services/topics.ts:155
5. **寫入**：services/api/src/services/admin.ts:626
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：生效期間（保留理由：功能：停用中的主題難度（解除後刪除））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除等於重新開放
14. **保存期限**：直到解除
15. **清理條件**：解除時刪除
16. **清理方式**：既有程式
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持

### `content.media_versions` — KEEP（維持）

1. **欄位**：media_version_id uuid NOT NULL, object_key text NOT NULL, sha256 text NOT NULL, mime text NOT NULL, width integer NOT NULL, height integer NOT NULL, bytes integer NOT NULL, alt text NOT NULL, rights_ref text NOT NULL, review_status text NOT NULL
2. **目的**：圖片版本（R2 物件鍵、雜湊、授權）
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/src/services/topics.ts:124,125; services/api/src/services/variant-cache.ts:94
5. **寫入**：services/api/src/services/releases.ts:539
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：UNIQUE object_key | 被引用：content.prompt_versions, content.release_topics | 觸發器：media_versions_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡

### `content.prompt_versions` — KEEP（維持）

1. **欄位**：prompt_version_id uuid NOT NULL, question_version_id uuid NOT NULL, prompt_type text NOT NULL, prompt_text text, media_version_id uuid, instruction_key text
2. **目的**：題幹版本
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/src/services/analytics.ts:95,141; services/api/src/services/releases.ts:568,577; services/api/src/services/variant-cache.ts:92
5. **寫入**：services/api/src/services/releases.ts:593
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：98 位元組（2880 列）
8. **容量**：表 304 kB、索引 168 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：FK (media_version_id) → content.media_versions(media_version_id) | FK (question_version_id) → content.question_versions(question_version_id) | 被引用：content.answer_variants | 觸發器：prompt_versions_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡

### `content.question_versions` — KEEP（維持）

1. **欄位**：question_version_id uuid NOT NULL, question_id uuid NOT NULL, version integer NOT NULL, fact_family_id uuid NOT NULL, primary_category text NOT NULL, locale text NOT NULL, region text NOT NULL, explanation text NOT NULL, source_text text NOT NULL, source_url text, license text NOT NULL, valid_from timestamp with time zone, valid_to timestamp with time zone, verified_at timestamp with time zone NOT NULL, reviewer text NOT NULL, content_hash text
2. **目的**：題目版本：題目 ID、事實家族、分類、出處
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/bench/plan-lifecycle.ts:72,81; services/api/src/services/analytics.ts:89,140,819; services/api/src/services/releases.ts:550; services/api/src/services/solo.ts:117; services/api/src/services/variant-cache.ts:93
5. **寫入**：services/api/src/services/releases.ts:571,589
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：288 位元組（1440 列）
8. **容量**：表 432 kB、索引 176 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：被引用：content.answer_variants, content.prompt_versions | 觸發器：question_versions_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡；本 PR 起題目計畫從這裡取題目 ID 與分類

### `content.release_announcements` — KEEP（維持（目前每版約 2,880 列，量小；發布頻率高時再評估））

1. **欄位**：release_id text NOT NULL, announcement_id uuid NOT NULL, title text NOT NULL, body text NOT NULL, starts_at timestamp with time zone, ends_at timestamp with time zone, link_url text
2. **目的**：發布版本內的公告
3. **來源**：CMS 發布
4. **讀取**：services/api/src/routes/player.ts:529
5. **寫入**：services/api/src/services/releases.ts:646
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：部分：同一題在每個發布版本各一列
10. **可推導**：可由版本表＋發布單重建，但重建需要發布時的清單
11. **長期保存**：需要：舊發布版本仍可能被進行中或重連的局引用（保留理由：功能：進行中或重連的局可能引用舊發布版本；量小，發布頻率高時再評估按版本清理）
12. **依賴**：FK (release_id) → content.releases(release_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除生效中或近期版本會讓出題失敗
14. **保存期限**：保留生效中與最近幾個發布版本；更舊的可清理
15. **清理條件**：提案：發布版本被取代超過 90 天且沒有任何進行中局或對戰引用
16. **清理方式**：提案：按 release_id 整批刪除
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持（目前每版約 2,880 列，量小；發布頻率高時再評估）

### `content.release_official_offers` — KEEP（維持（目前每版約 2,880 列，量小；發布頻率高時再評估））

1. **欄位**：release_id text NOT NULL, offer_id text NOT NULL, platform text NOT NULL, product_id text NOT NULL, display_name text NOT NULL, starts_at timestamp with time zone, ends_at timestamp with time zone
2. **目的**：發布版本內的官方優惠
3. **來源**：CMS 發布
4. **讀取**：services/api/src/routes/player.ts:478
5. **寫入**：services/api/src/services/releases.ts:649
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：部分：同一題在每個發布版本各一列
10. **可推導**：可由版本表＋發布單重建，但重建需要發布時的清單
11. **長期保存**：需要：舊發布版本仍可能被進行中或重連的局引用（保留理由：功能：進行中或重連的局可能引用舊發布版本；量小，發布頻率高時再評估按版本清理）
12. **依賴**：FK (release_id) → content.releases(release_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除生效中或近期版本會讓出題失敗
14. **保存期限**：保留生效中與最近幾個發布版本；更舊的可清理
15. **清理條件**：提案：發布版本被取代超過 90 天且沒有任何進行中局或對戰引用
16. **清理方式**：提案：按 release_id 整批刪除
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持（目前每版約 2,880 列，量小；發布頻率高時再評估）

### `content.release_shop_items` — KEEP（維持）

1. **欄位**：release_id text NOT NULL, item_id text NOT NULL, item_type text NOT NULL, name text NOT NULL, description text NOT NULL, rarity text NOT NULL, currency text, price bigint, price_version integer NOT NULL, asset_id text NOT NULL, sort integer NOT NULL, available_from timestamp with time zone, available_to timestamp with time zone, is_default boolean NOT NULL, bundle_items text[] NOT NULL, asset_version_id uuid（0056）
2. **目的**：發布版本內的商城物品與價格；asset_version_id 指向該版本顯示的外觀素材版本
3. **來源**：CMS 發布
4. **讀取**：services/api/src/services/shop.ts:34,71,105,146,157; services/api/src/services/stats.ts:150
5. **寫入**：services/api/src/services/releases.ts:630
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：128 位元組（3 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：每版一份
10. **可推導**：否
11. **長期保存**：是：訂單與報價引用價格版本（保留理由：財務：訂單與報價引用當時的價格版本）
12. **依賴**：FK (release_id) → content.releases(release_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去當時價格依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `content.release_store_skus` — KEEP（維持）

1. **欄位**：release_id text NOT NULL, platform text NOT NULL, product_id text NOT NULL, gems bigint NOT NULL, visible boolean NOT NULL
2. **目的**：發布版本內的平台 SKU → 鑽石
3. **來源**：CMS 發布
4. **讀取**：services/api/src/routes/player.ts:476
5. **寫入**：services/api/src/services/releases.ts:635
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：64 位元組（2 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：每版一份
10. **可推導**：否
11. **長期保存**：是（保留理由：財務：商店交易引用當時的商品設定）
12. **依賴**：FK (release_id) → content.releases(release_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去購買依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `content.release_topic_variants` — KEEP（維持（目前每版約 2,880 列，量小；發布頻率高時再評估））

1. **欄位**：release_id text NOT NULL, topic_id uuid NOT NULL, variant_id uuid NOT NULL
2. **目的**：發布版本內主題與變體的對應（出題用）
3. **來源**：CMS 發布
4. **讀取**：services/api/src/services/plans.ts:106,463; services/api/src/services/topics.ts:135,146
5. **寫入**：services/api/src/services/releases.ts:627
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：65 位元組（2880 列）
8. **容量**：表 216 kB、索引 472 kB、TOAST 8 kB
9. **重複**：部分：同一題在每個發布版本各一列
10. **可推導**：可由版本表＋發布單重建，但重建需要發布時的清單
11. **長期保存**：需要：舊發布版本仍可能被進行中或重連的局引用（保留理由：功能：進行中或重連的局可能引用舊發布版本；量小，發布頻率高時再評估按版本清理）
12. **依賴**：FK (release_id, topic_id) → content.release_topics(release_id, topic_id) | FK (release_id, variant_id) → content.release_variants(release_id, variant_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除生效中或近期版本會讓出題失敗
14. **保存期限**：保留生效中與最近幾個發布版本；更舊的可清理
15. **清理條件**：提案：發布版本被取代超過 90 天且沒有任何進行中局或對戰引用
16. **清理方式**：提案：按 release_id 整批刪除
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持（目前每版約 2,880 列，量小；發布頻率高時再評估）

### `content.release_topics` — KEEP（維持（目前每版約 2,880 列，量小；發布頻率高時再評估））

1. **欄位**：release_id text NOT NULL, topic_id uuid NOT NULL, slug text NOT NULL, name text NOT NULL, description text NOT NULL, category text NOT NULL, sort integer NOT NULL, cover_media_id uuid, visible_from timestamp with time zone, visible_to timestamp with time zone, answer_modes text[] NOT NULL, tags text[] NOT NULL, cover_thumb_media_id uuid, featured_rank integer, show_play_count boolean NOT NULL, show_pass_rate boolean NOT NULL
2. **目的**：發布版本內的主題設定
3. **來源**：CMS 發布
4. **讀取**：services/api/bench/load.ts:95; services/api/src/routes/internal.ts:387; services/api/src/services/analytics.ts:632; services/api/src/services/matches.ts:90; services/api/src/services/solo.ts:544; services/api/src/services/topics.ts:123,157
5. **寫入**：services/api/src/services/releases.ts:622
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：181 位元組（8 列）
8. **容量**：表 8 kB、索引 32 kB、TOAST 8 kB
9. **重複**：部分：同一題在每個發布版本各一列
10. **可推導**：可由版本表＋發布單重建，但重建需要發布時的清單
11. **長期保存**：需要：舊發布版本仍可能被進行中或重連的局引用（保留理由：功能：進行中或重連的局可能引用舊發布版本；量小，發布頻率高時再評估按版本清理）
12. **依賴**：FK (cover_media_id) → content.media_versions(media_version_id) | FK (cover_thumb_media_id) → content.media_versions(media_version_id) | FK (release_id) → content.releases(release_id) | UNIQUE release_id, slug | 被引用：content.release_topic_variants | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除生效中或近期版本會讓出題失敗
14. **保存期限**：保留生效中與最近幾個發布版本；更舊的可清理
15. **清理條件**：提案：發布版本被取代超過 90 天且沒有任何進行中局或對戰引用
16. **清理方式**：提案：按 release_id 整批刪除
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持（目前每版約 2,880 列，量小；發布頻率高時再評估）

### `content.release_variants` — KEEP（維持（目前每版約 2,880 列，量小；發布頻率高時再評估））

1. **欄位**：release_id text NOT NULL, variant_id uuid NOT NULL, question_id uuid NOT NULL, fact_family_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, category text NOT NULL, prompt_type text NOT NULL, ranked_eligible boolean NOT NULL, locale text NOT NULL, region text NOT NULL, valid_from timestamp with time zone, valid_to timestamp with time zone, verified_at timestamp with time zone, volatile boolean NOT NULL
2. **目的**：發布版本內可出題的變體與屬性（出題篩選用）
3. **來源**：CMS 發布
4. **讀取**：services/api/bench/load.ts:314; services/api/bench/solo-ops.ts:52; services/api/src/services/plans.ts:105,464; services/api/src/services/topics.ts:136,147
5. **寫入**：services/api/src/services/releases.ts:611
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：145 位元組（2880 列）
8. **容量**：表 448 kB、索引 240 kB、TOAST 8 kB
9. **重複**：部分：同一題在每個發布版本各一列
10. **可推導**：可由版本表＋發布單重建，但重建需要發布時的清單
11. **長期保存**：需要：舊發布版本仍可能被進行中或重連的局引用（保留理由：功能：進行中或重連的局可能引用舊發布版本；量小，發布頻率高時再評估按版本清理）
12. **依賴**：FK (release_id) → content.releases(release_id) | FK (variant_id) → content.answer_variants(variant_id) | 被引用：content.release_topic_variants | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除生效中或近期版本會讓出題失敗
14. **保存期限**：保留生效中與最近幾個發布版本；更舊的可清理
15. **清理條件**：提案：發布版本被取代超過 90 天且沒有任何進行中局或對戰引用
16. **清理方式**：提案：按 release_id 整批刪除
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持（目前每版約 2,880 列，量小；發布頻率高時再評估）

### `content.releases` — KEEP（維持）

1. **欄位**：release_id text NOT NULL, seq bigint NOT NULL, manifest_hash text NOT NULL, schema_version integer NOT NULL, status text NOT NULL, config jsonb NOT NULL, config_hash text NOT NULL, summary jsonb NOT NULL, created_at timestamp with time zone NOT NULL, verified_at timestamp with time zone
2. **目的**：發布單：清單雜湊、設定與設定雜湊
3. **來源**：releases.ts
4. **讀取**：services/api/scripts/seed-dev.ts:47; services/api/src/routes/internal.ts:164; services/api/src/services/analytics.ts:633; services/api/src/services/config-provider.ts:41,48; services/api/src/services/content.ts:20; services/api/src/services/credits.ts:106; services/api/src/services/matches.ts:285; services/api/src/services/releases.ts:663,703,714; services/api/src/services/topics.ts:158
5. **寫入**：services/api/src/services/releases.ts:535
6. **寫入頻率**：每次發布
7. **每列平均**：64760 位元組（1 列）
8. **容量**：表 8 kB、索引 48 kB、TOAST 112 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：每局記錄 release_id 與 config_hash（保留理由：功能與稽核：每局記錄 release_id 與 config_hash）
12. **依賴**：UNIQUE manifest_hash | UNIQUE seq | 被引用：content.active_release, content.release_announcements, content.release_official_offers, content.release_shop_items, content.release_store_skus, content.release_topics, content.release_variants, game.solo_runs | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊局無法對應規則
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名、獎勵規則依據
20. **決策與證據**：KEEP，維持

### `content.revoked_questions` — KEEP（維持）

1. **欄位**：question_id uuid NOT NULL, reason text NOT NULL, revoked_by text NOT NULL, revoked_at timestamp with time zone NOT NULL
2. **目的**：撤下的題目（出題時排除）
3. **來源**：目前只由 SQL 編輯器手動寫入（無程式寫入端）
4. **讀取**：services/api/src/services/plans.ts:154,469; services/api/src/services/topics.ts:141,152
5. **寫入**：（程式內沒有）
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：安全：撤回的題目不可再出現）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除等於恢復出題
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：revoked_by 為員工 ID
19. **財務／安全／排名／稽核**：內容安全
20. **決策與證據**：KEEP，維持；plans.ts、topics.ts 讀取；動態寫入需透過操作文件

### `content.store_sku_history` — KEEP（維持）

1. **欄位**：platform text NOT NULL, product_id text NOT NULL, gems bigint NOT NULL, first_release text NOT NULL
2. **目的**：每個 SKU 第一次出現的鑽石數（防止已上架 SKU 被改）
3. **來源**：releases.ts
4. **讀取**：services/api/src/services/iap.ts:113; services/api/src/services/releases.ts:639
5. **寫入**：services/api/src/services/releases.ts:643
6. **寫入頻率**：新 SKU 時
7. **每列平均**：64 位元組（2 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務：商品價格變更紀錄）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去防改價保護
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `content.variant_options` — KEEP（維持）

1. **欄位**：variant_id uuid NOT NULL, option_id text NOT NULL, text text NOT NULL, is_correct boolean NOT NULL
2. **目的**：選擇題選項與正確標記
3. **來源**：CMS 發布（services/api/src/services/releases.ts）
4. **讀取**：services/api/src/services/analytics.ts:818; services/api/src/services/plans.ts:224; services/api/src/services/variant-cache.ts:88
5. **寫入**：services/api/src/services/releases.ts:602
6. **寫入頻率**：每次發布寫一次（每個發布版本一份）
7. **每列平均**：48 位元組（5760 列）
8. **容量**：表 312 kB、索引 384 kB、TOAST 8 kB
9. **重複**：否（版本化，主鍵為版本 ID）
10. **可推導**：否
11. **長期保存**：是：舊局、對戰、分析與重播都以版本 ID 引用（保留理由：功能：舊局、對戰、重播與分析以不可變的版本 ID 判題與重算；刪除會讓已結算的成績無法驗證）
12. **依賴**：FK (variant_id) → content.answer_variants(variant_id) | 觸發器：variant_options_immutable | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓舊題目無法判定或重算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名與判題依據（間接）
20. **決策與證據**：KEEP，維持；0009 觸發器禁止 UPDATE／DELETE；舊題目的判定只能依這裡

### `economy.chest_awards` — KEEP（維持）

1. **欄位**：run_id uuid NOT NULL, checkpoint_index integer NOT NULL, user_id uuid NOT NULL, raw integer NOT NULL, awarded integer NOT NULL, breakdown jsonb NOT NULL, day_key text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：關卡寶箱發放（每局每檢查點一次，冪等）
3. **來源**：rewards.ts
4. **讀取**：services/api/src/services/rewards.ts:65
5. **寫入**：services/api/src/services/rewards.ts:86
6. **寫入頻率**：每個檢查點 1 列
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 24 kB、索引 16 kB、TOAST 8 kB
9. **重複**：金額也在 ledger
10. **可推導**：否（breakdown 為當時隨機結果）
11. **長期保存**：是：獎勵爭議與防重複（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會允許重複發放
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.clawback_items` — KEEP（維持）

1. **欄位**：clawback_request_id uuid NOT NULL, user_id uuid NOT NULL, coins_granted integer NOT NULL, coins_recovered integer NOT NULL, credits_granted integer NOT NULL, credits_withdrawn integer NOT NULL, credits_recovered integer NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：追回明細
3. **來源**：clawback.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/clawback.ts:208
6. **寫入頻率**：每次追回
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 0 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：FK (clawback_request_id) → ops.admin_action_requests(request_id) | 觸發器：clawback_items_append_only | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT; quizman_api=INSERT,SELECT
13. **清理影響**：刪除會失去追回依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；觸發器禁止修改與刪除

### `economy.credit_exchange_quotes` — TTL（本 PR（DBL-05））

1. **欄位**：quote_id uuid NOT NULL, user_id uuid NOT NULL, offer_id text NOT NULL, currency text NOT NULL, price bigint NOT NULL, credits integer NOT NULL, config_hash text NOT NULL, expires_at timestamp with time zone NOT NULL, used_at timestamp with time zone, created_at timestamp with time zone NOT NULL
2. **目的**：遊玩額度兌換報價
3. **來源**：credits.ts
4. **讀取**：services/api/src/services/credits.ts:406
5. **寫入**：services/api/src/services/credits.ts:377,440
6. **寫入頻率**：每次報價
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：與 credit_exchanges 部分重複
10. **可推導**：否
11. **長期保存**：已使用的需要（被 credit_exchanges 引用）；過期未用的不需要
12. **依賴**：被引用：economy.credit_exchanges | RLS 強制（api_all:\*, purge_expired_unused:d） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除被引用的報價會違反外鍵
14. **保存期限**：過期且未使用超過 7 天後刪除
15. **清理條件**：used_at IS NULL AND expires_at < now()-7d（RLS 限定）
16. **清理方式**：排程分批刪除；已使用的報價跟著交易紀錄永久保留
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：TTL，本 PR（DBL-05）；lifecycle-prune.db.test.ts；RESTRICTIVE 刪除政策

### `economy.credit_exchanges` — KEEP（維持）

1. **欄位**：exchange_id uuid NOT NULL, quote_id uuid NOT NULL, user_id uuid NOT NULL, offer_id text NOT NULL, currency text NOT NULL, price bigint NOT NULL, credits integer NOT NULL, day_key text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：遊玩額度兌換紀錄
3. **來源**：credits.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/credits.ts:441
6. **寫入頻率**：每次兌換
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：金額也在 ledger
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：FK (quote_id) → economy.credit_exchange_quotes(quote_id) | UNIQUE quote_id | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去兌換依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；沒有程式讀取：屬財務紀錄

### `economy.daily_counters` — TTL（本 PR（DBL-05））

1. **欄位**：user_id uuid NOT NULL, day_key text NOT NULL, counter text NOT NULL, value bigint NOT NULL
2. **目的**：每人每日額度計數
3. **來源**：counters.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:62; services/api/src/jobs/lifecycle.ts:334; services/api/src/services/counters.ts:11; services/api/src/services/credits.ts:382; services/api/src/services/profiles.ts:163
5. **寫入**：services/api/bench/crash-unlogged.ts:99; services/api/src/jobs/lifecycle.ts:333; services/api/src/services/counters.ts:9,23
6. **寫入頻率**：每次計數動作
7. **每列平均**：89 位元組（3924 列）
8. **容量**：表 488 kB、索引 448 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：只有當天與近幾天
12. **依賴**：RLS 強制（api_all:\*, purge_past_days:d） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除當天的列會讓額度重置
14. **保存期限**：日期列 8 天後刪除；'once' 一次性發放標記永久
15. **清理條件**：day_key 為日期且早於 8 天（RLS 限定）
16. **清理方式**：排程分批刪除
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：經濟防濫用
20. **決策與證據**：TTL，本 PR（DBL-05）；lifecycle-prune.db.test.ts

### `economy.early_refunds` — KEEP（維持）

1. **欄位**：platform text NOT NULL, store_transaction_id text NOT NULL, environment text NOT NULL, user_id uuid NOT NULL, product_id text NOT NULL, event_id text NOT NULL, received_at timestamp with time zone NOT NULL, matched_at timestamp with time zone
2. **目的**：比購買先到的退款通知
3. **來源**：iap.ts
4. **讀取**：services/api/src/services/iap.ts:125
5. **寫入**：services/api/src/services/iap.ts:133,165
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓之後到的購買無法沖銷
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.entry_quotes` — TTL（本 PR（DBL-05））

1. **欄位**：quote_id uuid NOT NULL, user_id uuid NOT NULL, mode text NOT NULL, answer_mode text NOT NULL, topic_id uuid, difficulty text, release_id text NOT NULL, config_hash text NOT NULL, cost integer NOT NULL, expires_at timestamp with time zone NOT NULL, used_at timestamp with time zone, created_at timestamp with time zone NOT NULL
2. **目的**：開局費用報價
3. **來源**：solo.ts
4. **讀取**：services/api/src/services/solo.ts:617
5. **寫入**：services/api/src/services/solo.ts:571,671
6. **寫入頻率**：每次開局前
7. **每列平均**：194 位元組（2189 列）
8. **容量**：表 640 kB、索引 160 kB、TOAST 8 kB
9. **重複**：與 entry_spends 部分重複
10. **可推導**：否
11. **長期保存**：已使用的被 entry_spends 引用；過期未用的不需要
12. **依賴**：被引用：economy.entry_spends | RLS 強制（api_all:\*, purge_expired_unused:d） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除被引用者會違反外鍵
14. **保存期限**：過期且未使用超過 7 天後刪除
15. **清理條件**：used_at IS NULL AND expires_at < now()-7d（RLS 限定）
16. **清理方式**：排程分批刪除；已使用的報價跟著交易紀錄永久保留
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：TTL，本 PR（DBL-05）；lifecycle-prune.db.test.ts；RESTRICTIVE 刪除政策

### `economy.entry_spends` — KEEP（維持）

1. **欄位**：run_id uuid NOT NULL, quote_id uuid NOT NULL, user_id uuid NOT NULL, free_spent integer NOT NULL, reserve_spent integer NOT NULL, source_allocations jsonb NOT NULL, refunded_at timestamp with time zone, refund_reason text, created_at timestamp with time zone NOT NULL
2. **目的**：開局扣額度與退款
3. **來源**：credits.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:91,210; services/api/src/services/analytics.ts:104,257; services/api/src/services/credits.ts:240
5. **寫入**：services/api/src/services/credits.ts:218,260
6. **寫入頻率**：每局 1 列
7. **每列平均**：176 位元組（2189 列）
8. **容量**：表 448 kB、索引 184 kB、TOAST 8 kB
9. **重複**：金額也在 play_credit_ledger
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：FK (quote_id) → economy.entry_quotes(quote_id) | UNIQUE quote_id | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去退款依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.equipment` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, slot text NOT NULL, item_id text NOT NULL
2. **目的**：玩家目前裝備的外觀
3. **來源**：shop.ts（POST /me/equipment）
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/shop.ts:141,159
6. **寫入頻率**：玩家換裝時
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（玩家權益）（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（每人每欄位 1 列，有界））
12. **依賴**：FK (user_id, item_id) → economy.inventory(user_id, item_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓玩家失去設定
14. **保存期限**：每人每欄位 1 列（有界）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：玩家權益
20. **決策與證據**：KEEP，維持；API 內找不到讀取端；需確認 App 顯示來源，不刪

### `economy.iap_purchase_intents` — KEEP（維持，0057）

1. **欄位**：intent_id uuid NOT NULL, user_id uuid NOT NULL, platform text NOT NULL, product_id text NOT NULL, environment text NOT NULL, created_at timestamp with time zone NOT NULL, expires_at timestamp with time zone NOT NULL
2. **目的**：原生購買意圖：intent_id 就是 StoreKit appAccountToken，用來證明是哪個帳號開始的購買
3. **來源**：POST /v1/iap/intents（目前在所有部署中關閉）
4. **讀取**：services/api/src/services/iap-apple.ts
5. **寫入**：services/api/src/services/iap-apple.ts
6. **寫入頻率**：每次開始原生購買（目前 0）
7. **每列平均**：約 200 位元組
8. **容量**：極少
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：帳號歸屬是購買爭議的依據
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT | 觸發器禁止 UPDATE/DELETE | 被引用：economy.iap_transactions
13. **清理影響**：刪除會讓已付款交易無法證明帳號歸屬
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：user_id 為玩家 ID
19. **財務／安全／排名／稽核**：財務／稽核依據
20. **決策與證據**：KEEP，維持；migration 0057（ADR 0031）

### `economy.iap_sandbox_testers` — KEEP（維持，0058）

1. **欄位**：user_id uuid NOT NULL, note text, added_at timestamp with time zone NOT NULL, added_request_id uuid NOT NULL, revoked_at timestamp with time zone, revoked_request_id uuid, updated_at timestamp with time zone NOT NULL
2. **目的**：Owner 指定的 Sandbox 測試帳號：正式環境只有這些帳號的 Sandbox 購買會入帳，其他帳號的 Sandbox 購買保留待查
3. **來源**：Owner 後台動作 iap_tester_add／iap_tester_remove
4. **讀取**：services/api/src/services/iap-apple.ts, iap-overview.ts
5. **寫入**：services/api/src/services/iap-testers.ts
6. **寫入頻率**：Owner 偶爾新增或移除（目前 0）
7. **每列平均**：約 150 位元組
8. **容量**：極少
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：Sandbox 入帳的依據
12. **依賴**：FK (user_id) → game.profiles | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE | 觸發器：禁止 DELETE、user_id 不可改（移除時寫 revoked_at）
13. **清理影響**：刪除會失去誰曾被允許 Sandbox 入帳的紀錄
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：user_id 為玩家 ID；note 由 Owner 填寫，不放個資
19. **財務／安全／排名／稽核**：財務／稽核依據
20. **決策與證據**：KEEP，維持；migration 0058（ADR 0032）

### `economy.iap_store_notifications` — KEEP（維持，0058）

1. **欄位**：notification_uuid uuid NOT NULL, platform text NOT NULL, environment text NOT NULL, notification_type text NOT NULL, subtype text, store_transaction_id text, signed_at timestamp with time zone, received_at timestamp with time zone NOT NULL, source text NOT NULL, outcome text NOT NULL, detail text, evidence_sha256 text NOT NULL
2. **目的**：App Store Server Notifications 收件匣：每則通知只處理一次（只存簽章資料的 SHA-256，不存原文）
3. **來源**：POST /webhooks/apple 與每日通知歷史補抓
4. **讀取**：services/api/src/services/iap-notifications.ts, iap-overview.ts
5. **寫入**：services/api/src/services/iap-notifications.ts
6. **寫入頻率**：每次 Apple 通知（目前 0）
7. **每列平均**：約 250 位元組
8. **容量**：極少
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：不可變的稽核證據
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT | 觸發器禁止 UPDATE/DELETE
13. **清理影響**：刪除會讓同一則通知可能被處理兩次，也失去退款依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／稽核依據
20. **決策與證據**：KEEP，維持；migration 0058（ADR 0032）

### `economy.iap_transaction_events` — KEEP（維持，0057）

1. **欄位**：id bigint NOT NULL, platform text NOT NULL, store_transaction_id text NOT NULL, environment text NOT NULL, source text NOT NULL, status text NOT NULL, detail text, evidence_sha256 text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：原生購買每次提交的只增證據紀錄（只存簽章資料的 SHA-256，不存收據）
3. **來源**：POST /v1/iap/transactions、App Store Server Notifications、對帳排程（來源值 client、notification、reconcile，0058）
4. **讀取**：稽核與客服（後台唯讀總覽，IAP-07）
5. **寫入**：services/api/src/services/iap-apple.ts
6. **寫入頻率**：每次提交原生交易（目前 0）
7. **每列平均**：約 200 位元組
8. **容量**：極少
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：不可變的稽核證據
12. **依賴**：FK (platform, store_transaction_id, environment) → economy.iap_transactions | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT | 觸發器禁止 UPDATE/DELETE
13. **清理影響**：刪除會失去購買爭議的證據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／稽核依據
20. **決策與證據**：KEEP，維持；migration 0057（ADR 0031）

### `economy.iap_transactions` — KEEP（維持，0057）

1. **欄位**：platform text NOT NULL, store_transaction_id text NOT NULL, environment text NOT NULL, provider text NOT NULL, original_transaction_id text, product_id text NOT NULL, user_id uuid, intent_id uuid, status text NOT NULL, detail text, evidence_sha256 text NOT NULL, purchased_at timestamp with time zone, revoked_at timestamp with time zone, created_at timestamp with time zone NOT NULL, updated_at timestamp with time zone NOT NULL, reconcile_attempts integer NOT NULL, next_reconcile_at timestamp with time zone
2. **目的**：原生購買每筆平台交易目前的判定（VERIFIED、GRANTED、REFUNDED、REJECTED）；入帳紀錄仍是 economy.store_transactions；0058 加上對帳次數與下次對帳時間
3. **來源**：POST /v1/iap/transactions、Apple 通知與對帳排程（目前在所有部署中關閉）
4. **讀取**：services/api/src/services/iap-apple.ts
5. **寫入**：services/api/src/services/iap-apple.ts
6. **寫入頻率**：每次原生購買或退款（目前 0）
7. **每列平均**：約 200 位元組
8. **容量**：極少
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是
12. **依賴**：FK (intent_id) → economy.iap_purchase_intents | 被引用：economy.iap_transaction_events | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE | 觸發器：身分欄位不可改、狀態只能往前、禁止 DELETE
13. **清理影響**：刪除會失去購買與退款依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；migration 0057（ADR 0031）、0058（ADR 0032）

### `economy.inventory` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, item_id text NOT NULL, source text NOT NULL, order_id uuid, acquired_at timestamp with time zone NOT NULL
2. **目的**：玩家擁有的物品
3. **來源**：shop.ts
4. **讀取**：services/api/src/services/shop.ts:37,77,115,147; services/api/src/services/stats.ts:151
5. **寫入**：services/api/src/services/shop.ts:128,150
6. **寫入頻率**：每次取得
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：被引用：economy.equipment | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓玩家失去購買的物品
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：玩家權益／財務
20. **決策與證據**：KEEP，維持

### `economy.ledger` — KEEP（維持）

1. **欄位**：id bigint NOT NULL, user_id uuid NOT NULL, currency text NOT NULL, delta bigint NOT NULL, balance_after bigint NOT NULL, debt_after bigint NOT NULL, source_type text NOT NULL, source_id text NOT NULL, component_id text NOT NULL, transaction_group uuid NOT NULL, day_key text, created_at timestamp with time zone NOT NULL
2. **目的**：金幣與鑽石帳本
3. **來源**：wallet.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:60; services/api/src/services/rewards.ts:165; services/api/src/services/wallet.ts:33,155,167
5. **寫入**：services/api/src/services/wallet.ts:65,98,126,175
6. **寫入頻率**：每次錢包變動
7. **每列平均**：221 位元組（233 列）
8. **容量**：表 256 kB、索引 112 kB、TOAST 8 kB
9. **重複**：否（wallets 為快取餘額）
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：UNIQUE source_type, source_id, user_id, currency, component_id | 觸發器：ledger_append_only | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT; quizman_api=INSERT,SELECT
13. **清理影響**：刪除會失去金額依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；AGENTS.md 只能附加

### `economy.pending_entitlements` — KEEP（維持）

1. **欄位**：entitlement_id uuid NOT NULL, user_id uuid NOT NULL, kind text NOT NULL, amount integer NOT NULL, source_type text NOT NULL, source_id text NOT NULL, created_at timestamp with time zone NOT NULL, claimed_at timestamp with time zone, voided_at timestamp with time zone
2. **目的**：待領取的權益
3. **來源**：credits.ts
4. **讀取**：services/api/src/services/credits.ts:278,311,342,469
5. **寫入**：services/api/src/services/credits.ts:303,329,475
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（領取或作廢前）（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（領取或作廢前））
12. **依賴**：UNIQUE source_type, source_id | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓玩家失去權益
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：玩家權益
20. **決策與證據**：KEEP，維持

### `economy.play_credit_ledger` — KEEP（維持）

1. **欄位**：id bigint NOT NULL, user_id uuid NOT NULL, source_type text NOT NULL, source_id text NOT NULL, component_id text NOT NULL, free_delta integer NOT NULL, reserve_delta integer NOT NULL, free_after integer NOT NULL, reserve_after integer NOT NULL, config_version text NOT NULL, transaction_group uuid NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：遊玩額度帳本
3. **來源**：credits.ts
4. **讀取**：services/api/src/services/credits.ts:277,461,464,495
5. **寫入**：services/api/src/services/credits.ts:66
6. **寫入頻率**：每局與每次補充
7. **每列平均**：148 位元組（3716 列）
8. **容量**：表 704 kB、索引 568 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：UNIQUE source_type, source_id, user_id, component_id | 觸發器：pcl_append_only | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT; quizman_api=INSERT,SELECT
13. **清理影響**：刪除會失去額度依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.play_credit_lots` — KEEP（維持）

1. **欄位**：lot_id uuid NOT NULL, user_id uuid NOT NULL, source text NOT NULL, origin_transaction_id text NOT NULL, original integer NOT NULL, remaining integer NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：遊玩額度批次（先進先出）
3. **來源**：credits.ts
4. **讀取**：services/api/src/services/credits.ts:163,482
5. **寫入**：services/api/src/services/credits.ts:169,178,247,489
6. **寫入頻率**：每次取得額度
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 24 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：UNIQUE source, origin_transaction_id | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓餘額錯誤
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.play_credit_state` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, free_balance integer NOT NULL, reserve_balance integer NOT NULL, regen_anchor_at timestamp with time zone NOT NULL, regen_policy_version text NOT NULL, regen_policy jsonb NOT NULL, revision bigint NOT NULL, initial_granted_at timestamp with time zone NOT NULL
2. **目的**：每人遊玩額度餘額與補充時間
3. **來源**：credits.ts
4. **讀取**：services/api/src/services/credits.ts:131,336
5. **寫入**：services/api/src/services/credits.ts:73,82
6. **寫入頻率**：每次扣或補
7. **每列平均**：256 位元組（1500 列）
8. **容量**：表 464 kB、索引 72 kB、TOAST 8 kB
9. **重複**：餘額可由 ledger 推導
10. **可推導**：部分（餘額）
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（每人 1 列，有界））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓餘額重置
14. **保存期限**：每人 1 列（有界）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.price_quotes` — TTL（本 PR（DBL-05））

1. **欄位**：quote_id uuid NOT NULL, user_id uuid NOT NULL, item_id text NOT NULL, release_id text NOT NULL, currency text NOT NULL, price bigint NOT NULL, price_version integer NOT NULL, expires_at timestamp with time zone NOT NULL, used_at timestamp with time zone, created_at timestamp with time zone NOT NULL
2. **目的**：商城報價
3. **來源**：shop.ts
4. **讀取**：services/api/src/services/shop.ts:99
5. **寫入**：services/api/src/services/shop.ts:81,130
6. **寫入頻率**：每次報價
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：與 shop_orders 部分重複
10. **可推導**：否
11. **長期保存**：已使用的被引用；過期未用的不需要
12. **依賴**：被引用：economy.shop_orders | RLS 強制（api_all:\*, purge_expired_unused:d） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除被引用者會違反外鍵
14. **保存期限**：過期且未使用超過 7 天後刪除
15. **清理條件**：used_at IS NULL AND expires_at < now()-7d（RLS 限定）
16. **清理方式**：排程分批刪除；已使用的報價跟著交易紀錄永久保留
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：TTL，本 PR（DBL-05）；lifecycle-prune.db.test.ts；RESTRICTIVE 刪除政策

### `economy.refund_adjustments` — KEEP（維持）

1. **欄位**：adjustment_id uuid NOT NULL, platform text NOT NULL, store_transaction_id text NOT NULL, environment text NOT NULL, user_id uuid NOT NULL, gems_reversed bigint NOT NULL, debt_added bigint NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：退款沖銷與欠款
3. **來源**：iap.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/iap.ts:135,179
6. **寫入頻率**：每次退款
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：金額也在 ledger
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：UNIQUE platform, store_transaction_id, environment | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去退款依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；沒有程式讀取：屬財務紀錄

### `economy.shop_orders` — KEEP（維持）

1. **欄位**：order_id uuid NOT NULL, quote_id uuid NOT NULL, user_id uuid NOT NULL, item_id text NOT NULL, currency text NOT NULL, price bigint NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：商城訂單
3. **來源**：shop.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/shop.ts:126
6. **寫入頻率**：每次購買
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：金額也在 ledger
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：FK (quote_id) → economy.price_quotes(quote_id) | UNIQUE quote_id | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去購買依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；沒有程式讀取：屬財務紀錄

### `economy.store_event_inbox` — KEEP（維持）

1. **欄位**：provider text NOT NULL, event_id text NOT NULL, environment text NOT NULL, event_type text NOT NULL, app_user_id text, payload_redacted jsonb NOT NULL, received_at timestamp with time zone NOT NULL, processed_at timestamp with time zone, status text NOT NULL, error text, attempts integer NOT NULL
2. **目的**：平台購買／退款通知收件匣（去重）
3. **來源**：iap.ts
4. **讀取**：services/api/src/services/iap.ts:70
5. **寫入**：services/api/src/services/iap.ts:64,77,82
6. **寫入頻率**：每則平台通知
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：內容已遮蔽（payload_redacted）
10. **可推導**：否
11. **長期保存**：是（平台通知重送與爭議）（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓重送的通知再處理一次
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：app_user_id 為玩家 ID；內容已遮蔽
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.store_transactions` — KEEP（維持）

1. **欄位**：platform text NOT NULL, store_transaction_id text NOT NULL, environment text NOT NULL, user_id uuid NOT NULL, product_id text NOT NULL, gems bigint NOT NULL, status text NOT NULL, event_id text NOT NULL, purchased_at timestamp with time zone, created_at timestamp with time zone NOT NULL
2. **目的**：平台購買交易
3. **來源**：iap.ts
4. **讀取**：services/api/src/services/iap.ts:161; services/api/src/services/projection.ts:74
5. **寫入**：services/api/src/services/iap.ts:129,140,178
6. **寫入頻率**：每次購買
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去購買與退款依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `economy.wallets` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, currency text NOT NULL, balance bigint NOT NULL, debt bigint NOT NULL, revision bigint NOT NULL, updated_at timestamp with time zone NOT NULL
2. **目的**：錢包餘額
3. **來源**：wallet.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:57,164; services/api/src/services/admin.ts:231; services/api/src/services/wallet.ts:41,137
5. **寫入**：services/api/src/services/wallet.ts:28,62,95,122,172
6. **寫入頻率**：每次錢包變動
7. **每列平均**：80 位元組（3000 列）
8. **容量**：表 360 kB、索引 168 kB、TOAST 8 kB
9. **重複**：可由 ledger 推導（快取）
10. **可推導**：是
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（每人每幣別 1 列，有界））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓餘額錯誤
14. **保存期限**：每人每幣別 1 列（有界）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `game.activity_lock_events` — TTL（本 PR（DBL-07））

1. **欄位**：event_id bigint NOT NULL, lock_id uuid NOT NULL, user_id uuid NOT NULL, from_state text, to_state text NOT NULL, revision integer NOT NULL, ref_id text NOT NULL, reason text NOT NULL, actor text NOT NULL, source_event_id uuid, at timestamp with time zone NOT NULL
2. **目的**：活動鎖狀態變化（除錯與爭議）
3. **來源**：activity-lock.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:359; services/api/src/services/activity-lock.ts:273
5. **寫入**：services/api/src/jobs/lifecycle.ts:358; services/api/src/services/activity-lock.ts:91
6. **寫入頻率**：每次開局、配對、結束
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 40 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：否：鎖本身在 activity_reservations
12. **依賴**：UNIQUE lock_id, revision | UNIQUE source_event_id | 觸發器：activity_lock_events_append_only | RLS 強制（api_all:\*, purge_after_90_days:d） | 權限：ka_api=DELETE,INSERT,SELECT; quizman_api=DELETE,INSERT,SELECT
13. **清理影響**：清理只影響除錯
14. **保存期限**：一般事件 90 天；管理員、封鎖與有保留標記的玩家不刪
15. **清理條件**：at < now()-90d AND actor <> 'admin' AND 沒有 USER 保留標記（觸發器與 RLS 雙重限定）
16. **清理方式**：排程分批刪除；UPDATE 仍全部禁止，其他 append-only 表不變
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：安全（除錯）
20. **決策與證據**：TTL，本 PR（DBL-07）；lifecycle-prune.db.test.ts

### `game.activity_reservations` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, kind text NOT NULL, ref_id text NOT NULL, answer_mode text, expires_at timestamp with time zone NOT NULL, created_at timestamp with time zone NOT NULL, lock_id uuid NOT NULL, state text NOT NULL, revision integer NOT NULL, session_id text, match_id uuid, release_id text, season_id uuid, updated_at timestamp with time zone NOT NULL
2. **目的**：每人目前的活動鎖
3. **來源**：activity-lock.ts
4. **讀取**：services/api/src/services/activity-lock.ts:97,103,309,347; services/api/src/services/matches.ts:431
5. **寫入**：services/api/src/services/activity-lock.ts:173,189,283,297,329,351
6. **寫入頻率**：每次開局、配對、結束
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 32 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：只要目前狀態（保留理由：功能：一人一活動的鎖（每人 1 列，有界））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓玩家同時開兩局
14. **保存期限**：每人 1 列（有界）
15. **清理條件**：無
16. **清理方式**：既有程式（狀態更新）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：安全
20. **決策與證據**：KEEP，維持

### `game.blocks` — KEEP（已實作）

1. **欄位**：user_id uuid NOT NULL, blocked_user_id uuid NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：玩家封鎖名單
3. **來源**：player.ts
4. **讀取**：services/api/src/services/matches.ts:242
5. **寫入**：services/api/src/jobs/tasks.ts:255; services/api/src/routes/player.ts:651,657
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 0 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：安全：玩家封鎖設定）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓封鎖失效
14. **保存期限**：永久
15. **清理條件**：帳號刪除時刪除（已實作）
16. **清理方式**：既有程式
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時刪除
19. **財務／安全／排名／稽核**：安全
20. **決策與證據**：KEEP，已實作

### `game.leaderboard_rank_samples` — CACHE（已實作）

1. **欄位**：board_key text NOT NULL, position integer NOT NULL, s1 bigint NOT NULL, t timestamp with time zone NOT NULL, user_id uuid NOT NULL
2. **目的**：深層名次快照取樣
3. **來源**：leaderboards.ts
4. **讀取**：services/api/bench/rank-snapshots.ts:90; services/api/src/services/leaderboards.ts:266,271
5. **寫入**：services/api/src/services/leaderboards.ts:325,332
6. **寫入頻率**：每次重建整批替換
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：可由 personal_bests／ratings 重算
10. **可推導**：是
11. **長期保存**：否
12. **依賴**：FK (board_key) → game.leaderboard_rank_snapshots(board_key) ON DELETE CASCADE | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT; quizman_api=DELETE,INSERT,SELECT
13. **清理影響**：遺失只會讓深層名次暫時退回估算
14. **保存期限**：每次重建替換
15. **清理條件**：重建時
16. **清理方式**：整批替換（已實作）
17. **備份／封存**：不需要
18. **隱私／刪帳號**：以 user_id 關聯
19. **財務／安全／排名／稽核**：排名（可重建）
20. **決策與證據**：CACHE，已實作

### `game.leaderboard_rank_snapshots` — CACHE（已實作）

1. **欄位**：board_key text NOT NULL, as_of timestamp with time zone, eligible_count integer, sample_every integer, requested_at timestamp with time zone NOT NULL, build_ms integer
2. **目的**：深層名次快照標頭
3. **來源**：leaderboards.ts
4. **讀取**：services/api/src/services/leaderboards.ts:261,314
5. **寫入**：services/api/src/services/leaderboards.ts:277,337
6. **寫入頻率**：每次重建
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：可重建
10. **可推導**：是
11. **長期保存**：否
12. **依賴**：被引用：game.leaderboard_rank_samples | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：遺失會觸發重建
14. **保存期限**：每個排行榜 1 列
15. **清理條件**：無
16. **清理方式**：UPSERT
17. **備份／封存**：不需要
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名（可重建）
20. **決策與證據**：CACHE，已實作

### `game.level_claims` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, level integer NOT NULL, coins bigint NOT NULL, claimed_at timestamp with time zone NOT NULL
2. **目的**：等級里程碑獎勵領取（冪等鍵）
3. **來源**：rewards.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/rewards.ts:40
6. **寫入頻率**：每次升級里程碑
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 0 kB
9. **重複**：金額也在 ledger
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（等級獎勵只領一次））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會允許重複領取
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持；沒有 SELECT：以 INSERT … ON CONFLICT 當冪等鍵

### `game.mail_campaigns` — KEEP（維持）

1. **欄位**：campaign_id uuid NOT NULL, kind text NOT NULL, title text NOT NULL, body text NOT NULL, coins integer NOT NULL, credits integer NOT NULL, audience text NOT NULL, audience_cutoff timestamp with time zone, starts_at timestamp with time zone, expires_at timestamp with time zone, status text NOT NULL, revision integer NOT NULL, created_by text NOT NULL, publish_request text, published_at timestamp with time zone, cancelled_at timestamp with time zone, created_at timestamp with time zone NOT NULL, updated_at timestamp with time zone NOT NULL
2. **目的**：官方信件（含獎勵）
3. **來源**：mail.ts、clawback.ts
4. **讀取**：services/api/src/services/admin.ts:246,284; services/api/src/services/clawback.ts:60,107; services/api/src/services/mail.ts:49,73,91,122,148,165,185,210,268,352,355
5. **寫入**：services/api/src/services/clawback.ts:236; services/api/src/services/mail.ts:54,61,131,172
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（信件附件發放））
12. **依賴**：被引用：game.mail_recipients, game.mail_state | 觸發器：mail_campaigns_freeze, mail_campaigns_touch | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去發放依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `game.mail_recipients` — KEEP（維持）

1. **欄位**：campaign_id uuid NOT NULL, user_id uuid NOT NULL
2. **目的**：指定收件人
3. **來源**：mail.ts
4. **讀取**：services/api/src/services/mail.ts:95,156,225
5. **寫入**：services/api/src/services/clawback.ts:238; services/api/src/services/mail.ts:58,70
6. **寫入頻率**：每封指定信件 × 收件人
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 0 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（發放依據）（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（信件附件發放對象））
12. **依賴**：FK (campaign_id) → game.mail_campaigns(campaign_id) ON DELETE CASCADE | FK (user_id) → game.profiles(user_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT; quizman_api=DELETE,INSERT,SELECT
13. **清理影響**：刪除會讓指定信件失效
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `game.mail_state` — KEEP（維持）

1. **欄位**：campaign_id uuid NOT NULL, user_id uuid NOT NULL, read_at timestamp with time zone, claimed_at timestamp with time zone, archived_at timestamp with time zone, claim_result jsonb
2. **目的**：玩家讀信與領取紀錄
3. **來源**：mail.ts
4. **讀取**：services/api/src/services/clawback.ts:113; services/api/src/services/mail.ts:178,189,212,273,357
5. **寫入**：services/api/src/services/mail.ts:271,281,338,390
6. **寫入頻率**：每位玩家每封信
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：金額也在 ledger
10. **可推導**：否
11. **長期保存**：是（防重複領取、追回）（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（防重複領取、追回））
12. **依賴**：FK (campaign_id) → game.mail_campaigns(campaign_id) | FK (user_id) → game.profiles(user_id) | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會允許重複領取
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `game.match_plans` — TTL（本 PR（DBL-04））

1. **欄位**：match_id uuid NOT NULL, kind text NOT NULL, answer_mode text NOT NULL, release_id text NOT NULL, plan jsonb NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：對戰題目計畫（含答案鍵的 jsonb）
3. **來源**：matches.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:280; services/api/src/routes/internal.ts:434; services/api/src/services/matches.ts:614,718
5. **寫入**：services/api/src/jobs/lifecycle.ts:284; services/api/src/services/matches.ts:692
6. **寫入頻率**：每場對戰 1 列
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：題目內容可由版本表取得
10. **可推導**：部分：題目可由 variant_id 引用
11. **長期保存**：否：結算後只在重連與客服調查期間需要
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理不影響戰績（在 matches／match_players）
14. **保存期限**：結算後 7 天；沒有對戰紀錄的計畫 14 天
15. **清理條件**：對戰或任一玩家有保留標記、未結案檢舉或客服單時不刪
16. **清理方式**：排程分批刪除；新計畫只存選題與選項順序（v2），完整內容由不可變版本重建
17. **備份／封存**：不需要
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：答案鍵（安全）
20. **決策與證據**：TTL，本 PR（DBL-04）；lifecycle-prune.db.test.ts；matches.db.test.ts

### `game.match_players` — KEEP（維持）

1. **欄位**：match_id uuid NOT NULL, user_id uuid NOT NULL, total integer NOT NULL, correct integer NOT NULL, rank integer NOT NULL, outcome text, abandoned boolean NOT NULL, valid_for_reward boolean NOT NULL, coins_awarded bigint NOT NULL, xp_awarded integer NOT NULL
2. **目的**：對戰每位玩家結果
3. **來源**：settlement.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:262; services/api/src/services/history.ts:102,103; services/api/src/services/projection.ts:66
5. **寫入**：services/api/src/services/settlement.ts:117,146,193
6. **寫入頻率**：每場 × 玩家
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（戰績）（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（對戰戰績））
12. **依賴**：FK (match_id) → game.matches(match_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去戰績
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：排名、獎勵
20. **決策與證據**：KEEP，維持

### `game.matches` — KEEP（維持）

1. **欄位**：match_id uuid NOT NULL, kind text NOT NULL, answer_mode text NOT NULL, season_id uuid, ruleset_hash text NOT NULL, status text NOT NULL, question_count integer NOT NULL, ended_at timestamp with time zone NOT NULL, summary_hash text NOT NULL, settled_at timestamp with time zone NOT NULL
2. **目的**：對戰結果摘要
3. **來源**：settlement.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:256,257; services/api/src/services/history.ts:103,157; services/api/src/services/matches.ts:431; services/api/src/services/projection.ts:67
5. **寫入**：services/api/src/services/settlement.ts:56
6. **寫入頻率**：每場 1 列
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（戰績）（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（對戰戰績與結算防重複的主鍵））
12. **依賴**：FK (season_id) → game.seasons(season_id) | 被引用：game.match_players, game.rating_history | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去戰績
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名
20. **決策與證據**：KEEP，維持

### `game.personal_bests` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, mode text NOT NULL, answer_mode text NOT NULL, ruleset text NOT NULL, kind text NOT NULL, score bigint NOT NULL, levels integer NOT NULL, revives integer NOT NULL, run_id uuid NOT NULL, achieved_at timestamp with time zone NOT NULL
2. **目的**：個人最高分（排行榜依據）
3. **來源**：solo.ts
4. **讀取**：services/api/bench/rank-snapshots.ts:47,55; services/api/src/services/leaderboards.ts:79,91
5. **寫入**：services/api/bench/leaderboard.ts:40; services/api/bench/rank-snapshots.ts:37; services/api/src/services/solo.ts:275
6. **寫入頻率**：破紀錄時
7. **每列平均**：149 位元組（1114 列）
8. **容量**：表 408 kB、索引 400 kB、TOAST 8 kB
9. **重複**：可由 solo_runs 推導但成本高
10. **可推導**：部分
11. **長期保存**：是（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（每人每模式 1 列，有界））
12. **依賴**：FK (user_id) → game.profiles(user_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去最高分
14. **保存期限**：每人每模式 1 列（有界）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：排名
20. **決策與證據**：KEEP，維持

### `game.player_awards` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, award_id text NOT NULL, kind text NOT NULL, definition_version integer NOT NULL, unlocked_at timestamp with time zone NOT NULL, source_event text
2. **目的**：成就
3. **來源**：stats.ts
4. **讀取**：services/api/src/services/stats.ts:114,208,254
5. **寫入**：services/api/src/services/stats.ts:121
6. **寫入頻率**：解鎖時
7. **每列平均**：121 位元組（826 列）
8. **容量**：表 408 kB、索引 128 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（成就））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去成就
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：玩家權益
20. **決策與證據**：KEEP，維持

### `game.player_stats` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, scope text NOT NULL, games integer NOT NULL, questions integer NOT NULL, correct integer NOT NULL, wins integer NOT NULL, losses integer NOT NULL, draws integer NOT NULL, best_score bigint, best_levels integer, play_ms bigint NOT NULL, updated_at timestamp with time zone NOT NULL, best_streak integer
2. **目的**：玩家累計統計
3. **來源**：stats.ts
4. **讀取**：services/api/src/services/stats.ts:97,162
5. **寫入**：services/api/src/services/stats.ts:68
6. **寫入頻率**：每次結算
7. **每列平均**：112 位元組（2165 列）
8. **容量**：表 504 kB、索引 144 kB、TOAST 8 kB
9. **重複**：可由歷史推導但歷史不永久保存
10. **可推導**：否（原始資料會清理）
11. **長期保存**：是（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（每人每範圍 1 列，有界））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT,UPDATE; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去累計統計
14. **保存期限**：每人每範圍 1 列（有界）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：玩家權益
20. **決策與證據**：KEEP，維持

### `game.profiles` — KEEP（已實作）

1. **欄位**：user_id uuid NOT NULL, is_guest boolean NOT NULL, nickname text NOT NULL, nickname_changed_at timestamp with time zone, nickname_free_change boolean NOT NULL, public_alias text NOT NULL, xp_total bigint NOT NULL, level integer NOT NULL, settings jsonb NOT NULL, banned_until timestamp with time zone, ban_reason text, created_at timestamp with time zone NOT NULL, updated_at timestamp with time zone NOT NULL, deleted_at timestamp with time zone, showcase text[] NOT NULL
2. **目的**：玩家資料
3. **來源**：profiles.ts 等
4. **讀取**：services/api/bench/leaderboard.ts:56; services/api/bench/rank-snapshots.ts:47,55; services/api/src/services/activity-lock.ts:109; services/api/src/services/admin.ts:232,250,560; services/api/src/services/analytics.ts:103,707; services/api/src/services/iap.ts:117; services/api/src/services/leaderboards.ts:29,40,54,79,91,113,125; services/api/src/services/mail.ts:68,148,211; services/api/src/services/profiles.ts:39,53,123; services/api/src/services/projection.ts:57; services/api/src/services/rewards.ts:25,32; services/api/src/services/settlement.ts:160; services/api/src/services/stats.ts:210; services/api/src/services/topics.ts:162
5. **寫入**：services/api/bench/crash-unlogged.ts:96; services/api/bench/leaderboard.ts:34; services/api/bench/rank-snapshots.ts:32; services/api/src/jobs/tasks.ts:254; services/api/src/services/admin.ts:568,575,581; services/api/src/services/profiles.ts:45,134,141,192; services/api/src/services/rewards.ts:36; services/api/src/services/stats.ts:259
6. **寫入頻率**：每次改暱稱、XP、設定
7. **每列平均**：133 位元組（1500 列）
8. **容量**：表 360 kB、索引 80 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（刪帳號時匿名化））
12. **依賴**：被引用：game.mail_recipients, game.mail_state, game.personal_bests, game.ratings, game.solo_runs, game.topic_progress | 觸發器：profiles_touch | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓帳號失效
14. **保存期限**：每人 1 列
15. **清理條件**：帳號刪除時匿名化（已實作）
16. **清理方式**：既有程式
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：暱稱、設定；刪帳號時匿名化
19. **財務／安全／排名／稽核**：安全（封禁）
20. **決策與證據**：KEEP，已實作

### `game.question_exposures` — TTL（已實作（0028））

1. **欄位**：user_id uuid NOT NULL, context_id uuid NOT NULL, question_index integer NOT NULL, question_id uuid NOT NULL, fact_family_id uuid NOT NULL, topic_id uuid, answer_mode text NOT NULL, difficulty text NOT NULL, exposed_at timestamp with time zone NOT NULL
2. **目的**：出題紀錄（防重複抽題）
3. **來源**：solo.ts、matches.ts
4. **讀取**：services/api/src/jobs/tasks.ts:103,105,128,130,131,136,197; services/api/src/services/plans.ts:192,200
5. **寫入**：services/api/bench/load.ts:315; services/api/bench/solo-ops.ts:53,62; services/api/src/jobs/tasks.ts:122,196; services/api/src/services/matches.ts:706; services/api/src/services/solo.ts:759
6. **寫入頻率**：每題 1 列
7. **每列平均**：132 位元組（318495 列）
8. **容量**：表 42.0 MB、索引 33.7 MB、TOAST 8 kB
9. **重複**：與題目計畫部分重複
10. **可推導**：否
11. **長期保存**：否
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：只影響防重複抽題，已證明讀到的內容不變
14. **保存期限**：30 天（出題還會讀的最多 90 天）
15. **清理條件**：比出題讀取範圍舊且超過 30 天，或超過 90 天
16. **清理方式**：每 10 分鐘依玩家分頁分批刪除
17. **備份／封存**：不需要（不封存）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：TTL，已實作（0028）；scheduler.db.test.ts

### `game.rating_history` — KEEP（維持）

1. **欄位**：match_id uuid NOT NULL, user_id uuid NOT NULL, season_id uuid NOT NULL, answer_mode text NOT NULL, before integer NOT NULL, after integer NOT NULL, delta integer NOT NULL, outcome text NOT NULL
2. **目的**：積分變化
3. **來源**：settlement.ts
4. **讀取**：services/api/src/services/history.ts:104,150,157
5. **寫入**：services/api/src/services/settlement.ts:88
6. **寫入頻率**：每場排位 × 玩家
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（排名爭議）（保留理由：排名：排位分數爭議與賽季結算的依據）
12. **依賴**：FK (match_id) → game.matches(match_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去積分依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：排名
20. **決策與證據**：KEEP，維持

### `game.ratings` — KEEP（維持）

1. **欄位**：season_id uuid NOT NULL, answer_mode text NOT NULL, user_id uuid NOT NULL, rating integer NOT NULL, wins integer NOT NULL, losses integer NOT NULL, draws integer NOT NULL, games integer NOT NULL, updated_at timestamp with time zone NOT NULL
2. **目的**：賽季積分
3. **來源**：settlement.ts
4. **讀取**：services/api/src/jobs/tasks.ts:229; services/api/src/services/history.ts:152; services/api/src/services/leaderboards.ts:40,54; services/api/src/services/matches.ts:345; services/api/src/services/profiles.ts:168; services/api/src/services/settlement.ts:35
5. **寫入**：services/api/src/jobs/tasks.ts:235; services/api/src/services/settlement.ts:32,85
6. **寫入頻率**：每場排位
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：可由 rating_history 推導
10. **可推導**：部分
11. **長期保存**：是（保留理由：排名：目前排位分數（每人每賽季每模式 1 列））
12. **依賴**：FK (season_id) → game.seasons(season_id) | FK (user_id) → game.profiles(user_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去排名
14. **保存期限**：每人每賽季每模式 1 列
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：排名
20. **決策與證據**：KEEP，維持

### `game.reports` — KEEP（維持（本 PR 起是作答明細與對戰計畫的保留條件））

1. **欄位**：report_id uuid NOT NULL, reporter_id uuid NOT NULL, target_type text NOT NULL, target_id text NOT NULL, reason text NOT NULL, note text, context_id uuid, status text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：玩家檢舉
3. **來源**：player.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:80; services/api/src/services/analytics.ts:725,820; services/api/src/services/projection.ts:81
5. **寫入**：services/api/src/jobs/tasks.ts:257; services/api/src/routes/player.ts:641
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 24 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：處理期間必須保留；結案後保存期待 Owner 決定（提案 1 年）（保留理由：安全：處理中的檢舉不可因時間失去保護；結案後保存期待 Owner 決定）
12. **依賴**：觸發器：reports_lifecycle_lock | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理會失去檢舉紀錄
14. **保存期限**：未結案：永遠不因時間失去保護；結案後：提案 1 年
15. **清理條件**：提案：status 已結案且超過 1 年
16. **清理方式**：提案：分批刪除
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時清空 note（已實作）
19. **財務／安全／排名／稽核**：安全
20. **決策與證據**：KEEP，維持（本 PR 起是作答明細與對戰計畫的保留條件）；本 PR 新增 reports_context 索引

### `game.rooms` — TTL（本 PR（DBL-05））

1. **欄位**：room_id uuid NOT NULL, code text NOT NULL, host_user_id uuid NOT NULL, answer_mode text NOT NULL, settings jsonb NOT NULL, invite_hash text NOT NULL, release_id text NOT NULL, config_hash text NOT NULL, status text NOT NULL, created_at timestamp with time zone NOT NULL, expires_at timestamp with time zone NOT NULL, invite_expires_at timestamp with time zone NOT NULL
2. **目的**：自訂房間
3. **來源**：matches.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:350; services/api/src/services/activity-lock.ts:330; services/api/src/services/matches.ts:232
5. **寫入**：services/api/src/jobs/lifecycle.ts:349; services/api/src/jobs/tasks.ts:31; services/api/src/routes/internal.ts:502; services/api/src/services/matches.ts:112,143
6. **寫入頻率**：每次建房
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 24 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：否：關閉後無用途
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理不影響對戰紀錄（在 matches）
14. **保存期限**：關閉後 30 天
15. **清理條件**：status = CLOSED 且關閉超過 30 天
16. **清理方式**：排程分批刪除
17. **備份／封存**：不需要
18. **隱私／刪帳號**：host_user_id
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：TTL，本 PR（DBL-05）；lifecycle-prune.db.test.ts

### `game.seasons` — KEEP（維持）

1. **欄位**：season_id uuid NOT NULL, name text NOT NULL, starts_at timestamp with time zone NOT NULL, ends_at timestamp with time zone NOT NULL, status text NOT NULL, ruleset_hash text NOT NULL
2. **目的**：賽季
3. **來源**：tasks.ts
4. **讀取**：services/api/src/jobs/tasks.ts:217,223; services/api/src/services/history.ts:152; services/api/src/services/matches.ts:435; services/api/src/services/settlement.ts:21
5. **寫入**：services/api/src/jobs/tasks.ts:222,224
6. **寫入頻率**：每個賽季
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：排名：賽季定義）
12. **依賴**：被引用：game.matches, game.ratings | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去賽季依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名
20. **決策與證據**：KEEP，維持

### `game.solo_answers` — TTL（本 PR（DBL-03））

1. **欄位**：run_id uuid NOT NULL, question_index integer NOT NULL, answer_kind text NOT NULL, option_id text, private_text text, matched text, is_correct boolean NOT NULL, received_at timestamp with time zone NOT NULL, elapsed_ms integer, request_id text
2. **目的**：單人局逐題作答
3. **來源**：solo.ts
4. **讀取**：services/api/src/jobs/tasks.ts:204; services/api/src/services/analytics.ts:111,142; services/api/src/services/solo.ts:343,782
5. **寫入**：services/api/src/jobs/lifecycle.ts:133; services/api/src/jobs/tasks.ts:202,258; services/api/src/services/solo.ts:493,825,905
6. **寫入頻率**：每題 1 列
7. **每列平均**：98 位元組（17333 列）
8. **容量**：表 1.8 MB、索引 992 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：否：成績、獎勵、成就、排行與分析都已寫入其他表後就沒有用途
12. **依賴**：FK (run_id) → game.solo_runs(run_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：戰績、最高分、成就在 solo_runs 等表，不受影響
14. **保存期限**：結算後 7 天刪除；打字原文最多 7 天
15. **清理條件**：結算（或取消且已退款）後；有保留標記、未結案檢舉或未結案客服單時不刪（不論多久）；分析已彙總
16. **清理方式**：每 10 分鐘依局分批刪除（與題目計畫同一交易），不封存
17. **備份／封存**：不封存到 R2（Owner 取消 180 天封存）
18. **隱私／刪帳號**：打字原文 7 天清空；刪帳號時清空
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：TTL，本 PR（DBL-03）；lifecycle.db.test.ts

### `game.solo_question_plan` — TTL（本 PR（0029、DBL-03））

1. **欄位**：run_id uuid NOT NULL, question_index integer NOT NULL, variant_id uuid NOT NULL, question_id uuid, fact_family_id uuid NOT NULL, difficulty text, category text, option_order text[], limit_ms integer NOT NULL, opened_at timestamp with time zone, deadline_at timestamp with time zone, nonce text, fallback_reason text
2. **目的**：單人局題目計畫（進行中局需要）
3. **來源**：solo.ts（開局時寫入整局）
4. **讀取**：services/api/bench/plan-lifecycle.ts:70,79,133; services/api/src/jobs/lifecycle.ts:179,181; services/api/src/services/analytics.ts:50,87,93,137; services/api/src/services/solo.ts:918
5. **寫入**：services/api/src/jobs/lifecycle.ts:132; services/api/src/services/solo.ts:167,756
6. **寫入頻率**：每局 planned_count 列
7. **每列平均**：214 位元組（23080 列）
8. **容量**：表 5.1 MB、索引 2.7 MB、TOAST 8 kB
9. **重複**：題目 ID、事實家族、難度、分類與版本表重複
10. **可推導**：題目 ID、難度、分類可由 variant_id 推導（版本不可變）
11. **長期保存**：否：只在進行中、重連、結算、分析投影與 7 天除錯窗口需要
12. **依賴**：FK (run_id) → game.solo_runs(run_id) | FK (variant_id) → content.answer_variants(variant_id) | UNIQUE run_id, fact_family_id | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理不影響戰績與統計（測試證明）
14. **保存期限**：結算後 7 天（與作答明細同一交易刪除）
15. **清理條件**：結算（或取消且已退款）後；有保留標記、未結案檢舉或未結案客服單時不刪（不論多久）
16. **清理方式**：每 10 分鐘依局分頁分批刪除，不封存
17. **備份／封存**：不需要（不封存到 R2）
18. **隱私／刪帳號**：不含個資（以 run_id 關聯）
19. **財務／安全／排名／稽核**：答案順序（安全）
20. **決策與證據**：TTL，本 PR（0029、DBL-03）；lifecycle.db.test.ts

### `game.solo_runs` — COMPACT（本 PR（§9 COMPACT））

1. **欄位**：run_id uuid NOT NULL, user_id uuid NOT NULL, mode text NOT NULL, answer_mode text NOT NULL, topic_id uuid, difficulty text, release_id text NOT NULL, config_hash text NOT NULL, ruleset text NOT NULL, state text NOT NULL, engine_state jsonb NOT NULL, revision integer NOT NULL, question_index integer NOT NULL, planned_count integer NOT NULL, revive_deadline_at timestamp with time zone, last_activity_at timestamp with time zone NOT NULL, started_at timestamp with time zone NOT NULL, finished_at timestamp with time zone, finish_reason text, score bigint NOT NULL, correct integer NOT NULL, levels_cleared integer NOT NULL, revives_used integer NOT NULL, stars integer, settled_at timestamp with time zone, settlement jsonb
2. **目的**：單人局結果、分數、星數、結算明細
3. **來源**：solo.ts
4. **讀取**：services/api/bench/plan-lifecycle.ts:102,107,133; services/api/src/jobs/lifecycle.ts:127,216; services/api/src/jobs/tasks.ts:259; services/api/src/routes/player.ts:367; services/api/src/services/activity-lock.ts:144; services/api/src/services/admin.ts:614; services/api/src/services/analytics.ts:81,84,102,138,240,251,315,328; services/api/src/services/history.ts:65; services/api/src/services/mail.ts:153,222; services/api/src/services/solo.ts:100,265,537,672,937
5. **寫入**：services/api/src/jobs/lifecycle.ts:137; services/api/src/services/solo.ts:181,249,362,637
6. **寫入頻率**：每局 1 列＋進行中多次 UPDATE
7. **每列平均**：805 位元組（2189 列）
8. **容量**：表 2.7 MB、索引 1.1 MB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是：玩家的遊玩紀錄，也是結算只做一次的依據（settled_at）（保留理由：功能：玩家看得到的遊玩紀錄，也是結算只做一次的依據（settled_at））
12. **依賴**：FK (release_id) → content.releases(release_id) | FK (user_id) → game.profiles(user_id) | 被引用：game.solo_answers, game.solo_question_plan | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去戰績
14. **保存期限**：永久保留列；經典模式結束 7 天後刪除只在遊玩中需要的引擎狀態（segment、levelMultTenths、pendingLevelClear）
15. **清理條件**：結算（或取消且已退款）後；有保留標記、未結案檢舉或未結案客服單時不刪（不論多久）
16. **清理方式**：與作答明細同一交易更新
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：排名、獎勵
20. **決策與證據**：COMPACT，本 PR（§9 COMPACT）；lifecycle.db.test.ts：歷史、統計、最高分前後相同

### `game.stat_events` — TTL（本 PR（DBL-05））

1. **欄位**：event_key text NOT NULL, user_id uuid NOT NULL, applied_at timestamp with time zone NOT NULL
2. **目的**：統計結算冪等鍵（防重複計算）
3. **來源**：stats.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:342
5. **寫入**：services/api/src/jobs/lifecycle.ts:341; services/api/src/services/stats.ts:57
6. **寫入頻率**：每次結算每位玩家
7. **每列平均**：96 位元組（739 列）
8. **容量**：表 240 kB、索引 128 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：否：結算本身的狀態檢查已防止重複（見 DATA_RETENTION_POLICY）
12. **依賴**：RLS 強制（api_all:\*, purge_after_30_days:d） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理後超過時間窗的重送會被重算（實際不會發生）
14. **保存期限**：30 天
15. **清理條件**：applied_at < now()-30d（RLS 限定）
16. **清理方式**：排程分批刪除
17. **備份／封存**：不需要
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：排名（冪等）
20. **決策與證據**：TTL，本 PR（DBL-05）；lifecycle.db.test.ts：清除後重送同一題不會重複計分

### `game.topic_progress` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, ruleset text NOT NULL, question_count integer NOT NULL, best_stars integer NOT NULL, best_correct integer NOT NULL, plays integer NOT NULL, updated_at timestamp with time zone NOT NULL
2. **目的**：主題進度與最佳星數
3. **來源**：solo.ts
4. **讀取**：services/api/src/services/analytics.ts:707; services/api/src/services/leaderboards.ts:113,125; services/api/src/services/solo.ts:287; services/api/src/services/stats.ts:101; services/api/src/services/topics.ts:161,247
5. **寫入**：services/api/bench/leaderboard.ts:45; services/api/src/services/solo.ts:304
6. **寫入頻率**：每局結算
7. **每列平均**：144 位元組（170 列）
8. **容量**：表 224 kB、索引 112 kB、TOAST 8 kB
9. **重複**：可由 solo_runs 推導
10. **可推導**：部分
11. **長期保存**：是（保留理由：功能：玩家看得到的自己的紀錄、進度或權益；刪除會改變玩家資料（每人每主題組合 1 列，有界））
12. **依賴**：FK (user_id) → game.profiles(user_id) | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去進度
14. **保存期限**：每人每主題組合 1 列（有界）
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：玩家權益
20. **決策與證據**：KEEP，維持

### `game.topic_rewards` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, topic_id uuid NOT NULL, answer_mode text NOT NULL, difficulty text NOT NULL, reward_kind text NOT NULL, campaign_id text NOT NULL, run_id uuid NOT NULL, amount bigint NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：主題獎勵發放（防重複）
3. **來源**：rewards.ts
4. **讀取**：services/api/src/services/analytics.ts:116; services/api/src/services/solo.ts:290; services/api/src/services/topics.ts:249
5. **寫入**：services/api/src/services/rewards.ts:108
6. **寫入頻率**：每次發獎
7. **每列平均**：129 位元組（189 列）
8. **容量**：表 224 kB、索引 40 kB、TOAST 8 kB
9. **重複**：金額也在 ledger
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要（主題獎勵只發一次））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會允許重複領獎
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：帳號刪除時保留（以 user_id 關聯，個人資料在 game.profiles 匿名化）
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `ops.account_deletion_jobs` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, requested_at timestamp with time zone NOT NULL, status text NOT NULL, completed_at timestamp with time zone
2. **目的**：帳號刪除排程
3. **來源**：profiles.ts、tasks.ts
4. **讀取**：services/api/src/jobs/tasks.ts:251
5. **寫入**：services/api/src/jobs/tasks.ts:260; services/api/src/services/profiles.ts:193
6. **寫入頻率**：每次申請
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（刪除證明）（保留理由：隱私與稽核：帳號刪除的證明）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去已處理的證明
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：以 user_id 關聯（刪除證明）
19. **財務／安全／排名／稽核**：隱私稽核
20. **決策與證據**：KEEP，維持

### `ops.action_approvals` — KEEP（維持）

1. **欄位**：request_id uuid NOT NULL, approver uuid NOT NULL, approver_role text NOT NULL, decision text NOT NULL, note text, created_at timestamp with time zone NOT NULL
2. **目的**：後台操作審核
3. **來源**：admin.ts
4. **讀取**：services/api/src/services/admin.ts:533
5. **寫入**：services/api/src/services/admin.ts:515
6. **寫入頻率**：每次審核
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：安全與稽核：雙人核准紀錄（append-only））
12. **依賴**：FK (request_id) → ops.admin_action_requests(request_id) | 觸發器：approvals_append_only | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去稽核
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：員工 ID
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持

### `ops.admin_action_requests` — KEEP（維持）

1. **欄位**：request_id uuid NOT NULL, action text NOT NULL, target_id text NOT NULL, params jsonb NOT NULL, reason text NOT NULL, requested_by uuid NOT NULL, requested_role text NOT NULL, idempotency_key text NOT NULL, required_approvals integer NOT NULL, status text NOT NULL, result jsonb, created_at timestamp with time zone NOT NULL, executed_at timestamp with time zone, operating_mode text NOT NULL, solo_tier text, preview jsonb, confirm_phrase text, not_before timestamp with time zone, confirm_by timestamp with time zone, closed_at timestamp with time zone
2. **目的**：後台操作申請
3. **來源**：admin.ts
4. **讀取**：services/api/src/services/admin.ts:132,189,262,338,421,449,506,551; services/api/src/services/clawback.ts:52,85; services/api/src/services/mail.ts:352
5. **寫入**：services/api/src/services/admin.ts:152,355,426,528,669
6. **寫入頻率**：每次申請
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 24 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：安全與稽核：管理操作申請）
12. **依賴**：UNIQUE idempotency_key | 被引用：economy.clawback_items, ops.action_approvals, ops.grant_clawbacks, ops.owner_confirmations | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去稽核
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：員工 ID、目標玩家 ID
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持

### `ops.archive_batches` — KEEP（本 PR：寫入程式移除，執行角色改為唯讀）

1. **欄位**：batch_id uuid NOT NULL, kind text NOT NULL, run_ids uuid[] NOT NULL, first_finished_at timestamp with time zone NOT NULL, last_finished_at timestamp with time zone NOT NULL, last_run_id uuid NOT NULL, object_key text, row_count integer, content_sha256 text, object_bytes integer, status text NOT NULL, attempts integer NOT NULL, last_error text, created_at timestamp with time zone NOT NULL, verified_at timestamp with time zone, purged_at timestamp with time zone
2. **目的**：封存批次紀錄
3. **來源**：archive.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:64
5. **寫入**：services/api/bench/crash-unlogged.ts:102
6. **寫入頻率**：每 200 局 1 列
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 24 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：封存已取消；保留既有紀錄作為 R2 清理清冊（保留理由：稽核：既有 R2 封存檔的清冊，清理計畫需要）
12. **依賴**：RLS 強制（api_all:\*, reader_archive_batches:r） | 權限：ka_api=SELECT; ka_ops_reader=SELECT; quizman_api=SELECT
13. **清理影響**：刪除會找不到封存檔
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（R2 舊封存檔依 OWNER_SETUP_REQUIRED 的清理計畫處理後，可再決定）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：run_ids
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，本 PR：寫入程式移除，執行角色改為唯讀

### `ops.audit_log` — KEEP（維持）

1. **欄位**：id bigint NOT NULL, actor text NOT NULL, actor_role text NOT NULL, action text NOT NULL, target text NOT NULL, detail jsonb NOT NULL, request_id text, created_at timestamp with time zone NOT NULL
2. **目的**：稽核紀錄
3. **來源**：admin.ts、releases.ts 等
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/routes/internal.ts:292; services/api/src/services/admin.ts:113; services/api/src/services/media.ts:62; services/api/src/services/releases.ts:676
6. **寫入頻率**：每次管理動作
7. **每列平均**：117 位元組（1 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：安全與稽核：append-only 稽核紀錄）
12. **依賴**：觸發器：audit_append_only | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT; quizman_api=INSERT,SELECT
13. **清理影響**：刪除會失去稽核
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：員工 ID
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持；API 沒有讀取端：由 Owner 在 SQL 編輯器查詢

### `ops.data_holds` — KEEP（本 PR（0029、0030：可指定對戰））

1. **欄位**：hold_id uuid NOT NULL, subject_type text NOT NULL, subject_id uuid NOT NULL, reason text NOT NULL, case_ref text, created_by text NOT NULL, created_at timestamp with time zone NOT NULL, released_at timestamp with time zone, released_by text
2. **目的**：保留標記：爭議或安全案件期間延長題目計畫保存
3. **來源**：Owner 在 SQL 編輯器手動新增與解除（API 只能讀）
4. **讀取**：services/api/src/jobs/lifecycle.ts:77,361
5. **寫入**：（程式內沒有）
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（案件紀錄）（保留理由：安全與法律：調查期間保留資料的依據）
12. **依賴**：觸發器：data_holds_lifecycle_lock | RLS 強制（api_read:r, reader_data_holds:r） | 權限：ka_api=SELECT; ka_ops_reader=SELECT; quizman_api=SELECT
13. **清理影響**：刪除會讓保留失效
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（解除時填 released_at）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：可能是 user_id
19. **財務／安全／排名／稽核**：安全、爭議
20. **決策與證據**：KEEP，本 PR（0029、0030：可指定對戰）

### `ops.grant_clawbacks` — KEEP（維持）

1. **欄位**：grant_request_id uuid NOT NULL, clawback_request_id uuid NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：發放與追回的對應
3. **來源**：clawback.ts
4. **讀取**：services/api/src/services/clawback.ts:79
5. **寫入**：services/api/src/services/clawback.ts:201
6. **寫入頻率**：每次追回
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 0 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：財務與稽核：購買、退款、扣回與餘額的依據；平台爭議、退款通知重送與會計需要）
12. **依賴**：FK (clawback_request_id) → ops.admin_action_requests(request_id) | FK (grant_request_id) → ops.admin_action_requests(request_id) | UNIQUE clawback_request_id | 觸發器：grant_clawbacks_append_only | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT; quizman_api=INSERT,SELECT
13. **清理影響**：刪除會失去追回依據
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：財務／退款／稽核依據
20. **決策與證據**：KEEP，維持

### `ops.idempotency_keys` — TTL（已實作）

1. **欄位**：actor text NOT NULL, operation text NOT NULL, key text NOT NULL, payload_hash text NOT NULL, status text NOT NULL, http_status integer, response jsonb, created_at timestamp with time zone NOT NULL, expires_at timestamp with time zone NOT NULL
2. **目的**：冪等鍵與回應快取
3. **來源**：lib/idempotency.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:63; services/api/src/jobs/tasks.ts:168; services/api/src/lib/idempotency.ts:34
5. **寫入**：services/api/bench/crash-unlogged.ts:100; services/api/src/jobs/tasks.ts:167; services/api/src/lib/idempotency.ts:27,45
6. **寫入頻率**：每個需要冪等的請求
7. **每列平均**：966 位元組（2758 列）
8. **容量**：表 2.9 MB、索引 504 kB、TOAST 8 kB
9. **重複**：回應內容重複
10. **可推導**：否
11. **長期保存**：只到 expires_at
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理後同一個鍵可重送
14. **保存期限**：到 expires_at
15. **清理條件**：expires_at <= now
16. **清理方式**：每 10 分鐘分批刪除（已實作）
17. **備份／封存**：不需要
18. **隱私／刪帳號**：回應可能含玩家資料
19. **財務／安全／排名／稽核**：安全
20. **決策與證據**：TTL，已實作

### `ops.job_cursors` — CACHE（已實作（0028））

1. **欄位**：name text NOT NULL, position text NOT NULL, updated_at timestamp with time zone NOT NULL
2. **目的**：清理游標
3. **來源**：tasks.ts、plan-lifecycle.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:167; services/api/src/jobs/tasks.ts:94
5. **寫入**：services/api/src/jobs/lifecycle.ts:245; services/api/src/jobs/tasks.ts:155
6. **寫入頻率**：每分鐘
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：可重新開始
11. **長期保存**：否
12. **依賴**：RLS 強制（api_all:\*, reader_job_cursors:r） | 權限：ka_api=INSERT,SELECT,UPDATE; ka_ops_reader=SELECT; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：遺失只會從頭開始
14. **保存期限**：固定列數
15. **清理條件**：無
16. **清理方式**：UPSERT
17. **備份／封存**：不需要
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：CACHE，已實作（0028）

### `ops.job_runs` — CACHE（已實作（0027））

1. **欄位**：name text NOT NULL, lease_until timestamp with time zone, lease_holder uuid, last_started_at timestamp with time zone, last_finished_at timestamp with time zone, last_status text, last_duration_ms integer, last_result jsonb, last_error text, consecutive_failures integer NOT NULL
2. **目的**：排程租約與最後結果
3. **來源**：tasks.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/jobs/tasks.ts:292,314,403
6. **寫入頻率**：每分鐘
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：否
12. **依賴**：RLS 強制（api_all:\*, reader_job_runs:r） | 權限：ka_api=INSERT,SELECT,UPDATE; ka_ops_reader=SELECT; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：遺失只會讓下一次重新取得租約
14. **保存期限**：固定列數
15. **清理條件**：無
16. **清理方式**：UPSERT
17. **備份／封存**：不需要
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：CACHE，已實作（0027）

### `ops.owner_confirmations` — KEEP（維持）

1. **欄位**：request_id uuid NOT NULL, owner uuid NOT NULL, decision text NOT NULL, reauth_method text, reauth_at timestamp with time zone, phrase text, created_at timestamp with time zone NOT NULL
2. **目的**：Owner 自行確認後台操作
3. **來源**：admin.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/admin.ts:433,469
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：稽核：Owner 確認紀錄）
12. **依賴**：FK (request_id) → ops.admin_action_requests(request_id) | 觸發器：owner_confirmations_append_only | RLS 強制（api_all:\*） | 權限：ka_api=INSERT,SELECT; quizman_api=INSERT,SELECT
13. **清理影響**：刪除會失去稽核
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理（只能附加）
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：Owner ID
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持；沒有程式讀取：屬稽核紀錄

### `ops.projection_consumers` — CACHE（本 PR（DBL-06））

1. **欄位**：consumer text NOT NULL, acked_cursor bigint NOT NULL, acked_at timestamp with time zone NOT NULL, registered_at timestamp with time zone NOT NULL
2. **目的**：投影讀取端最後確認的游標
3. **來源**：CMS 回報（/internal/ops/projection/ack）
4. **讀取**：services/api/src/jobs/lifecycle.ts:386
5. **寫入**：services/api/src/services/projection.ts:31
6. **寫入頻率**：每次同步
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：只要目前值
12. **依賴**：RLS 強制（api_all:\*, reader_projection_consumers:r） | 權限：ka_api=INSERT,SELECT,UPDATE; ka_ops_reader=SELECT; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：刪除會停止 outbox 清理（安全方向）
14. **保存期限**：每個讀取端 1 列
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：CACHE，本 PR（DBL-06）；projection.db.test.ts

### `ops.projection_outbox` — TTL（本 PR（DBL-06）；單人局 'run' 列不再寫入（CMS 從未儲存））

1. **欄位**：cursor bigint NOT NULL, entity text NOT NULL, entity_id text NOT NULL, op text NOT NULL, payload jsonb NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：給 Directus 營運投影的變更佇列
3. **來源**：solo.ts、settlement.ts、iap.ts 等
4. **讀取**：services/api/src/jobs/lifecycle.ts:393; services/api/src/routes/internal.ts:357
5. **寫入**：services/api/src/jobs/lifecycle.ts:392; services/api/src/routes/player.ts:643; services/api/src/services/iap.ts:150; services/api/src/services/profiles.ts:135,195; services/api/src/services/projection.ts:54,63,71,79; services/api/src/services/settlement.ts:220
6. **寫入頻率**：每局、每場、每筆購買
7. **每列平均**：186 位元組（739 列）
8. **容量**：表 424 kB、索引 32 kB、TOAST 8 kB
9. **重複**：內容與來源表重複
10. **可推導**：可由來源表重建
11. **長期保存**：否：讀取端讀過就不需要
12. **依賴**：RLS 強制（api_all:\*, reader_projection:r） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; ka_ops_reader=SELECT; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理未讀列會讓 CMS 營運資料缺漏
14. **保存期限**：CMS 確認讀過且超過 14 天
15. **清理條件**：cursor <= 所有讀取端確認游標的最小值 AND created_at < now()-14d；沒有讀取端時不刪
16. **清理方式**：CMS 每次讀完回報游標（/internal/ops/projection/ack），排程分批刪除；遺失時可整批重同步
17. **備份／封存**：不需要
18. **隱私／刪帳號**：payload 可能含玩家 ID
19. **財務／安全／排名／稽核**：營運
20. **決策與證據**：TTL，本 PR（DBL-06）；單人局 'run' 列不再寫入（CMS 從未儲存）；projection.db.test.ts

### `ops.projection_resyncs` — TTL（本 PR（DBL-06；清理待實作））

1. **欄位**：resync_id uuid NOT NULL, entity text NOT NULL, after_key text NOT NULL, emitted integer NOT NULL, requested_at timestamp with time zone NOT NULL, requested_by text NOT NULL, finished_at timestamp with time zone
2. **目的**：投影重同步工作（進度與紀錄）
3. **來源**：CMS 申請（/internal/ops/projection/resync）
4. **讀取**：services/api/src/services/projection.ts:44,93,98
5. **寫入**：services/api/src/services/projection.ts:40,107
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：否：只需要進行中與近期紀錄
12. **依賴**：RLS 強制（api_all:\*, reader_projection_resyncs:r） | 權限：ka_api=INSERT,SELECT,UPDATE; ka_ops_reader=SELECT; quizman_api=INSERT,SELECT,UPDATE
13. **清理影響**：無
14. **保存期限**：提案：完成後 90 天
15. **清理條件**：finished_at < now()-90d
16. **清理方式**：提案：排程刪除
17. **備份／封存**：不需要
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：TTL，本 PR（DBL-06；清理待實作）；projection.db.test.ts

### `ops.rate_limits` — TTL（已實作）

1. **欄位**：actor text NOT NULL, bucket text NOT NULL, window_start timestamp with time zone NOT NULL, hits integer NOT NULL
2. **目的**：持久限流計數
3. **來源**：lib/ratelimit.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:55; services/api/src/jobs/tasks.ts:175
5. **寫入**：services/api/src/jobs/tasks.ts:174; services/api/src/lib/ratelimit.ts:53
6. **寫入頻率**：低頻動作
7. **每列平均**：56 位元組（2000 列）
8. **容量**：表 168 kB、索引 184 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：1 天
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：無
14. **保存期限**：1 天
15. **清理條件**：window_start < now-1d
16. **清理方式**：每 10 分鐘分批刪除（已實作）
17. **備份／封存**：不需要
18. **隱私／刪帳號**：actor 可能是網路位址雜湊
19. **財務／安全／排名／稽核**：防濫用
20. **決策與證據**：TTL，已實作

### `ops.rate_limits_ephemeral` — TTL（已實作（0028））

1. **欄位**：actor text NOT NULL, bucket text NOT NULL, window_start timestamp with time zone NOT NULL, hits integer NOT NULL
2. **目的**：短期限流計數（UNLOGGED）
3. **來源**：lib/ratelimit.ts
4. **讀取**：services/api/bench/crash-unlogged.ts:107,129,145; services/api/bench/load.ts:321; services/api/src/jobs/tasks.ts:187
5. **寫入**：services/api/src/jobs/tasks.ts:186; services/api/src/lib/ratelimit.ts:49
6. **寫入頻率**：每次作答等
7. **每列平均**：— 位元組（4000 列）
8. **容量**：表 0 kB、索引 32 kB、TOAST 16 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：1 小時
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE | UNLOGGED
13. **清理影響**：資料庫異常重啟會清空，已核准
14. **保存期限**：1 小時
15. **清理條件**：window_start < now-1h
16. **清理方式**：每 10 分鐘分批刪除（已實作）
17. **備份／封存**：不需要（UNLOGGED 不進備份資料）
18. **隱私／刪帳號**：actor 為玩家 ID
19. **財務／安全／排名／稽核**：防濫用
20. **決策與證據**：TTL，已實作（0028）

### `ops.release_publish_log` — KEEP（維持）

1. **欄位**：id bigint NOT NULL, release_id text NOT NULL, outcome text NOT NULL, detail jsonb NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：發布驗證紀錄
3. **來源**：releases.ts
4. **讀取**：（程式內沒有）
5. **寫入**：services/api/src/services/releases.ts:722
6. **寫入頻率**：每次發布
7. **每列平均**：58472 位元組（1 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 104 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（發布稽核）（保留理由：稽核：發布紀錄）
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會失去發布問題紀錄
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：稽核
20. **決策與證據**：KEEP，維持；沒有程式讀取：屬稽核紀錄

### `ops.runtime_flags` — KEEP（維持）

1. **欄位**：flag text NOT NULL, enabled boolean NOT NULL, reason text NOT NULL, set_by text NOT NULL, expires_at timestamp with time zone NOT NULL, updated_at timestamp with time zone NOT NULL
2. **目的**：營運開關
3. **來源**：admin.ts
4. **讀取**：services/api/src/services/config-provider.ts:40
5. **寫入**：services/api/src/services/admin.ts:635
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：功能：營運開關（固定列數））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會讓開關失效
14. **保存期限**：固定列數
15. **清理條件**：到期
16. **清理方式**：既有程式
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：set_by 為員工 ID
19. **財務／安全／排名／稽核**：安全
20. **決策與證據**：KEEP，維持

### `ops.settlement_inbox` — KEEP（維持）

1. **欄位**：match_id uuid NOT NULL, payload_hash text NOT NULL, status text NOT NULL, result jsonb, received_at timestamp with time zone NOT NULL
2. **目的**：對戰結算冪等收件匣
3. **來源**：settlement.ts
4. **讀取**：services/api/src/services/settlement.ts:47
5. **寫入**：services/api/src/services/settlement.ts:222
6. **寫入頻率**：每場對戰
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：結果也在 matches
10. **可推導**：否
11. **長期保存**：是（重送比對）（保留理由：功能：對戰結算只做一次（重送比對））
12. **依賴**：RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：刪除會允許同一場用不同內容再結算
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：排名、獎勵
20. **決策與證據**：KEEP，維持；result 與 matches 重複；可在之後評估只保留雜湊（COMPACT），需 Owner 決定

### `ops.staff` — KEEP（維持）

1. **欄位**：user_id uuid NOT NULL, role text NOT NULL, active boolean NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：員工與角色
3. **來源**：SQL 編輯器手動寫入
4. **讀取**：services/api/src/routes/internal.ts:200,289; services/api/src/services/admin.ts:99; services/api/src/services/mail.ts:45; services/api/src/services/media.ts:42
5. **寫入**：（程式內沒有）
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 8 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：安全：員工角色（固定列數））
12. **依賴**：RLS 強制（api_read:r） | 權限：ka_api=SELECT; quizman_api=SELECT
13. **清理影響**：刪除會讓員工失去權限
14. **保存期限**：固定列數
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：員工 ID
19. **財務／安全／排名／稽核**：權限
20. **決策與證據**：KEEP，維持

### `ops.support_requests` — KEEP（維持（本 PR 起是作答明細與對戰計畫的保留條件））

1. **欄位**：ticket_id uuid NOT NULL, user_id uuid NOT NULL, category text NOT NULL, message text NOT NULL, context_ids text[] NOT NULL, status text NOT NULL, created_at timestamp with time zone NOT NULL
2. **目的**：客服單
3. **來源**：player.ts
4. **讀取**：services/api/src/jobs/lifecycle.ts:82
5. **寫入**：services/api/src/jobs/tasks.ts:256; services/api/src/routes/player.ts:673
6. **寫入頻率**：很少
7. **每列平均**：— 位元組（0 列）
8. **容量**：表 0 kB、索引 24 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：處理期間必須保留；結案後保存期待 Owner 決定（提案 1 年）（保留理由：安全：處理中的客服單不可因時間失去保護；結案後保存期待 Owner 決定）
12. **依賴**：觸發器：support_requests_lifecycle_lock | RLS 強制（api_all:\*） | 權限：ka_api=DELETE,INSERT,SELECT,UPDATE; quizman_api=DELETE,INSERT,SELECT,UPDATE
13. **清理影響**：清理會失去客服紀錄
14. **保存期限**：未結案：永遠不因時間失去保護；結案後：提案 1 年
15. **清理條件**：提案：status 已結案且超過 1 年
16. **清理方式**：提案：分批刪除
17. **備份／封存**：不需要
18. **隱私／刪帳號**：刪帳號時清空 message（已實作）
19. **財務／安全／排名／稽核**：客服
20. **決策與證據**：KEEP，維持（本 PR 起是作答明細與對戰計畫的保留條件）

### `public.schema_migrations` — KEEP（維持）

1. **欄位**：name text NOT NULL, checksum text NOT NULL, applied_at timestamp with time zone NOT NULL
2. **目的**：已套用的遷移與檢查碼
3. **來源**：packages/db migrate
4. **讀取**：packages/db/src/bundle.ts:33,43; packages/db/src/migrate.ts:23; packages/db/src/verify.ts:18; services/api/bench/plan-lifecycle.ts:52; supabase/checks/security_validation.sql:29
5. **寫入**：packages/db/src/bundle.ts:46; packages/db/src/migrate.ts:37
6. **寫入頻率**：每次套用遷移
7. **每列平均**：127 位元組（28 列）
8. **容量**：表 8 kB、索引 16 kB、TOAST 8 kB
9. **重複**：否
10. **可推導**：否
11. **長期保存**：是（保留理由：功能：已套用的遷移與檢查碼）
12. **依賴**：RLS
13. **清理影響**：刪除會讓遷移重跑
14. **保存期限**：永久
15. **清理條件**：無
16. **清理方式**：不清理
17. **備份／封存**：每日加密備份（災難復原用：每日 14 份、每週 8 份、每月 6 份，到期刪除）
18. **隱私／刪帳號**：不含個資
19. **財務／安全／排名／稽核**：無
20. **決策與證據**：KEEP，維持

## 附錄 B：遊戲資料庫以外的資料

| 資產                                                | 類型                    | 目的                                                          | 寫入                           | 成長                             | 目前保存                                                          | 決策   | 狀態                                                                                                                                                                                                                    | 證據                                                                                                |
| --------------------------------------------------- | ----------------------- | ------------------------------------------------------------- | ------------------------------ | -------------------------------- | ----------------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| auth.users / auth.identities                        | Supabase Auth           | 登入帳號與 Google／Facebook／Apple 身分                       | Supabase Auth                  | 每位玩家 1 列                    | 永久（帳號刪除流程目前不刪 auth 帳號，由 Supabase 管理）          | KEEP   | 維持                                                                                                                                                                                                                    | 備份含 auth.\*（services/backup/container/backup.mjs）；是否在刪帳號時一併刪除登入帳號需 Owner 決定 |
| auth.sessions / auth.refresh_tokens                 | Supabase Auth           | 登入工作階段                                                  | Supabase Auth                  | 每次登入                         | 由 Supabase 依權杖期限管理                                        | TTL    | 維持（Supabase 管理）                                                                                                                                                                                                   | 不在我們的程式範圍                                                                                  |
| auth.audit_log_entries                              | Supabase Auth           | Supabase 的登入稽核                                           | Supabase Auth                  | 每次登入事件                     | Supabase 管理；會隨登入次數成長                                   | TTL    | 提案：確認 Supabase 專案設定的保存期限                                                                                                                                                                                  | 不在本專案遷移內，不能由程式清理                                                                    |
| Directus 自訂 ka\_\*（13 個）                       | Directus（CMS 資料庫）  | 題庫、發布單、設定、信件草稿                                  | CMS 編輯                       | 隨題庫成長                       | 永久（內容來源）                                                  | KEEP   | 維持                                                                                                                                                                                                                    | infra/directus/schema/collections.json                                                              |
| Directus ops\_\*（7 個）                            | Directus                | 營運唯讀投影與後台申請                                        | CMS 同步自 projection_outbox   | 每場對戰、每筆購買、每位改名玩家 | 投影表可由遊戲資料庫整批重同步（/internal/ops/projection/resync） | CACHE  | 本 PR：CMS 回報游標、outbox 14 天清理、整批重同步；CMS 端保存期限提案 90 天（CMS 任務）                                                                                                                                 | 單人局沒有投影表（ops_runs 不存在），所以 'run' 列不再寫入                                          |
| Directus ana\_\*（4 個）                            | Directus                | 分析結果（每 10 分鐘或每小時同步）                            | CMS 同步                       | 固定或每日                       | 可重建                                                            | CACHE  | 維持                                                                                                                                                                                                                    | ana_topic_trend 只保留近 90 天                                                                      |
| Directus ka_cms_migrations / ka_cms_access_reports  | Directus                | CMS 權限遷移與每次啟動的檢查報告                              | CMS 啟動                       | 每次 CMS 啟動 1 列（報告）       | 目前永久                                                          | TTL    | 提案：啟動報告保留 90 天、遷移紀錄永久（CMS 任務實作）                                                                                                                                                                  | infra/directus/checks/retention_report.sql 可量測                                                   |
| directus_activity / directus_revisions              | Directus 系統           | CMS 每次編輯的活動與修訂                                      | Directus                       | 每次編輯                         | 目前沒有設定（RETENTION_ENABLED 預設 false），會無限成長          | TTL    | 提案：RETENTION_ENABLED=true、ACTIVITY_RETENTION=90d、REVISIONS_RETENTION=30d、FLOW_LOGS_RETENTION=30d（Directus 官方設定，由 Directus 自己的排程刪除；不直接刪系統表；需 CMS 任務改 services/cms/src/directus-env.ts） | Directus 官方文件 Configuration › Logging › Log Retention                                           |
| directus_sessions                                   | Directus 系統           | CMS 登入工作階段                                              | Directus                       | 每次登入                         | 依 REFRESH_TOKEN_TTL 過期                                         | TTL    | 維持；過期列數以 retention_report.sql 確認                                                                                                                                                                              | Directus 設定                                                                                       |
| directus_files / directus_users / directus_roles 等 | Directus 系統           | 檔案中繼資料、員工帳號、權限                                  | Directus                       | 很少                             | 永久                                                              | KEEP   | 維持                                                                                                                                                                                                                    |                                                                                                     |
| Durable Object：room-do                             | Durable Objects Storage | 對戰房間進行中狀態                                            | services/realtime              | 每場對戰                         | 結束且沒有待重送結算後 24 小時刪除，只留墓碑（closed）            | TTL    | 本 PR（DBL-04）                                                                                                                                                                                                         | room-do.test.ts；結果在遊戲資料庫結算                                                               |
| Durable Object：matchmaker（queue-v2）              | Durable Objects Storage | 排位排隊                                                      | services/realtime              | 排隊中玩家                       | 離隊或配對後刪除                                                  | TTL    | 維持                                                                                                                                                                                                                    |                                                                                                     |
| Durable Object：ticket-guard                        | Durable Objects Storage | 連線票證防重放                                                | services/realtime              | 每張票證                         | 票證過期後刪除                                                    | TTL    | 維持                                                                                                                                                                                                                    |                                                                                                     |
| R2 quizman-media-staging（媒體）                    | R2                      | 題目圖片（內容雜湊檔名）                                      | CMS 媒體處理                   | 隨題庫成長                       | 永久（被不可變版本引用）                                          | KEEP   | 維持                                                                                                                                                                                                                    |                                                                                                     |
| R2 archive/solo_answers/v1/                         | R2                      | 舊的作答明細封存（Owner 已取消封存）                          | 已移除（jobs/archive.ts 刪除） | 不再新增                         | 既有檔案待清理                                                    | REMOVE | 本 PR 停止寫入；清理計畫：Owner 核對 ops.archive_batches 清冊後只刪此前綴，不刪整個 bucket                                                                                                                              | OWNER_SETUP_REQUIRED.md                                                                             |
| R2 quizman-cms-media                                | R2                      | CMS 原圖與報表 CSV                                            | CMS                            | 隨上傳                           | 永久                                                              | KEEP   | 提案：未被任何題目版本或報表引用的檔案先列報告，Owner 核准後清理（CMS 任務）                                                                                                                                            | retention_report.sql 列出未引用檔案（只讀）                                                         |
| R2 quizman-backups                                  | R2／備份                | 每日加密備份（遊戲＋CMS），只供災難復原                       | services/backup                | 每天 2 個檔                      | 每日 14 份、每週（週日）8 份、每月（1 日）6 份；到期刪除          | TTL    | 本 PR（新增每週輪替）                                                                                                                                                                                                   | 財務稽核依遊戲資料庫的永久財務表，不依賴舊備份                                                      |
| Workers Logs                                        | Cloudflare              | Worker 執行紀錄                                               | Cloudflare                     | 每個請求取樣                     | 依 Cloudflare 方案                                                | TTL    | 維持                                                                                                                                                                                                                    | 程式不記錄 service_role、權杖或答案                                                                 |
| 記憶體快取（variant-cache、config-provider）        | Worker 記憶體           | 題目與設定快取                                                | API Worker                     | 每個執行個體                     | Worker 重啟即清空                                                 | CACHE  | 維持                                                                                                                                                                                                                    |                                                                                                     |
| Directus ka_question_imports / ana_reports          | Directus                | 題目匯入暫存（含整份 CSV）與自訂分析報表（CSV 存在 CMS 媒體） | CMS 編輯                       | 每次匯入或報表                   | 目前永久                                                          | TTL    | 提案：匯入完成 30 天後刪除 csv 內容；報表與其 CSV 檔 90 天（CMS 任務實作）                                                                                                                                              | 不含玩家個資（報表是彙總）                                                                          |
