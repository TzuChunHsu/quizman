# Owner 設定指南：QuizMan 主要雲端環境（OWNER ACTION REQUIRED）

更新：2026-12-12，以 GitHub 上最新的 `main` 為準。每一步要開的檔案都在 `main`。

這份指南讓 Owner 只用瀏覽器（Supabase、Cloudflare、GitHub、expo.dev 的網頁後台）把 QuizMan 的**主要雲端環境**建起來，
不需要本機 Windows。開發用 AI 沒有任何 Supabase 或 Cloudflare 權限、沒有付款、沒有部署，也沒有讀過任何 secret。

## 先看這裡：規則

- **只有一套主要環境**（Owner 決定，2026-12-11）。現在用來封閉測試，正式上線時直接升格，不再重建；升格步驟見
  [PRODUCTION_PROMOTION.md](PRODUCTION_PROMOTION.md)。已建立的 `quizman-staging`（Supabase）、`quizman-hyperdrive-staging`、
  `quizman-media-staging` 名稱不改，繼續使用。新資源用正式名稱：`quizman-api`、`quizman-realtime`、`quizman-invite`、
  `quizman-cms`、`quizman-cms-media`、CMS 資料庫 `quizman-cms`。
- **用正式名稱不代表對外開放。** 封閉測試期間 App 只做內部發佈、邀請頁不放商店連結、內購走 sandbox、網址不公開。
- **所有資源一律用 `quizman-*` 命名。** 不要動到同一個 Cloudflare 帳號裡其他專案（包括 Songla）的 Worker、bucket、
  Hyperdrive、Access 應用或 token。每一步都只選本指南寫的那一個資源。
- **金鑰、密碼、token 不要貼到聊天、issue 或 repo。** 只貼進各平台的 secret 欄位，並存進你的密碼管理器（災難復原時要用）。
  指南裡標明「不是秘密」的值，可以直接告訴開發用 AI，由它寫進設定檔。
- **部署守門：** Workers Builds 執行 `pnpm run deploy:main`。封閉測試期間會直接部署；設定檔還有 `REPLACE_…` 沒填時會停下
  並列出缺什麼。正式上線後（`RELEASE_STAGE=public`）推上 `main` 只會上傳新版本，要你在後台按 Deploy 才會上線。
- **會產生費用的步驟會標「開始計費」**，做之前先在聊天說一聲。開發端不會自行開通任何付費資源。
- GitHub Actions 目前因為帳號的帳單問題無法執行。本指南的每一步都**不依賴** GitHub Actions。

## 進度總覽

| 項目                                                                                               | 誰    | 狀態                                                                            |
| -------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------- |
| Workers Paid、R2 訂閱、bucket `quizman-media-staging`（不公開）                                    | Owner | 已完成                                                                          |
| Supabase `quizman-staging`（東京、Data API 關、自動 RLS、匿名登入、手動綁定、ECC P-256）           | Owner | 已完成                                                                          |
| A. 遷移 0001–0024、19/19 安全檢查、83 個遊戲資料表強制 RLS、`quizman_api` 密碼                     | Owner | 已完成（2026-12-11）                                                            |
| A7. 遷移 0025、0026（單人營運、大額發放與錯誤獎勵回收）                                            | Owner | 已完成（2026-12-11）：共 26 個、安全檢查全部通過                                |
| B1 Hyperdrive `quizman-hyperdrive-staging`（快取關閉）、B5 R2 `quizman-media-staging`              | Owner | 已完成（2026-12-11）                                                            |
| 四個 Worker 改為單一主要環境（`[env.main]`）、部署守門、上線後測試環境骨架（`[env.test]`）         | 開發  | 已完成                                                                          |
| CMS 角色、政策、權限、書籤全自動建立（六個角色、版本化、可重複執行、權限檢查報告）                 | 開發  | 已完成；本機用 Directus 12.7.0 實測（見 CMS 執行驗證報告）                      |
| CMS 擴充由 Worker 自動放進 R2（不用再手動上傳檔案）                                                | 開發  | 已完成                                                                          |
| 每日加密備份與還原工具（[DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)，本機實際還原測試通過）       | 開發  | 已完成；部署要你核准（E 節，開始計費）                                          |
| 單人營運模式 SINGLE_OWNER（預設）與多人審批 MULTI_APPROVER（[說明](SINGLE_OPERATOR_APPROVALS.md)） | 開發  | 已完成；正式上線後繼續使用                                                      |
| B2–B4. 三個 Worker、secrets、Workers Builds（部署 token `quizman-build-deploy`，舊 token 已移除）  | Owner | 已完成（2026-12-11）                                                            |
| `quizman-api` 建置失敗（錯誤 10021）：Worker 載入了 Node 專用的遷移工具                            | 開發  | 已修好（2027164），三個建置都成功                                               |
| Worker 經 Hyperdrive 連到資料庫（`/v1/config` 回 `no active content release`）                     | Owner | 已驗證（2026-12-11）                                                            |
| 其餘雲端驗證（見「雲端驗證報告」）                                                                 | 兩邊  | 進行中，多數要等 CMS 發佈內容                                                   |
| 大額官方獎勵（時間鎖）與錯誤獎勵回收（[說明](SINGLE_OPERATOR_APPROVALS.md)）                       | 開發  | 已完成；需要遷移 0026（A7）                                                     |
| C2.1 CMS 資料庫 `quizman-cms`（東京、Free、Session pooler、Data API 關、自動 RLS）                 | Owner | 已完成（2026-12-11）                                                            |
| C2.2–C2.5、C3：bucket、R2 token、九個 secrets、Cloudflare Access                                   | Owner | 已完成（2026-12-11）                                                            |
| CMS 的 Host、User、Access Team domain、AUD 寫進 `services/cms/wrangler.toml`                       | 開發  | 已完成；部署守門已放行 CMS                                                      |
| C0. Directus 授權金鑰（Open Innovation Grant）與 secret `DIRECTUS_LICENSE_KEY`                     | Owner | 已完成（2026-12-11，Active、沒有到期日）；第一次啟動後照 C0 第 5 步確認授權狀態 |
| C2.7 `quizman-cms` 的 Workers Builds                                                               | Owner | 已連接（2026-12-11 21:24 起每次推送都會部署）；沒有 C0 的金鑰時容器不會啟動     |
| D. App 封閉測試建置（expo.dev）                                                                    | Owner | 待做                                                                            |
| E. 每日備份：bucket、Worker、金鑰、連線字串（開始計費，[成本估算](BACKUP_COST.md)）                | Owner | 原則同意；CMS 完成後依實際用量再決定                                            |

## 怎麼產生隨機密碼

需要「隨機值」的地方，用密碼管理器（1Password、Bitwarden 或瀏覽器內建）產生 **48 字元、只含英文與數字**的密碼，
存進密碼管理器，再貼到指定欄位。同一個值要貼在兩個地方時，指南會寫「與 … 相同」。

---

## A. Supabase：quizman-staging（已完成）

這個專案就是主要環境的遊戲資料庫，名稱保留不改。下面留著是為了之後新增遷移與災難復原時照做。

### A1. 套用遷移（SQL Editor，一次貼上）

1. 在 GitHub 的 `main` 開啟 `supabase/bundle/apply_migrations.sql`，按右上角 **Raw**，全選複製。
2. Supabase Dashboard → 專案 **quizman-staging** → **SQL Editor** → **New query**，貼上，按 **Run**。若跳出
   destructive operation 提醒，選 **Run this query**。
