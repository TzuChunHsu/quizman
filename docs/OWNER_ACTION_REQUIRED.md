# Owner Action Required 目前的待做清單

更新：2026-12-31。這是唯一一份最新的 Owner 待做清單。線上狀態是當天查正式資料庫與 CMS 的結果；商店後台、金鑰與備份從 repo 看不到，標成「請確認」。
做完一項就在這裡劃掉。詳細步驟在每項後面的文件。

## A. 現在就能做

1. **在 CMS 發布一次新版本**（https://cms.codegi.org）。線上還是 2026-12-27 那版。發布後才會生效：極限攻防全天開放、排位 30–45 秒補對手、
   Facebook 按鈕隱藏、402 題的新文字，以及 6 則已核准但還沒上線的公告（目前線上是 0 則）。
2. **驗證碼信件**（[ADR 0051](adr/0051-email-code-sign-in.md)「Activation」）。網域、SMTP、6 位數與 600 秒都設好了。還沒確認的：
   - 把 `supabase/templates/email-code.html` 貼到 Supabase 的三個範本，標題 `考考你驗證碼：{{ .Token }}`。
   - 每小時寄信上限建議 100。
   - 用 Users → Send magic link 寄一封給自己，看有沒有收到、圖片有沒有出現。
   - 用新的測試版 App 試過 Email 登入後，才在 CMS 把 `auth.providers.email` 打開並發布。
3. **Android 手機實測**。需要用最新的 main 重新建一個測試版，12-31 建的那個沒有決勝時刻、推播、Email 登入和恢復帳號。要測：登入與綁定、排位、
   好友房、斷線重連、語音、音效有沒有跟上，以及刪除帳號 → 收信 → 再登入恢復（[DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md)）。
4. **確認 `hello@codegi.org` 能收信也能回信**。刪除通知信、商店和官網都用這個地址。
5. **每日備份，並真的還原一次**（[DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)、[OWNER_FINAL_CHECKLIST.md](OWNER_FINAL_CHECKLIST.md) 第 1、2 項）。
   Supabase 免費方案沒有可下載的備份，所以真正的玩家進來前一定要完成。
6. **Google Play**：確認 Play Console 帳號的類型與建立日期。2023-11-13 之後建立的個人帳號，要先有 12 人連續封閉測試 14 天才能正式上架，建議先找約 15 人。

## B. 等 Apple 客服回信後

1. **登記寄信地址**：Apple Developer → Sign in with Apple for Email Communication，加入 `noreply@mail.codegi.org`。沒登記的話，選擇隱藏信箱的玩家收不到驗證碼和刪除通知信。
2. **iOS 簽署憑證**：在 Expo 建第一張憑證，之後才能在雲端建 iPhone 版（[EAS_BUILD.md](EAS_BUILD.md)）。
3. **Apple 登入**：App ID 開啟 Sign in with Apple、建立 `.p8` 金鑰、Supabase 開啟 Apple、API Worker 設定 `APPLE_*`（[ADR 0035](adr/0035-native-apple-sign-in.md)）。
   在 iPhone 測過後，再決定要不要開 `flags.accountCenter`。
4. **iPhone 推播金鑰**（[PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md)）。

## C. 需要你決定

1. **第一版要不要開儲值。** 線上的購買開關是開的，但兩家商店的金鑰都還沒設，商品對照表也是空的，所以現在買不了。
   要開：依 [STORE_PURCHASE_SETUP.md](STORE_PURCHASE_SETUP.md) 建 13 個商品並設定金鑰。不開：發布前把 `shop.iap.enabled` 關掉（不要關 `flags.purchases`，那會連造型館一起關）。
2. **邀請連結的正式網域**。現在是 `quizman-invite…workers.dev`。
3. **廣告**：AdMob 沒過。LevelPlay 已接好（[ADR 0048](adr/0048-levelplay-rewards.md)），要在手機上驗過才把 `none` 改成 `levelplay`。第一版沒有廣告也能上架。
4. **repo 要不要改成私人。** `TzuChunHsu/quizman` 目前是公開的（KI-SEC-03）。
5. **推播要不要在第一版開。** 要開就先套用 migration 0074，再依 [PUSH_NOTIFICATIONS.md](PUSH_NOTIFICATIONS.md) 設定。

## D. 送審前

1. **隱私權政策與使用條款更新**（quizmanWeb）：Email 登入與寄信、刪除後 14 天內可恢復、推播裝置識別碼（有開推播才需要）。
   條款現在寫「刪除後無法復原」，和新的做法不同。codegi.org 的刪除說明也要一起改。
2. **商店資料**：截圖（iPhone、iPad、Android）、Google Play 主題圖、說明文字、分級（普遍級）、隱私與資料安全表單、
   Google 登入畫面的品牌驗證（[STORE_LAUNCH_PREP.md](STORE_LAUNCH_PREP.md)）。
3. **換成正式環境**：四個 Worker 目前都是 `closed-test`（[PRODUCTION_PROMOTION.md](PRODUCTION_PROMOTION.md)）。由開發端準備，Owner 核准部署。
4. **上架用建置與送審**：從 main 建正式版，由 Owner 送審。

## E. 上架後或有空再做

- 恢復 Facebook 登入：Meta 商家驗證通過後，在 CMS 打開 `auth.providers.facebook`。
- Cloudflare 速率限制與用量通知（[SECURITY_AUDIT.md](SECURITY_AUDIT.md) §7）。額度和 Songla 共用。
- 新的保存期限 `flags.retentionV3`：備份與還原（A5）完成後才能開。
- 刪除舊表 `game.rating_history`、`ops.support_requests`（0036）：依 [OWNER_FINAL_CHECKLIST.md](OWNER_FINAL_CHECKLIST.md) 第 13 項。
- 付費改名、自訂兌換碼活動：兌換碼已開，但還沒有任何活動（[REDEMPTION.md](REDEMPTION.md)）。
- 素材測試桶 `quizman-cosmetics-test` 與還原演練（[COSMETIC_ASSETS.md](COSMETIC_ASSETS.md) §12）。
- 災難還原後的刪除紀錄：誰保管簽章金鑰、多久匯出一次（[ACCOUNT_DELETION_BOUNDARY.md](ACCOUNT_DELETION_BOUNDARY.md)）。
- GitHub 環境 `game-database`，讓之後的 migration 能用 `db-migrate.yml` 套用（[DEPLOYMENT_GATES.md](DEPLOYMENT_GATES.md) §2）。

## 已完成（2026-12-31 核對）

- Migration 套用到 0073；程式合併到 main 後四個 Worker 自動部署。
- Cloudflare Workers Paid（Owner 確認）；`mail.codegi.org` 可寄信；兩張信件圖片都在官網。
- Bundle ID 與 Android 套件名稱 `org.codegi.quizman`；隱私與條款網址；Expo Token 與雲端建置（Android 成功）。
- 檢舉玩家、暱稱過濾、公告草稿、首儲包頭框 `frame-geo-neon-corgi` 已核准。
- 好友、邀請、任務、成就獎勵、兌換碼、造型素材的開關都已在線上打開。
