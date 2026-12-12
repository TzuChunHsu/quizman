# CMS 容器啟動失敗：根本原因分析（Directus 12.7.0，Cloudflare Container）

更新：2026-12-12。對應 ZJ 在 2026-12-12 00:28 UTC 提出的「Definitive Root Cause Analysis & Runtime Repair」。

每一項結論都標了來源：

- **已驗證**：讀過映像內的原始碼，或用真實映像實際跑過。
- **推測**：從已驗證的事實推出來，還沒有雲端的實際輸出可以對照。
- **尚未驗證（BLOCKED）**：需要雲端的實際輸出。開發用 AI 沒有 Cloudflare 後台、Workers Logs 或 Supabase 的權限，
  從開發環境也連不到 Supabase（pooler 主機的 DNS 查不到），所以不能代替雲端驗證。

## Confirmed Root Cause

**雲端的確切失敗階段還沒有確認（BLOCKED）。** 下面這一點已經確認：

- **已驗證**：在空的 CMS 資料庫上，Directus 12.7.0 的第一次資料庫查詢發生在 `createCli()` → `loadExtensions()` →
  `isInstalled()`。這一步在 bootstrap 自己的 `waitForDatabase`（5 次、每次 5 秒）**之前**，失敗時不重試，
  `cli/run.js` 印出錯誤後以代碼 **1** 結束，映像的入口程式再以同一個代碼結束容器。
- **已驗證**：雲端回報的組合是「資料表 0 張、退出代碼 1、約 10 秒、從未就緒」。真實映像只有在**這一步連不上資料庫或登入失敗**
  時才會得到這個組合。
- **推測**：所以雲端的失敗是「容器連到 CMS 資料庫的第一個查詢」失敗。可能的階段只剩：DNS、TCP、TLS／CA 驗證、
  登入（`28P01` 密碼錯、Supavisor 的 `Tenant or user not found`），或容器連到的不是你查詢的那個專案或資料庫。
  要確定是哪一個，需要雲端的容器啟動報告（見最後一節）。

## Supporting Evidence

### Directus 12.7.0 的啟動順序（已驗證，讀自映像內的原始碼）

映像：`directus/directus:12.7.0`，index digest
`sha256:f197911d949a37d882f781b0381955b851c86625435014cd67bdaf3eabcff2a7`，本機實測的 amd64 manifest
`sha256:5e78f2c097e6f25673d6d25cd41032aaff0a48e983bfd951f2036b9858471c77`。Wrangler 只接受 Cloudflare 自家 registry
的 digest 固定，所以 `infra/directus/Dockerfile` 仍用 tag；12.7.0 的 tag 目前指向上面的 digest。

1. `ENTRYPOINT docker-entrypoint.sh`，`CMD node docker-entrypoint.cjs`。
2. `docker-entrypoint.cjs`：`spawnSync(node, ['cli.js', 'bootstrap'])`，非 0 就以同一個代碼結束；成功才交給 pm2-runtime。
3. `cli/run.js`：`createCli().then(parseAsync).catch(err => { console.error(err); process.exit(1) })`。
4. `cli/index.js` 第 24 行：`await loadExtensions()`，在註冊任何指令之前。
5. `cli/load-extensions.js` 第 11 行：`if (!await isInstalled()) return;`，之後才讀 R2 上的擴充。
6. `database/index.js` 第 134–136 行：`isInstalled()` 就是 `hasTable('directus_collections')`。
7. `cli/commands/bootstrap/index.js` 第 19 行：`waitForDatabase` 在這之後才執行。

所以空資料庫上：第 5 步的查詢成功，回答「沒安裝」，**不讀 R2**，進入 bootstrap 建表；查詢失敗，就在第 3 步以代碼 1 結束，
資料庫裡一張表都沒有。

### 雲端回報（ZJ，2026-12-12 00:03:52 UTC，Worker 版本 664f6c3c-445c-4ef7-bb43-49ba93467470）

`everReady false`、`ranSeconds 10`、`exit code 1`、連續 3 次失敗；在 quizman-cms 專案查詢 `directus_` 資料表 0 張、
`ka_` 資料表 0 張。

### 本機真實映像的對照（已驗證）

條件：真實 `directus/directus:12.7.0` rootfs，cgroup 限制 0.25 vCPU、1 GiB（等同 Basic），Worker 產生的容器環境，
PostgreSQL 16 使用私有 CA 的 SSL 與 scram 密碼，S3 相容儲存代替 R2。

