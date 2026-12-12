# CMS 容器啟動失敗：根本原因分析（Directus 12.7.0，Cloudflare Container）

更新：2026-12-12 05:00 UTC。這裡有三個先後出現的問題：

| #   | 問題                                                                                 | 狀態                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | PostgreSQL 登入失敗 `28P01`，容器以代碼 1 退出                                       | **已確認並由 Owner 修好**：Owner 確認為 `28P01`，重設 CMS 資料庫密碼並更新 `CMS_DB_PASSWORD`。之後的錯誤頁只會在 `/server/ping` 已回應後出現，代表 Directus 已啟動 |
| 2   | Worker 把 https 請求直接轉給容器，所有頁面回「Directus did not answer this request」 | **已確認並修正**（本機真實執行環境驗證）；雲端在新部署後要再確認，見文末「問題 2」                                                                                 |
| 3   | 全面執行期審查（啟動診斷、報告一致性、遮蔽、生命週期、端到端）                       | 本機真實映像與真實 workerd 已驗證並修正 13 項；雲端授權與角色等本次部署後確認，見文末「問題 3」                                                                    |

問題 1 的分析（對應 ZJ 在 2026-12-12 00:28 UTC 提出的「Definitive Root Cause Analysis & Runtime Repair」）在下面前半部，
當時寫成 BLOCKED 的部分，後來由 Owner 確認為 `28P01`。問題 2 在文末。

每一項結論都標了來源：

- **已驗證**：讀過映像內的原始碼，或用真實映像實際跑過。
- **推測**：從已驗證的事實推出來，還沒有雲端的實際輸出可以對照。
- **尚未驗證（BLOCKED）**：需要雲端的實際輸出。開發用 AI 沒有 Cloudflare 後台、Workers Logs 或 Supabase 的權限，
  從開發環境也連不到 Supabase（pooler 主機的 DNS 查不到），所以不能代替雲端驗證。

## Confirmed Root Cause

（問題 1）**雲端的失敗階段：資料庫登入，`28P01`（Owner 確認，2026-12-12）。** 寫這一節時尚未確認，
當時已經確認的是：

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

---

# 問題 2：https 請求轉給容器（2026-12-12 02:02 UTC 回報）

## 現象（Owner 回報）

重設密碼之後，CMS 回 HTTP 503「Directus did not answer this request; checking it again」，Worker outcome ok、
Wall Time 102 ms、Worker 版本 5a7087d7-2ae1-48b6-ad3c-abc31f28972e（main 83e1174）。

## 根本原因（已驗證）

`services/cms/src/index.ts` 把瀏覽器的請求原封不動交給容器：`c.getTcpPort(PORT).fetch(req)`。瀏覽器的網址是 `https://…`，
而容器的連接埠只接受 HTTP。workerd 執行檔內的錯誤訊息原文：

> Connecting to a container using HTTPS is not currently supported; use HTTP instead. TLS is unnecessary anyway, as the
> connection is already secure by default.

健康檢查自己用 `http://cms/server/ping`，所以「Directus 已就緒」，但每個真正的頁面請求都在轉發時丟出這個錯誤，Worker 接住後
回上面那個 503 頁面（這就是 `cms_forward_failed` 事件的 `error` 內容）。單元測試沒抓到，是因為測試用的假容器接受任何網址。

Cloudflare 的官方容器範例（containers/examples/stateless）也是先把網址改成 `http:`、換成內部主機、刪掉 `host` 標頭再轉發。

## 重現（已驗證，本機）

用 wrangler 4.172.1 內附的 workerd（`wrangler dev --local-protocol https`）加 Docker 執行官方 `directus/directus:12.7.0`
（拉下來的 digest 與上面相同），Durable Object 用 repo 裡的程式碼不改，只在測試用的入口跳過 Access、把容器的 R2 端點指向本機 S3
替身（這個環境連不到 R2）。資料庫是本機 PostgreSQL 16，私有 CA、驗證憑證與主機名稱。

- 修正前（main 83e1174）：容器啟動報告每段通過、bootstrap 6.5 秒完成、`cms_container_ready`；`GET /server/ping` 回 503
  「CMS 暫時沒有回應」，紀錄 `cms_forward_failed`，`error` 就是上面那句。與雲端回報一致。
- 修正後：見下面的結果表。

## 修正（Applied Fix）

新的 `services/cms/src/forward.ts`：