3. 預期：列出 `applied 0001_…` 到最新一個，最後顯示成功。整份在**一個交易**裡，中途出錯會全部還原；重跑是安全的，
   已套用的會略過。若出現 `… was modified after being applied`，**停下來**告訴開發用 AI。

### A2. 安全檢查

用 **Raw** 複製 `supabase/checks/security_validation.sql`，在 SQL Editor 執行。**19 列的 `passed` 都要是 `true`**。
有 `false` 時，把那一列的 `check_id` 和 `detail` 告訴開發用 AI（不含密碼）。

### A3. `quizman_api` 的密碼

已設定。要更換時：SQL Editor 執行 `ALTER ROLE quizman_api WITH PASSWORD '<新密碼>';`，執行後刪除這個查詢，
再到 Hyperdrive（B1）改成同一個密碼。

### A4. Auth 設定

- **Authentication → Sign In / Providers**：Anonymous sign-ins 保持開啟（訪客玩法需要）。
- **Authentication → URL Configuration → Redirect URLs**：新增 `knowledgearena://auth-callback`。
- **JWT Keys**：保持 ECC (P-256)。API 只接受 ES256 與 RS256。

### A5. 公開值（不是秘密）

| 值              | 已知的值                                                            | 用途            |
| --------------- | ------------------------------------------------------------------- | --------------- |
| Project ref     | `ooaamvfpxflwybwmippj`                                              | 已寫入 API 設定 |
| Project URL     | `https://ooaamvfpxflwybwmippj.supabase.co`                          | App（D）        |
| Publishable key | Project Settings → API Keys → Publishable key（`sb_publishable_…`） | App（D）        |

**Secret key（`sb_secret_…`）不要放到任何地方。**

### A6. 之後的新遷移

開發端新增遷移時會重新產生 `apply_migrations.sql`，你依 A1 再貼一次，再跑一次 A2。

### A7. 遷移 0025 與 0026（CMS 部署前做）

- `0025_single_owner_mode.sql`：單人營運的確認紀錄（新欄位與只能新增的資料表 `ops.owner_confirmations`）。
- `0026_large_grants_and_clawbacks.sql`：大額發放的時間鎖等級，以及錯誤獎勵回收的兩個只能新增的紀錄表
  （`ops.grant_clawbacks`、`economy.clawback_items`）。

依 A1 重新貼一次整份 `apply_migrations.sql`，會依序只套用 0025、0026，前面 24 個略過；再跑 A2，19 列都要是 `true`。

**部署順序**（已確認）：

1. 0001–0024 已套用，三個遊戲 Worker 已上線：玩家、排程都不需要 0025、0026。
2. **0025 一定要在 CMS 部署前**：CMS 的所有管理動作都會寫 0025 的欄位。
3. 0026 跟 0025 一起貼最簡單；也可以之後再貼。沒套用前，只有「大額發放」和「錯誤獎勵回收」會回覆
   `apply database migration 0026 first`，其他功能照常。
4. 之後的新遷移都一樣：程式先上線也安全（新功能會等遷移），你依 A1 貼整份檔案即可，順序由檔案自己決定。

### A8. 遷移 0027–0030（PR #10 合併後，先在 staging）

開發端看不到雲端套用到哪一個遷移。請先在 SQL Editor 執行，確認目前狀態：

```sql
SELECT name, applied_at FROM public.schema_migrations ORDER BY name DESC LIMIT 6;
```

- `0027`：擴展用索引與排程紀錄 `ops.job_runs`。
- `0028`：出題紀錄 30 天、UNLOGGED 限流、深層名次快照（作答封存部分已由 0030 停用）。
- `0029`：單人題目計畫結算後 7 天刪除、保留標記 `ops.data_holds`。
- `0030`：Owner 2026-12-12 資料最小化（`DATA_RETENTION_POLICY.md`）。會建立每題每日彙總並從現有明細回填一次，資料多時可能要幾分鐘，建議離峰時貼上。

**部署順序**：

1. 先部署 API 與即時 Worker（程式在 0030 套用前不刪任何資料，照舊運作）。
2. 再部署 CMS（CMS 會呼叫 API 新增的投影確認端點）。
3. 依 A1 貼整份 `apply_migrations.sql`（只會套用還沒套用的），再跑 A2，每一列都要是 `true`。
4. 之後幾天看 `ops.job_runs`（`DATABASE_SCALABILITY_AUDIT.md`「清理後的資料庫健康」的查詢），`consecutive_failures` 應該是 0。第一次清理會逐步清掉積壓，不會一次刪完。

**不要**直接在正式環境先套用；先在 staging 跑過一週。正式環境的資料清除需要你另外核准。

---

## B. Cloudflare：遊戲的三個 Worker

### B0. 已填入的值（都不是秘密）

| 值                   | 值                                    |
| -------------------- | ------------------------------------- |
| workers.dev 子網域   | `xuzijun0201`（你已確認，2026-12-11） |
| Account ID           | `c3687fc7ddc377d16e85c8d4d7a633b0`    |
| Supabase project ref | `ooaamvfpxflwybwmippj`                |
| Hyperdrive ID        | `9cb136d1b2724f50a401c857417c0a97`    |

這個 repository 是公開的，這些值在 GitHub 上看得到；只靠它們無法登入或連線。

### B1. Hyperdrive：`quizman-hyperdrive-staging`（已完成）

已建立、快取關閉，繼續使用，不需要改名。若連線有問題，改用 Supabase **Connect → Session pooler** 的 Host，
Port `5432`，User 改成 `quizman_api.ooaamvfpxflwybwmippj`。

### B2. 先建立三個空的 Worker

API 和即時對戰互相綁定，Cloudflare 規定被綁定的 Worker 要先存在，所以先建空殼，之後由 Workers Builds 覆蓋。

Workers & Pages → **Create** → **Start with Hello World** → Worker name 依序填下面三個名字 → **Deploy**：

- `quizman-api`
- `quizman-realtime`
- `quizman-invite`

### B3. Secrets

每個 Worker → **Settings → Variables and Secrets → Add** → Type 選 **Secret** → 填名稱與值 → **Deploy**。
部署新版本不會清掉 secret。

`quizman-api`：

| 名稱                      | 值                                                              |
| ------------------------- | --------------------------------------------------------------- |
| `PUBLISH_SIGNING_SECRET`  | 新的隨機值（CMS 的 `KA_PUBLISH_SIGNING_SECRET` 要與它相同）     |
| `SERVICE_SIGNING_SECRET`  | 新的隨機值（realtime 要與它相同）                               |
| `TICKET_SECRET`           | 新的隨機值（realtime 要與它相同）                               |
| `REVENUECAT_WEBHOOK_AUTH` | 新的隨機值（之後 RevenueCat webhook 的 Authorization 填同一個） |
| `MEDIA_SIGNING_SECRET`    | 新的隨機值                                                      |

`quizman-realtime`：`SERVICE_SIGNING_SECRET`、`TICKET_SECRET`，**與 API 的相同**。

`quizman-invite`：不需要 secret。

Supabase 的 issuer 與 JWKS 網址、Hyperdrive、R2、Durable Object、服務綁定、Cron 都已寫在 `wrangler.toml`，**不用**在後台加。