| 情境                                         | 退出代碼 | 時間                          | `directus_` 資料表 | 失敗階段與錯誤                                                                            |
| -------------------------------------------- | -------- | ----------------------------- | ------------------ | ----------------------------------------------------------------------------------------- |
| A 空資料庫、設定全對（CA 內嵌）              | 不退出   | bootstrap 24.8 秒，53 秒就緒  | 33                 | 全部通過；管理員可登入（HTTP 200）                                                        |
| A-file 同上，改用 `DB_SSL__CA_FILE`          | 不退出   | 57 秒就緒                     | 33                 | 與內嵌 CA 結果相同                                                                        |
| B 空資料庫、密碼錯                           | **1**    | 約 22 秒（bootstrap 23.1 秒） | **0**              | `cms_db_auth` 失敗 `28P01`；`password authentication failed for user`；階段 `cli_init`    |
| C 空資料庫、CA 不對                          | **1**    | 約 22 秒                      | **0**              | `cms_db_tls` 失敗 `UNABLE_TO_VERIFY_LEAF_SIGNATURE`；`CA_FILE` 版本結果相同               |
| D 空資料庫、R2 拒絕金鑰                      | **2**    | 58 秒                         | **33**             | bootstrap 成功建表；之後 Directus 讀擴充失敗 `SignatureDoesNotMatch`，PM2 重試後以 2 結束 |
| E 已安裝的資料庫、R2 拒絕金鑰                | 1        | 約 22 秒                      | 已有               | `cli_init` 讀擴充失敗 `SignatureDoesNotMatch`                                             |
| F 完整 Directus + R2 + 正式授權 + ka-publish | —        | —                             | —                  | **BLOCKED**：需要正式授權金鑰與雲端                                                       |

D 證明：在空資料庫上，R2 金鑰錯不會留下 0 張表，也不是代碼 1。E 的組合（代碼 1）需要資料庫已安裝，而雲端是 0 張表。
**R2 不是這次的原因（推測，依據是 D 與 E 的實測）。**

本機約 22 秒、雲端約 10 秒：本機的時間大多花在 0.25 vCPU 上載入 CLI。雲端較快，可能是 Basic 實例在短時間內可以用到
超過 1/4 vCPU（**推測**）。

## Exact Failing Stage

**BLOCKED。** 已知是 Directus 階段 `cli_init`（`isInstalled`，在 bootstrap 重試之前）。是 DNS、TCP、TLS、登入、
還是其他專案，要看雲端報告裡第一個「失敗」的資料庫階段。

## Original Error Code

**BLOCKED。** 新版部署後，容器報告會寫出 Directus 原始錯誤的第一行與 `code`（例如 `28P01`、`ENOTFOUND`、
`UNABLE_TO_VERIFY_LEAF_SIGNATURE`、Supavisor 的 `XX000 Tenant or user not found`），秘密值已移除。

## Root Cause Reproduction

已驗證：用真實映像在空資料庫上重現了「0 張表、代碼 1、只跑到 `cli_init`」：密碼錯（B）與 CA 不對（C）兩種都會。
重現用的腳本在開發環境，不在 repo（它要 root 權限掛載映像的 rootfs）。

## Applied Fix

只修已確認的問題，並把雲端缺的那一塊資訊補上。沒有關閉 SSL 驗證、沒有關閉 Access、沒有重建資料庫、沒有升級容器、
沒有對遊戲資料庫做任何事。

1. **容器內的啟動監督程式**（`services/cms/container/boot.cjs`，以 `node -e` 作為容器的 entrypoint，Worker 部署時
   一起帶上，不改映像）：
   - 在 Directus 之前，用容器自己的網路與映像內的 `pg` 套件逐段檢查 CMS 資料庫：`cms_db_ca`、`cms_db_dns`、
     `cms_db_tcp`、`cms_db_tls`（`rejectUnauthorized: true`，用設定的 CA 與主機名稱驗證）、`cms_db_auth`、
     `cms_db_select`（`select 1`、目前的資料庫、使用者、schema、`search_path`、`directus_` 資料表數）、
     `cms_db_schema_permissions`（在交易內實際 `CREATE TABLE` 後 `ROLLBACK`）。每段 10 秒逾時，只寫出安全的錯誤代碼與訊息。
   - 接著照原本的方式執行 `node cli.js bootstrap`，原始輸出照樣寫到容器 stdout／stderr，同時記下 Directus 走到哪一步、
     退出代碼、第一行錯誤與 `code`。成功後照原本入口程式的方式交給 pm2-runtime。失敗時保留報告 2 分鐘再以**原本的退出代碼**結束。
   - 報告只在容器內部的 port 8056，不對外；所有字串都先移除秘密值與連線字串。
2. **Worker 讀報告**：容器啟動後每 3 秒讀一次。每個階段寫一行 Workers Log（事件名稱就是階段名稱）。報告說失敗時，
   Worker 立刻停止容器，把容器自己的原因記為這次失敗。結果顯示在 CMS 的啟動頁（表格），也可以讀
   `/__cms/boot-report`（JSON）。兩者都在 Cloudflare Access 後面，沒有任何執行命令或讀取 secret 的功能。