- 請求改送到內部的 `http://cms`，保留路徑、查詢字串、方法、所有標頭與內容（串流轉送，不先讀進記憶體），轉址交給瀏覽器處理
  （`redirect: manual`）。
- 刪掉 `host`，加上 `X-Forwarded-Proto: https`、`X-Forwarded-Host`（瀏覽器用的主機）、`X-Forwarded-For`（`CF-Connecting-IP`）；
  Directus 的 `IP_TRUST_PROXY` 本來就開著，自己的連結用 `PUBLIC_URL` 產生。
- 刪掉只屬於上一段連線的標頭（`Expect`、`Connection`、`Keep-Alive`、`Proxy-Connection`）。實測帶 `Expect: 100-continue`
  的上傳（curl 預設會帶）原本會變成沒有內容的 500；瀏覽器不會帶這個標頭。
- 回應原樣交回（狀態、所有 `Set-Cookie`、內容）；只有 `Location` 指向內部 `http://cms` 時改回公開網址（Directus 平常用相對路徑
  或 `PUBLIC_URL`，這是保險）。
- Cloudflare Access 仍在 Worker 入口最先檢查，容器的連接埠沒有對外開放。沒有改資料庫密碼、CA、R2 金鑰、授權或容器規格。

## 修正前後（本機真實 workerd + 真實映像，已驗證）

| 請求                                                                                                                | 修正前                      | 修正後                                                              |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------- |
| `GET /server/ping`                                                                                                  | 503 Directus did not answer | 200 `pong`                                                          |
| `GET /`                                                                                                             | 503                         | 302 `Location: ./admin`                                             |
| `GET /admin`                                                                                                        | 503                         | 200 HTML                                                            |
| `/admin/assets/*.js` 靜態檔                                                                                         | 503                         | 200 `application/javascript`                                        |
| `POST /auth/login`（session 模式）                                                                                  | 503                         | 200，`Set-Cookie: directus_session_token=…; HttpOnly; SameSite=Lax` |
| `GET /users/me?fields=email,role.name`（帶 Cookie）                                                                 | 503                         | 200，管理員帳號與角色                                               |
| 後台啟動時的 API（server/info、auth/refresh、settings、collections、fields、relations、permissions/me、extensions） | 503                         | 全部 200                                                            |
| `POST /files` 1 MiB 二進位檔，再 `GET /assets/<id>`                                                                 | 503                         | 200 / 200，SHA-256 相同                                             |
| `POST /files` PNG 圖片，再取 16×16 webp 縮圖                                                                        | 503                         | 200（64×64 image/png）/ 200 image/webp                              |
| `POST /auth/logout` 後 `GET /users/me`                                                                              | 503                         | 204，之後 401                                                       |

Directus 收到的標頭：`host: cms`、`x-forwarded-proto: https`、`x-forwarded-host` 為瀏覽器用的主機。

本機沒有瀏覽器可以實際點開後台畫面，所以畫面本身是否正常載入，要在雲端用瀏覽器確認（下面的 Owner 操作）。

## 回歸測試

- 測試用假容器現在跟 workerd 一樣，遇到 https 網址就丟出同一句錯誤。用修正前的 `index.ts` 跑，CMS 測試有 6 項失敗；修正後全部通過。
- `test/forward.test.ts`：網址、方法、標頭、Cookie、內容、256 KiB 上傳逐位元組相同、hop-by-hop 標頭、轉址與多個 `Set-Cookie`。
- `test/container-do.test.ts`：https 請求以 http 轉給容器；登入 POST 帶回 Cookie 與公開網址的轉址。

## 雲端驗證（BLOCKED，等新部署）

- [ ] 打開 CMS，管理後台的登入畫面實際顯示（不是 503 頁面）。
- [ ] 登入後進入內容頁面、上傳一張圖片並能預覽。
- [ ] 未經 Access 登入的請求仍被擋下。

## 剩下的風險

- 第一次在雲端用 Core 以外的授權（正式授權金鑰）啟動，角色與權限的建立只在本機用 Core 授權驗證過。
- （已在問題 3 修正）Directus 的 session Cookie 現在有 `Secure`、`HttpOnly`、`SameSite=Lax`。

---

# 問題 3：全面執行期審查與端到端驗證（ZJ，2026-12-12 03:46 UTC）

雲端證據（Owner 提供）：03:27:36 的啟動報告所有資料庫前置檢查都通過、`directus_` 資料表 33 張、bootstrap 還沒結束、
8055 埠沒有服務；03:28:11 Worker 版本 `68d0e522`（commit `af0ec2b`）回 503。

