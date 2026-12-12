# 移除 rating_history 與舊客服表：操作說明

Owner 決定（2026-12-12，`OWNER_DECISIONS.md` #3、#4）：`game.rating_history` 在 0031 於正式環境驗證後移除；`ops.support_requests`
在開放中的案件處理完後移除。這兩張表的移除 migration 已經寫好並測過，但**刻意不放在 `supabase/migrations`**，所以
`pnpm db:migrate` 與 `supabase/bundle/apply_migrations.sql` 都不會執行它。

| 檔案                                                                    | 用途                                                                                                 |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `supabase/prepared/0036_retire_rating_history_and_support_requests.sql` | 移除兩張表；把 0032、0034 的三個清除函式換成不讀這兩張表的版本                                       |
| `supabase/checks/support_requests_open_review.sql`                      | 唯讀：列出還沒結案的客服單與需要先處理的旗標                                                         |
| `supabase/checks/retire_tables_precheck.sql`                            | 唯讀：七項檢查，全部 `passed = true` 才可以移除                                                      |
| `services/api/test/retire-prepared.db.test.ts`                          | 在本機 PostgreSQL 驗證：有開放客服單或峰值不足時拒絕執行；執行後排程、刪帳、排位結算、安全檢查都正常 |

## 為什麼現在不執行

- 正式環境目前只確認到 0026；0027 之後是否套用未確認（見 `DEPLOYMENT_REPORT`）。
- 0031 套用後，排位摘要要在正式資料上驗證過（峰值、連勝、勝負、賽季）。
- 客服單要先由 hello@codegi.org 處理完，且信箱要先確認能收信。
- 移除不能復原，必須先有可還原的備份。

## Owner 步驟（依序）

1. 確認 API 已部署到含 `supportRequestsPresent()` 的版本（本整合 PR 合併並部署後即是）。舊版 API 在表移除後，刪帳流程會出錯。
2. 依 `DISASTER_RECOVERY.md` 做一次備份，並在另一個資料庫實際還原成功。
3. 確認 0031、0032、0034 已套用：`SELECT name FROM public.schema_migrations ORDER BY name;` 應看到三者。
4. 在 Supabase SQL Editor 執行 `supabase/checks/support_requests_open_review.sql`，從 hello@codegi.org 回覆並結案每一張單（付款與安全案件優先），結案後把狀態改成 `CLOSED`。
5. 執行 `supabase/checks/retire_tables_precheck.sql`。預期七列全部 `passed = true`。任何一列是 false 就停在這裡，把結果交給工程。
6. 把 `supabase/prepared/0036_retire_rating_history_and_support_requests.sql` 移到 `supabase/migrations/`（若 0036 已被別的 migration 用掉，改用下一個空號），`pnpm db:bundle` 重新產生 bundle，走一般的 PR 與部署流程。
7. 套用後執行 `supabase/checks/security_validation.sql`，預期全部通過（觸發器檢查會顯示「2 expected (ticket table retired)」）。

## 檔案本身的保護

0036 開頭的檢查區塊在下列情況直接中止、不做任何變更：0031、0032 或 0034 沒有套用；任何一筆 `rating_history` 在
`match_players` 上沒有相同的分數變化；任何玩家的 `ratings.peak_rating` 低於歷史峰值；還有開放中的客服單。

## 風險與費用

- 風險：不可逆。舊客服單內容（已結案）會一起刪除；Owner 已決定改用 e-mail 並移除舊表。
- 費用：無。只減少資料庫空間。
