# 廣告與內購整合狀態（2026-12-12）

一句話：**伺服器、設定、App 介面與測試都做好了，但還沒有真的能播的廣告，也還沒有能買的商品。** 正式環境不會假裝廣告或購買可用。

| 項目                                | 狀態         | 說明                                                                                                                                         |
| ----------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 廣告 session、驗證、發獎（伺服器）  | PASS         | `services/api/src/services/ads.ts`；DB 測試 `liveops.db.test.ts`                                                                             |
| AdMob server-side verification 驗簽 | PARTIAL      | ECDSA P-256 驗簽與金鑰快取已寫好；沒有 AdMob 帳號，未用真實回呼測過                                                                          |
| `provider` 設定                     | PASS         | 預設 `none`。`mock` 只在 development 可完成廣告（staging／production 的 mock-complete 路由一律 403）                                         |
| App 端廣告 SDK                      | BLOCKED      | 需要原生套件（例如 `react-native-google-mobile-ads`）＋ ADR ＋ `DEPENDENCY_REVIEW.md` ＋ AdMob 帳號與廣告單元 id；本次**沒有**加入任何新套件 |
| App 廣告按鈕                        | PASS         | 沒有可播的廣告時按鈕停用並寫「廣告獎勵尚未開放」；月卡免廣告券可用（不需要 SDK）                                                             |
| RevenueCat webhook 發汪鑽           | PASS（既有） | 既有流程；本次加上破冰首儲包、月卡的額外內容與退款收回                                                                                       |
| App Store／Google Play 商品         | BLOCKED      | 七個商品 id 要由 Owner 在兩個商店建立，並在 CMS `ka_store_skus` 新增對應（`MONETIZATION_PLAN.md`）                                           |
| RevenueCat 公開金鑰                 | BLOCKED      | App 沒有金鑰時購買按鈕停用（`purchasesConfigured()`）                                                                                        |
| 頭像框 `frame-geo-neon-corgi`       | BLOCKED      | 要先在 Directus `ka_shop_items` 建立（含美術）；沒有這筆時首儲包仍會發汪鑽與靈感，頭像框無法入背包                                           |
| migration 0032                      | PARTIAL      | 本機 Postgres 16 全部 DB 測試通過；需要先在 staging 試跑再上 production（正式環境目前在 0026，PR #10／#11 的 0027–0031 也還沒上）            |

## 開通步驟（Owner）

1. 建立 AdMob 帳號與五個獎勵廣告單元，開啟 server-side verification，回呼網址 `https://<api>/webhooks/admob-ssv`。
2. 核准新增廣告 SDK 的 ADR 後，由工程加入套件並在實機測試。
3. 在 Directus 把 `shop.ads.provider` 設成 `admob`（staging 先試）。
4. 在 App Store Connect 與 Play Console 建立七個一次性商品；在 RevenueCat 建立對應；在 CMS 新增 `ka_store_skus`。
5. 設定 RevenueCat 公開金鑰（App 建置時的環境變數）。
6. 在 `ka_shop_items` 建立頭像框 `frame-geo-neon-corgi`。
7. 先在 staging 跑 0032，再發布含新設定的 release。
