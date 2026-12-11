# Owner 設定指南：QuizMan staging（OWNER ACTION REQUIRED）

更新：2026-12-11，以 GitHub 上最新的 `main` 為準。每一步要開的檔案都在 `main`。

這份指南讓 Owner 只用瀏覽器（Supabase、Cloudflare、GitHub、expo.dev 的網頁後台）把 QuizMan 的 staging 環境建起來，
不需要本機 Windows。開發用 AI 沒有任何 Supabase 或 Cloudflare 權限、沒有付款、沒有部署，也沒有讀過任何 secret。

## 先看這裡：規則

- **所有資源一律用 `quizman-*` 命名。** 不要動到同一個 Cloudflare 帳號裡其他專案的 Worker、bucket、Hyperdrive、
  Access 應用或 token。每一步都只選本指南寫的那一個資源。
- **金鑰、密碼、token 不要貼到聊天、issue 或 repo。** 只貼進各平台的 secret 欄位。指南裡標明「不是秘密」的值，
  可以直接告訴開發用 AI，由它寫進設定檔。
- **production 不會被自動部署。** 每個 Worker 的部署指令遇到 production 會拒絕，除非 Owner 為那一次部署明確設定
  `QUIZMAN_PRODUCTION_DEPLOY_APPROVED=yes`。Workers Builds 只部署 staging。
- 設定檔裡還沒填的值寫成 `REPLACE_…`。只要還有一個沒填，部署指令就會停下並列出缺哪些，不會半套上線。
- GitHub Actions 目前因為帳號的帳單問題無法執行。本指南的每一步都**不依賴** GitHub Actions。

## 進度總覽

| 項目                                                                                                  | 誰    | 狀態                                              |
| ----------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------- |
| Workers Paid、R2 訂閱、bucket `quizman-media-staging`（不公開）                                       | Owner | 已完成                                            |
| Supabase `quizman-staging`（東京、Data API 關、自動 RLS、匿名登入、手動綁定、ECC P-256）              | Owner | 已完成                                            |
| 遷移 0001–0024（0023 是數據分析，0024 是訪客可領的信箱對象）、SQL 編輯器用的一次貼上包、19 項安全檢查 | 開發  | 已完成（本機 PostgreSQL 16 全部測過）             |
| 低權限登入角色 `quizman_api`（只繼承 `ka_api`，有逾時，不能改結構）                                   | 開發  | 已完成                                            |
| API 以 ES256 JWKS 驗證 Supabase 登入、App 改用 publishable key、EAS staging 設定檔                    | 開發  | 已完成                                            |
| 三個 Worker 的 staging/production 設定（Hyperdrive、R2、Durable Object、Cron、服務綁定）              | 開發  | 已完成，B0 的值已填入（子網域待 Owner 確認）      |
| CMS（Directus）容器 Worker：Basic、單一實例、閒置 5 分鐘休眠、Access 驗證                             | 開發  | 已完成，部署（開始計費）前先告知 Owner            |
| CMS 第一次啟動時自動建立資料表與儀表板（取代本機的 bootstrap 腳本；角色權限仍手動）                   | 開發  | 已完成（實際容器未測）                            |
| 主題數據分析：排程統計、後台儀表板、CSV、指標定義（`docs/ANALYTICS_METRICS.md`）                      | 開發  | 已完成，staging 上線後驗證畫面                    |
| 訪客政策（2026-12-11 Owner 決定六點，`docs/GUEST_POLICY.md`）                                         | 開發  | 伺服器與 App 已完成；綁定既有帳號的流程待實機測試 |
| A. 套用遷移（0001–0024）、19/19 安全檢查通過、83 個遊戲資料表強制 RLS、`quizman_api` 密碼             | Owner | 已完成（2026-12-11）                              |
| B1 Hyperdrive（快取關閉）、B5 R2 `quizman-media-staging`                                              | Owner | 已完成（2026-12-11）                              |
| B2–B4. 三個 Worker、secrets、Workers Builds                                                           | Owner | 下一步                                            |
| Worker 實際連到資料庫（B4 最後的驗證）                                                                | Owner | 待驗證                                            |
| C. CMS 資料庫的選擇、部署、Access                                                                     | Owner | 待決定                                            |
| D. App staging 建置（expo.dev）                                                                       | Owner | 待做                                              |