### B4. Workers Builds（雲端建置與部署）

三個 Worker 各做一次：Worker → **Settings → Builds → Connect** → GitHub → 帳號 `TzuChunHsu`、repository `quizman`。

| 欄位                               | quizman-api                      | quizman-realtime                    | quizman-invite      |
| ---------------------------------- | -------------------------------- | ----------------------------------- | ------------------- |
| Git branch                         | `main`                           | `main`                              | `main`              |
| Build command                      | `pnpm install --frozen-lockfile` | 同左                                | 同左                |
| Deploy command                     | `pnpm run deploy:main`           | 同左                                | 同左                |
| Root directory                     | `services/api`                   | `services/realtime`                 | `apps/invite-web`   |
| Builds for non-production branches | 關閉                             | 關閉                                | 關閉                |
| Build watch paths（Include）       | `services/api/*`、`packages/*`   | `services/realtime/*`、`packages/*` | `apps/invite-web/*` |

- 每個 Worker 的 watch paths 都再加上 `pnpm-lock.yaml`。
- 建置版本：Node 22、pnpm 10.34.9、wrangler 4.172.1（都由 repo 決定）。
- Cloudflare 會為 Workers Builds 自動建立一個只在 Cloudflare 內部使用的部署 token，不要拿去別處用。
- 第一次部署 realtime 時，Durable Object 遷移 `v1`（`RoomDO`、`MatchmakerDO`）會自動套用。
- 建置失敗時，把建置紀錄的錯誤訊息（不含 secret）告訴開發用 AI。
- 第一次 `quizman-api` 建置失敗（Cloudflare 錯誤 10021）**不是 token 權限問題**。原因是 `@ka/db` 的入口同時匯出
  Node.js 的遷移與檢查工具，`migrate.ts` 在載入時用了 Workers 沒有的 `import.meta.dirname`，Worker 一啟動就出錯。
  已改成 Worker 只載入 `@ka/db`，Node 工具移到 `@ka/db/tooling`；`tools/deploy/runtime-boundary.mjs` 會擋下 Worker
  再載入 Node 專用的程式，`pnpm runtime:smoke` 會在 workerd 裡實際啟動部署用的 bundle（CI 每次都跑）。
- 部署 token 已整理為 `quizman-build-deploy`（2026-12-11，舊的兩個已移除），權限不必再加。

部署成功後用瀏覽器檢查：

1. `https://quizman-api.xuzijun0201.workers.dev/health` 應回 `"status":"ok"`（只代表 Worker 在跑）。
2. `https://quizman-api.xuzijun0201.workers.dev/v1/config` 會經 Hyperdrive 查資料庫：
   - 回 `"releaseId"`：連線正常，而且已有發佈的內容。
   - 回 `TEMPORARY_UNAVAILABLE` 與 `no active content release`：**連線正常**，只是還沒從 CMS 發佈內容。
   - 回 `INTERNAL`（HTTP 500）：連不上。到 `quizman-api` → **Logs** 找 `unhandled error`，把 `name` 與 `message`
     告訴開發用 AI。最常見的原因是 Hyperdrive 密碼與 A3 不同。
3. `https://quizman-invite.xuzijun0201.workers.dev/` 應打開邀請頁（封閉測試期間沒有商店按鈕是正常的）。

### B5. R2

- `quizman-media-staging`（已建立）：已綁到 API，不需要 token。**不要**開 public access 或 r2.dev 網域。
- CMS 的 `quizman-cms-media`：見 C2。

#### R2 作答封存清理（0030 後，需要你核准才做）

作答封存已停用（`DATA_RETENTION_POLICY.md`）。如果 0028 曾在雲端套用並執行過封存，`quizman-media-staging` 的 `archive/solo_answers/v1/` 前綴下會有檔案。**不要刪整個 bucket**：它還放著題目媒體與玩家頭像。

1. 清冊：SQL Editor 執行
   `SELECT status, count(*), sum(row_count), sum(object_bytes) FROM ops.archive_batches GROUP BY status;`
   沒有任何列，代表從來沒有封存，下面都不用做。
2. 有列時，再看有沒有保留標記指向這些局：
   `SELECT count(*) FROM ops.data_holds WHERE released_at IS NULL;`
   有未解除的保留，先告訴開發用 AI，不要清理。
3. Cloudflare → R2 → `quizman-media-staging` → 搜尋前綴 `archive/solo_answers/`，確認物件數量與清冊的批次數相近。
4. 你核准後，只刪這個前綴（R2 的 Object lifecycle rule：Prefix `archive/solo_answers/`、1 天後刪除；刪完再移除這條規則）。不要用沒有前綴的規則。
5. `ops.archive_batches` 保留，作為「哪些資料曾離開資料庫、何時被刪」的紀錄。

### 雲端驗證報告（2026-12-11）

| #   | 項目                     | 結果                                                                                                |
| --- | ------------------------ | --------------------------------------------------------------------------------------------------- |
| 1   | API health               | 通過：`/health` 回 `status: ok`（開發端 20:14 UTC 再看一次）                                        |
| 2   | Hyperdrive／Supabase     | 通過：`/v1/config` 回 `no active content release`（Owner 確認），代表查得到資料庫、只是還沒發佈內容 |
| 3   | Realtime                 | `/health` 通過；玩家連線要等 App（D）                                                               |
| 4   | Durable Objects          | 在 workerd 裡實測通過（每次 CI）；雲端要等第一個房間                                                |
| 5   | Service Binding API→即時 | 雲端要等第一個房間（建房間時 API 會呼叫 `quizman-realtime`）                                        |
| 6   | R2                       | 要等第一次上傳（CMS 媒體或玩家頭像）                                                                |
| 7   | Cron                     | 見下方說明                                                                                          |
| 8   | 邀請頁                   | 通過：首頁「知識競技場」正常顯示                                                                    |
| 9   | Supabase 匿名登入        | 要等 App（D）第一次以訪客進入                                                                       |
| 10  | Runtime Secrets          | 在 workerd 裡實測：簽章錯誤的內部請求被拒；雲端要等 CMS 第一次呼叫 API                              |

- **Cron**：`quizman-api` → **Logs** 每次排程會出現一筆 `scheduled task season failed`、`no active content release`。
  這是正常的，代表排程有在跑；CMS 第一次發佈內容後就不會再出現。
- CMS 上線後，依 C2 最後的「上線後驗證」把第 4、5、6、10 項一起確認。

---

### CMS 執行驗證報告（2026-12-11）

