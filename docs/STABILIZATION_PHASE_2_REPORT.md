# 第二階段穩定化報告（2026-12-11）

分支：`work/v15-phase2-handoff`（從 `audit/v15-stabilization` 72f8947 開出）。沒有合併、沒有 force push、沒有部署。
狀態用語：PASS / PARTIAL / FAIL / NOT IMPLEMENTED / NOT VERIFIED；「Owner」欄寫 OWNER ACTION REQUIRED 的項目。

## 環境

| 項目                   | 值                                               |
| ---------------------- | ------------------------------------------------ |
| OS                     | Linux 6.18（雲端容器，非 Owner 的 Windows 電腦） |
| Node / pnpm / npm      | 22.23.5 / 10.34.9 / 10.9.9                       |
| PostgreSQL             | 16.15，本機 `127.0.0.1:54329`，只放測試資料庫    |
| Docker、Expo 實機、iOS | 不可用；沒有執行                                 |
| 日期                   | 2026-12-11                                       |

## 提交

| Commit   | 內容                                                                          | 規格項目                 |
| -------- | ----------------------------------------------------------------------------- | ------------------------ |
| 7684dce  | DB 測試建立角色時的競態（advisory lock）；設定矩陣排序與 212/22 一致          | A07、附錄 B              |
| 1b99c4e  | Owner 提供的 App 圖示、啟動畫面、名稱「QuizMan 考考你」、素材權利紀錄         | NEW-UI-01                |
| 4205838  | 題目版本依內容識別、子項 id 跟著變、舊 id 配新內容拒絕（遷移 0009、ADR 0017） | B01 / KI-REV-01          |
| ea5e7ac  | 選題與題池健康只用有效期內的題目；單人局結算明細存檔，重開可看（0010）        | B05、B07 / KI-REV-06、07 |
| 784e668  | 退款比購買先到時保留，購買到時記為已退款且不發放（0011）                      | B02 / KI-REV-05          |
| 1d6b56b  | 單人打字答案 30 天後清空、刪帳立即清空（0012）                                | B12 / KI-SEC-04          |
| f3c9116  | 伺服器端戰績、成就、里程碑、`GET /me/stats`、`GET /me/achievements`（0013）   | NEW-PROF-01/03/04/05     |
| 7d8e8fe  | 個人頁顯示戰績、成就、里程碑                                                  | NEW-UI-03（部分）        |
| （本次） | 文件：A03 狀態校正、PR 整理、Owner 設定與決策、本機交接、本報告               | A03、A04、A05            |

## 實際執行的測試（2026-12-11，最後一輪）

| 指令                                       | 結果                                                                                      |
| ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `pnpm format:check` / `lint` / `typecheck` | 通過                                                                                      |
| `pnpm test`                                | 157 通過（invite-web 3、game-engine 70、question-bank 9、shared 27、realtime 37、api 11） |
| `pnpm test:db`                             | 10 個檔案、63 通過（基準 44）                                                             |
| `pnpm config:coverage`                     | 通過，212 讀取 / 22 未讀                                                                  |
| mobile `tsc --noEmit` / `vitest run`       | 通過 / 36 通過（基準 32）                                                                 |
| Directus `ka-publish` node tests           | 5 通過（基準 4）                                                                          |

沒有執行：`pnpm simulate`、`scripts/smoke-game.mjs`（需要 Docker 版完整環境）、任何實機或雲端測試。

## 工作包狀態

