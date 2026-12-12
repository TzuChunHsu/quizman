# QuizMan 最終專案稽核（2026-12-12）

對應 Owner 2026-12-12 整合指令 §19。分支 `integration/quizman-final-2026q4`。
[PR #13](https://github.com/TzuChunHsu/quizman/pull/13) 已在 2026-12-12 18:17 UTC 由 repo 擁有者帳號合併到 main（內容到 `a151a97`）；之後的工作在草稿 [PR #14](https://github.com/TzuChunHsu/quizman/pull/14)。**我沒有合併 main、沒有部署、沒有動正式資料庫、沒有動 Songla、
沒有新增付費服務、沒有真實付款、沒有送審。** 本文件不宣稱專案 100% 完成；每個數字都標明是本機量測、模擬、官方資料或假設。

## 1. 本次完成的全部工作

| 範圍（指令 §）   | 完成內容                                                                                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| §1–2 整合        | #12 ⊇ #11 ⊇ #10 ⊇ main 已核對；整合成一條分支與一個 PR；舊 PR 與分支保留；0032 保留，LiveOps 為 0033                                                  |
| §4 資料生命週期  | 0031–0035：20 局／20 場與 30 天、作答明細 7 天、主題 30 天後彙總、`ka_cleanup` 專用角色、`ad_sessions` 90 天、已刪除帳號的補給資料；0036 只準備不執行 |
| §5 查詢優化      | 單人熱路徑一次讀加一次寫、結算單一敘述、候選題庫打包讀取；Before／After 見第 8 節                                                                     |
| §6 備份方案 A    | Windows 排程、補跑、重試、AES-256-GCM、SHA-256、14／8／6 保留、還原測試、36 小時警示；新增本機產生金鑰指令                                            |
| §8 經濟與 D1–D5  | D2 退款後重買只給汪鑽、D5 好友房只算有效局；D1、D3、D4 各有測試                                                                                       |
| §9–10 廣告與內購 | 原生獎勵廣告與伺服器驗證（ADR 0024）；商品與價格未設定時禁止購買；首儲包在頭像框未進目錄時不上架；頭像框 seed 為草稿                                  |
| §11 對戰公平性   | 600 ms 仍未達標（如實記錄）；完成預設關閉的排位網路品質限制（ADR 0025）、伺服器計時探測、App 提示與測試                                               |
| §13 資安與成本   | 2026Q4 審查（`SECURITY_AUDIT.md` §7）、共用 Cloudflare 帳號風險與 Owner 可做的免費防護                                                                |
| §14 容量成本     | `tools/capacity/model_q4.py`：DAU 100–100k、低中高、第 1–24 月，每個數字有標籤，CI 檢查表格是否最新                                                   |
| §15 上架準備     | `STORE_LAUNCH_PREP.md`、App 內條款與隱私連結、建置編號與自動遞增                                                                                      |
| §16 升級路徑     | 從 0026、0030、0031、0033、0034 升級與全新安裝結果相同；新版 API 在尚未升級的 0026 資料庫上可正常運作                                                 |
| §17–19 文件      | 需求追溯表新增 58 列並以程式重算；`INTEGRATION_PROGRESS.md`、本文件、`OWNER_FINAL_CHECKLIST.md`                                                       |

## 2. 修復的 Bug

| 問題                                                                            | 修正 commit     |
| ------------------------------------------------------------------------------- | --------------- |
| 首儲包退款後可重買並再次取得完整內容（D2 濫用）                                 | 583f11d         |
| 好友房無效局也計入今日進度（D5 刷局）                                           | 583f11d         |
| 首儲包在頭像框未上架時仍可購買，玩家可能只收到汪鑽（§10 指出的風險）            | 11e4707         |
| `ad_sessions` 無限成長                                                          | c4d60f5（0034） |
| 已刪除帳號的每週補給資料不會被清除                                              | a151a97（0035） |
| 排位探測程式在型別檢查失敗（674283d 引入）                                      | 654c8b7         |
| 備份方案 A 需要尚未部署的備份 Worker 才能產生金鑰                               | 654c8b7         |
| 備份：重複的 schema TOC、CRLF、找不到 psql 時逾時、檢查失敗時覆蓋最後一份好備份 | c4d60f5         |
| 單人每題約 20 次往返、8 KB 流出                                                 | 4f5b297–b377f33 |

## 3. 新增及修改的功能

- 排位網路品質限制 `matchmaking.maxRttMs`（預設 0＝關閉），App 顯示「網路較慢，建議好友房」。
- 設定頁「條款與隱私」連結（由 `EXPO_PUBLIC_PRIVACY_URL`、`EXPO_PUBLIC_TERMS_URL` 控制）。
- `local-backup.mjs keygen`：在 Owner 電腦產生備份金鑰組。
- 清理函式 `cleanup.purge_ad_sessions`、`cleanup.forget_deleted_supply`；準備好的 0036 與唯讀 precheck。
- 容量模型產生器與 CI 檢查。
- 深色模式即時切換與原生獎勵廣告（Owner 的 c4d60f5）。

## 4. 整合分支與 Commit

分支 `integration/quizman-final-2026q4`，從 PR #12 head `2535dc5` 切出（已含 #11 `791995f`、#10 `9db4f70`、main
`066c648`）。之後的 commit：`4f5b297`、`e4db622`、`778391c`、`b377f33`、`1153cde`、`583f11d`、`c4d60f5`、`a151a97`、
`11e4707`、`68c78fc`、`26ffce4`、`72feb2d`、`674283d`、`8142ef1`、`5731d30`、`654c8b7`、`3129eda`，以及本文件的 commit。
PR #13 合併時的內容到 `a151a97`（merge commit `5d3e069`）；`11e4707` 之後的 commit 在 PR #14，最新 SHA 以 PR #14 頁面為準。

## 5. 最終 Pull Request

[PR #13](https://github.com/TzuChunHsu/quizman/pull/13)（已合併到 main，內容到 `a151a97`）與 [PR #14](https://github.com/TzuChunHsu/quizman/pull/14)（草稿，`11e4707` 之後的 10 個 commit）。#10、#11、#12 的有效內容都在 #13 裡；不要再合併它們。

## 6. 完整測試結果（2026-12-12，本機重跑，不引用舊 CI）

| 檢查                                                    | 結果                                                                                                                                              |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`、`pnpm lint`、`pnpm typecheck`      | 通過（typecheck 先發現並修好排位探測型別錯誤）                                                                                                    |
| `pnpm test`                                             | 通過：game-engine 82、cms 100（另 6 個啟動測試）、realtime 68、api 38、shared 33、backup 22、question-bank 20、invite-web 3                       |
| `pnpm test:db`（PostgreSQL 16）                         | 43 個檔案、313 項通過；之後新增的 0026 相容測試單獨跑通過                                                                                         |
| 升級路徑 `upgrade-paths.db.test.ts`                     | 8 項通過：五個起點、SQL Editor bundle、重複執行、舊資料庫上的新 API                                                                               |
| `pnpm config:coverage`                                  | 277 個設定鍵，通過                                                                                                                                |
| 行動端 `tsc --noEmit`、`vitest run`                     | 通過，25 個檔案、131 項                                                                                                                           |
| Directus 擴充 `node --test`                             | 78 項通過                                                                                                                                         |
| 容量模型 `model_q4.py --check`                          | 表格與程式一致                                                                                                                                    |
| 模擬（`packages/game-engine` sim）                      | 600 ms：四選一 5.39 pp、打字 5.20 pp（門檻 5.00，未達標）                                                                                         |
| `pnpm audit --prod`                                     | 沒有已知漏洞                                                                                                                                      |
| 行動端 `npm audit --omit=dev`                           | 6 個 moderate（minimatch、css-what），已在 `osv-scanner.toml` 設到期日                                                                            |
| `wrangler deploy --dry-run --env main`（api、realtime） | 通過，只在本機打包                                                                                                                                |
| `pnpm deploy:check`                                     | 6 項通過                                                                                                                                          |
| Expo Android 離線匯出                                   | 通過，Hermes bundle 7.5 MB；沒有建置安裝檔                                                                                                        |
| 備份還原演練（PostgreSQL 17、拋棄式金鑰）               | 107 個資料表筆數與摘要相同、解密後 SHA-256 相符（c4d60f5 記錄）                                                                                   |
| GitHub CI（checks、security＝Gitleaks 加 OSV、mobile）  | 有在跑。`a151a97`（PR #13 合併的版本）三項都通過；PR #14 在 `9b6d89b` 時 security、mobile 通過，checks 寫這段時仍在跑，最新結果以 PR #14 頁面為準 |
| 壓力測試                                                | 只有本機 Benchmark，沒有對任何雲端環境做壓力測試                                                                                                  |

## 7. 需求完成率

依 `REQUIREMENT_TRACEABILITY.md`，以程式重算：

- 原始 157 項與 2026-12-11 Owner 補充（共 177 列）：PASS 34、PARTIAL 103、FAIL 1、NOT IMPLEMENTED 38、NOT VERIFIED 1。
- 2026-12-12 整合指令（58 列）：PASS 32、PARTIAL 19、OWNER ACTION REQUIRED 5、FAIL 1、NOT VERIFIED 1。

PARTIAL 多數只差 staging、實機或 Owner 帳號。38 項 NOT IMPLEMENTED 逐項核對過：都屬於 Owner 帳號或決定、雲端 staging、題庫編輯內容，或依 Owner 規則關閉的 P1 自建兌換碼，沒有可以只靠工程完成的項目。兩組各剩一項 FAIL，都是 600 ms 公平性（KI-FAIR-01），如實保留。原本標 FAIL 的 T07-04（退款早於購買）核對後已有修正與測試，改為 PASS。

## 8. 資料庫優化 Before／After（本機量測，PostgreSQL 16，2 ms 延遲代理，同一 seed）

| 指標                     | Before（2535dc5） | After                  | 目標     |
| ------------------------ | ----------------- | ---------------------- | -------- |
| 每題往返（四選一，平均） | 20.3              | 4.97                   | 3–5      |
| 每題資料庫流出（四選一） | 8.02 KB           | 1.98 KiB               | < 2 KB   |
| 每題往返／流出（打字）   | 約 20／8 KB       | 4.70／1.89 KiB         | 同上     |
| 經典開局流出             | 190.7 KB          | 93.9 KB（22.7 次往返） | 大幅降低 |

原始資料在 `docs/benchmarks/`，說明在 `PERFORMANCE_BENCHMARK.md` §9。這是本機數字，不代表雲端延遲。

## 9. 雲端成本 Before／After

- 每位 DAU 每天的作答部分（中情境 40 題，SIMULATED）：資料庫流出約 321 KB → 79 KB，Hyperdrive 查詢約 812 → 199 次。
- Supabase Free 最先用完的是每月 5 GB 流出，約在 DAU 27–81（低到高情境），主因是每日完整備份讀出整個資料庫，不是遊戲本身。
- 第 12 個月中情境總費用（SIMULATED）：DAU 1,000 約 38 美元、10,000 約 197 美元、100,000 約 1,794 美元。
- 舊模型沒有用同樣假設算過美元總額，所以這裡不給美元的 Before。細節與標籤在 `CAPACITY_AND_COST_MODEL.md` §11。

## 10. 資安審查結果

`SECURITY_AUDIT.md` §7：伺服器權威經濟、冪等、訪客不能購買或排位、正確答案不提前送到 App、WebSocket 票證 30 秒簽章、
各端點限流與請求大小上限、CMS 低權限角色不能改帳本（`access.test.js`）。主要剩餘風險是 QuizMan 與 Songla 共用
Cloudflare 帳號，防護步驟在 Owner 清單第 6 項。

## 11. 備份及還原驗證結果

本機 PostgreSQL 17 與模擬 R2 完整跑過備份、加密、還原與比對，保留規則有測試。**真正的 Supabase、R2 與 Windows 排程器
還沒有跑過**，所以目前沒有任何正式備份。沒有 PITR；電腦關機的日子沒有備份，最多可能遺失約一天的資料
（`DISASTER_RECOVERY.md`）。

## 12. Android、iOS、CMS 實際驗證證據

- Android：離線匯出 Hermes bundle 成功；沒有在模擬器或實機執行。
- iOS：本環境無法建置；c4d60f5 曾匯出 iOS bundle；沒有在模擬器或實機執行。
- CMS：本機 Directus 12.7.0 啟動與權限報告（`OWNER_SETUP_REQUIRED.md`「CMS 執行驗證報告」），CMS 測試 100 項、擴充 78 項。
  雲端 CMS 的授權與啟動報告要 Owner 確認。

## 13. UI 截圖

**沒有原生截圖。** 本環境沒有 Android 模擬器或 iOS 模擬器；只有網頁預覽截圖，不算原生驗證。需求追溯表 Q4-07-04 標為
NOT VERIFIED，截圖列在 Owner 清單第 11 項的實機測試裡。

## 14. 正式上架準備狀態

程式端已備妥：Sign in with Apple、帳號刪除、條款與隱私連結、建置編號、EAS production 自動遞增、只用非個人化廣告所以
不需要 ATT 提示。仍需 Owner：Bundle ID 與邀請網域（目前是佔位值）、隱私與條款全文、商店帳號與商品、AdMob 與
RevenueCat、隱私標籤與 Data safety、截圖與分級問卷。詳見 `STORE_LAUNCH_PREP.md`。

## 15. 尚未解決的問題及客觀原因

| 問題                              | 原因                                                                    |
| --------------------------------- | ----------------------------------------------------------------------- |
| 600 ms 公平性 5.39 pp（門檻 5）   | 既有計分規則下無法達標；不能放寬門檻或改計分。限制已做好，待 Owner 決定 |
| 沒有正式備份                      | 需要 Owner 的私密金鑰、Windows 電腦與 R2 token                          |
| 遷移 0027–0035 未在雲端套用       | 需要 Owner 在 SQL Editor 操作                                           |
| 實機、廣告、內購未驗證            | 需要 Owner 的帳號、裝置與沙盒                                           |
| CMS 雲端狀態未知                  | 開發端沒有 Cloudflare 後台權限                                          |
| 行動端 6 個 moderate 相依套件警告 | 上游尚未修正；已確認不可達或只在建置工具，設有到期日                    |

## 16. 正式部署順序

1. Owner 清單 1–2：備份與還原演練先成功。
2. PR #13 已合併，Workers Builds 應已部署 `a151a97` 的版本（請在 Cloudflare Deployments 確認）。main 目前的 API 與本分支的 API
   都已測過可在尚未升級的 0026 資料庫上完成登入資料、錢包與一局單人，所以先部署後遷移是安全的。PR #14 通過後再合併。
3. 在 SQL Editor 貼 `supabase/bundle/apply_migrations.sql`，再貼 `supabase/checks/security_validation.sql`，每列都要是 `true`。
4. 確認 CMS 授權與啟動報告（清單第 4 項），發佈內容與商品。
5. 觀察 `ops.job_runs` 幾天，清理工作沒有連續失敗。
6. 正式 0031 比對完成後才考慮 0036。

## 17. Rollback Plan

- Worker：Cloudflare → Workers & Pages → 該 Worker → Deployments，選上一版按 Deploy，立即生效。
- 遷移只往前加，不回退。**舊版 API（main `066c648`）在 0035 資料庫上的相容性沒有測過**，所以遷移套用後若要回退
  Worker，先告訴我，我會改為修正後再發一版。遷移套用前回退 Worker 沒有這個問題。
- 資料：從最近一份加密備份還原到新專案（`DISASTER_RECOVERY.md`）；最多可能遺失約一天的資料。
- 功能：廣告與購買可在 CMS 的功能開關關閉；排位網路品質限制維持 0 即關閉。

## 18. 仍需 Owner 親自操作的事項

完整步驟、預期結果、驗證、風險與費用都在 [OWNER_FINAL_CHECKLIST.md](OWNER_FINAL_CHECKLIST.md)，共 16 項：備份設定、
還原演練、信箱收信、CMS 授權與啟動報告、雲端套用遷移、Cloudflare 流量保護、Bundle ID 與法律文件、廣告內購與商店帳號、
登入憑證、頭像框素材核准、實機測試、排位網路限制決定、0036、合併部署、送審，以及可選的備份頻率取捨。
