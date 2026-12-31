# 上架準備（Owner 2026-12-12 §15）

> For the current rewarded-ad release, follow the [LevelPlay rollout and capacity checks](LEVELPLAY.md).
> The direct AdMob and UMP instructions below only apply to a separate direct AdMob build. Reassess SDK
> data collection, consent and store disclosures for every enabled network before launch.

最後更新：2026-12-12，整合分支 `integration/quizman-final-2026q4`（PR #13）。

**沒有提交任何審核，也沒有建立任何商店項目。** 下表分成「程式已備妥」與「OWNER ACTION REQUIRED」。後者需要 Owner 本人的開發者帳號、法律文件或付款資料，我不能代做，也沒有替 Owner 填寫或捏造任何內容。逐步做法在 `OWNER_FINAL_CHECKLIST.md`。

## 1. 程式已備妥（本分支，有測試或可直接檢查）

| 項目                                                                  | 狀態                                                                                                                                                                                                       | 依據                                                           |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| App 內刪除帳號（Apple 5.1.1(v)、Google 帳號刪除政策）                 | 已有：設定 → 帳號 → 刪除帳號，二次確認                                                                                                                                                                     | `apps/mobile/app/settings.tsx`，API `/v1/me/delete` 與 DB 測試 |
| Sign in with Apple（App 提供 Google／Facebook 登入時 Apple 4.8 要求） | 已有，與 Google、Facebook 並列                                                                                                                                                                             | `LinkAccountButtons.tsx`，Owner 規則：購買需綁定 SSO           |
| 隱私權政策、服務條款在 App 內可開啟                                   | **本分支新增**：設定 → 條款與隱私。網址由建置變數 `EXPO_PUBLIC_PRIVACY_URL`、`EXPO_PUBLIC_TERMS_URL` 提供，只接受 https；沒設定時不顯示                                                                    | `contact.logic.ts` `legalLinks`，`contact.test.ts`             |
| 廣告同意（UMP）與隱私選項入口                                         | 已有：播放前 `gatherConsent`；設定中有「廣告隱私選項」                                                                                                                                                     | `src/lib/rewarded.ts`                                          |
| ATT（App Tracking Transparency）                                      | 不跳出 ATT 詢問：所有廣告都是非個人化（`requestNonPersonalizedAdsOnly: true`），App 不追蹤使用者，也不讀取 IDFA。若日後改成個人化廣告，必須先加 `NSUserTrackingUsageDescription` 與 ATT 詢問，並改隱私標籤 | ADR 0024，`rewarded.ts`                                        |
| 只有獎勵廣告，伺服器驗證後才發獎勵                                    | 已有                                                                                                                                                                                                       | `ADS_AND_IAP_INTEGRATION_STATUS.md`                            |
| 內購全部是一次性商品（含 30 天月卡），由伺服器依已驗證的 webhook 發放 | 已有；未設定的商品不會顯示也不能購買                                                                                                                                                                       | `purchases.ts`，`liveops.db.test.ts`                           |
| 版本與建置號                                                          | **本分支新增**：建置號由 EAS 遠端遞增，從 101 開始（`docs/EAS_BUILD.md`）                                                                                                                                  | `apps/mobile/app.json`、`eas.json`                             |
| 加密出口聲明                                                          | `ITSAppUsesNonExemptEncryption: false`（只用系統 HTTPS）                                                                                                                                                   | `app.json`                                                     |
| 深色模式、Reduce Motion、文字大小                                     | 已有（§7）                                                                                                                                                                                                 | `theme.ts`、`settings.tsx`                                     |

## 2. OWNER ACTION REQUIRED

目前的進度與順序看 [OWNER_ACTION_REQUIRED.md](OWNER_ACTION_REQUIRED.md)。

