# 廣告與內購整合狀態（2026-12-12）

一句話：**伺服器、設定、App 介面與測試都做好了，但還沒有真的能播的廣告，也還沒有能買的商品。** 正式環境不會假裝廣告或購買可用。

| 項目                                | 狀態         | 說明                                                                                                                                                                                        |
| ----------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 廣告 session、驗證、發獎（伺服器）  | PASS         | `services/api/src/services/ads.ts`；DB 測試 `liveops.db.test.ts`                                                                                                                            |
| AdMob server-side verification 驗簽 | PARTIAL      | ECDSA P-256 驗簽與金鑰快取已寫好；沒有 AdMob 帳號，未用真實回呼測過                                                                                                                         |
| `provider` 設定                     | PASS         | 預設 `none`。`mock` 只在 development 可完成廣告（staging／production 的 mock-complete 路由一律 403）                                                                                        |
| App 端廣告 SDK                      | 待實機       | 已加入原生 SDK、UMP、非個人化獎勵廣告與單元檢查。預設停用                                                                                                                                   |
| App 廣告按鈕                        | PASS         | 沒有可播的廣告時按鈕停用並寫「廣告獎勵尚未開放」；月卡免廣告券可用（不需要 SDK）                                                                                                            |
| RevenueCat webhook 發汪鑽           | PASS（既有） | 既有流程；本次加上破冰首儲包、月卡的額外內容與退款收回                                                                                                                                      |
| App Store／Google Play 商品         | BLOCKED      | 七個商品 id 要由 Owner 在兩個商店建立，並在 CMS `ka_store_skus` 新增對應（`MONETIZATION_PLAN.md`）                                                                                          |
| RevenueCat 公開金鑰                 | BLOCKED      | App 沒有金鑰時購買按鈕停用（`purchasesConfigured()`）                                                                                                                                       |
| 頭像框 `frame-geo-neon-corgi`       | OWNER        | CMS 啟動時自動建立草稿（`infra/directus/schema/seed-items.json`，不單獨販售：售期已結束）；Owner 確認美術與授權後改為 approved 並發布。頭像框不在目前發布版本時，伺服器不在商店頁提供首儲包 |
| migration 0033、0034                | 待 staging   | PostgreSQL 17 本機遷移、保留與還原測試通過                                                                                                                                                  |

## 原生測試版開通步驟

1. 先在隔離測試庫執行至 0034，核對 Directus access 0004。審閱 [ADR 0024](adr/0024-native-rewards-and-sharing.md) 和隱私揭露。只用測試裝置。
2. 建置時提供 ADMOB_ANDROID_APP_ID 與 ADMOB_IOS_APP_ID。沒有有效設定時使用 Google 範例 App ID 以供載入，該平台不能請求廣告。需重建原生 App。
3. 分別設定 EXPO_PUBLIC_ADMOB_IOS_UNITS 和 EXPO_PUBLIC_ADMOB_ANDROID_UNITS。每個 JSON 物件以位置為鍵，值是同一發行商的完整廣告單元 ID。支援 shopFreeCoins、shopDailyGems、resultCoinsDouble、sparksRecharge、reviveClassic。每個平台與位置使用獨立單元。
4. API 的 ADMOB_REWARDED_UNITS 是以位置為鍵、兩個平台十位數單元尾碼字串陣列為值的 JSON。例 `{"shopFreeCoins":["1234567890","0987654321"]}` 僅示意。回呼網址設為 `https://<api>/webhooks/admob-ssv`。測試環境再開啟 flags.rewardedAds 與 shop.ads.provider = admob。缺少設定、單元不合或未驗簽時不發放。
5. 驗證 UMP、隱私選項及取消流程。裝置只送隨機 session ID 作為 custom_data，發獎須等伺服器驗證。延遲超過輪詢上限的回呼需要測試補領流程。
6. 在兩家商店和 RevenueCat 設定七項一次性商品及 CMS ka_store_skus，並在 ka_shop_items 建立 frame-geo-neon-corgi。建置時提供 EXPO_PUBLIC_RC_APPLE_KEY 與 EXPO_PUBLIC_RC_GOOGLE_KEY，僅可使用公開 SDK key。用 sandbox 核對 webhook 與 POST /v1/shop/delivery 回傳，測試退款、延遲和防重。交易識別碼不放在 URL。
