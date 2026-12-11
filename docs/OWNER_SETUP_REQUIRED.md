# Owner 需要準備的外部服務（OWNER ACTION REQUIRED）

更新：2026-12-11，分支 `work/v15-phase2-handoff`。

這份清單只整理程式碼實際用到的服務。開發用 AI 沒有建立任何帳號、沒有付款、沒有部署，也沒有讀過任何正式 secret。
「是否已有帳號」一欄只寫在 repo 裡看得到的證據；看不到的一律寫「未見證據」，請 Owner 自行確認。
價格與免費額度：除了 R2（2026-12-11 查過官方定價頁，見下方「媒體」一節）以外，其餘服務本次沒有逐一查證，所以**不寫金額**，狀態為 NOT VERIFIED。請 Owner 在各服務的官方網站確認後再決定方案。

Secret 一律用 `wrangler secret put`、EAS secrets 或各平台的 secret 管理放置，**不要**寫進 repo、聊天或 issue。

| #   | 服務                                                   | 為什麼需要                                                                                     | 是否已有帳號（證據）                                                                                                | 官方網址                                                              | 會卡住的工作                                  |
| --- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------- |
| 1   | GitHub 方案升級或改公開                                | 私有 repo 的 branch protection API 回 403；Actions 額度不足時作者改用 `[skip ci]`              | repo 存在且為 private（2026-12-10 驗證）                                                                            | https://github.com/pricing                                            | 分支保護、PR 自動 CI（A 項）                  |
| 2   | Supabase（Auth + Postgres）                            | 正式登入（Google/Facebook/Apple）、JWT/JWKS、遊戲資料庫                                        | 未見證據（`wrangler.toml` 只有本機 issuer）                                                                         | https://supabase.com/dashboard                                        | staging/正式環境、所有線上測試                |
| 3   | Cloudflare（Workers、Durable Objects、Hyperdrive、R2） | API（`ka-api`）、即時對戰（`ka-realtime`）、邀請頁（`invite-web`）、題目媒體（`MEDIA_BUCKET`） | 交接規格寫在 Owner「現有帳號下」建立；repo 中沒有 QuizMan 的資源 ID（`HYPERDRIVE` 仍是佔位）；不要共用猜歌的 secret | https://dash.cloudflare.com/                                          | 部署、真實 DO 休眠/驅逐測試（T04-03、T08-03） |
| 4   | Directus 主機                                          | 題庫與設定的 CMS、雙人簽核發布                                                                 | 本機 Docker 可用；正式主機與授權資格未見證據                                                                        | https://directus.io/                                                  | 正式內容發布流程                              |
| 5   | RevenueCat                                             | App 內購買與退款 webhook（`REVENUECAT_WEBHOOK_AUTH`）                                          | 未見證據（App 讀 `EXPO_PUBLIC_RC_*`，值為空）                                                                       | https://app.revenuecat.com/                                           | IAP sandbox 測試、offer code（KI-REV-05）     |
| 6   | Apple Developer Program + App Store Connect            | iOS 建置、內購商品、Sign in with Apple、Universal Links（`APPLE_APP_IDS`）                     | 未見證據                                                                                                            | https://developer.apple.com/programs/                                 | iOS 實機、上架                                |
| 7   | Google Play Console                                    | Android 上架、內購、App Links（`ANDROID_SHA256_FINGERPRINTS`）                                 | 未見證據                                                                                                            | https://play.google.com/console/                                      | Android 上架、IAP sandbox                     |
| 8   | Expo EAS                                               | development client 與商店建置（ADR 0011）                                                      | 未見證據                                                                                                            | https://expo.dev/                                                     | 實機測試建置                                  |
| 9   | 網域                                                   | 邀請連結（`INVITE_BASE_URL`）、`.well-known` 檔案                                              | 未見證據                                                                                                            | 依 Owner 選擇的註冊商                                                 | 好友房邀請連結                                |
| 10  | Google Cloud / Meta Developers                         | Google、Facebook 登入的 OAuth client 與 redirect                                               | 未見證據                                                                                                            | https://console.cloud.google.com/ 、 https://developers.facebook.com/ | 真實登入（E05）                               |
| 11  | AdMob                                                  | 僅自願 rewarded ads，預設關閉                                                                  | 未見證據；程式中沒有廣告 SDK                                                                                        | https://admob.google.com/                                             | 廣告（H03，需 Owner 先核准用途）              |
| 12  | 監控與客服信箱、網站                                   | 錯誤追蹤、客服 email、刪帳／條款／隱私頁                                                       | 未見證據；程式中沒有監控 SDK                                                                                        | 由 Owner 選擇                                                         | Beta 前（I08）                                |
| 13  | 人力與素材                                             | 實體 iPhone/Android、測試者、題庫審核人、合法美術與音效                                        | 未見證據                                                                                                            | —                                                                     | 實機測試、正式題庫（G03）                     |

