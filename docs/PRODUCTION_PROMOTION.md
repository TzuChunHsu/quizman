# 正式上線檢查清單（從封閉測試升格）

更新：2026-12-11。Owner 決定（2026-12-11）：只建立**一套主要雲端環境**，現在做封閉測試，正式上線時**直接升格**，不再重建一套 Production。

## 設計

- 主要環境是每個 `wrangler.toml` 的 `[env.main]`：Worker `quizman-api`、`quizman-realtime`、`quizman-invite`、`quizman-cms`。已建立的 Supabase `quizman-staging`、Hyperdrive `quizman-hyperdrive-staging`、R2 `quizman-media-staging`、資料庫角色與 24 個遷移**保留不動**，名稱不影響升格。
- 封閉測試靠這幾點不對外開放：App 只用 EAS `closed-test` 內部發佈（不上架）、邀請頁不放商店連結、內購走 SANDBOX、workers.dev 網址不公開、部署守門（`tools/deploy/guard.mjs`）。**採用正式資源名稱不代表開放給大眾。**
- 每個 Worker 的 `RELEASE_STAGE` 寫明目前階段：`closed-test` → `public`。部署守門會擋下「只改了一半」的設定（例如 `public` 但內購還是 SANDBOX）。
- **升格後，推上 `main` 不會直接上線。** `RELEASE_STAGE=public` 時，Workers Builds 只會上傳新版本（`wrangler versions upload`），要由 Owner 在 Cloudflare 後台按 **Deploy** 才會給玩家使用；或由一個人為那一次部署設定 `QUIZMAN_PRODUCTION_DEPLOY_APPROVED=yes`。
- 正式上線後，新功能**不在主要環境測試**，改用 `[env.test]`：獨立的 Worker（`quizman-*-test`）、獨立的資料庫、Hyperdrive 與 bucket，與真實玩家資料完全隔開（見下方「上線後的測試」）。

## 升格前必須完成（任何一項沒完成就不升格）

| #   | 項目                                                                                                                                 | 誰          | 備註                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ---------------------------------------------------------------------------------------------------- |
| 1   | 每日加密備份已部署並連續成功至少 7 天（`status/latest.json`），且 Owner 用 `/verify` 解開過一次（Supabase 維持免費方案）             | Owner       | `docs/DISASTER_RECOVERY.md`、`OWNER_SETUP_REQUIRED.md` E 節。備份容器是計費資源，部署前要 Owner 核准 |
| 2   | 封閉測試資料的處理：決定保留或清除測試帳號、測試戰績、測試購買與排行榜                                                               | Owner 決定  | 開發端準備一份可先在 `[env.test]` 試跑、需 Owner 審閱的清理 SQL；**不會**直接在主要環境執行          |
| 3   | 營運模式：確認 `OPERATING_MODE`（預設 `SINGLE_OWNER`，不需要第二位管理員）、Owner 已啟用兩步驟驗證、單人額度符合營運需求             | Owner       | `docs/SINGLE_OPERATOR_APPROVALS.md`。有第二位營運人員後可改 `MULTI_APPROVER`                         |
| 4   | 正式網域：API、即時對戰、邀請頁改用自己的網域（商店送審前就要定，App 與邀請連結會寫死網址）                                          | Owner 決定  | 網域費用由 Owner 決定；改網域要同時改 `PUBLIC_API_URL`、`REALTIME_PUBLIC_URL`、`INVITE_BASE_URL`     |
| 5   | Apple、Google 開發者帳號、App 上架資料、內購商品、隱私權與條款頁、客服信箱                                                           | Owner       | `OWNER_SETUP_REQUIRED.md` 第二部分                                                                   |
| 6   | RevenueCat 正式專案：連正式商店、webhook 指向主要 API、`REVENUECAT_WEBHOOK_AUTH`                                                     | Owner       |                                                                                                      |
| 7   | 邀請頁填入正式值：`APPLE_APP_IDS`、`ANDROID_PACKAGE`、`ANDROID_SHA256_FINGERPRINTS`、`APP_STORE_URL`、`PLAY_STORE_URL`               | Owner 提供  | 都不是秘密，告訴開發端寫入 `apps/invite-web/wrangler.toml`                                           |
| 8   | EAS：expo.dev 的 **production** 環境變數（API 網址、Supabase URL、publishable key、RevenueCat 公開 key），用 `production` 設定檔建置 | Owner       | 都是公開值                                                                                           |
| 9   | Directus 授權：超過免費版帳號數前決定                                                                                                | Owner 決定  | `docs/DEPENDENCY_REVIEW.md`                                                                          |
| 10  | 實機測試、題庫審核、素材授權、監控                                                                                                   | Owner＋開發 | `docs/DEVICE_TEST_PLAN.md`                                                                           |
| 11  | `[env.test]` 已建好並跑過一次完整測試（見下方）                                                                                      | Owner＋開發 | 上線後的新功能都在這裡測                                                                             |
| 12  | CMS 權限報告 `ka_cms_access_reports` 最新一列沒有嚴重項目                                                                            | Owner 確認  |                                                                                                      |

