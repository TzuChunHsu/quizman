# 正式環境監控與告警（2026-12-11）

這份文件列出上線後要看的指標、告警門檻和查法。所有查詢都是唯讀，可用 `ka_ops_reader` 角色或 Supabase SQL 編輯器執行。
設定 Cloudflare 或 Supabase 的告警需要 Owner 在各自的主控台操作；這裡不需要任何新的付費服務。

門檻是依本機量測與方案上限推算的起始值（`docs/PERFORMANCE_BENCHMARK.md`、`docs/CAPACITY_AND_COST_MODEL.md`），上線兩週後應依真實數據調整。

## 1. 排程（cron）健康

排程每分鐘醒來一次，先用一句查詢看有沒有事要做，再只執行到期或有工作的步驟；各步驟多久執行一次見 [SERVER_LOAD.md](SERVER_LOAD.md#排程)。結果寫在 `ops.job_runs`（migration 0027），所以某一步驟的 `last_finished_at` 可能是幾十分鐘前，那是正常的；`scheduler` 這一列才是每分鐘更新。在 0027 套用前，排程照常執行但沒有租約與紀錄，Workers 日誌會出現 `scheduled tick without lease: apply migration 0027 (ops.job_runs)`。

```sql
SELECT name, last_status, last_finished_at, last_duration_ms, consecutive_failures, last_error, last_result
FROM ops.job_runs ORDER BY name;
```

| 告警             | 條件                                                                           | 嚴重度 | 處理                                                               |
| ---------------- | ------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------ |
| 排程停擺         | `scheduler` 的 `last_finished_at` 超過 10 分鐘前                               | 高     | 看 Workers 日誌的 `scheduled` 紀錄與錯誤；確認 cron trigger 仍存在 |
| 單一步驟連續失敗 | 任一列 `consecutive_failures >= 3`；日誌 `scheduled task <名稱> keeps failing` | 高     | 看 `last_error`；結算掃描（sweepRuns）失敗會讓閒置的局無法結算     |
| 排程超時         | 日誌 `scheduled tick over budget` 每小時超過 5 次                              | 中     | 表示積壓；看 `last_result` 的刪除數量，必要時調整批次              |
| 上一輪尚未結束   | 日誌 `scheduled tick skipped: previous tick still holds the lease` 連續出現    | 中     | 某一步驟跑太久；租約 5 分鐘後會自動釋放                            |
| 分析落後         | `analytics.job_state` 的 `cursor_at` 落後現在超過 30 分鐘                      | 低     | 分析不影響玩家；看 `last_result.caughtUp`                          |

## 2. 資料庫

```sql
-- 連線：quizman_api 角色上限 40
SELECT usename, state, count(*) FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1, 2 ORDER BY 1, 2;
-- 最久的交易與等待鎖的連線
SELECT pid, usename, state, now() - xact_start AS tx_age, wait_event_type, wait_event, left(query, 120)
FROM pg_stat_activity WHERE xact_start IS NOT NULL ORDER BY xact_start LIMIT 10;
-- 成長最快的表與膨脹
SELECT relname, n_live_tup, n_dead_tup, last_autovacuum, pg_size_pretty(pg_total_relation_size(relid))
FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 15;
SELECT pg_size_pretty(pg_database_size(current_database()));
```

| 告警         | 條件                                                                | 嚴重度 | 處理                                                         |
| ------------ | ------------------------------------------------------------------- | ------ | ------------------------------------------------------------ |
| 連線接近上限 | `quizman_api` 連線數 ≥ 32（上限 40 的 80%）持續 5 分鐘              | 高     | 先找長交易與鎖等待，不要直接調高上限或逾時                   |
| 長交易       | 任何交易超過 5 秒；`idle in transaction` 超過 20 秒會被角色設定中止 | 高     | 看 `query` 欄；遊戲交易應在 100 ms 內                        |
| 鎖等待       | `wait_event_type = 'Lock'` 的連線持續超過 10 秒                     | 高     | 常見原因見 `DATABASE_SCALABILITY_AUDIT.md` 的信件領取與追回  |
| 資料庫大小   | Free：超過 400 MB（上限 500 MB）；Pro：超過 6.5 GB（內含 8 GB）     | 中     | 先看清理是否正常（§1），再依 `DATA_RETENTION_POLICY.md` 決定 |
| 死列比例     | `n_dead_tup / n_live_tup > 0.3` 且表大於 100 MB                     | 中     | 通常是 `ops.rate_limits`；看 autovacuum 是否跟得上           |
| 慢查詢       | Supabase Query Performance 頁面中平均超過 50 ms 的遊戲查詢          | 中     | 用 `EXPLAIN (ANALYZE, BUFFERS)` 加實際參數查看               |

Supabase 主控台另外提供：CPU、記憶體、磁碟 IO 預算（Nano/Micro 有 IO 突發額度，用完會變慢）、流出流量與 MAU。Free 方案
在 1 週無活動後會暫停專案，上線前要確認方案。

## 3. Workers 與 Hyperdrive

| 指標                        | 來源                         | 告警門檻                                                   |
| --------------------------- | ---------------------------- | ---------------------------------------------------------- |
| `quizman-api` 錯誤率（5xx） | Workers Metrics              | 5 分鐘內超過 1%                                            |
| `quizman-api` P99 延遲      | Workers Metrics（Wall time） | 超過 1 秒持續 10 分鐘                                      |
| CPU 時間 P99                | Workers Metrics              | Free 方案上限每請求 10 ms，接近 8 ms 就要升級 Workers Paid |
| 日誌 `unhandled error`      | Workers Logs                 | 每 5 分鐘超過 10 筆                                        |
| Hyperdrive 查詢量           | Hyperdrive Metrics           | Free 方案每天 10 萬次查詢；超過 7 萬次就要處理             |
| Hyperdrive 連線與等待       | Hyperdrive Metrics           | 連線長時間在上限、等待時間上升                             |
| 每日請求量                  | Workers Metrics              | Free 方案每天 10 萬次請求；Paid 每月內含 1,000 萬次        |

Workers Logs 從 2026-12-01 起依 Observability 價格計費，取樣率要先決定（建議 10%，錯誤 100%）。

## 4. Durable Objects（排位與房間）

| 指標                                  | 來源                    | 告警門檻                                                               |
| ------------------------------------- | ----------------------- | ---------------------------------------------------------------------- |
| Matchmaker 單次 tick 耗時             | `quizman-realtime` 日誌 | 超過 200 ms（本機 5,000 人排隊為 5.2 ms，見 PERFORMANCE_BENCHMARK §4） |
| 排位平均等待時間                      | 遊戲分析（待補）        | 超過 60 秒                                                             |
| DO 請求數、持續時間（GB-s）、寫入列數 | Cloudflare DO Metrics   | 超過方案內含量的 80%（見 CAPACITY_AND_COST_MODEL §2）                  |
| DO 錯誤（例外、超過記憶體）           | Cloudflare DO Metrics   | 任何持續的錯誤                                                         |
| 對戰結算被拒                          | `ops.settlement_inbox`  | 出現 `status = 'REJECTED'` 的列（每列都要查原因）                      |

## 5. 費用

在 Cloudflare 與 Supabase 主控台都設定帳單通知（兩者都免費）：

- Cloudflare：Billing → Notifications，設定每月用量通知；QuizMan 與 Songla 共用帳號，通知看的是整個帳號。
- Supabase：Organization → Billing；Pro 方案預設開啟 Spend Cap，保持開啟就不會產生超額費用（超過會被限制而不是收費）。

## 6. 每週檢查

1. `ops.job_runs` 全部 `OK`，`consecutive_failures = 0`。
2. 資料庫大小與前週比較，換算每日成長，對照 `CAPACITY_AND_COST_MODEL.md`。
3. Supabase 流出流量與方案額度（每日完整備份也算在內，見 `CAPACITY_AND_COST_MODEL.md` §7）。
4. 前十大的表與死列。
5. Workers 與 DO 用量對照方案內含量。

## V4 quota snapshot

`psql -X -v ON_ERROR_STOP=1 -f tools/db-inventory/health.sql` with a read-only connection reports sizes, autovacuum, old transactions and WAL of one database. Use `python3 tools/db-inventory/usage_report.py SNAPSHOT.json` with provider usage and matching quota time windows. For example, a snapshot can contain `{"backup_age_hours":{"usage":32,"limit":36,"period":"hours since last verified backup"}}`. The tool reports warning at 70%, high at 85%, stale backup at the 36-hour threshold when supplied, and explicitly marks missing metrics unmeasured. Supply logical database and physical disk metrics separately. For media errors, growth or backlog, use an agreed operational ceiling in place of a provider quota. Cloudflare account snapshots include shared subscriptions; read the account charts without using other projects as test targets.

This manual evaluator creates no database writes. Existing provider dashboards or a read-only export can feed it. Live usage, automatic delivery and operator escalation still require the permitted account or integration.