| 檢查                                                                                                      | 結果                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `services/cms/wrangler.toml` 的必要設定（部署守門）                                                       | 全部填好，守門放行；仍是 Basic、1 個實例、閒置 5 分鐘休眠（測試鎖定）                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `wrangler deploy --dry-run`（實際部署用的 bundle 與容器設定）                                             | 通過，容器 `docker.io/directus/directus:12.7.0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| CMS Worker 在 workerd 裡啟動（`pnpm runtime:smoke`）                                                      | 通過：沒有 Access 憑證回 401，偽造的憑證回 401，都不會啟動容器                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Directus 12.7.0 本機實際啟動（Postgres、擴充從儲存位置載入，模擬 Worker 放進 R2 的檔案）                  | 啟動、建立管理員、載入 ka-publish 都正常                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ka-publish 建立資料表與權限                                                                               | **沒有授權金鑰時在第 26 個資料表停下**（collections limit exceeded），見 C0                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 雲端容器                                                                                                  | 建置已連接、金鑰已設；第一次開啟 CMS 時啟動，授權狀態照 C0 第 5 步確認                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 授權金鑰的傳遞與外洩（程式與本機實測，用假金鑰）                                                          | Worker 把 secret 傳成容器的 `LICENSE_KEY`；Log、`/settings`、`/license`、`/server/info` 都不會出現金鑰；存進 CMS 資料庫時加密，管理員讀到的是 `**********`；repo 掃描 131 個 commit 沒有秘密                                                                                                                                                                                                                                                                                                                                     |
| 容器啟動競態（2026-12-11 22:11 UTC 的 `start() cannot be called on a container that is already running`） | 已修：所有請求共用一次啟動，同步 R2 後再確認一次；10、50、100 個並行冷啟動測試都只呼叫一次 `start()`；啟動失敗會等 2 秒起、最多 60 秒再重試                                                                                                                                                                                                                                                                                                                                                                                      |
| 雲端一直停在「waiting for Directus to answer /server/ping」（2026-12-11 22:47 UTC 回報）的實際映像重現    | 用真正的 `directus/directus:12.7.0` 映像檔、Worker 產生的容器環境、私有 CA 的 SSL Postgres 與 S3 相容儲存實測：正常時約 11 秒回應 ping，ka-publish 載入、管理員可登入；跨區延遲（單程 75 毫秒）時第一次安裝約 2 分鐘、之後重啟約 18 秒；啟動約需 10 秒 CPU，在 Basic 的 1/4 vCPU 上約 40 秒以上                                                                                                                                                                                                                                  |
| 會讓容器「執行中但不回應」的情況                                                                          | R2 端點接受連線卻不回應時，Directus 在監聽 8055 前讀擴充，**卡 6 分鐘**才失敗；已改成 5 秒連線、20 秒無回應逾時，實測約 1 分鐘就失敗並寫出 `Failed to sync extensions` 與原因。授權伺服器不回應也會在監聽前卡住（Directus 沒有可設定的逾時），由下面的啟動總時限處理                                                                                                                                                                                                                                                             |
| 會讓容器很快退出的情況                                                                                    | 資料庫主機錯、連線被拒、TLS 握手沒回應：3 到 33 秒內退出並寫出錯誤；CA 的換行被壓成空格或 `\n`：3 秒退出（`UNABLE_TO_VERIFY_LEAF_SIGNATURE`），已改成自動把 PEM 排回原格式，憑證驗證維持開啟，實測可正常連線                                                                                                                                                                                                                                                                                                                     |
| 啟動的上限與 FAILED 狀態                                                                                  | 每次啟動最多 8 分鐘（跨所有請求計算），超過就停止容器並記為失敗；連續 3 次失敗進入 FAILED：頁面不再自動重新整理、不再喚醒容器、顯示失敗原因與「重新啟動 CMS」按鈕；改了任何 CMS 設定或 secret 後會自動再試一次                                                                                                                                                                                                                                                                                                                   |
| 容器約 11 秒後以代碼 1 退出（2026-12-11 23:42 UTC 回報）的實際映像重現                                    | 映像的入口程式先跑 `directus bootstrap`，它失敗時容器以代碼 **1** 退出；Directus 本身啟動後才失敗會由 PM2 重試 3 次再以代碼 **2** 退出。用真正的 12.7.0 映像在本機重現代碼 1，都在 3 到 4 秒（1/4 vCPU 上約 11 秒）：資料庫已安裝時 R2 拒絕 S3 金鑰（`Failed to sync extensions` + `SignatureDoesNotMatch`）、資料庫密碼錯（`password authentication failed`，28P01）、CA 不符（`UNABLE_TO_VERIFY_LEAF_SIGNATURE`）、主機名稱錯（`ENOTFOUND`）。R2 沒回應要 25 秒以上，授權伺服器問題會在 bootstrap 之後才出現，都不是這次的情況 |
| 啟動前的 R2 金鑰檢查                                                                                      | 2026-12-12 改為不擋啟動：Worker 用容器那組 S3 金鑰對 `quizman-cms-media` 依序列出、寫入暫存物件、讀回、刪除，結果分成 `accepted`、`rejected`（寫出哪一步與 R2 的代碼）、`inconclusive`，顯示在啟動頁。空資料庫上 Directus 安裝前不讀 R2，所以不再因此不啟動。金鑰本身不會出現在 Log 或頁面                                                                                                                                                                                                                                       |
| 空資料庫、0 張表、約 10 秒以代碼 1 退出（2026-12-12 00:03 UTC 回報）                                      | 原因分析見 [CMS_RUNTIME_ROOT_CAUSE.md](CMS_RUNTIME_ROOT_CAUSE.md)。已確認：這個組合只會在 Directus 第一次查詢資料庫（`isInstalled`，在 bootstrap 重試之前）就失敗時出現，R2 金鑰錯在空資料庫上會先建好 33 張表再以代碼 2 退出。雲端是哪一段失敗（DNS、TCP、TLS、登入或連到別的專案）要看新的容器啟動報告：**等你打開 CMS 一次**（C7 第 1 步）                                                                                                                                                                                    |
| 重設密碼後所有頁面回「Directus did not answer this request」（2026-12-12 02:02 UTC 回報）                 | 第一個問題（資料庫登入 `28P01`）已由你重設密碼解決。這是第二個問題：Worker 把瀏覽器的 https 請求直接轉給容器，容器只接受 http，所以健康檢查通過、真正的頁面全部失敗。已照 Cloudflare 官方範例修正，並在本機用真實的 Cloudflare 執行環境加 Directus 12.7.0 映像驗證：後台、靜態檔、登入、Cookie、上傳、縮圖都正常。新部署後**請用瀏覽器打開 CMS 確認後台實際載入**。說明見 [CMS_RUNTIME_ROOT_CAUSE.md](CMS_RUNTIME_ROOT_CAUSE.md) 問題 2                                                                                          |
| 全面執行期審查（2026-12-12 03:46 UTC 要求）                                                               | 03:27 那份報告是正常的啟動中途：本機真實映像（0.25 vCPU、1 GiB）資料庫已安裝時約 61 秒才回 `pong`。修正 13 項（就緒判斷、報告保留與新舊標示、遮蔽、Access JWT 不再轉給 Directus、Cookie 加 `Secure`、啟動狀態跨 Durable Object 保留等）；真實 workerd 端到端、休眠與喚醒、重新接手、R2 斷線都通過。沒有授權時 ka-publish 停在 Core 的 25 個 collection 上限，所以雲端一定要授權 Active。雲端驗收等本次部署，見 [CMS_RUNTIME_ROOT_CAUSE.md](CMS_RUNTIME_ROOT_CAUSE.md) 問題 3                                                     |

## C. CMS（Directus）

設計見 [ADR 0019](adr/0019-directus-on-cloudflare-containers.md)：Directus 12.7.0 跑在 Cloudflare Container，Basic
大小、單一實例、閒置 5 分鐘自動休眠，只能經 Cloudflare Access 進入，資料在獨立的 Supabase 專案 `quizman-cms`，檔案在
私有 R2 `quizman-cms-media`，**沒有**遊戲資料庫的權限。官方信件、數據分析等背景工作都在 API Worker 的排程裡，不依賴
CMS：CMS 休眠、故障或重建都不影響玩家。

### C0. Directus 授權金鑰（連接 CMS 建置前必須）

2026-12-11 在本機用和雲端相同的 Directus 12.7.0 實際啟動（見下方「CMS 執行驗證報告」）發現：Directus 12 沒有授權金鑰時
使用 Core 條件，只允許 **25 個資料表、3 個使用者、5 個 Flow**，而且**不允許任何限制欄位或資料列的權限**。QuizMan 的 CMS
需要 29 個資料表，六個角色共用到 126 條這類權限，所以沒有金鑰時 CMS 會在建立第 26 個資料表時停下，角色與權限也建立不了。

1. 到 Directus 官網的 [Pricing 頁](https://directus.com/pricing) 申請 **Open Innovation Grant**。官網寫的條件是年營收低於
   500 萬美元且員工少於 50 人，自架免費、沒有功能限制。申請時填的公司資料由你自己判斷是否符合。
2. 拿到授權金鑰後，在 `quizman-cms` → **Settings → Variables and Secrets** 加入 Secret `DIRECTUS_LICENSE_KEY`。
   **不要**貼到聊天，也不要存進 repo。
3. 沒有這個 secret 時，CMS Worker 會回「CMS settings missing: DIRECTUS_LICENSE_KEY」並且**不會啟動容器**，所以不會產生
   容器費用。
4. 若申請沒有通過，先停下來告訴開發用 AI：付費的 Core 方案一樣有上面的限制，要另外評估。
5. **第一次啟動後確認授權**（2026-12-11 已取得 Grant 並設好 secret）：
   - 登入 CMS 後，在同一個瀏覽器開 `https://quizman-cms.xuzijun0201.workers.dev/license`：應看到 `"status":"active"`、
     `"source":"env"`，`name` 不是 `Core`，`entitlements.collections` 的上限大於 29（或沒有上限）。這個頁面只回傳授權
     狀態與用量，不含金鑰。
   - `quizman-cms` → **Logs** 搜尋 `License`：不應出現 `License request failed` 或 `running on core tier`。
   - 搜尋 `ka-publish`：不應出現 `collections limit exceeded`，並照 C2 第 8 步確認六個角色與存取報告。