## 怎麼產生隨機密碼

需要「隨機值」的地方，用密碼管理器（1Password、Bitwarden 或瀏覽器內建）產生 **48 字元、只含英文與數字**的密碼，
存進密碼管理器，再貼到指定欄位。同一個值要貼在兩個地方時，指南會寫「與 … 相同」。

---

## A. Supabase：quizman-staging

### A1. 套用所有遷移（SQL Editor，一次貼上）

1. 在 GitHub 的 `main` 開啟 `supabase/bundle/apply_migrations.sql`，按右上角 **Raw**，全選複製（約 90 KB）。
2. Supabase Dashboard → 專案 **quizman-staging** → 左側 **SQL Editor** → **New query**（＋）。
3. 貼上，按 **Run**。若跳出 destructive operation 提醒（檔案裡有 `REVOKE`），選 **Run this query**。
4. 預期結果：訊息列出 24 行 `applied 0001_…` 到 `applied 0024_…`，最後顯示成功。
   - 整份在**一個交易**裡：中途任何錯誤都會全部還原，資料庫不會停在一半。
   - 重跑是安全的：已套用的會略過。若出現 `… was modified after being applied`，代表檔案和已套用的版本不同，
     **停下來**告訴開發用 AI，不要自行修改。

### A2. 安全檢查

1. 同樣用 **Raw** 複製 `supabase/checks/security_validation.sql`，在 SQL Editor 開新查詢貼上，按 **Run**。
2. 結果是一張表，**每一列的 `passed` 都要是 `true`**（失敗的排在最上面）。共 19 項，包括：五個遊戲 schema（含數據分析的 `analytics`）都強制
   RLS、`anon` 與 `authenticated` 沒有任何權限、`quizman_api` 不能改結構、帳本與稽核表不能改寫、Data API 沒有開放
   遊戲 schema。
3. 有任何 `false`：把那一列的 `check_id` 和 `detail` 告訴開發用 AI（這兩欄不含密碼）。

### A3. 設定 `quizman_api` 的密碼

`quizman_api` 是 API 透過 Hyperdrive 連線用的帳號，權限只有遊戲執行需要的部分。遷移裡**沒有**密碼，由 Owner 設定：

1. 用密碼管理器產生 48 字元英數密碼，存成「QuizMan staging quizman_api」。
2. SQL Editor → New query，貼上下面這行，把 `<密碼>` 換成剛才的值，按 **Run**：

   ```sql
   ALTER ROLE quizman_api WITH PASSWORD '<密碼>';
   ```

3. 成功後刪除這個查詢（SQL Editor 左側清單 → 該查詢 → **Delete**），避免密碼留在紀錄裡。
4. 這個密碼下一步貼進 Hyperdrive（B1）。

### A4. Auth 設定確認

- **Authentication → Sign In / Providers**：Anonymous sign-ins 保持開啟（訪客玩法需要）。Google、Apple、Facebook
  等 Owner 取得各平台的 OAuth client 後再開（見第二部分）。
- **Authentication → URL Configuration → Redirect URLs**：新增 `knowledgearena://auth-callback`（App 綁定帳號後回到
  App 的位址，來自 `apps/mobile/app.json` 的 scheme；改 App 名稱時要一起改）。
- **JWT Keys**：保持 ECC (P-256) 為目前使用的金鑰。API 只接受 ES256 與 RS256，會拒絕 HS256、`service_role` 與 `anon`。

### A5. 記下這些值（都不是秘密）