| 項目                      | 狀態                           | 說明                                                                                               | Owner                        |
| ------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------- | ---------------------------- |
| A01 分支與 PR 盤點        | PASS                           | 一直線、無分岔；見 `PR_TRIAGE.md`                                                                  | 合併決定                     |
| A02 完整規格與 exports    | NOT IMPLEMENTED                | 開發用 AI 無法讀取 Owner 電腦；v1.5 全文、25 項 Phase 2、提案分支都不在 GitHub                     | OWNER ACTION REQUIRED        |
| A03 文件狀態校正          | PASS                           | T04-03、T05-01、T05-V15-01 → PARTIAL；票證 30 秒；KI-REV-03 更新；private 說法修正                 | 30 秒待核准                  |
| A04 文件更新              | PARTIAL                        | 受影響文件已更新；TEST_PLAN、DEVICE_TEST_PLAN、README 尚未逐項檢查                                 |                              |
| A05 ADR 決策表            | PASS                           | `OWNER_DECISIONS.md`                                                                               | 全部待決定                   |
| A06 提案規則比較          | NOT IMPLEMENTED                | 提案分支不在遠端                                                                                   | OWNER ACTION REQUIRED        |
| A07 CI、分支保護          | PARTIAL                        | 本機全套通過；GitHub 分支保護 API 403                                                              | GitHub 方案                  |
| B01                       | PARTIAL                        | 本機 DB 測試 10 項（編輯、重播、衝突、併發發布、rollback）；staging 未驗                           |                              |
| B02                       | PARTIAL                        | 兩種順序與 10 組併發通過；官方 offer code 需 sandbox                                               | RevenueCat、商店帳號         |
| B03 依賴與 CVE            | NOT VERIFIED                   | 本次未重掃；PG18 大版本暫緩（`PR_TRIAGE.md`）                                                      |                              |
| B04 Idempotency           | PARTIAL                        | 沿用既有；ADR 0014 待決定                                                                          | 待決定                       |
| B05 題池                  | PARTIAL                        | 有效期已接上；審核時效需 manifest 加旗標；配額仍只在排程時檢查                                     |                              |
| B06 資源政策              | NOT VERIFIED                   | 本次未動                                                                                           |                              |
| B07                       | PASS（本機）                   | 重開後回傳同一份結算明細，不重複發獎                                                               |                              |
| B08 排位交接 / 房間持久化 | PARTIAL                        | 程式與單元測試已有；真實 eviction 未驗                                                             | ADR 0015                     |
| B09–B11、B13–B15          | NOT VERIFIED / NOT IMPLEMENTED | 本次未動；B13 依提案分支                                                                           |                              |
| B12                       | PARTIAL                        | 30 天清除與刪帳已測；天數待 Owner 確認                                                             | 待確認                       |
| C（UI）                   | PARTIAL                        | 只做了圖示／啟動畫面與個人頁戰績區；沒有截圖（無實機）                                             |                              |
| D NEW-PROF-01             | PARTIAL                        | 場次、題數、答對、正確率、勝敗和、最高分／關數、遊玩時間、三星數；連勝、最高 combo、收藏進度尚未做 |                              |
| D NEW-PROF-02             | NOT IMPLEMENTED                | 既有 `GET /me/history` 未分頁、未分賽季                                                            |                              |
| D NEW-PROF-03/04          | PARTIAL                        | 定義、白名單條件、隱藏、進度、一次性授予、里程碑；獎勵為 null                                      | 獎勵與門檻                   |
| D NEW-PROF-05             | PARTIAL                        | 同交易、唯一授予鍵、backfill；作廢扣回未做                                                         | 作廢政策                     |
| D NEW-PROF-06–09          | NOT IMPLEMENTED                | 展示櫃、9 星徽章、裝扮、Directus 管理                                                              | 9 星規則在 v1.5 全文         |
| E、F、G、H、I             | NOT VERIFIED / NOT IMPLEMENTED | 本次未動；G 需要真人審題，I 需要帳號與預算                                                         | 見 `OWNER_SETUP_REQUIRED.md` |

## 剩餘 blocker（OWNER ACTION REQUIRED）

1. 提供 `C:\Projects\quizman-exports\2026-12-10\`、完整 v1.5 企劃，並把 `proposal/v15-room-rules` 推上 GitHub。
2. 決定 PR 合併順序（`PR_TRIAGE.md`）與 `OWNER_DECISIONS.md` 的 13 項。
3. 開立 `OWNER_SETUP_REQUIRED.md` 列出的帳號；在那之前不能做 staging、實機、IAP、雲端壓測。