6. **授權如何在重新部署和休眠後保持有效**：Directus 第一次啟動時用金鑰向授權伺服器啟用，把金鑰與授權憑證**加密**存進
   CMS 資料庫（`directus_settings`）。之後每次重新部署或休眠後啟動，Worker 都會再把同一把金鑰傳進容器，Directus 看到
   金鑰沒變就只向授權伺服器更新憑證；暫時連不上時會沿用已存的授權。要保持這個狀態：
   - **不要更換 `DIRECTUS_SECRET`**：已存的授權用它加密，換掉就讀不回來，Directus 會重新啟用金鑰。
   - **不要重建 CMS 資料庫**：授權綁定在資料庫裡的專案 ID，重建會被當成新專案。
   - 金鑰只放在 Cloudflare Secret；Directus 設定頁也無法更改或顯示它。

### C1. 第一次啟動會自動完成的事（不用手動做）

- Worker 把 ka-publish 擴充與結構檔放進 `quizman-cms-media`（以前要手動上傳，現在每次啟動自動同步）。
- 建立所有資料表、欄位、關聯與「主題營運分析」儀表板。
- 建立六個角色（Owner、ContentEditor、ContentReviewer、GameOps、Support、Finance）、七個政策、全部欄位層級權限與
  各角色的書籤（例如「待審核題目」）。依 `infra/directus/schema/access/` 的版本檔套用，已套用的版本記在
  `ka_cms_migrations`，重啟不會重複建立。
- 每次有變更、手動修改或安全風險時，在 `ka_cms_access_reports` 寫一份報告。手動修改會保留並列為「提醒」；
  讓一般角色能改玩家錢包、戰績、交易紀錄、已核准的題目或已發布版本的修改，會被改回並列為「嚴重」。
- **不會**建立任何其他使用者、不會改你的管理員帳號或密碼、不會指派角色。

### C2. 建立資源與部署

0. 先完成 A7（遷移 0025、0026，已完成）與 C0（Directus 授權金鑰）。
1. **CMS 資料庫**：Supabase → **New project**
   - Name：`quizman-cms`；Region：**Northeast Asia (Tokyo)**；Database password：用密碼管理器產生並保存。
   - 建立前看畫面上的方案說明：如果多一個專案會收費，**先停下來**告訴開發用 AI（Supabase 免費方案每個組織最多 2 個
     啟用中的專案，目前會是 `quizman-staging` 與 `quizman-cms`）。
   - 建好後：專案 → **Connect** → **Session pooler**，記下 **Host** 與 **User**（不是秘密，第 6 步告訴開發用 AI）。
   - **已完成（2026-12-11）**：專案 ref `adbsldcemqeivnwmidmg`，東京，Free，Session pooler（port 5432）。Host
     `aws-0-ap-northeast-1.pooler.supabase.com` 與 User `postgres.adbsldcemqeivnwmidmg` 已寫進 `services/cms/wrangler.toml`。
     資料庫密碼只設在第 4 步的 `CMS_DB_PASSWORD`，不貼到聊天。
2. R2 → **Create bucket** → 名稱 `quizman-cms-media`、Location Asia-Pacific、Standard。**不要**開 public access。
   **不需要**上傳任何檔案。
3. R2 → **Manage API tokens → Create API token**（Directus 存放上傳檔用）：
   - Name：`quizman-cms-media-r2`
   - Permissions：**Object Read & Write**
   - Specify bucket(s)：**Apply to specific buckets only**，只選 `quizman-cms-media`
   - **Access Key ID** 與 **Secret Access Key** 只顯示一次，直接貼到第 4 步的 secret，並存進密碼管理器。
4. Workers & Pages → **Create** → Hello World → 名稱 `quizman-cms` → Deploy（佔位 Worker 不含容器，不產生容器費用）。
   然後 **Settings → Variables and Secrets**，加入（Type: Secret）：

   | 名稱                        | 值                                                                    |
   | --------------------------- | --------------------------------------------------------------------- |
   | `DIRECTUS_KEY`              | 新的隨機值                                                            |
   | `DIRECTUS_SECRET`           | 新的隨機值                                                            |
   | `KA_PUBLISH_SIGNING_SECRET` | 與 `quizman-api` 的 `PUBLISH_SIGNING_SECRET` 相同                     |
   | `CMS_DB_PASSWORD`           | 第 1 步的資料庫密碼                                                   |
   | `CMS_R2_ACCESS_KEY_ID`      | 第 3 步的 Access Key ID                                               |
   | `CMS_R2_SECRET_ACCESS_KEY`  | 第 3 步的 Secret Access Key                                           |
   | `DIRECTUS_ADMIN_EMAIL`      | 你自己的管理員 email（只在第一次啟動使用；登入成功後刪除這個 secret） |
   | `DIRECTUS_ADMIN_PASSWORD`   | 你自己的管理員密碼（同上；Directus 不會在重啟時用它重設密碼）         |
   | `CMS_DB_SSL_CA`（必要）     | Supabase → Project Settings → Database → SSL 下載的 CA 憑證全文       |
   | `DIRECTUS_LICENSE_KEY`      | C0 的 Directus 授權金鑰（2026-12-11 新增，第十個 secret）             |