## 結論

- **已驗證（本機真實映像）**：03:27–03:28 那份報告是**正常的啟動中途**，不是故障。0.25 vCPU、1 GiB 下，
  資料庫已安裝時 Directus 12.7.0 從容器啟動到 `/server/ping` 回 `pong` 要 **約 61 秒**（三次：61.0、61.5、62.0 秒），
  其中 CLI 載入約 22–24 秒、伺服器啟動約 31–32 秒；容器開始後 22–35 秒正好還在 CLI 載入。當時的監督程式在 bootstrap
  結束前不會開 8055 埠，Worker 等到逾時前顯示的就是 503 啟動頁。
- **已驗證**：映像官方入口程式（A）與我們的監督程式（B）就緒時間相同（暖啟動 A 57.2 秒、B 59.3 秒；空資料庫 A 161.5、
  B 156.4 秒），監督程式不造成延遲。記憶體峰值約 400 MB（上限 1 GiB），沒有 OOM，**沒有升級 Container 的理由**。
- **已驗證**：沒有可用授權時（Core 層級：最多 25 個 collection、3 個座位、5 個 flow），ka-publish 建立 QuizMan 的
  29 個 collection 會在第 26 個停下：`ka-publish setup failed: collections limit exceeded.`，六個角色也不會建立。
  所以雲端**一定要讓 Open Innovation Grant 授權驗證成功**（容器要能連到 `licensing.directus.com`，已設定
  `enableInternet: true`）。
- **尚未驗證（BLOCKED）**：雲端是否在本次部署後到達 `application_ready`、授權是否為 Active、六個角色是否建立、
  題目／主題編輯與發佈。開發用 AI 沒有 Cloudflare Access 與 Workers Logs 權限，不能代替雲端驗收。

## 部署的版本

| 項目                   | 值                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------- |
| 雲端目前（Owner 回報） | Worker `68d0e522-a014-4163-9922-4ebd5171ca6a`，commit `af0ec2b`                         |
| 映像                   | `docker.io/directus/directus:12.7.0`，digest `sha256:f197911d…eabcff2a7`，Node v26.13.1 |
| 官方入口程式           | `/directus/docker-entrypoint.cjs`，sha256 `af004810…5ced0282`                           |

從這次起，`/__cms/boot-report` 會直接列出 Worker 版本 ID、部署的 commit（Workers Builds 的 `WORKERS_CI_COMMIT_SHA`）、
監督程式與擴充的雜湊，以及容器內實際讀到的 Directus 版本與入口程式雜湊（`imageMatches`）。產生檔
（`boot-script.generated.ts`、`extension-files.generated.ts`）由 `extension:check` 確認與原始檔一致。

## 找到並修正的問題（都有回歸測試）