3. **CA 變成必要**：`CMS_DB_SSL_CA` 沒設或不是 PEM 時，CMS Worker 不啟動容器並寫出缺什麼；原本「沒有 CA 就不驗證」的退路
   已移除，憑證驗證一律開啟。內嵌 CA（`DB_SSL__CA`）與 `DB_SSL__CA_FILE` 在 12.7.0 會變成同一個設定（實測結果相同），
   所以維持內嵌。
4. **R2 檢查分三種結果**：用容器的 S3 金鑰依序列出、寫入一個暫存物件、讀回比對、刪除，結果是 `accepted`、`rejected`
   （R2 明確拒絕，寫出是哪一步與 R2 的代碼）或 `inconclusive`（沒回應或其他錯誤）。**不再擋住容器啟動**，因為空資料庫上
   Directus 安裝前不讀 R2（Case D）。
5. 新部署會清掉 FAILED 狀態（設定指紋包含監督程式的版本），不需要按按鈕。

ka-publish 擴充仍由 R2 載入。目前沒有證據顯示從 R2 載入不穩定，所以沒有把它烤進映像。

## Before/After Runtime Results

| 項目               | 修正前                                         | 修正後（本機真實映像，已驗證）                                    |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------------- |
| 密碼錯時看得到什麼 | 只有 `exit code 1`，要到 Cloudflare 後台找原文 | 啟動頁：`資料庫登入 失敗 28P01`；Directus 階段 `cli_init`、代碼 1 |
| CA 不對            | 同上                                           | `TLS 與憑證驗證 失敗 UNABLE_TO_VERIFY_LEAF_SIGNATURE`             |
| 設定全對的空資料庫 | 本機 57 秒就緒                                 | 本機 53 秒就緒，33 張系統表，每個階段通過                         |
| 沒有 CA            | 不驗證憑證就連線                               | 不啟動，寫出 `CMS_DB_SSL_CA` 缺少                                 |
| R2 拒絕金鑰        | 不啟動容器（f9e5eec）                          | 照常啟動，啟動頁寫出 `R2 金鑰檢查：被拒絕` 與哪一步               |

測試：CMS 77 項（Worker 啟動與報告、R2 四步驟、CA 必要、秘密不外洩），全部套件測試、lint、型別、格式通過。

## Actual Cloud Deployment Validation

**BLOCKED。** 推上 `main` 之後 Workers Builds 會部署 `quizman-cms`。雲端要確認的項目：

- [ ] 啟動頁或 `/__cms/boot-report` 出現容器啟動報告。
- [ ] 第一個失敗的階段與代碼（或全部通過）。
- [ ] 修好對應設定後：TLS、登入、SELECT、建表權限全部通過，bootstrap 完成，`directus_` 資料表出現。
- [ ] Directus 回應 ping、ka-publish 載入、Access 仍然擋住未登入的請求、閒置 5 分鐘後休眠。

## Remaining Risks

- 雲端失敗階段未確認之前，上面的「可能階段」都只是推測。
- 監督程式在 Directus 前多做一輪資料庫檢查，每次冷啟動多一次連線；本機整體就緒時間沒有變長（53 秒，原本 57 秒）。
- 檢查用的是映像內的 `pg` 套件；Directus 升版時要先用新映像重跑 Case A 到 E 再部署（`services/cms/container/boot.cjs` 開頭有寫）。
- 正式授權與六個角色的建立，本機只能用 Core 授權驗證（Case F BLOCKED）。

## Owner Required Actions

唯一必要的操作：

1. 等 `quizman-cms` 的新部署完成（Workers & Pages → `quizman-cms` → Deployments，最新一筆是這次的 commit）。
2. 打開 CMS 網址一次（會先經過 Access 登入）。如果頁面還顯示 FAILED，按「重新啟動 CMS」。
3. 等頁面出現「容器啟動報告」表格（最多約 1 分鐘），把**表格裡第一個「失敗」那一行的階段、代碼與訊息**，以及
   「Directus bootstrap」那一行貼到聊天。這些內容已移除秘密，不包含密碼、金鑰或連線字串。也可以開
   `/__cms/boot-report` 看完整 JSON。

不需要提供任何密碼、金鑰或 token，也不要重設密碼。

報告出來之前，可以先在不分享秘密的情況下自己核對（Supabase → quizman-cms 專案 → **Connect** → Session pooler）：

- `CMS_DB_USER` 的 `postgres.` 後面那段，就是 quizman-cms 這個專案的代碼（不是遊戲資料庫 `ooaamvfpxflwybwmippj`）。
- `CMS_DB_HOST` 和對話框裡 Session pooler 的主機完全一樣（注意 `aws-0` 或 `aws-1` 開頭），port 5432。
- `CMS_DB_SSL_CA` 是從**這個**專案 Project Settings → Database → SSL 下載的憑證。