5. Cloudflare Access（C3）先做好，記下 Team domain 與 AUD。
6. 告訴開發用 AI（都不是秘密）：第 1 步的 Host 與 User、C3 的 Team domain 與 AUD。它寫進 `services/cms/wrangler.toml`
   推上 `main`。這些值填好之前部署守門會拒絕部署，CMS Worker 也會拒絕所有請求。
   - **已完成（2026-12-11）**：Host、User、Team domain、AUD 都已填入並推上 `main`，部署守門已放行 CMS。
7. **（開始計費）** 建置已連接（2026-12-11）。Worker 在 `DIRECTUS_LICENSE_KEY` 設好之前不會啟動容器；設好之後第一次開啟
   CMS 就會啟動容器並開始計費。原本的連接步驟：`quizman-cms` → **Settings → Builds →
   Connect**，欄位與 B4 相同，但 Root directory `services/cms`、watch paths `services/cms/*`、`infra/directus/*`、
   `pnpm-lock.yaml`。第一次建置就會部署容器。費用估算見 [BACKUP_COST.md](BACKUP_COST.md) 的「和 CMS 容器共用內含量」。
8. 第一次開啟 `https://quizman-cms.xuzijun0201.workers.dev/` 會先經過 Access 登入，然後顯示「CMS 正在啟動」並自動重新整理，
   約 1–2 分鐘。用第 4 步的管理員帳號登入：
   - 左側應有 `ka_topics` 等資料表，Insights 有「主題營運分析」，**Settings → User Roles** 有六個角色。
   - 開啟 `ka_cms_access_reports`：最新一列「嚴重」應為 0，摘要列出「套用權限版本：0001, 0002, 0003」。
   - 沒有的話，到 `quizman-cms` → **Logs** 搜尋 `ka-publish`，把那幾行（不含秘密）貼給開發用 AI。
9. 登入成功後，刪除 `DIRECTUS_ADMIN_EMAIL` 與 `DIRECTUS_ADMIN_PASSWORD` 兩個 secret。
10. **上線後驗證**（做完 C4 之後；對應「雲端驗證報告」第 6、10 項，結果告訴開發用 AI）：
    - Runtime Secrets：在 `ka_mail_campaigns` 建一封 NOTICE 草稿並儲存。`api_status` 變成 `DRAFT` 代表 CMS 與 API
      的簽章 secret 一致；`ERROR` 時把 `api_result` 告訴開發用 AI。
    - R2：上傳一張主題封面並發佈第一個內容版本。發佈成功後 `/v1/config` 會回 `releaseId`，封面經 `quizman-media-staging`
      提供；Cron 那筆 `no active content release` 也會停止出現。
    - Durable Objects 與 API→即時的 Service Binding（第 4、5 項）要用 App（D）開一個好友房間才會用到。

### C3. Cloudflare Access

1. Workers & Pages → `quizman-cms` → **Settings → Domains & Routes** → `workers.dev` 那一列 → **Enable Cloudflare Access**。
   第一次使用 Zero Trust 會要求選團隊名稱與方案：選 **Free**；若要求付款資訊，先停下來。
2. **Manage Cloudflare Access** → 編輯 policy：Action **Allow**，Include → **Emails** → 只填你自己的 email（之後有
   其他人再加）。不要用 Everyone。
3. 記下（不是秘密）：**Team domain**（Zero Trust → **Settings**，`<團隊>.cloudflareaccess.com`）與 **AUD**
   （Zero Trust → **Access → Applications** → 這個應用 → **Overview** → Application Audience (AUD) Tag）。

### C4. 你的帳號與員工編號（使用官方信件、補償、停權等管理動作前）

管理動作由遊戲 API 執行，API 只認 `ops.staff` 裡的員工。只做一次：

1. Supabase → `quizman-staging` → SQL Editor 執行（不含秘密）：

   ```sql
   INSERT INTO ops.staff (user_id, role) VALUES (gen_random_uuid(), 'OWNER') RETURNING user_id;
   ```

2. 複製回傳的 `user_id`。CMS → 右上角你的帳號 → 使用者資料 → `ka_staff_id` 貼上 → 儲存。
3. 建議（非必要）：日常工作另建一個自己的帳號、指派 **Owner** 角色，管理員帳號只留給設定用。Owner 角色有營運需要的
   全部權限，但改不到玩家資料、已核准的題目與已發布版本。其他人的帳號與角色都由你在 **User Directory** 管理。
4. **兩步驟驗證（必要）**：權限版本 0002 讓 Owner 政策要求兩步驟驗證。下次登入 CMS 時 Directus 會請你用驗證器 App
   （1Password、Google Authenticator 等）掃描 QR code。高風險確認（發放金幣或遊玩次數、停權、含獎勵或對戰設定的
   內容發布）都要輸入這裡的 6 位數驗證碼。驗證器請一併備份，換手機時先轉移。
5. **單人營運**：主要環境預設 `OPERATING_MODE = "SINGLE_OWNER"`，你一個人就能發布題庫、管理主題、發官方公告與
   免費活動獎勵，不需要第二位管理員。高風險操作會顯示影響預覽、要你輸入確認碼，部分還有 30 分鐘冷卻與每日額度。
   怎麼操作、額度多少、什麼情況仍需第二個人，見 [SINGLE_OPERATOR_APPROVALS.md](SINGLE_OPERATOR_APPROVALS.md)。

### C5. 休眠、重啟與費用實測（部署後一週內）

1. 在 CMS 建一題草稿，關掉分頁，等 6 分鐘以上。
2. `quizman-cms` → **Logs**：找 `cms_container_stopped`，`idleSeconds` 應接近 300。把這一行（不含秘密）貼給開發用 AI。
3. 重新開啟 CMS：草稿還在；Logs 有 `cms_extension_synced` 且 `written` 為 0；`ka_cms_access_reports` 沒有新增嚴重項目。
4. 若出現 `JavaScript heap out of memory` 或容器反覆重啟，代表 1 GiB 不夠，開發用 AI 會提出升級建議與價格差。
5. 一週後到 Cloudflare 帳單用量頁看 Containers 用量。

### C6. 匯入題目（只用瀏覽器）

1. CMS → **ka_question_imports** → 新增 → 把題目 CSV（含標題列，最多 500 列）貼進 `csv` → 儲存。
2. 幾秒後重新整理：`imported` 表示已建立草稿；`failed` 表示一題都沒建，`report` 列出每個問題在第幾列。
3. 匯入只建立草稿。審核者填 `verified_at` 與 `reviewer` 後才能核准。欄位說明見 `docs/QUESTION_IMPORT_SPEC.md`。

---

### C6a. Directus 紀錄保存（CMS 執行環境修復完成後）

Directus 12.7.0 官方提供紀錄保存設定（`DATA_RETENTION_POLICY.md` DBL-08）。設定值會由 CMS 執行環境的修復工作加入，不需要你手動改：`RETENTION_ENABLED=true`、`ACTIVITY_RETENTION=90d`、`REVISIONS_RETENTION=30d`、`FLOW_LOGS_RETENTION=30d`。

啟用前，請在 `quizman-cms` 的 SQL Editor 貼上 `infra/directus/checks/retention_report.sql`（只讀不寫），把結果交給開發用 AI，用來決定第一次是否要手動分批清理，以及匯入暫存、分析報表與未被引用的媒體要不要清。

