# 開放儲值前要設定的東西

程式都在。下面沒設定完之前，該平台的儲值頁只能看、不能買，也不會誤收錢。金鑰只放在 Cloudflare 的 Secret，不要貼到聊天、GitHub 或後台。

Cloudflare 位置：Workers & Pages → `quizman-api` → Settings → Variables and Secrets。

## 1. 兩邊都要做

1. App Store Connect 和 Play Console 完成付款合約、稅務與銀行資料。
2. 兩邊各建立 13 個一次性商品，代號、價格照後台「儲值商品」（iPhone 選「消耗型項目」，Android 選「單次產品」）。Android 不要開啟「一次購買多個」。
3. 後台先跑「全部商品與玩法上架」，再發布一次。

## 2. iPhone

| 名稱                    | 類型   | 去哪裡拿                                                                   |
| ----------------------- | ------ | -------------------------------------------------------------------------- |
| `APPLE_BUNDLE_ID`       | 變數   | App 的 Bundle ID，例如 `org.codegi.quizman`                                |
| `APPLE_APP_APPLE_ID`    | 變數   | App Store Connect → App 資訊 → Apple ID（純數字）                          |
| `APPLE_IAP_KEY_ID`      | 變數   | App Store Connect → 使用者與存取權限 → 整合 → App 內購買項目，產生一把金鑰 |
| `APPLE_IAP_ISSUER_ID`   | 變數   | 同一頁的 Issuer ID                                                         |
| `APPLE_IAP_PRIVATE_KEY` | Secret | 上面那把金鑰下載的 `.p8` 檔全文（只能下載一次）                            |

App Store Connect → App 資訊 → App Store 伺服器通知，正式與 Sandbox 都填
`https://quizman-api.xuzijun0201.workers.dev/webhooks/apple`，版本選 V2。

## 3. Android

1. Google Cloud 建一個專案，啟用 **Google Play Android Developer API** 和 **Cloud Pub/Sub API**。
2. 建立服務帳戶 `quizman-play`，下載 JSON 金鑰。
3. Play Console → 使用者和權限 → 邀請這個服務帳戶，給「查看財務資料」和「管理訂單與訂閱」。
4. Pub/Sub 建立主題 `play-purchases`，把 `google-play-developer-notifications@system.gserviceaccount.com` 加為「Pub/Sub 發布者」。
5. 建立推送訂閱：網址 `https://quizman-api.xuzijun0201.workers.dev/webhooks/google`，勾選「啟用驗證」，服務帳戶選 `quizman-play`，目標對象填同一個網址。
6. Play Console → 營利設定 → 即時開發人員通知，填主題名稱，按「傳送測試通知」。

| 名稱                          | 類型   | 內容                                          |
| ----------------------------- | ------ | --------------------------------------------- |
| `ANDROID_PACKAGE_NAME`        | 變數   | Android 套件名稱                              |
| `GOOGLE_PLAY_SERVICE_ACCOUNT` | Secret | JSON 金鑰檔全文                               |
| `GOOGLE_PLAY_PUSH_EMAIL`      | 變數   | `quizman-play@<專案>.iam.gserviceaccount.com` |

## 4. 用手機測

`STORE_ENVIRONMENT` 現在是 `SANDBOX`：只收測試購買，正好用來驗收。

1. iPhone 用 TestFlight 加 Sandbox 帳號；Android 用內部測試加「授權測試人員」。
2. 每邊買一次汪鑽、首儲大禮包、月卡，確認錢包與背包。
3. 付款後立刻關掉 App，再打開，應該自動入帳。
4. 在商店後台退款，確認汪鑽被扣回。後台「儲值購買紀錄」要看得到每一筆。
5. 都通過後，才把 `STORE_ENVIRONMENT` 改成 `PRODUCTION`（見 [PRODUCTION_PROMOTION.md](PRODUCTION_PROMOTION.md)）。