## 每個服務的步驟

### 1. GitHub

1. 決定升級 GitHub Pro / Team，或接受無分支保護。
2. 升級後在 Settings → Branches 對 `main` 開保護：需 PR、需 `CI` 通過、禁止 force push。
3. 若 Actions 額度不足，Settings → Billing 設定上限；之後移除 PR 上的 `[skip ci]` 習慣。

- 需要的 ID：無。環境變數：無。

### 2. Supabase

1. 建立 staging 專案（之後再建 production），區域建議選近台灣的區域。
2. Authentication → Providers 啟用 Google、Facebook、Apple（各自需要 #6、Google Cloud、Meta 開發者帳號的 client id）。
3. 以 `supabase/migrations/` 依序套用遷移（目前到 `0013`），建立 `ka_api` 角色（見 `docs/DATABASE.md`）。
4. 記下：Project URL、anon key（公開）、JWKS URL、資料庫連線字串（secret）。

- 環境變數：API `SUPABASE_JWKS_URL`、`JWT_ISSUER`、`JWT_AUDIENCE`；App `EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_ANON_KEY`。
- Secret：資料庫連線字串放進 Cloudflare Hyperdrive 設定，不進 repo。

### 3. Cloudflare

1. 建立帳號並確認 Durable Objects 可用的方案（以官方頁面為準）。
2. 建立 Hyperdrive（指向 #2 的資料庫，交易路徑關閉快取，見 `wrangler.toml` 註解）、R2 bucket（媒體）。
3. `wrangler secret put`：`SERVICE_SIGNING_SECRET`、`TICKET_SECRET`、`PUBLISH_SIGNING_SECRET`、`REVENUECAT_WEBHOOK_AUTH`、`ANSWER_ENCRYPTION_KEY`、`MEDIA_SIGNING_SECRET`。
4. 先部署 `--env staging`；正式部署需要 Owner 明確核准。

- 需要的 ID：Hyperdrive id、R2 bucket 名稱、account id。

### 4. Directus

1. 選擇自架（Docker，`infra/directus/`）或託管。
2. 匯入 `infra/directus/schema/collections.json` 與 `roles.json`（角色矩陣待 Owner 核准）。
3. 設定 `KA_API_URL` 與發布簽署金鑰（與 API 的 `PUBLISH_SIGNING_SECRET` 相同）。

### 5. RevenueCat

1. 建立專案，連接 App Store Connect 與 Google Play。
2. 依 `docs/ECONOMY.md` 建立商品（價格需 Owner 核准）。
3. Webhook 指向 `/webhooks/revenuecat`，Authorization 值放進 `REVENUECAT_WEBHOOK_AUTH`。

- App 環境變數：`EXPO_PUBLIC_RC_APPLE_KEY`、`EXPO_PUBLIC_RC_GOOGLE_KEY`（公開 SDK key）。

### 6–7. Apple、Google

1. 註冊開發者帳號（需要個人或公司身分驗證，只有 Owner 能做）。
2. 建立 App（bundle id / package 見 `apps/mobile/app.json`）、內購商品、sandbox 測試帳號。
3. 把 Team ID + bundle id 填進 `APPLE_APP_IDS`，Play 簽章 SHA-256 填進 `ANDROID_SHA256_FINGERPRINTS`。

### 8. Expo EAS

1. 建立 Expo 帳號與專案，`eas init` 後把 project id 寫入 `app.json`（這一步會改 repo，請在本機做並提交）。
2. 用 `eas build --profile development` 產生 development client。

### 9. 網域

