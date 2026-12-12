# ADR 0023 — P0 資料庫最小化 V2：只保留玩家看得到、需要對帳、需要申訴的資料

- 狀態：proposed（程式已寫好並通過本機測試，PR 未合併；正式環境未套用）
- 日期：2026-12-12
- 依據：Owner 2026-12-12「QuizMan — P0 Database Minimization, Performance & Cost Optimization V2」
- 前一版：[ADR 0022](0022-bounded-solo-plan-lifecycle.md)、PR #10（migration 0029、0030）
- 審計：[DB_MINIMIZATION_AUDIT.md](../DB_MINIMIZATION_AUDIT.md)；遷移：[DB_MINIMIZATION_MIGRATION_PLAN.md](../DB_MINIMIZATION_MIGRATION_PLAN.md)

## 背景

PR #10 已經讓「只在遊戲中使用」的資料（題目計畫、作答明細、對戰計畫、報價、計數、事件）在用途結束後刪除。
剩下會一直長大的是三類：

1. **每局、每場一列的歷史**：`solo_runs`、`matches`、`match_players`、`rating_history` 永久保存，但玩家只看得到最近的戰績，
   排位頁的最高分與連勝每次都從 `rating_history` 重算。
2. **出題曝光**：`question_exposures` 用 30 天時間窗，答得越多的玩家留越多列，上限由設定值決定，清除與讀取的上限不一致。
3. **客服工單**：App 內建客服表單寫入 `ops.support_requests`，但 Owner 決定改用 Email。

另外 `/internal/settlements` 的重播依賴 `match_plans`，計畫刪除後重送同一場結算會被當成未知對戰。

## 決定

| ID    | 決定                                                                                                                                                                                                                                                                                          |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0-02 | 結算重播改讀永久的結算收據 `ops.settlement_inbox`；沒有計畫也沒有收據才回 `NOT_FOUND`。對戰 id 重複使用也查收據。                                                                                                                                                                             |
| P0-03 | 排位摘要放在 `game.ratings`（`peak_rating`、`current_win_streak`、`best_win_streak`），逐場變化放在 `game.match_players`（`rating_before`、`rating_after`、`rating_delta`）。0031 之後不再寫 `rating_history`。Elo 公式、輸贏判定、獎勵與排行榜排序都沒有改。                                 |
| P0-04 | 戰績 API 只回每位玩家最新 20 局單人與 20 場對戰，且都在 30 天內。每 5 分鐘的排程把沒有任何玩家保留的整列刪除；共用的對戰只要還有一位參與者保留就不刪；結算後 7 天內、有申訴或保留標記、題目計畫或作答明細還在、取消且未退款、主題局還沒有分析事實的，一律不刪。刪除對戰時寫入投影 TOMBSTONE。 |
| P0-05 | 刪除整列 `solo_runs` 之前，先把依賴它的讀取改走別處：管理員退款讀 `economy.entry_spends`；訪客信件資格讀 `game.profiles.first_finished_run_at`；分析的第幾次挑戰同時計入分析事實表。                                                                                                          |
| P0-06 | App 內客服改成寄 Email 到 Codegi Studio 的公開信箱。`POST /v1/support` 回 `MODE_DISABLED`（`reason: SUPPORT_MOVED`、`contactEmail`），撤銷執行角色寫入 `ops.support_requests` 的權限。檢舉與封鎖保留。                                                                                        |
| P0-08 | 出題曝光改成固定筆數：每人最新 200 筆，主題難度另留最新 100 筆；設定上限同步改為 `recentGlobal ≤ 200`、`recentPerTopic ≤ 100`，有等價測試。90 天保底不變。                                                                                                                                    |
| P0-11 | 過期未使用的報價 24 小時後刪除（原 7 天）；已被扣款參照的開局報價不刪。                                                                                                                                                                                                                       |

資料庫用 RESTRICTIVE 刪除政策把「結算 7 天內不可刪」寫死在 0031，程式錯了也刪不到。

## 沒有做的（需要 Owner 決定或不在本次範圍）

- `analytics.topic_runs` 改成每日彙總：會改變「首次挑戰玩家」等指標定義（V2-OD-03）。
- `rating_history` 表本身的 DROP：屬於 Contract 階段，要等 0031 在正式環境跑過、確認沒有讀取端（V2-OD-06）。
- `stat_events` 和結算收據合併：要改統計的冪等鍵，風險與收益不成比例，本次不做。
- 未結案客服工單的遷移與 Directus 集合的移除：要 Owner 決定（V2-OD-05）；Directus 檔案屬於 CMS 修復任務，本次不動。
- DBL-10..13 的政策沒有混進本次。

## 後果

- 好處：每位玩家的歷史有上限（局、場、曝光都是固定筆數），資料庫大小在第 24 個月估計比 V1 少約 40–50%（[成本模型](../DB_MINIMIZATION_COST_MODEL.md)，ESTIMATED）。
- 代價：玩家看不到 30 天前或第 21 筆以前的戰績（Owner 要求）；舊版 App 的客服畫面會顯示「此功能暫時關閉」。
- 每題的查詢次數與回傳量沒有降低（本機量測約 20 次、8 KB，[量測](../DB_MINIMIZATION_BENCHMARK.md)），Phase 7 的目標未達成。
- 部署順序：先部署 API，再套用 0031。程式在 0031 之前照舊運作（`minimizationV2Available` 檢查欄位，測試涵蓋）。

## 補充（Owner 2026-12-12 決定，遷移 0032）

- **主題紀錄（V2-OD-03）**：`analytics.topic_runs` 改成保留 30 天，之後凍結進每人每日彙總 `analytics.topic_player_daily` 與每人計數 `topic_player_tiers`、`topic_players`。所有主題指標與趨勢逐項相同（測試證明），每月不重複人數不是每日相加。主題排行榜取消，移除是後續步驟。
- **刪除權限（DBL-10）**：遊戲 API 角色 `ka_api` 不再能 DELETE `solo_runs`、`matches`、`match_players`、`rating_history`、`personal_bests`、`player_stats`、`settlement_inbox`。歷史清除改呼叫 `cleanup.purge_solo_runs`、`cleanup.purge_matches`：兩個 SECURITY DEFINER 函式，擁有者是不能登入、不繞過 RLS 的 `ka_cleanup`，只對四張表有 DELETE；函式自己重驗結算 7 天以上、保存期限、未結的檢舉與客服、資料保留、未退款、分析已計入，每次最多 1000 筆。資料庫另有 RESTRICTIVE 政策把 7 天下限寫死。
- **備份（V2-OD-07）**：維持方案 A，Free 方案每日加密備份到 R2；可在 Owner 電腦執行，關機後補跑，雲端只留免費的逾時警示。升級 Pro 後再評估 D。
- **客服（V2-OD-04、05）、`rating_history`（V2-OD-06）**：等正式環境確認後再做，見 `OWNER_DECISIONS.md` #16–#18。
- 部署順序同 0031：先部署 API，再套用 0032。新程式在 0032 之前照舊（`playerAggregateAvailable`、`cleanupRoleAvailable` 檢查）。