### C7. CMS 一直停在啟動頁時要看的紀錄

開發用 AI 沒有 Cloudflare 後台權限，看不到容器的實際輸出。CMS 停在啟動頁超過 8 分鐘，或頁面顯示「CMS 連續啟動失敗」時，請看這幾個地方（**不要**把任何密碼、金鑰或憑證內容貼到聊天，只貼事件名稱與錯誤文字）：

1. **CMS 的啟動頁本身**（2026-12-12 起）：容器會先逐段檢查資料庫（CA、DNS、TCP、TLS 與憑證驗證、資料庫登入、SELECT 與 schema、建立資料表的權限），再執行 Directus bootstrap，結果以「容器啟動報告」表格顯示在啟動頁，完整 JSON 在 `/__cms/boot-report`（都在 Access 後面，已移除秘密）。把第一個「失敗」那一行，以及「Directus bootstrap」那一行貼到聊天就夠了。Workers Logs 裡每個階段也各有一行，事件名稱就是 `cms_db_dns`、`cms_db_tls`、`cms_db_auth` 這些。
   - `CMS_DB_SSL_CA` 現在是必要的：沒設或不是 PEM 憑證時，CMS 會直接回「CMS settings missing: CMS_DB_SSL_CA …」，不會啟動容器。
2. **Workers & Pages → `quizman-cms` → Deployments**：最新一筆的 commit 要是 main 上最新的版本（包含 `Forward CMS requests to the container over HTTP` 這次修正）。
3. **Workers & Pages → `quizman-cms` → Observability → Logs**（或 Logs 分頁），時間選問題發生的那段，依序找：
   - Worker 自己的事件：`cms_container_started`（第幾次、時限幾秒）、`cms_preflight_database`（`tcp`、`tls` 是否為 `ok`／`offered`）、`cms_preflight_db_ca`（`certificates` 應為 1 以上；`repaired: true` 代表貼上時換行不見了，已自動修回）、`cms_preflight_r2_key`（`verdict` 應為 `accepted`；`rejected` 時 `code` 會寫出 R2 的拒絕原因）、`cms_container_not_started`、`cms_preflight_http`（授權伺服器有沒有回應）、`cms_container_probe`（ping 看到什麼）、`cms_container_startup_deadline`、`cms_container_stopped`（`error` 欄位）、`cms_container_failed`（`lastError`）。
   - 容器的輸出（Directus 與 PM2 的原文）：`Initializing bootstrap`、`Running migrations`、`Done`、`PM2 log: App [directus:0] online`、`Extensions loaded`、`Server started at http://0.0.0.0:8055`。最後一行出現在哪一步之後就是卡在哪裡；`Failed to sync extensions`、`LicenseServerError`、`UNABLE_TO_VERIFY`、`password authentication failed`、`ENOTFOUND` 這類錯誤請整行貼上（不含任何秘密）。
   - 容器以代碼 1 退出時，在 `cms_container_stopped` 前幾秒找容器輸出的最後一行錯誤，對照：
     - `Failed to sync extensions`，緊接一行含 `"err"` 的 JSON：R2 拒絕金鑰（只會在資料庫已安裝時以代碼 1 出現；空資料庫會先建好表，之後以代碼 2 退出）。`SignatureDoesNotMatch` 是 Secret Access Key 錯、`InvalidAccessKeyId` 是 Access Key ID 錯、`AccessDenied` 是 Token 沒有這個 bucket 的讀寫權限、`NoSuchBucket` 是 bucket 名稱或帳號不對。
     - `password authentication failed for user`（代碼 `28P01`）：`CMS_DB_PASSWORD` 不對。
     - `Tenant or user not found`：`CMS_DB_USER` 少了 `.<專案代碼>`，或連到別的區域的 pooler。
     - `UNABLE_TO_VERIFY_LEAF_SIGNATURE`、`self-signed certificate in certificate chain`：`CMS_DB_SSL_CA` 不是這個 Supabase 專案的 CA。
     - `ENOTFOUND`、`ECONNREFUSED`：`CMS_DB_HOST` 或 port 不對。
4. **Workers & Pages → Containers → `quizman-cms-directuscontainer-main`**：實例的狀態、CPU 與記憶體曲線，以及停止時的結束代碼。

也請確認 `CMS_DB_HOST` 用的是 Supabase 的 **Session pooler** 主機（`aws-0-…pooler.supabase.com`，port 5432），不是只有 IPv6 的直連主機 `db.<專案>.supabase.co`。修正設定或 secret 後，CMS 會自動再試一次；只想重試時，按啟動頁上的「重新啟動 CMS」。

## D. App：封閉測試建置（expo.dev，雲端）

1. expo.dev → 建立專案（名稱 `quizman`），把 **Project ID** 告訴開發用 AI（不是秘密），由它寫進 `app.json`。
2. 專案 → **Environment variables** → 環境 **preview**，新增（都是公開值）：
   - `EXPO_PUBLIC_API_URL` = `https://quizman-api.xuzijun0201.workers.dev`
   - `EXPO_PUBLIC_SUPABASE_URL` = `https://ooaamvfpxflwybwmippj.supabase.co`
   - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = A5 的 publishable key
3. 專案 → **GitHub** → 連接 `TzuChunHsu/quizman`，Base directory `apps/mobile`，建置設定檔選 **closed-test**
   （只做內部發佈，不上架）。iOS 實機安裝需要 Apple Developer 帳號（第二部分 #6）。
4. 正式上線時改用 **production** 設定檔與 **production** 環境變數，見 [PRODUCTION_PROMOTION.md](PRODUCTION_PROMOTION.md)。

---

## E. 每日備份（開始計費，先在聊天告訴開發用 AI 你核准了）

設計與限制見 [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)。Worker `quizman-backup` 每天 08:00 UTC（紐約凌晨 3 點）
啟動一個 basic 容器幾分鐘，完成後立即關閉。Workers Paid 方案含一定的容器用量，預期每月用量在包含額度內，但請以
官方價格頁算過，詳見 [BACKUP_COST.md](BACKUP_COST.md)。現在的資料量下容器與 R2 都在內含量內；要注意的是 Supabase
Free 每月 5 GB 的流出流量，每日完整備份會用掉一部分，資料變大後要改成每 2–3 天一次或升級 Pro。

### E1. 私有 bucket

R2 → **Create bucket** → 名稱 `quizman-backups`、Location Asia-Pacific、**Standard**（不要選 Infrequent Access）。
**不要**開 public access 或 r2.dev 網域，不需要 API token（Worker 直接綁定）。

選擇性的保險：bucket → **Settings → Object lifecycle rules → Add rule** → Prefix `daily/` → 220 天後刪除。正常情況
程式自己會清理（每日 14 份、每週 8 份、每月 6 份；`KEEP_DAILY`、`KEEP_WEEKLY`、`KEEP_MONTHLY`），這條只防程式出錯時無限累積。

### E2. Worker 與雲端部署

1. Workers & Pages → **Create** → Hello World → 名稱 `quizman-backup` → **Deploy**。
2. `quizman-backup` → **Settings → Builds → Connect**，欄位與 B4 相同，但 Root directory `services/backup`，
   watch paths `services/backup/*`、`pnpm-lock.yaml`。第一次建置就會部署 Worker、每日排程與容器設定。
