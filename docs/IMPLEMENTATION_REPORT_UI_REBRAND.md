# 實作報告：2026Q4 品牌、UI 與經濟改版

> 此為 PR #12 的歷史紀錄。後續完成項目、測試與外部限制請看 [整合紀錄](INTEGRATION_PROGRESS.md) 和 [驗收清單](OWNER_FINAL_CHECKLIST.md)。

- 分支：`feature/full-rebrand-ui-economy-corgi-v1`
- 基底：PR #11 的 head `493d96c`（`refactor/p0-database-minimization-v2`，已包含 PR #10）。PR 以 #11 的分支為目標，
  差異只有這次的改動；#11 合併後再把目標改成 `main`。
- **未合併**：合併到 `main` 會由 Cloudflare Workers Builds 自動部署正式環境，要等 Owner 審過 PR。
- 規格來源：Owner 2026-12-12 任務訊息（`OWNER_DECISIONS.md` 2026Q4 段）。

## 1. 改了什麼

| 範圍     | 內容                                                                                                                                                | 狀態                            |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 名稱     | 柯基幣／汪鑽／靈感／造型館／每週補給／里程碑禮盒；伺服器 `rebrandResources` 與 App `LEGACY_NAMES` 兩邊都換，內部鍵不變                              | PASS                            |
| 靈感 v2  | 起始 20、上限 10、30 分鐘、升級 +3、儲備 50；月卡 +5 用政策變體                                                                                     | PASS                            |
| 復活     | 汪鑽 30／60（+2／補滿、保留連對）；廣告 +1（連對歸零、每天 1 次、第一次死亡）；任何復活都不算 PURE                                                  | PASS                            |
| 排行榜   | 主題公開榜 410；經典只收 PURE；排位選擇題／打字分榜（既有）                                                                                         | PASS                            |
| 獎勵廣告 | 五個版位、上限、冷卻；session → 平台驗證 → 領取；mock 只在開發環境                                                                                  | PASS（伺服器）／BLOCKED（SDK）  |
| 商品     | 破冰首儲包、俱樂部月卡、五個汪鑽組合；額外內容記在 `store_grants`，退款精準收回                                                                     | PASS（伺服器）／BLOCKED（商店） |
| 留存     | 每週補給、今日進度 1/3/5、連勝終結 +20、升級靈感、20:00 打字提示、靈感不足不卡死                                                                    | PASS                            |
| App UI   | 新色票（淺／深）、扁平底邊、首頁 Bento、造型館、儲值與禮包頁、復活面板、靈感不足面板、成績單廣告與進度、排行榜                                      | PARTIAL（未實機）               |
| CMS      | `infra/directus/schema/collections.json` 欄位說明（造型館分類、汪鑽 SKU、2026Q4 設定鍵）；重新產生 `extension-files.generated.ts`。CMS 執行程式未改 | PASS                            |
| 資料庫   | migration `0033_liveops_rewarded_ads_club_pass.sql`：新增四張表，不改既有資料；舊 migration 未動                                                    | PASS（本機）                    |
| 文件     | 新增 5 份；README 與 12 份既有文件加上 2026Q4 段                                                                                                    | PASS                            |

## 2. 測試（本機，2026-12-12）

GitHub CI 目前因帳號計費沒有執行，以下都是在這個分支本機跑的結果（Node 22、pnpm 10、Postgres 16）。

| 指令                                    | 結果                                                                                                     |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `pnpm format:check`                     | 通過                                                                                                     |
| `pnpm lint`                             | 通過                                                                                                     |
| `pnpm typecheck`                        | 通過                                                                                                     |
| `pnpm test`                             | 通過（api 36、realtime 62、engine 82、shared 33、cms 99 + 6、backup 15、question-bank 20、invite-web 3） |
| `pnpm test:db`                          | 35 個檔案、265 個測試通過                                                                                |
| `pnpm config:coverage`                  | 通過                                                                                                     |
| `pnpm deploy:check`                     | 通過（dry run，沒有部署）                                                                                |
| `pnpm db:bundle`                        | 通過                                                                                                     |
| `pnpm --filter @ka/cms extension:check` | 通過                                                                                                     |
| App `tsc --noEmit`                      | 通過                                                                                                     |
| App `vitest`                            | 24 個檔案、126 個測試通過                                                                                |
| 秘密掃描                                | 沒有 gitleaks；用規則掃過整份差異，沒有金鑰；沒有提交 `.env` 或 `.dev.vars`                              |

新加的測試：`liveops.db.test.ts`（廣告 session、上限、冷卻、重送、付費／廣告復活、PURE、月卡、首儲包限購與退款、補給、
今日進度、升級靈感、沒有 0033 時回 FEATURE_UNAVAILABLE）、`minimization-v2.db.test.ts` 的連勝終結（只付一次、重送不重付）、引擎復活測試、設定 schema 測試、App 的 theme
（對比 ≥ 4.5:1）、liveops、store、remote-config、leaderboard、errors 測試。

## 3. 除錯紀錄

- 升級靈感與月卡變體放錯位置，月卡期間的上限沒有生效 → 改在每個靈感函式開頭套用 `effectivePolicy`。
- 測試時鐘前進後 JWT 過期 → 測試重新發 token。
- 過期的付費復活重送時可能回不同錯誤 → 確認不會重扣，測試接受 `CONFLICT` 或 `INVALID_STATE`。
- 舊測試假設 credit v1 → 改成 v2 數字。
- schema 能力快取跨測試資料庫殘留 → 新增 `resetSchemaCapsCache()`。
- `config:coverage` 抓到 `recommendedProductIds` 沒有被讀 → 商店路由讀它並回給 App。
- 訪客方案 C 下錯誤地把訪客排除在今日進度外 → 移除。
- App 深色模式：深色時 `navy` 等是淺色文字色，原本當底色會讓白字看不見 → 拆出 `*Fill` 底色 token，所有畫面改用。
- 造型館移除浮雕樣式後殘留的 `lip` 引用 → 刪除。

## 4. 與 PR #10／#11 的重疊

這個分支建在 #11 之上，所以 #11（含 #10）要先合併。兩者都改到 `solo.ts`、`settlement.ts`、排行榜路由與幾份文件；
已在 #11 的版本上改。2026-12-12 #11 加了自己的 migration 0032（主題每人每日彙總與清理角色，commit `791995f`），
所以這個分支把 #11 合併進來，並把本次的 migration 改名為 0033（從未在任何環境套用過，改名不影響 checksum 紀錄），
`schema-caps.ts` 兩邊的函式都保留，migration bundle 重新產生。若 #11 之後再改這些檔案，會再把 #11 合併進來（不 rebase）。

## 5. 沒做完或做不到的

- BLOCKED：廣告 SDK 與 AdMob 帳號、App Store／Play 商品、RevenueCat 金鑰、Directus 頭像框 `frame-geo-neon-corgi`、
  staging 試跑 0033（見 `ADS_AND_IAP_INTEGRATION_STATUS.md`）。
- PARTIAL：深色模式要重開 App 才切換、沒有實機逐頁檢查；對戰畫面只換色票，聚光題卡與光條倒數沒有重做；連勝的舞台回饋沿用
  既有 Fever 標章；個人、公告、信箱只換色票。
- NOT IMPLEMENTED：直式分享圖卡（目前分享文字）；`ad_sessions` 90 天清除（LIVEOPS-03）；營運數字的 Directus 檢視（LIVEOPS-04）。
- NOT VERIFIED：實機（iOS／Android）、真實廣告回呼、真實購買。