## 升格當天

開發端準備一個「升格」提交，Owner 確認後才推上 `main`。內容只有：

1. 每個 Worker 的 `[env.main.vars]`：`RELEASE_STAGE` 改成 `public`。
2. `quizman-api`：`ENVIRONMENT` 改成 `production`、`STORE_ENVIRONMENT` 改成 `PRODUCTION`；若換了網域，同時改三個網址。
3. `quizman-cms`：`KA_PUBLISH_REQUIRED_APPROVALS` 依第 3 項改成 `2`。
4. `apps/invite-web`：填入第 7 項的值。

推上後 Workers Builds 只會**上傳**新版本，不會直接上線。Owner：

1. Cloudflare → Workers & Pages → 每個 Worker → **Deployments**：確認最新的版本是升格提交，按 **Deploy**。建議順序：`quizman-realtime` → `quizman-api` → `quizman-invite` → `quizman-cms`。
2. 驗證：`https://<API 網址>/health` 回 `"status":"ok"`；`/v1/config` 回 `releaseId`；用 TestFlight／內部測試版登入、玩一局、看排行榜；用 sandbox 以外的帳號做一次真實小額購買（或交由 Apple、Google 審核流程）。
3. 送審 App（`production` 設定檔）。

**有問題時回退：** 同一個 Deployments 頁面選上一個版本按 **Deploy**（立即生效，不需要重新建置）。資料庫遷移只往前加，所以回退 Worker 版本前，開發端會先確認新版本沒有用到新遷移；有的話改為修正後再發一個版本。

## 上線後的測試（與真實玩家隔離）

- 新功能先在本機開發（`pnpm dev` 與測試），再到 `[env.test]` 測，**不在主要環境測試**。
- `[env.test]` 需要的資源（上線前一次建立，名稱已寫在設定檔）：
  - Supabase 專案（例如 `quizman-test`）：注意 Supabase 免費方案每個組織最多 2 個啟用中的專案，目前已有 `quizman-staging` 與 `quizman-cms`，第三個需要付費方案或另一個組織，由 Owner 決定。
  - Hyperdrive（例如 `quizman-hyperdrive-test`）、R2 `quizman-media-test`、Worker `quizman-api-test`、`quizman-realtime-test`、`quizman-invite-test`。
  - 建好後把 project ref 與 Hyperdrive ID 告訴開發端填入；在這之前部署守門會拒絕部署 `quizman-api-test`。
- 測試版 App：EAS `closed-test` 設定檔指向 `quizman-api-test` 的網址（expo.dev 另一組環境變數），只發給測試者。
- 主要環境不開放預覽網址（`preview_urls = false`），避免未核准的版本被外部打到。
- 功能旗標（`flags` 群組）預設關閉新功能，主要環境開啟前需要兩人核准（高風險群組）。