| 值              | 在哪裡                                                              | 用途                                                           |
| --------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| Project ref     | Project Settings → General → Project ID（20 個小寫字母）            | 告訴開發用 AI，填進 API 的 `JWT_ISSUER` 與 `SUPABASE_JWKS_URL` |
| Project URL     | `https://<project ref>.supabase.co`                                 | App 的 `EXPO_PUBLIC_SUPABASE_URL`                              |
| Publishable key | Project Settings → API Keys → Publishable key（`sb_publishable_…`） | App 的 `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`                  |

**Secret key（`sb_secret_…`）不要放到任何地方。** App 若拿到 secret key 或 `service_role` key 會拒絕啟動。

### A6. 之後的新遷移

開發端新增遷移時會重新產生 `apply_migrations.sql`，Owner 依 A1 再貼一次即可，只會套用新的。之後若 GitHub Actions
恢復，可以再討論改用手動觸發的工作流程；目前**不需要**在 GitHub 建立任何資料庫 secret。

---

## B. Cloudflare

### B0. 先告訴開發用 AI 這些值（都不是秘密）

**已收到（2026-12-11），已寫進三個 `wrangler.toml` 的 staging 區段。** 這個 repository 是公開的，下面這些值
在 GitHub 上看得到；它們不是秘密，只靠它們無法登入或連線。

| 值                   | 在哪裡                                                                               | 已填入的值                                                      |
| -------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| workers.dev 子網域   | Workers & Pages → 右側 **Account details** → **Subdomain**（`<子網域>.workers.dev`） | `xuzijun0201`（**待確認**：若後台顯示不同，告訴開發用 AI 改掉） |
| Account ID           | 同一處的 **Account ID**（CMS 連 R2 用）                                              | `c3687fc7ddc377d16e85c8d4d7a633b0`                              |
| Supabase project ref | A5                                                                                   | `ooaamvfpxflwybwmippj`                                          |
| Hyperdrive ID        | B1 建好後的 **ID**                                                                   | `9cb136d1b2724f50a401c857417c0a97`                              |

CMS 還有四個 `REPLACE_…`（Access team 網域、Access AUD、CMS 資料庫 Host 與 User），在 C2、C3 做完後再提供。

### B1. Hyperdrive：`quizman-hyperdrive-staging`（已完成）

1. Supabase → 專案 quizman-staging → 上方 **Connect** → **Direct connection**，記下 Host（`db.<ref>.supabase.co`）。
2. Cloudflare Dashboard → **Storage & Databases → Hyperdrive → Create configuration**，填寫：
   - Name：`quizman-hyperdrive-staging`
   - Host：`db.<ref>.supabase.co`　Port：`5432`　Database：`postgres`
   - User：`quizman_api`　Password：A3 的密碼
3. **Caching：關閉**。遊戲的每一條路徑都是交易，不能讀到快取的舊資料。
4. 建立後點進去，複製 **ID**（32 位十六進位）告訴開發用 AI。
5. 若建立時連不上：改用 Supabase **Connect → Session pooler** 的 Host（`aws-…pooler.supabase.com`），Port `5432`，
   User 改成 `quizman_api.<ref>`，其餘相同。

### B2. 先建立三個空的 Worker

API 和即時對戰互相綁定，Cloudflare 規定被綁定的 Worker 要先存在，所以先建空殼，之後由 Workers Builds 覆蓋成真正
的程式。

Workers & Pages → **Create** → **Start with Hello World** → Worker name 依序填下面三個名字 → **Deploy**：

- `quizman-api-staging`
- `quizman-realtime-staging`
- `quizman-invite-staging`

### B3. Secrets

每個 Worker → **Settings → Variables and Secrets → Add** → Type 選 **Secret** → 填名稱與值 → **Deploy**。
部署新版本不會清掉 secret。

`quizman-api-staging`：