3. 部署成功後先不用等排程：還沒有金鑰與連線字串時，排程只會記錄設定不完整（不會啟動容器）。

### E3. 備份金鑰（只用瀏覽器）

1. 開 `https://quizman-backup.xuzijun0201.workers.dev/keygen` → **產生金鑰**。金鑰在你的瀏覽器裡產生，不會傳到任何地方。
2. **下載私密金鑰**，存進密碼管理器（例如 1Password 的檔案附件），再存一份離線備份（例如加密隨身碟）。
   **弄丟私密金鑰，所有備份都無法還原；不要貼到聊天、Cloudflare 或 GitHub。**
3. **複製公開金鑰** → `quizman-backup` → **Settings → Variables and Secrets → Add** → Type **Secret**、名稱
   `BACKUP_PUBLIC_KEY` → 貼上 → **Deploy**。公開金鑰本身不怕外流，用 secret 只是為了不寫進 repo。
4. 記下頁面上的金鑰識別碼，之後每份備份的說明檔都會寫它。

### E4. 資料庫連線字串（只貼在 Cloudflare）

兩個都用 Supabase 的 **Session pooler**（port 5432），不要用 Transaction pooler（6543，不支援備份需要的一致快照），
也不要用 Direct connection。

1. Supabase → `quizman-staging` → **Connect** → **Session pooler** → 複製 URI，把 `[YOUR-PASSWORD]` 換成這個專案
   建立時的資料庫密碼（`postgres` 角色，不是 A3 的 `quizman_api`）。貼到 `quizman-backup` 的 Secret `GAME_DB_URL`。
   - 找不到密碼時，可以在 **Project Settings → Database → Reset database password** 重設。遊戲 API 用的是
     `quizman_api`，不受影響。
2. Supabase → `quizman-cms` → 同樣複製 Session pooler URI，密碼就是 C2 的 `CMS_DB_PASSWORD`。貼到 Secret
   `CMS_DB_URL`。
   - **不要**重設 `quizman-cms` 的資料庫密碼；若真的重設，`quizman-cms` Worker 的 `CMS_DB_PASSWORD` 也要一起換。
3. 選擇性：失敗通知。Discord 頻道 → **編輯頻道 → 整合 → Webhook → 新 Webhook → 複製網址**（或 Slack 的
   Incoming Webhook），貼到 Secret `ALERT_WEBHOOK_URL`。通知內容不含任何連線字串或密碼。
4. CMS 還沒建立（C 節）時，可以先只設 `GAME_DB_URL`；每天的報告會把 CMS 列為設定不完整並通知，但遊戲資料庫照常備份。

### E5. 第一次備份後檢查（隔天）

1. 08:00 UTC 之後：R2 → `quizman-backups` → `status/latest.json` → 下載打開。`ok` 應為 `true`，每個資料庫有
   `bytes`、`tables` 與 `restoreTest.ok: true`。
2. `quizman-backup` → **Logs** 搜尋 `backup_ok` 或 `backup_failed`。失敗時把那一行（不含秘密）貼給開發用 AI；
   第一次雲端執行最可能的問題是套件安裝或連線方式，都可以從日誌看出來。
3. 用 `/verify` 頁面檢查一次（DISASTER_RECOVERY「確認備份是好的」）：證明你的私密金鑰解得開。

---

## 第二部分：其他外部服務

價格與免費額度：除 R2 外本次沒有逐一查證，狀態 NOT VERIFIED，請 Owner 在官方網站確認後再決定。

| #   | 服務                                        | 為什麼需要                                                                   | 狀態                                    | 會卡住的工作       |
| --- | ------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------- | ------------------ |
| 1   | GitHub 方案與帳單                           | Actions 目前因帳單問題不執行；私有 repo 的分支保護 API 回 403                | 待 Owner 處理                           | 自動 CI、分支保護  |
| 2   | Supabase                                    | 登入、遊戲資料庫                                                             | `quizman-staging`、`quizman-cms` 已建立 | —                  |
| 3   | Cloudflare                                  | API、即時對戰、邀請頁、媒體、CMS                                             | B1–B5 已完成；C 待做                    | —                  |
| 4   | Directus 授權                               | Directus 12 沒有金鑰時只允許 25 個資料表、3 個使用者，且不允許限制欄位的權限 | 申請 Open Innovation Grant（C0）        | CMS 第一次啟動     |
| 5   | RevenueCat                                  | App 內購與退款 webhook                                                       | 未見證據                                | IAP sandbox 測試   |
| 6   | Apple Developer Program + App Store Connect | iOS 建置、內購、Sign in with Apple、Universal Links                          | 未見證據                                | iOS 實機、上架     |
| 7   | Google Play Console                         | Android 上架、內購、App Links                                                | 未見證據                                | Android 上架       |
| 8   | Expo EAS                                    | 雲端建置 App                                                                 | D 部分待做                              | 實機測試           |
| 9   | 網域                                        | 正式環境的 API、即時對戰、邀請連結網址                                       | 封閉測試用 workers.dev 即可；升格前需要 | 正式環境           |
| 10  | Google Cloud、Meta Developers               | Google、Facebook 登入                                                        | 未見證據                                | 真實登入、訪客綁定 |
| 11  | AdMob                                       | 自願觀看的獎勵廣告，預設關閉                                                 | 未見證據                                | 需 Owner 先核准    |
| 12  | 監控、客服信箱、條款與隱私頁                | 錯誤追蹤、客服、刪帳                                                         | 未見證據                                | Beta 前            |
| 13  | 實機、測試者、題庫審核、合法素材            | 實機測試與正式題庫                                                           | 未見證據                                | 實機、正式題庫     |

### RevenueCat

1. 建立專案，連接 App Store Connect 與 Google Play；依 `docs/ECONOMY.md` 建立商品（價格需 Owner 核准）。
2. Webhook 指向 `https://quizman-api.xuzijun0201.workers.dev/webhooks/revenuecat`，Authorization 填 B3 的
   `REVENUECAT_WEBHOOK_AUTH`。
3. App 的公開 SDK key：`EXPO_PUBLIC_RC_APPLE_KEY`、`EXPO_PUBLIC_RC_GOOGLE_KEY`（加到 D 的 preview 環境）。

### Apple、Google

1. 開發者帳號需要個人或公司身分驗證，只有 Owner 能申請。
2. 建立 App（bundle id 與 package 見 `apps/mobile/app.json`，目前是佔位值，定案後告訴開發用 AI）、內購商品、sandbox 帳號。
3. 正式環境的 `APPLE_APP_IDS`、`ANDROID_PACKAGE`、`ANDROID_SHA256_FINGERPRINTS`、商店網址在
   `apps/invite-web/wrangler.toml` 的 `[env.main]`，定案後告訴開發用 AI（升格清單第 7 項）。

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

## 相關文件

- [PRODUCTION_PROMOTION.md](PRODUCTION_PROMOTION.md)：正式上線的升格清單（不重建任何資源）與上線後的獨立測試環境。
- [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)：每日加密備份、免費方案的限制、每個元件的復原方式、還原步驟。
- [SINGLE_OPERATOR_APPROVALS.md](SINGLE_OPERATOR_APPROVALS.md)：單人營運與多人審批兩種模式、保護措施、待核准的設計。
- [adr/0019-directus-on-cloudflare-containers.md](adr/0019-directus-on-cloudflare-containers.md)：CMS 架構。