| #   | 問題                                                                                                      | 影響                                           | 修正                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| 1   | 監督程式在 pm2 啟動時就記為就緒                                                                           | 報告說就緒，Directus 其實還沒回應              | 只有 `/server/ping` 回 200 `pong` 才就緒；之後每 30 秒健康檢查一次                      |
| 2   | pm2 與伺服器的輸出直接交給容器，報告看不到                                                                | 伺服器啟動失敗時報告沒有原因                   | 輸出逐行清理後收進報告；記下 pm2 退出代碼、最後一個錯誤與最近 5 個錯誤                  |
| 3   | pm2 在 Directus 就緒前退出時，容器立刻結束                                                                | Worker 讀不到失敗報告                          | 先保留報告 2 分鐘，再以同一個代碼結束                                                   |
| 4   | 報告 JSON 用正規表示式在序列化後的文字上遮蔽                                                              | 遮蔽時吃掉跳脫字元，報告變成無效 JSON          | 逐值遮蔽後再序列化（洩漏測試找到）                                                      |
| 5   | 超過 64 KiB 不換行的輸出在切斷處沒先遮蔽                                                                  | 跨在切斷點上的秘密可能露出一半                 | 先遮蔽再切斷，留 8 KiB 尾巴（測試在沒修時會失敗）                                       |
| 6   | Worker 把 Cloudflare Access 的 JWT（`cf-access-jwt-assertion` 與 `CF_Authorization` Cookie）轉給 Directus | Directus 的請求日誌會記下 Access JWT           | 轉送前移除；其他 Cookie 照常轉送                                                        |
| 7   | Directus 的 session Cookie 沒有 `Secure`                                                                  | 只走 https，但 Cookie 本身沒標                 | `SESSION_COOKIE_SECURE`、`REFRESH_TOKEN_COOKIE_SECURE`、`SameSite=Lax`                  |
| 8   | Worker 的 ping 接受任何 2xx                                                                               | 別的服務回 200 也算就緒                        | 一定要內容是 `pong`                                                                     |
| 9   | 啟動時間、失敗次數、就緒時間只存在 Durable Object 記憶體                                                  | 物件被回收後，8 分鐘期限重新計算、失敗次數歸零 | 存進 Durable Object storage；啟動中用 alarm 每 3 秒追蹤，就緒後停止，不會讓容器一直醒著 |
| 10  | 報告沒有新舊之分                                                                                          | 容器休眠後頁面仍顯示舊報告像是現在的           | 每份報告有 Boot ID；舊的一份移到「上一次」並標 `historical`；過時標 `stale` 並說明原因  |
| 11  | 物件被回收期間容器休眠，沒有任何日誌                                                                      | 日誌看不出容器何時停止                         | 下次接手時記 `cms_container_stopped_unobserved`                                         |
| 12  | 物件被回收後重新接手，報告每個階段重記一次、就緒再記一次                                                  | 日誌誤導（看起來像重新啟動）                   | 接手時沿用已存的報告與就緒時間                                                          |
| 13  | `/server/ping` 每次健康檢查都寫一行請求日誌                                                               | 日誌雜訊                                       | `LOG_HTTP_IGNORE_PATHS=/server/ping`                                                    |

排除的原因（已驗證）：資料庫 DNS、TCP、TLS（CA 與主機名稱驗證）、登入、權限都通過；監督程式沒有拖慢；沒有 OOM；
pm2 沒有重啟迴圈；SSL 驗證一直開著；Cloudflare Access 先於 Durable Object 檢查。

## 啟動階段與報告

監督程式依序記錄：`container_starting → db_preflight → cli_init → extensions_init → db_bootstrap → db_migrations →
(admin_init) → bootstrap_completed → pm2_starting → server_starting → http_listening → http_ready → application_ready`，
失敗時是 `application_failed`（含失敗的階段、代碼與訊息）。每個階段有開始、結束與毫秒數。伺服器階段另外記下
`pm2_online`、`extensions_loaded`、`licence_check`、`server_started`、`ka_tables_done`、`ka_access_done`、`ka_setup_failed`。

就緒後，若容器有 `ADMIN_EMAIL`／`ADMIN_PASSWORD`（即 secret `DIRECTUS_ADMIN_EMAIL`／`DIRECTUS_ADMIN_PASSWORD`），
監督程式等 ka-publish 設定結束，再在容器內登入一次，讀 `/license`、`/collections`、`/roles` 後登出，結果寫進報告的
`acceptance`（授權名稱、狀態、失效原因、用量；collection 名稱；角色名稱；ka-publish 結果）。只有數字與名稱，沒有任何
秘密。沒有這兩個 secret 時不做這一步。

`/__cms/boot-report`（在 Access 後面）回傳：`worker`（版本、commit、雜湊、映像）、`container`（是否執行、開始時間、
就緒時間、最後成功健康檢查、失敗次數、期限）、`bootReport` 與 `previousBootReport`（Boot ID、目前階段、狀態、
`updatedAt`、`stale` 與原因、啟動秒數、bootstrap 與伺服器退出代碼、`imageMatches`、`acceptance`、完整報告）。

## 本機驗證結果（真實 `directus/directus:12.7.0`，0.25 vCPU、1 GiB，資料庫延遲單程 75 ms）

| 情境                 | 就緒時間 | 主要階段                                                   | 記憶體峰值  | CPU 秒 |
| -------------------- | -------- | ---------------------------------------------------------- | ----------- | ------ |
| 空資料庫（第一次）   | 160.4 秒 | bootstrap 123.6 秒（遷移 87.2）、伺服器 33 秒              | 397 MB      | 14.7   |
| 已安裝（三次）       | 61–62 秒 | 前置檢查 2.3、CLI 22–24、擴充 3、遷移 0.2、伺服器 31–32 秒 | 385–403 MB  | 約 13  |
| 已安裝（本機無延遲） | 約 31 秒 | 真實 workerd + Docker（沒有 0.25 vCPU 限制）               | 216 MB 閒置 | —      |

