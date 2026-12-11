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

| Commit  | 內容                                                                                 | 規格項目                 |
| ------- | ------------------------------------------------------------------------------------ | ------------------------ |
| 7684dce | DB 測試建立角色時的競態（advisory lock）；設定矩陣排序與 212/22 一致                 | A07、附錄 B              |
| 1b99c4e | Owner 提供的 App 圖示、啟動畫面、名稱「QuizMan 考考你」、素材權利紀錄                | NEW-UI-01                |
| 4205838 | 題目版本依內容識別、子項 id 跟著變、舊 id 配新內容拒絕（遷移 0009、ADR 0017）        | B01 / KI-REV-01          |
| ea5e7ac | 選題與題池健康只用有效期內的題目；單人局結算明細存檔，重開可看（0010）               | B05、B07 / KI-REV-06、07 |
| 784e668 | 退款比購買先到時保留，購買到時記為已退款且不發放（0011）                             | B02 / KI-REV-05          |
| 1d6b56b | 單人打字答案 30 天後清空、刪帳立即清空（0012）                                       | B12 / KI-SEC-04          |
| f3c9116 | 伺服器端戰績、成就、里程碑、`GET /me/stats`、`GET /me/achievements`（0013）          | NEW-PROF-01/03/04/05     |
| 7d8e8fe | 個人頁顯示戰績、成就、里程碑                                                         | NEW-UI-03（部分）        |
| 7f2b255 | 文件：A03 狀態校正、PR 整理、Owner 設定與決策、本機交接、本報告                      | A03、A04、A05            |
| dc471ec | 歷史紀錄分頁（類型、模式、作答方式、賽季篩選）與 `GET /me/ranked` 排位摘要（0014）   | NEW-PROF-02              |
| 84f870e | 多裝置同時進房間、佇列、單人局只成功一個；鎖的交接與逾時回收測試                     | B09                      |
| 4ceed73 | 100 筆同時購買只成立一筆；同一金鑰重送 20 次結果一致                                 | T06-02                   |
| fc7631a | 單人局最高連對（0015，含回填）並顯示在個人頁                                         | NEW-PROF-01              |
| f72e7a5 | 文字題沒填比對規則時用規則集的 `text.defaultProfile`                                 | 附錄 B / KI-CFG-09       |
| cb09b27 | 邀請連結依 `room.inviteTtlMs` 到期，房號照常可加入（0016）                           | 附錄 B / KI-CFG-04       |
| 214e6b4 | 主題沒填作答模式時用 `topic.enabledAnswerModesDefault`                               | 附錄 B / KI-CFG-01       |
| 8efefaa | 題目超過審核時效（`pool.verificationDays`）不出題、發布時提醒（0017）                | B05 / KI-CFG-06          |
| 0ea021f | App「對局紀錄」畫面：單人／對戰分頁、載入更多、排位賽季摘要                          | NEW-PROF-02              |
| 7d09540 | TEST_PLAN、DEVICE_TEST_PLAN、README 更新                                             | A04                      |
| 260d869 | 即時連線入口測試（他房、過期、偽造、網址帶票）；台北跨日與 IDOR 測試                 | B10、B14                 |
| d7f6803 | `/v1` 16 KB、webhook 64 KB 請求大小上限                                              | B11                      |
| f5312ff | 資源政策切換以發布啟用時間為準，跨切換回復寫入帳本                                   | B06 / KI-REV-08          |
| 068859b | 本機整套 smoke（Linux）紀錄                                                          | A07                      |
| 88cbcec | 收藏進度（擁有／總數，依類型）放進戰績與個人頁                                       | NEW-PROF-01              |
| 0892b59 | 題庫 CSV 安全匯出（公式注入防護）、匯入錯誤標出列號                                  | G01                      |
| 2782325 | 獨立設定頁、每個開關附實際作用、音量與省流量模式接上、編輯個人資料分頁               | NEW-UI-03/04             |
| 8b6775e | 排行榜顯示自己的名次（`GET /me/leaderboard-rank`），公開榜與名次共用同一段篩選       | NEW-UI-10                |
| 30a456a | 0011、0013 新增的 4 張表補上強制 RLS 與 policy（migration 0018），測試檢查每張私有表 | B14                      |
| 7744d8f | 新版本啟用時進行中的局不受影響、舊報價失效、舊版 App 被擋；非數字協定標頭改為拒絕    | B14                      |

## 實際執行的測試（2026-12-11，最後一輪）

| 指令                                       | 結果                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `pnpm format:check` / `lint` / `typecheck` | 通過                                                                                       |
| `pnpm test`                                | 175 通過（invite-web 3、game-engine 74、question-bank 14、shared 27、realtime 45、api 12） |
| `pnpm test:db`                             | 12 個檔案、88 通過（基準 44）                                                              |
| `pnpm config:coverage`                     | 通過，218 讀取 / 16 未讀（剩下的都需要 Owner 決定或還沒有功能，見 KNOWN_ISSUES）           |
| `pnpm audit`（含 dev）                     | 沒有已知漏洞（2026-12-11）                                                                 |
| `node scripts/smoke-game.mjs`（本機整套）  | 通過：單人經典與主題、好友房重連、兩種排位都結算（`reports/smoke-2026-12-11-linux.md`）    |
| mobile `tsc --noEmit` / `vitest run`       | 通過 / 48 通過（基準 32）                                                                  |
| Directus `ka-publish` node tests           | 7 通過（基準 4）                                                                           |