| 項目                                                                                                                                | 為什麼需要 Owner                                                           | 影響                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| ~~正式 Bundle ID／Package 名稱~~ 已定為 `org.codegi.quizman`                                                                        | 一經上架無法更改，屬於 Owner 的品牌決定                                    | 必須在第一次建置上傳前決定                                                                                          |
| 邀請網域（目前是 `quizman-invite` 的 workers.dev 網址）                                                                             | 需要 Owner 的網域與 DNS                                                    | 決定後改 `app.json` 的 associatedDomains 與 intentFilters，並在網域放 apple-app-site-association 與 assetlinks.json |
| Apple Developer Program、Google Play Console 帳號                                                                                   | 本人身分驗證與年費（Apple USD 99／年，Google 一次 USD 25，以官方頁面為準） | 不做就不能上架                                                                                                      |
| 隱私權政策與服務條款全文、公開網址                                                                                                  | 法律文件須由 Owner 決定並負責                                              | 兩家商店都要求隱私權政策網址                                                                                        |
| App Store「隱私營養標籤」、Google Play「資料安全」表單                                                                              | 須由開發者本人在主控台聲明                                                 | 依本文件第 3 節的資料清單填寫                                                                                       |
| 內購商品在主控台建立：7 個商品，首儲大禮包設為**消耗型**、月卡設為**非續訂型訂閱**（Apple）／一次性商品（Google），其餘汪鑽為消耗型 | 需要 Owner 帳號與定價                                                      | 商品 ID 必須與 `ka_store_skus`／設定 `shop.products` 一致，否則 App 不顯示                                          |
| AdMob 帳號、App ID、獎勵廣告單元、伺服器驗證回呼網址                                                                                | 需要 Owner 帳號與收款資料                                                  | 未設定時 App 不會請求廣告                                                                                           |
| 兩家商店的購買金鑰與通知（STORE_PURCHASE_SETUP.md）                                                                                 | 需要 Owner 帳號                                                            | 未設定時購買按鈕顯示「購買尚未開放」                                                                                |
| 商店截圖、說明文字、分級問卷、聯絡信箱（hello@codegi.org 須先確認能收信）                                                           | 行銷內容與分級聲明屬於 Owner                                               | 本分支只提供模擬器截圖作參考，不可當作正式素材                                                                      |
| 實機測試（iOS、Android 各至少一台）                                                                                                 | 需要實體裝置與 Owner 的開發帳號簽章                                        | 見 `DEVICE_TEST_PLAN.md`                                                                                            |
| 送審                                                                                                                                | Owner 指示不由我提交                                                       | —                                                                                                                   |

## 3. 隱私表單要用的資料清單（依程式碼整理，填表時以實際設定為準）

- 帳號：Supabase 使用者 ID、暱稱、綁定的登入方式（Apple／Google／Facebook 的識別碼由 Supabase Auth 保存）。不收集姓名、電話、通訊錄、位置、照片。
- 遊戲紀錄：最近 20 局單人與 20 場對戰（不超過 30 天）、作答明細 7 天（`DATA_RETENTION_POLICY.md`）。
- 購買：商店交易 ID、商品、金額與退款狀態（財務紀錄，去識別化後保留）。付款資料由 Apple／Google 處理，App 與伺服器都拿不到。
- 廣告：Google Mobile Ads SDK 會依 UMP 同意結果處理裝置資料；只請求非個人化廣告。廣告 session 紀錄 90 天後刪除（0034）。
- Email：玩家用 Email 登入或綁定時輸入的地址，由 Supabase Auth 保存，驗證碼信經 Cloudflare 寄出（ADR 0051，`auth.providers.email` 開啟後才適用）。Google／Apple 登入時，對方提供的 Email 也由 Supabase Auth 保存。
- 客服：玩家主動寄信時的 Email（不在 App 內收集）。
- 語音輸入（極限攻防，ADR 0037）：玩家按下「語音」時才用麥克風，由系統語音辨識（iOS 為 Apple、Android 為裝置的語音服務）轉成文字填進答案欄。App 不錄音、不保存或上傳聲音；隱私表單需依 Apple／Google 對語音辨識的處理方式填寫，並在隱私權政策說明。
- 分析：題目統計彙總，不含個人識別。
- 刪除：玩家可在 App 內刪除帳號；帳號立即停用並寄信通知，14 天內用同一個方式登入可以恢復，14 天後清除遊戲資料與 Supabase 的登入資料（Email、綁定的登入方式、登入狀態）（ADR 0050）；訪客帳號立即清除；備份最多保留 6 個月（`DISASTER_RECOVERY.md`），隱私權政策需寫明。