伺服器內部：pm2 online 約 33 秒、擴充載入約 56 秒、授權檢查約 59 秒、`Server started` 約 61 秒。

真實 workerd（`wrangler dev`）+ 真實映像，修正後全部通過：

- 冷啟動到第一頁 32 秒；`/server/ping` 回 `pong`；`/` 302 到 `/admin`；`/admin/` 200；靜態檔 200。
- 登入 200，`Set-Cookie: directus_session_token=…; HttpOnly; Secure; SameSite=Lax`；`/users/me` 200。
- 上傳圖片、讀回位元組完全相同、縮圖 200；`/collections` 200；10 個分頁同時開啟全部 200；登出 204 後 `/users/me` 401。
- Directus 容器日誌：測試用 Access JWT 出現 0 次；`/server/ping` 請求日誌 0 行。
- 閒置休眠（測試設 1 分鐘）：容器停止，報告標 `stale`；下一個請求喚醒，新的 Boot ID，上一份標 `historical`，失敗次數 0。
- Worker 重新載入（等同 Durable Object 重啟）：接手執行中的容器，開始時間、就緒時間、失敗次數都保留，不重啟容器、不重記階段。
- R2 連不上：bootstrap 在 `extensions_init` 失敗，報告有清楚原因；3 次後進入 FAILED，不會無限喚醒。
- 沒有授權（Core）：登入、登出通過；授權 Core（無法連到授權伺服器）、collection 25、角色只有 Administrator，
  `ka-publish setup failed: collections limit exceeded.`（見結論）。

洩漏測試（`container/boot.test.cjs`、`test/*.test.ts`）：管理員密碼、授權金鑰、`KEY`、`SECRET`、R2 金鑰、簽章密鑰、
JWT、Session Cookie、連線字串，不論原樣、JSON 跳脫、URL 編碼、跨兩次寫入、在堆疊追蹤裡或超長行的切斷處，
都不會出現在容器日誌、報告或 Worker 日誌。

## 雲端驗收（BLOCKED，等本次部署）

- [ ] `/__cms/boot-report` 的 `worker.gitCommit` 是這次的 commit。
- [ ] `bootReport.currentPhase` 是 `application_ready`。
- [ ] `acceptance.licence.status` 是 `active`、名稱不是 Core；`acceptance.kaSetup` 是 `done`；`acceptance.roles` 有六個角色。
- [ ] 管理後台登入、建立與編輯題目、管理主題、上傳並預覽圖片、發佈內容包並通過簽章檢查。
- [ ] 未經 Access 的請求被擋下；閒置 5 分鐘後休眠，下次開啟能恢復。

## 剩下的風險

- 授權在雲端驗證失敗時，只能用 Core 的 25 個 collection，QuizMan 需要 29 個。報告的 `acceptance.licence.invalidReason` 會說原因。
- 0.25 vCPU 下，ka-publish 第一次建立資料表每個 collection 約 3–4 秒；第一次啟動後幾分鐘內角色才會出現。之後的啟動只檢查，很快。
- 冷啟動約 1 分鐘（雲端可能更長），啟動頁已說明。
- Directus 的活動與版本紀錄保留天數（活動 90 天、版本 30 天）延後到 CMS 正常後，先確認 12.7.0 官方支援的設定方式。
- Directus 升版時，日誌比對的文字要用新映像重跑一次（`boot.cjs` 開頭有寫）。

## Owner 唯一必要的操作

等 `quizman-cms` 的新部署完成後，打開 CMS 網址一次（經過 Access 登入），等約 5 分鐘（啟動約 1–2 分鐘，加上第一次
ka-publish 建立資料表），再打開 `https://quizman-cms.xuzijun0201.workers.dev/__cms/boot-report`，把下面幾個值貼到聊天：

- `worker.gitCommit`
- `bootReport.currentPhase`
- `bootReport.acceptance`（整段：授權名稱、狀態、失效原因、`kaSetup`、角色、collection 數量）

這一頁已移除所有秘密，不含密碼、金鑰、JWT 或 Cookie。不需要提供任何密碼，也不要重設任何設定。
如果 `acceptance` 是 `null`，代表 `DIRECTUS_ADMIN_EMAIL`／`DIRECTUS_ADMIN_PASSWORD` 已刪除，改成直接登入管理後台，
到 Settings → License 看授權狀態，並看 User Roles 是否有六個角色。