| 名稱                      | 值                                                              |
| ------------------------- | --------------------------------------------------------------- |
| `PUBLISH_SIGNING_SECRET`  | 新的隨機值（CMS 的 `KA_PUBLISH_SIGNING_SECRET` 要與它相同）     |
| `SERVICE_SIGNING_SECRET`  | 新的隨機值（realtime 要與它相同）                               |
| `TICKET_SECRET`           | 新的隨機值（realtime 要與它相同）                               |
| `REVENUECAT_WEBHOOK_AUTH` | 新的隨機值（之後 RevenueCat webhook 的 Authorization 填同一個） |
| `MEDIA_SIGNING_SECRET`    | 新的隨機值（開啟短效簽章的圖片連結）                            |

`quizman-realtime-staging`：`SERVICE_SIGNING_SECRET`、`TICKET_SECRET`，**與 API 的相同**。

`quizman-invite-staging`：不需要 secret。

Supabase 的 issuer 與 JWKS 網址、Hyperdrive、R2、Cron（每分鐘一次）都已寫在 `wrangler.toml`，**不用**在後台加。

### B4. Workers Builds（雲端建置與部署）

三個 Worker 各做一次：Worker → **Settings → Builds → Connect** → GitHub → 帳號 `TzuChunHsu`、repository `quizman`。

| 欄位                               | API                              | Realtime                            | Invite              |
| ---------------------------------- | -------------------------------- | ----------------------------------- | ------------------- |
| Git branch                         | `main`                           | `main`                              | `main`              |
| Build command                      | `pnpm install --frozen-lockfile` | 同左                                | 同左                |
| Deploy command                     | `pnpm run deploy:staging`        | 同左                                | 同左                |
| Root directory                     | `services/api`                   | `services/realtime`                 | `apps/invite-web`   |
| Builds for non-production branches | 關閉                             | 關閉                                | 關閉                |
| Build watch paths（Include）       | `services/api/*`、`packages/*`   | `services/realtime/*`、`packages/*` | `apps/invite-web/*` |

- 每個 Worker 的 watch paths 都再加上 `pnpm-lock.yaml`。
- `deploy:staging` 會先檢查 `wrangler.toml` 的 staging 區段沒有 `REPLACE_…`，再執行 `wrangler deploy --env staging`。
  缺值時建置會失敗並列出缺什麼，這是預期行為。
- Cloudflare 會為 Workers Builds 自動建立一個 API token，只在 Cloudflare 內部用來部署。不要把它拿去別處用。
- 第一次部署 realtime 時，Durable Object 遷移 `v1`（`RoomDO`、`MatchmakerDO`）會自動套用。
- 建置版本：Node 22、pnpm 10.34.9（根目錄 `package.json` 的 `packageManager`）、wrangler 4.172.1。
- 第一次建置成功前若出現套件安裝錯誤，把建置紀錄裡的錯誤訊息告訴開發用 AI。

部署成功後，用瀏覽器做兩個檢查：

1. `https://quizman-api-staging.xuzijun0201.workers.dev/health` 應回 `"status":"ok"`。這只代表 Worker 在跑，**不碰**
   資料庫。
2. `https://quizman-api-staging.xuzijun0201.workers.dev/v1/config` 會經 Hyperdrive 查資料庫，是 Worker 實際連到
   Supabase 的驗證：
   - 回 `"releaseId"`：連線正常，而且已有發佈的內容。
   - 回 `TEMPORARY_UNAVAILABLE` 與 `no active content release`：**連線正常**，只是還沒有從 CMS 發佈內容。
   - 回 `INTERNAL`（HTTP 500）：連不上。到 Workers & Pages → `quizman-api-staging` → **Logs** 找 `unhandled error`，
     把 `name` 與 `message` 告訴開發用 AI（不含密碼）。最常見的原因是 Hyperdrive 的密碼與 A3 不同，或 Direct
     connection 連不上，可改用 B1 第 5 步的 Session pooler。

