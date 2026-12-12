# P0 資料庫最小化 V2：遷移計畫（DB_MINIMIZATION_MIGRATION_PLAN）

最後更新：2026-12-12 · 遷移 `supabase/migrations/0031_p0_minimization_v2.sql` · 決策：[ADR 0023](adr/0023-p0-database-minimization-v2.md)

## 1. 原則

- **只往前**：已套用、有檢查碼的 0001–0030 沒有改；V2 的資料庫變更全在 0031。
- **Expand → Backfill → Verify → Switch → Contract**，每一步都能停在原地，程式在每一個中間狀態都照常運作。
- 沒有 `DROP TABLE`、`DROP COLUMN`、`DROP … CASCADE`；正式環境不執行 `VACUUM FULL`。
- 遷移本身不刪任何一列。刪除由排程以小批次、短交易、`FOR UPDATE SKIP LOCKED`、全域清除鎖進行，資料庫的 RESTRICTIVE 政策另外擋住結算 7 天內的列。

## 2. 五個階段

| 階段     | 做什麼                                                                                                                                                                                       | 在哪裡                                                             | 可否回退                                                                                |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Expand   | `ratings` 加 `peak_rating`、`current_win_streak`、`best_win_streak`；`match_players` 加 `rating_before/after/delta`；`profiles` 加 `first_finished_run_at`；`matches(settled_at)` 索引       | 0031                                                               | 新欄位可留著不用；舊程式不讀它們                                                        |
| Backfill | 由 `rating_history`（依 `ended_at, match_id` 排序）算出最高分與連勝；逐場評分變化；每位玩家第一次完成單人局的時間                                                                            | 0031，同一交易                                                     | 同上                                                                                    |
| Verify   | 每一列重算比對；不一致、目前連勝大於最佳連勝、最佳連勝大於勝場，就 `RAISE EXCEPTION`，整個遷移回滾                                                                                           | 0031，同一交易；`minimization-v2.db.test.ts` 比對 API 回應前後相同 | 失敗就不會套用                                                                          |
| Switch   | 程式偵測 0031（`minimizationV2Available`：`match_players.rating_delta` 存在）後：結算寫新欄位、不寫 `rating_history`；戰績與排位頁讀新欄位；報價 24 小時；歷史清除開始執行；撤銷客服寫入權限 | API 程式＋0031                                                     | 回退方式見 §4                                                                           |
| Contract | 停用並最終移除 `rating_history` 表與 `ops.support_requests` 的寫入路徑、Directus 客服集合                                                                                                    | **不在本次**                                                       | 需 Owner 決定（V2-OD-05、V2-OD-06），且要等 0031 在正式環境跑過一段時間、確認沒有讀取端 |

## 3. 部署順序

1. 合併 PR（Owner 核准後；合併到 main 會由 Workers Builds 自動部署 API）。
2. 確認新 API 已部署（`/health` 的版本或 Workers 部署紀錄）。新 API 在 0031 之前的行為和舊 API 相同，只有 `POST /v1/support` 已改回 `SUPPORT_MOVED`。
3. 依 [DB_MINIMIZATION_DEPLOYMENT_REPORT.md](DB_MINIMIZATION_DEPLOYMENT_REPORT.md) 的閘門（Project Ref、備份與檢查碼、還原測試）後，在 Supabase SQL 編輯器套用 `supabase/bundle/apply_migrations.sql`（`pnpm db:bundle` 產生，已包含 0031；已套用的檔案會跳過）。
4. 執行 `supabase/checks/security_validation.sql`。
5. 觀察 `ops.job_runs` 的排程結果：`historyPurge` 的 `runsDeleted`、`matchesDeleted`、`busy`；第一輪會刪除最多，之後每 5 分鐘一頁（500 位玩家、最多 10 頁、6 秒預算）。

**不可以反過來**：舊 API 加上 0031 時，舊結算仍寫 `rating_history`、不更新新欄位，排位頁的連勝會落後。若已經發生，重新部署新 API 後，用 0031 同樣的回填查詢重算即可（需另寫一次性 SQL，由 Owner 執行）。

### 0032（Owner 2026-12-12 決定）

0032 建立主題每人每日彙總與專用清理角色，並撤銷遊戲 API 對七張歷史表的 DELETE。順序同 0031：**先部署 API，再套用 0032**。

- 新 API 在 0032 之前照舊：以 `to_regclass` 與 `to_regprocedure` 判斷，沒有新表就沿用舊算法，沒有清理函式就用舊的 DELETE。
- 0032 套用時回填所有現有的 `topic_runs` 到每人每日彙總，並在同一交易驗證總數相同，不同就整個回滾。
- 舊 API 加上 0032：歷史清除的 DELETE 會被拒絕（權限不足），排程記錄錯誤但不會刪錯資料；重新部署新 API 即恢復。
- `topic_runs` 不會在套用時刪除；套用後由每 5 分鐘的分析排程每天凍結一天，凍結後才刪那一天的列。

## 4. 回退

| 狀況                        | 做法                                                                                                                                                                                                                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0031 套用失敗               | 交易回滾，資料庫維持 0030；程式照舊運作。                                                                                                                                                                                                      |
| 0032 已套用，需要回到舊程式 | 舊程式的歷史清除會因權限不足而失敗（不會刪資料），主題指標讀 `topic_runs`，已凍結的日子會少算。建議直接部署新程式；若必須暫時回退，可由 Owner 執行 `GRANT DELETE ON game.solo_runs, game.matches, game.match_players TO ka_api;`，之後再撤銷。 |
| 0031 已套用，需要回到舊程式 | 不建議：舊程式不更新新欄位，也會重新寫 `rating_history`。若必須回退，回退 Worker 版本即可停止歷史清除（`ops.runtime_flags` 沒有清除開關），之後再部署新程式並重算新欄位。新欄位與政策可以留著，不需要逆向遷移。                                |
| 清除刪錯                    | 刪除是永久的。防線：結算 7 天內不可刪（資料庫政策）、爭議與保留標記、每日備份。還原步驟見 [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)。                                                                                                       |

## 5. 正式環境套用前的檢查清單

- [ ] 確認 Project Ref 是 QuizMan 的 Supabase 專案（不是 Songla）。
- [ ] `SELECT name FROM public.schema_migrations ORDER BY name;` 確認已套用到 0030（PR #10 的 0029、0030 也要先套）。
- [ ] 有一份當天、檢查碼驗證過的備份，且做過一次還原測試。
- [ ] 新 API 已部署。
- [ ] 套用時段避開排位開放時間（套用時 `ratings` 會被短暫鎖住）。
- [ ] 套用後執行 `security_validation.sql`，並查看 `ops.job_runs`。