沒有執行：任何實機或雲端測試、Directus 後台的發布端對端（`e2e-publish.mjs`，需要 Docker）。`pnpm simulate` 已重跑，結果與 `reports/simulation.md` 相同。

## 工作包狀態

| 項目                      | 狀態                           | 說明                                                                                                                                                                                                                                                                                                                                                                                         | Owner                                  |
| ------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| A01 分支與 PR 盤點        | PASS                           | 一直線、無分岔；見 `PR_TRIAGE.md`                                                                                                                                                                                                                                                                                                                                                            | 合併決定                               |
| A02 完整規格與 exports    | NOT IMPLEMENTED                | 開發用 AI 無法讀取 Owner 電腦；v1.5 全文、25 項 Phase 2、提案分支都不在 GitHub                                                                                                                                                                                                                                                                                                               | OWNER ACTION REQUIRED                  |
| A03 文件狀態校正          | PASS                           | T04-03、T05-01、T05-V15-01 → PARTIAL；票證 30 秒；KI-REV-03 更新；private 說法修正                                                                                                                                                                                                                                                                                                           | 30 秒待核准                            |
| A04 文件更新              | PASS                           | 受影響文件已更新；TEST_PLAN（數字與 DB 測試說明）、DEVICE_TEST_PLAN（戰績、紀錄、邀請到期）、README 已檢查                                                                                                                                                                                                                                                                                   |                                        |
| A05 ADR 決策表            | PASS                           | `OWNER_DECISIONS.md`                                                                                                                                                                                                                                                                                                                                                                         | 全部待決定                             |
| A06 提案規則比較          | NOT IMPLEMENTED                | 提案分支不在遠端                                                                                                                                                                                                                                                                                                                                                                             | OWNER ACTION REQUIRED                  |
| A07 CI、分支保護          | PARTIAL                        | 本機全套通過；GitHub 分支保護 API 403                                                                                                                                                                                                                                                                                                                                                        | GitHub 方案                            |
| B01                       | PARTIAL                        | 本機 DB 測試 10 項（編輯、重播、衝突、併發發布、rollback）；staging 未驗                                                                                                                                                                                                                                                                                                                     |                                        |
| B02                       | PARTIAL                        | 兩種順序與 10 組併發通過；官方 offer code 需 sandbox                                                                                                                                                                                                                                                                                                                                         | RevenueCat、商店帳號                   |
| B03 依賴與 CVE            | PARTIAL                        | `pnpm audit` 無已知漏洞；Dependabot 升級建議見 `PR_TRIAGE.md`，PG18 大版本暫緩                                                                                                                                                                                                                                                                                                               | 合併決定                               |
| B04 Idempotency           | PARTIAL                        | 沿用既有；ADR 0014 待決定                                                                                                                                                                                                                                                                                                                                                                    | 待決定                                 |
| B05 題池                  | PARTIAL                        | 有效期與審核時效都已接上；配額仍只在排程時檢查                                                                                                                                                                                                                                                                                                                                               |                                        |
| B06 資源政策              | PARTIAL                        | 政策切換改以發布啟用時間為準（不再用玩家下次登入時間），多次切換依序計算，跨切換的回復寫入帳本；引擎與 DB 測試（舊算法得 3、新算法得 4）。待做：待領取項目只能整筆進儲備                                                                                                                                                                                                                     | 會改變政策切換後的回復數量：Owner 確認 |
| B07                       | PASS（本機）                   | 重開後回傳同一份結算明細，不重複發獎                                                                                                                                                                                                                                                                                                                                                         |                                        |
| B08 排位交接 / 房間持久化 | PARTIAL                        | 程式與單元測試已有；真實 eviction 未驗                                                                                                                                                                                                                                                                                                                                                       | ADR 0015                               |
| B09                       | PARTIAL                        | 多裝置同時進場、交接、逾時回收本機 DB 測試通過；實機未驗                                                                                                                                                                                                                                                                                                                                     |                                        |
| B10 即時票證              | PARTIAL                        | 邊緣入口測試：他房／排位用房間票 403；過期、偽造簽章、別的金鑰、超過 30 秒的票 401；網址帶票無效；票本身不往下傳；內部呼叫要對路徑與內容簽章                                                                                                                                                                                                                                                 | 實機與雲端未驗                         |
| B11 濫用與成本            | PARTIAL                        | 每人限流（既有）、WebSocket 單則 8 KB（既有）；新增 `/v1` 16 KB、webhook 64 KB 請求大小上限。依 IP／裝置／房間的限流與成本開關尚未做                                                                                                                                                                                                                                                         | 限流數值需 Owner 決定                  |
| B13                       | NOT IMPLEMENTED                | 依提案分支                                                                                                                                                                                                                                                                                                                                                                                   | OWNER ACTION REQUIRED                  |
| B14 負面與競態            | PARTIAL                        | 既有：100 筆併發購買、重複結算、跨使用者單人局；新增：台北午夜重置兌換上限（UTC 午夜不重置）、跨日報價算使用當天、他人報價與裝備 IDOR；四個私有 schema 的每張表都強制 RLS、有 policy、用戶端角色沒有權限（migration 0018 補上 0011、0013 新增的 4 張表）；新版本啟用時進行中的局仍用開局版本的規則、舊報價失效、舊版 App 與舊協定收到 CLIENT_TOO_OLD（並修正非數字的 X-Protocol 會通過檢查） | 雲端環境的 RLS、HMAC、webhook 驗證未做 |
| B15 公平模擬              | PARTIAL                        | 2026-12-11 重跑 `pnpm simulate`（固定種子），結果與 `reports/simulation.md` 完全相同；100–300 ms 全部過關，600 ms 時 MC 完整規則 5.39 pp、文字 ×1.5 5.20 pp 未過 5 pp 門檻（已知，ADR 0009）；計分未改                                                                                                                                                                                       | ADR 0009 待 Owner 決定                 |
| B12                       | PARTIAL                        | 30 天清除與刪帳已測；天數待 Owner 確認                                                                                                                                                                                                                                                                                                                                                       | 待確認                                 |
| NEW-UI-04 設定            | PARTIAL                        | 我的頁的小齒輪開獨立設定頁，編輯個人資料另開一頁。每個開關附一行實際作用，顯示值與程式實際行為一致（含後台預設），存檔失敗會復原。音量接到播放器，省流量模式停止每 30 秒的背景更新、資料 2 分鐘內不重抓。音效檔還沒有（需合法素材），分析同意目前只記錄選擇（App 不蒐集分析）。FAQ、規則、隱私、條款頁需要 Owner 提供內容或網址。實機未測（D-SET-01～05）                                    |
| NEW-UI-10 個人名次        | PARTIAL                        | `GET /me/leaderboard-rank`：排位、經典、主題榜都能看自己的名次，篩選與同分順序跟公開榜同一段查詢；排行榜畫面顯示。訪客與封鎖玩家是否上榜依 B13 提案（經典、主題榜目前沒排除封鎖玩家，跟公開榜一致）。另外更正 API_SPEC：同分不共享名次                                                                                                                                                       |
| C（UI）                   | PARTIAL                        | 只做了圖示／啟動畫面、個人頁戰績區與設定頁；沒有截圖（無實機）                                                                                                                                                                                                                                                                                                                               |                                        |
| D NEW-PROF-01             | PARTIAL                        | 場次、題數、答對、正確率、勝敗和、最高分／關數、遊玩時間、三星數、單人最高連對、收藏進度（目前商品、依類型）；沒有實機截圖                                                                                                                                                                                                                                                                   |                                        |
| D NEW-PROF-02             | PARTIAL                        | 歷史分頁與篩選、排位摘要（最高分、勝率、目前／最長連勝）；App「對局紀錄」畫面（單人／對戰、載入更多）；沒有實機截圖                                                                                                                                                                                                                                                                          |                                        |
| D NEW-PROF-03/04          | PARTIAL                        | 定義、白名單條件、隱藏、進度、一次性授予、里程碑；獎勵為 null                                                                                                                                                                                                                                                                                                                                | 獎勵與門檻                             |
| D NEW-PROF-05             | PARTIAL                        | 同交易、唯一授予鍵、backfill；作廢扣回未做                                                                                                                                                                                                                                                                                                                                                   | 作廢政策                               |
| D NEW-PROF-06–09          | NOT IMPLEMENTED                | 展示櫃、9 星徽章、裝扮、Directus 管理                                                                                                                                                                                                                                                                                                                                                        | 9 星規則在 v1.5 全文                   |
| G01 題庫 CSV 工具         | PARTIAL                        | 新增安全匯出（BOM、CRLF、引號、換行、公式注入防護）與往返測試；匯入全有或全無、可空跑、每個問題標出列號。尚無把草稿寫進 Directus 的載入器                                                                                                                                                                                                                                                    |
| E、F、G、H、I             | NOT VERIFIED / NOT IMPLEMENTED | 本次未動；G 其餘需要真人審題，I 需要帳號與預算                                                                                                                                                                                                                                                                                                                                               | 見 `OWNER_SETUP_REQUIRED.md`           |

## 剩餘 blocker（OWNER ACTION REQUIRED）

1. 提供 `C:\Projects\quizman-exports\2026-12-10\`、完整 v1.5 企劃，並把 `proposal/v15-room-rules` 推上 GitHub。
2. 決定 PR 合併順序（`PR_TRIAGE.md`）與 `OWNER_DECISIONS.md` 的 13 項。
3. 開立 `OWNER_SETUP_REQUIRED.md` 列出的帳號；在那之前不能做 staging、實機、IAP、雲端壓測。