### B5. R2

- `quizman-media-staging`（已建立，2026-12-11）：已綁到 API，不需要 token。**不要**開 public access 或 r2.dev 網域。
- CMS 用的 `quizman-cms-staging`：見 C2。

---

## C. CMS（Directus）：staging 試用

設計見 [ADR 0019](adr/0019-directus-on-cloudflare-containers.md)：Directus 12.7.0 跑在 Cloudflare Container 裡，閒置
5 分鐘自動休眠，資料放在雲端 PostgreSQL，檔案與發布擴充放在私有 R2 bucket，只能經 Cloudflare Access 進入，**沒有**
遊戲資料庫的權限。遊戲從不呼叫 CMS：CMS 休眠、故障或本機電腦壞掉都不影響玩家；所有正式背景工作都在 API Worker 的排程裡。

### C1. Owner 已決定（2026-12-11）

- **Basic** 容器（¼ vCPU、1 GiB），**單一實例**，不常駐；實測記憶體不夠時，開發用 AI 才提出升級到 standard-1。
- 閒置 **5 分鐘**休眠（Worker 變數 `CMS_IDLE_MINUTES`，可在後台改成 1–60），並實測實際停止時間（C4）。
- CMS 資料庫優先用**另一個 Supabase 專案 `quizman-cms-staging`**，檔案用 R2。
- 後台用 Cloudflare Access 保護（C3）。
- 可以準備部署與費用測試；**C2 第 6 步（部署）會開始產生 Containers 用量費用**，做之前在聊天說一聲，開發用 AI
  會先確認設定都齊了。價格請以 Cloudflare 的 Containers 定價頁為準（開發用 AI 沒有查證目前價格）。
- 還沒決定：Directus 授權。本機測試時免費版限制 3 個帳號（見 `docs/DEPENDENCY_REVIEW.md`），staging 夠用，
  正式環境要另外決定。

### C2. 建立資源與部署

1. **CMS 資料庫**：Supabase → **New project**
   - Name：`quizman-cms-staging`；Region：**Northeast Asia (Tokyo)**；Database password：用密碼管理器產生並保存
     （第 5 步要用）。
   - 建立前看一下畫面上的方案說明：如果多一個專案會收費，**先停下來**告訴開發用 AI，改用下面的備案。
   - 建好後：專案 → **Connect** → **Session pooler**，記下 **Host** 與 **User**（不是秘密，第 7 步告訴開發用 AI）。
   - 備案（不另建專案）：在 `quizman-staging` 的 SQL Editor 執行 `supabase/optional/directus_same_project.sql`，
     建立只擁有 `directus` schema、碰不到遊戲資料的 `quizman_directus` 角色，再用 A3 的方式設密碼。
2. R2 → **Create bucket** → 名稱 `quizman-cms-staging`、Location Asia-Pacific、Standard。**不要**開 public access。
3. 上傳發布擴充：bucket → **Objects** → 建立資料夾 `extensions`，裡面建立 `ka-publish`，上傳 repo 的
   `infra/directus/extensions/ka-publish/package.json`；再建立 `ka-publish/src`，上傳 `src/index.js`、`src/manifest.js`、
   `src/media.js`、`src/analytics.js`、`src/setup.js`（`*.test.js` 不用）。再建立 `ka-publish/schema`，上傳 repo 的
   `infra/directus/schema/collections.json` 與 `infra/directus/schema/dashboards.json`：CMS 每次啟動時會照這兩個檔
   自動補上缺少的資料表、欄位與儀表板，不會改動或刪除既有的資料。
4. R2 → **Manage API tokens → Create API token**：
   - Name：`quizman-cms-staging-r2`
   - Permissions：**Object Read & Write**
   - Specify bucket(s)：**Apply to specific buckets only**，只選 `quizman-cms-staging`
   - 畫面上的 **Access Key ID** 與 **Secret Access Key** 只顯示一次，直接貼到第 5 步的 secret（也可存進密碼管理器）。
