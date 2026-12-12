# P0 資料庫最小化 V2：部署報告（DB_MINIMIZATION_DEPLOYMENT_REPORT）

最後更新：2026-12-12 · 分支 `refactor/p0-database-minimization-v2` · 遷移 0031

## 結論

**正式環境部署：BLOCKED。** 本次沒有對任何正式或預備（staging）資料庫做寫入，沒有合併 PR，沒有建立或重建雲端資源，也沒有開通付費服務。

原因（依 V2 指示 Phase 13 的閘門）：

| 閘門                         | 狀態       | 說明                                                                                   |
| ---------------------------- | ---------- | -------------------------------------------------------------------------------------- |
| 正式資料庫憑證               | BLOCKED    | 這個工作環境沒有 Supabase 憑證，也不應在對話中索取。                                   |
| 確認 Project Ref             | BLOCKED    | 沒有憑證就無法連線確認；不猜測環境。                                                   |
| 備份與還原測試               | BLOCKED    | Supabase 目前在 Free 方案，沒有平台每日備份；當天的自建備份與還原測試需要 Owner 執行。 |
| PR 審查與合併                | 等待 Owner | 合併 main 會由 Workers Builds 自動部署 API，等於正式部署。                             |
| 真實付費購買測試             | 不執行     | 依指示不用真實付費測試。                                                               |
| App Store / Google Play 送審 | 不執行     | 依指示不提交正式版本。                                                                 |

## 已在本機完成的驗證

- 本機 PG16 從空資料庫套用 0001–0031，全部資料庫測試通過（34 個檔案、253 個測試）。
- 0030 → 0031 升級測試：先在 0030 寫入 7 場排位結算，升級後排位摘要與戰績 API 回應完全相同，下一場結算接續連勝。
- 單元測試、格式、lint、型別檢查、設定覆蓋、`pnpm db:bundle`、`deploy:check`、`runtime:smoke`、`simulate` 都通過。
- 手機端測試只在 CI 執行（本機缺 Expo 的 tsconfig）。

## 正式部署步驟（Owner 核准後才執行）

1. 確認 Supabase 專案是 QuizMan（Tokyo），不是 Songla。記下 Project Ref。
2. 做一份當天的完整備份，記錄檢查碼；在另一個空資料庫做一次還原，確認可用。
3. 查 `public.schema_migrations`，記下已套用到哪一個檔案（PR #10 的 0029、0030 也包含在這個 PR 裡；正式環境之前的套用進度沒有在本次確認）。
4. 審查並合併 PR；等 Workers Builds 部署完成，確認新 API 上線。
5. 在 SQL 編輯器套用 `supabase/bundle/apply_migrations.sql`（已套用的檔案會依檢查碼跳過，只套用尚未套用的）。
6. 執行 `supabase/checks/security_validation.sql`，結果應全部通過（含 0032 的 `cleanup.role_locked`、`cleanup.functions_locked`、`lifecycle.results_not_deleted_by_api`）。
7. 觀察 `ops.job_runs` 中 `historyPurge`、`lifecyclePrune` 的結果一天；抽查排位頁、戰績頁、結算重播。
8. 0031 跑過一段時間後，核對排位摘要（最高分、目前與最佳連勝、勝敗、賽季）和 `rating_history` 一致，Owner 再決定移除（OWNER_DECISIONS #18）。
9. 移除舊客服單前，在 SQL 編輯器執行唯讀的 `supabase/checks/support_requests_open_review.sql`，逐件處理 `needs_care` 為 true 的單（OWNER_DECISIONS #17）。
10. 把結果補進本文件的「正式部署紀錄」。

詳細階段與回退方式見 [DB_MINIMIZATION_MIGRATION_PLAN.md](DB_MINIMIZATION_MIGRATION_PLAN.md)。

## 正式部署紀錄

尚未部署。