1. 取得網域，指向 `invite-web` Worker。
2. 設定 `INVITE_BASE_URL`、`APP_STORE_URL`、`PLAY_STORE_URL`。

### 媒體：主題封面與題目圖片（Cloudflare R2 + Directus 儲存）

程式已完成並在本機用 Directus 12.7 實測：編輯在 Directus 上傳原圖 → Directus 依焦點裁成 16:9 WebP（1280×720 與
480×270）→ 經簽章的 `/internal/media` 交給 API → API 檢查格式、尺寸與上傳者身分後，以內容雜湊檔名寫進 R2。
Directus **不需要也不會拿到** R2 的金鑰；玩家只能透過短效簽章連結讀圖。細節見 [TOPIC_MANAGEMENT.md](TOPIC_MANAGEMENT.md)。

需要 Owner 做的事：

1. Cloudflare → R2 → 建立 bucket `quizman-media-staging`（之後正式環境另建 `quizman-media-production`），
   Location 選 Asia-Pacific。**不要**開 public access，也不要綁 r2.dev 網域。
2. 在 `services/api/wrangler.toml` 取消 `[[env.staging.r2_buckets]]` 那三行的註解（bucket 名稱照上面）。
3. `wrangler secret put MEDIA_SIGNING_SECRET --env staging`（隨機 32 字元以上），並在 staging vars 加
   `PUBLIC_API_URL`（API 的公開網址）。
4. Directus 的**原圖**儲存（二擇一）：
   - 自架：保留 `STORAGE_LOCATIONS: local`，把 `uploads` volume 納入備份即可，不需額外服務。
   - 也想放雲端：另建 bucket `quizman-cms-originals`，建立**只限這個 bucket** 的 R2 API token（Object Read & Write），
     依 Directus 文件設定 `STORAGE_LOCATIONS=r2`、`STORAGE_R2_DRIVER=s3`、`STORAGE_R2_KEY/SECRET/BUCKET/ENDPOINT`。
     這個 token 不能有遊戲媒體 bucket 的權限。
5. 每位會上傳圖片的 Directus 帳號，要在使用者資料填 `ka_staff_id`，對應 `ops.staff` 中啟用的 CONTENT、OPS 或
   OWNER（其他角色會被 API 拒絕）。
6. 已在用的 Directus 請重跑 `node infra/directus/scripts/bootstrap.mjs`：會新增 `ka_media.source/kind/thumb/process_note`，
   並把檔案欄位改成系統填入。

費用（Cloudflare 官方 R2 定價頁，2026-12-11 查詢；Standard 儲存）：

| 項目                           | 每月免費額度 | 超過後              |
| ------------------------------ | ------------ | ------------------- |
| 儲存                           | 10 GB-month  | US$0.015 / GB-month |
| Class A（寫入、列出）          | 100 萬次     | US$4.50 / 百萬次    |
| Class B（讀取）                | 1,000 萬次   | US$0.36 / 百萬次    |
| 流量（egress，經 Worker 讀取） | 不收費       | 不收費              |

估算：封面＋縮圖約 0.1–0.3 MB／主題，題目圖約 0.1–0.2 MB／張；200 個主題加 5,000 張題目圖約 1 GB，寫入只在上傳時發生，
讀取有 App 端快取。上線初期預期落在免費額度內，**US$0／月**；但 R2 需要在 Cloudflare 帳號開通付款方式才能啟用，
媒體讀取也會計入 Workers 的請求數（Workers 定價另計，未查證）。Infrequent Access 儲存沒有免費額度，**不要選**。

## 其他 Owner 才能提供的東西

| 項目                                             | 狀態                       | 影響                                             |
| ------------------------------------------------ | -------------------------- | ------------------------------------------------ |
| `C:\Projects\quizman-exports\2026-12-10\` 匯出檔 | 開發用 AI 無法讀取本機檔案 | 無法比對先前 Claude 對話中的決策                 |
| 完整 Knowledge_Arena_v1.5 企劃（含 25 項細節）   | 不在 repo                  | 依規格「不得推測」，相關項目維持 NOT IMPLEMENTED |
| `proposal/v15-room-rules`（656be11）             | 遠端不存在                 | 排行資格、壓力測驗資格、好友房計分提案無法審閱   |