5. Workers & Pages → **Create** → Hello World → 名稱 `quizman-cms-staging` → Deploy（這個佔位 Worker 不含容器，
   不會產生容器費用）。然後 **Settings → Variables and Secrets**，加入（Type: Secret）：

   | 名稱                        | 值                                                              |
   | --------------------------- | --------------------------------------------------------------- |
   | `DIRECTUS_KEY`              | 新的隨機值                                                      |
   | `DIRECTUS_SECRET`           | 新的隨機值                                                      |
   | `KA_PUBLISH_SIGNING_SECRET` | 與 API 的 `PUBLISH_SIGNING_SECRET` 相同                         |
   | `CMS_DB_PASSWORD`           | 第 1 步的資料庫密碼                                             |
   | `CMS_R2_ACCESS_KEY_ID`      | 第 4 步的 Access Key ID                                         |
   | `CMS_R2_SECRET_ACCESS_KEY`  | 第 4 步的 Secret Access Key                                     |
   | `DIRECTUS_ADMIN_EMAIL`      | 第一次啟動用的管理員 email（登入成功後刪除這個 secret）         |
   | `DIRECTUS_ADMIN_PASSWORD`   | 第一次啟動用的管理員密碼（登入成功後刪除這個 secret）           |
   | `CMS_DB_SSL_CA`（建議）     | Supabase → Project Settings → Database → SSL 下載的 CA 憑證全文 |

6. **（開始計費）** 先在聊天告訴開發用 AI 你要部署了。確認後依 B4 連接 Workers Builds：Root directory
   `services/cms`，watch paths `services/cms/*`、`pnpm-lock.yaml`，其餘欄位與 API 相同。第一次建置就會部署容器。
7. 告訴開發用 AI（都不是秘密）：第 1 步的 Host 與 User，以及 C3 的 Team domain 與 AUD。它寫進
   `services/cms/wrangler.toml` 推上 `main`，Workers Builds 會自動重新部署。這些值填好之前，CMS 會拒絕所有請求。
8. 第一次開啟 CMS 會顯示「CMS 正在啟動」並自動重新整理，約 1–2 分鐘。登入後左側應該出現 `ka_topics` 等資料表，
   Insights 裡有「主題營運分析」。沒有的話，到 Workers & Pages → `quizman-cms-staging` → **Logs** 搜尋
   `ka-publish table setup`，把那幾行（不含秘密）貼給開發用 AI。
9. 角色與權限還要手動建立：照 `infra/directus/schema/roles.json` 的說明，在 CMS 的 **Settings → User Roles** 建立。
   開發用 AI 可以在你需要時一步步帶你做。

### C3. Cloudflare Access

1. Workers & Pages → `quizman-cms-staging` → **Settings → Domains & Routes** → `workers.dev` 那一列 → **Enable
   Cloudflare Access**。第一次使用 Zero Trust 會要求選團隊名稱與方案：選 **Free**；若要求付款資訊，先停下來。
2. **Manage Cloudflare Access** → 編輯 policy：Action **Allow**，Include → **Emails** → 填 Owner 自己（與之後的
   編輯者）的 email。不要用 Everyone。
3. 記下兩個值（都不是秘密）告訴開發用 AI：
   - **Team domain**：Zero Trust → **Settings** → Team domain（`<團隊>.cloudflareaccess.com`）
   - **AUD**：Zero Trust → **Access → Applications** → 這個應用 → **Overview** → Application Audience (AUD) Tag
4. CMS Worker 也會自己驗證 Access 簽章：這兩個值填好之前，它拒絕所有請求。

### C4. 費用與休眠實測（部署後一週內）

1. 開啟 CMS 用幾分鐘，然後關掉分頁，**不要**再開。
2. Workers & Pages → `quizman-cms-staging` → **Logs**：找 `cms_container_stopped` 那一行。`idleSeconds` 是最後一次
   使用到容器真正停止的秒數，應該接近 300（5 分鐘）。把這一行（不含秘密）貼給開發用 AI。
3. 若出現 `JavaScript heap out of memory` 或容器反覆重啟，代表 1 GiB 不夠，開發用 AI 會提出升級建議與價格差。
4. 一週後到 Cloudflare 的帳單用量頁看 Containers 的用量，確認在預期範圍內。開發用 AI 沒有核對這些後台頁面的最新
   位置，找不到時跟它說。

### C5. 匯入題目（只用瀏覽器）

1. 在 CMS 開 **ka_question_imports** → 新增 → 把整張題目 CSV（含標題列，最多 500 列）貼進 `csv` → 儲存。
2. 幾秒後重新整理：`status` 是 `imported` 表示已建立草稿題；`failed` 表示一題都沒建，`report` 會列出每個問題在
   CSV 的第幾列。修正後新增一筆再貼一次。
3. 匯入只會建立草稿。審稿人查證後填 `verified_at` 與 `reviewer` 再核准；沒填這兩欄，CMS 不讓核准。
4. 看圖題請在 `ka_questions` 手動建立，圖片在 `ka_media` 上傳裁切。欄位說明見 `docs/QUESTION_IMPORT_SPEC.md`。

---

## D. App：staging 建置（expo.dev，雲端）

1. expo.dev → 建立專案（名稱 `quizman`），把 **Project ID** 告訴開發用 AI（不是秘密），由它寫進 `app.json`。
2. 專案 → **Environment variables** → 環境 **preview**，新增（都是公開值）：
   - `EXPO_PUBLIC_API_URL` = `https://quizman-api-staging.xuzijun0201.workers.dev`
   - `EXPO_PUBLIC_SUPABASE_URL` = `https://ooaamvfpxflwybwmippj.supabase.co`
   - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = A5 的 publishable key
3. 專案 → **GitHub** → 連接 `TzuChunHsu/quizman`，Base directory `apps/mobile`，建置設定檔選 **staging**。
   iOS 實機安裝需要 Apple Developer 帳號（第二部分 #6）。

---

## 第二部分：其他外部服務

價格與免費額度：除 R2 外本次沒有逐一查證，狀態 NOT VERIFIED，請 Owner 在官方網站確認後再決定。

| #   | 服務                                        | 為什麼需要                                                    | 狀態                                    | 會卡住的工作       |
| --- | ------------------------------------------- | ------------------------------------------------------------- | --------------------------------------- | ------------------ |
| 1   | GitHub 方案與帳單                           | Actions 目前因帳單問題不執行；私有 repo 的分支保護 API 回 403 | 待 Owner 處理                           | 自動 CI、分支保護  |
| 2   | Supabase                                    | 登入、遊戲資料庫                                              | staging 已建立，A 部分待做              | —                  |
| 3   | Cloudflare                                  | API、即時對戰、邀請頁、媒體、CMS                              | 帳號與 R2 已就緒，B 部分待做            | —                  |
| 4   | Directus 授權                               | 正式環境超過 3 個 CMS 帳號                                    | 待決定（T00-08）                        | 正式內容發布       |
| 5   | RevenueCat                                  | App 內購與退款 webhook                                        | 未見證據                                | IAP sandbox 測試   |
| 6   | Apple Developer Program + App Store Connect | iOS 建置、內購、Sign in with Apple、Universal Links           | 未見證據                                | iOS 實機、上架     |
| 7   | Google Play Console                         | Android 上架、內購、App Links                                 | 未見證據                                | Android 上架       |
| 8   | Expo EAS                                    | 雲端建置 App                                                  | D 部分待做                              | 實機測試           |
| 9   | 網域                                        | 正式環境的 API、即時對戰、邀請連結網址                        | 未見證據（staging 用 workers.dev 即可） | 正式環境           |
| 10  | Google Cloud、Meta Developers               | Google、Facebook 登入                                         | 未見證據                                | 真實登入、訪客綁定 |
| 11  | AdMob                                       | 自願觀看的獎勵廣告，預設關閉                                  | 未見證據                                | 需 Owner 先核准    |
| 12  | 監控、客服信箱、條款與隱私頁                | 錯誤追蹤、客服、刪帳                                          | 未見證據                                | Beta 前            |
| 13  | 實機、測試者、題庫審核、合法素材            | 實機測試與正式題庫                                            | 未見證據                                | 實機、正式題庫     |

### RevenueCat

1. 建立專案，連接 App Store Connect 與 Google Play；依 `docs/ECONOMY.md` 建立商品（價格需 Owner 核准）。
2. Webhook 指向 `https://quizman-api-staging.xuzijun0201.workers.dev/webhooks/revenuecat`，Authorization 填 B3 的
   `REVENUECAT_WEBHOOK_AUTH`。
3. App 的公開 SDK key：`EXPO_PUBLIC_RC_APPLE_KEY`、`EXPO_PUBLIC_RC_GOOGLE_KEY`（加到 D 的 preview 環境）。

### Apple、Google

1. 開發者帳號需要個人或公司身分驗證，只有 Owner 能申請。
2. 建立 App（bundle id 與 package 見 `apps/mobile/app.json`，目前是佔位值，定案後告訴開發用 AI）、內購商品、sandbox 帳號。
3. 正式環境的 `APPLE_APP_IDS`、`ANDROID_PACKAGE`、`ANDROID_SHA256_FINGERPRINTS`、商店網址在
   `apps/invite-web/wrangler.toml` 的 production 區段，定案後再填。

### 媒體費用（Cloudflare R2 官方定價頁，2026-12-11 查詢；Standard 儲存）

| 項目                           | 每月免費額度 | 超過後              |
| ------------------------------ | ------------ | ------------------- |
| 儲存                           | 10 GB-month  | US$0.015 / GB-month |
| Class A（寫入、列出）          | 100 萬次     | US$4.50 / 百萬次    |
| Class B（讀取）                | 1,000 萬次   | US$0.36 / 百萬次    |
| 流量（egress，經 Worker 讀取） | 不收費       | 不收費              |

200 個主題加 5,000 張題目圖約 1 GB，初期預期在免費額度內。Infrequent Access 儲存沒有免費額度，**不要選**。
每位會上傳圖片的 Directus 帳號，要在使用者資料填 `ka_staff_id`，對應 `ops.staff` 中啟用的 CONTENT、OPS 或 OWNER。

## 其他 Owner 才能提供的東西

| 項目                                             | 狀態                                                                                         | 影響                                                                                                |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `C:\Projects\quizman-exports\2026-12-10\` 匯出檔 | 開發用 AI 無法讀取本機檔案                                                                   | 無法比對先前 Claude 對話中的決策                                                                    |
| Knowledge_Arena_v1.5 完整企劃與 AI 交接文件      | 已在 repo（`docs/specifications/`）                                                          | 已可依原文逐項核對；不再是缺件                                                                      |
| Phase 2 額外 25 項的逐項清單                     | 交接文件只有數量（7 完成、9 部分、9 未開始），清單在匯出檔 `06_phase2_request_checklist.csv` | 依規格「不得推測」，這 25 項維持待確認                                                              |
| 訪客政策待決問題 1–4（`docs/GUEST_POLICY.md`）   | Owner 已於 2026-12-11 決定                                                                   | 實作中                                                                                              |
| GitHub repo 目前是**公開**的                     | 2026-12-11 查到 `visibility: public`                                                         | 企劃（T01-01、KI-SEC-03）要求私有 repo，而完整企劃與交接文件已在 repo 裡；是否改成私有由 Owner 決定 |
