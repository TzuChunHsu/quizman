# 商店上架文字與問卷答案

2026-12-30 準備，可以直接貼到 App Store Connect 和 Google Play Console。問卷由 Owner 本人送出，送出前請對照當時的 App 再看一次。

## 文字

| 欄位                             | 內容                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------- |
| App 名稱（30 字內）              | 考考你 QuizMan                                                               |
| 副標題（App Store，30 字內）     | 讓我考考你：問答闖關與好友對戰                                               |
| 簡短說明（Google Play，80 字內） | 選一個主題闖關，和朋友開房對戰，或挑戰看圖搶答。兩萬多題，每天都有新題等你。 |
| 關鍵字（App Store，100 字元內）  | 問答,益智,猜謎,冷知識,對戰,排位,好友房,知識王,看圖猜,動漫,電影,台灣          |
| 類別                             | 遊戲 → 益智問答（Trivia）                                                    |
| 隱私權政策                       | https://quizman.codegi.org/privacy/                                          |
| 支援網址                         | https://quizman.codegi.org/                                                  |
| 客服信箱                         | hello@codegi.org                                                             |

完整說明：

> 讓我考考你！
>
> 從動漫、電影、美食到地理和科學，選一個你最有把握的主題，看看能連對幾題。
>
> ・經典闖關：選好主題就開始，看你能答對幾題
> ・排位：和實力相近的玩家比快又比準，段位有升有降
> ・好友房：開房找朋友，隨時換模式和設定
> ・極限攻防：看圖搶答，用打字或說的都可以
> ・逛三園：一個主題輪流接答案，看誰先想不到
> ・造型館：用玩遊戲賺到的柯基幣換頭像框和角色造型
>
> 不登入也能玩。要保留進度到別支手機、打排位或儲值，再綁定 Apple、Google 或 Facebook 帳號。

「每天都有新題」只在持續發布新題目時使用，否則把簡短說明的最後一句改成「隨時來一局」。

## 分級問卷（依目前的 App）

| 問題                       | 答案                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 暴力、色情、毒品、恐怖內容 | 沒有畫面。題目會提到歷史戰爭、犯罪電影、酒類等常識，選「偶爾／輕微提及」                                                       |
| 粗話                       | 沒有。暱稱有過濾                                                                                                               |
| 賭博、模擬賭博             | 沒有。每日寶箱的加倍是免費獎勵，不能用錢買                                                                                     |
| 付費隨機物品               | 沒有。儲值內容都是固定的。若日後開啟 `rewards.classicV2`（生存寶箱會抽造型），靈感可用汪鑽換，須改答「有」，並先在網站公布機率 |
| 使用者互動                 | 有：看得到其他玩家的暱稱、頭像和對戰貼圖。沒有文字聊天                                                                         |
| 檢舉與封鎖                 | 有：玩家頁都有「檢舉」和「封鎖」，後台「玩家檢舉」處理                                                                         |
| 位置分享                   | 沒有                                                                                                                           |
| 數位購買                   | 有                                                                                                                             |
| 目標年齡（Google Play）    | 18 歲以上；不要勾選 13 歲以下                                                                                                  |

## 2026-12-31 送審前補充

- Apple 自 2026-11-16 起新增兩項分級聲明（位置分享、交友與戀愛），送審時就要填，所有 App 最晚 2027-01-12 完成。兩項都答「沒有」。來源：<https://developer.apple.com/news/?id=yxkh08us>
- 台灣分級：Owner 於 2026-12-31 決定「普遍級」，官網已標示文字。還要做：到分級查詢網業者登入 <https://gamerating.adi.gov.tw/Trader> 登錄級別、情節（無）與聯絡方式，下載官方圖示（至少 45×45 像素）交給官網。依據《遊戲軟體分級管理辦法》第 10–13 條：<https://law.moj.gov.tw/LawClass/LawAll.aspx?PCODE=J0030086>
- 普遍級是內容分級，和 Google Play 的「目標年齡」是兩件事。目標年齡不要勾 13 歲以下，否則要符合 Google 的家庭政策。
- 《網路連線遊戲服務定型化契約應記載及不得記載事項》要求條款列出業者名稱、代表人、電話、營業所、網址、電子郵件及統一編號。官網已寫統一編號「不適用（自然人營運）」，還缺代表人、電話、營業所。
- 隱私標籤：使用者 ID、姓名（登入服務提供的名稱）、電子郵件、購買紀錄、遊戲內容；都連結到使用者、用途是 App 功能、不用於追蹤。與 `app.json` 的 privacy manifest 相同。
- 官網隱私權政策自 2026-12-31 起寫 Unity LevelPlay、Unity Ads 和 ironSource。開廣告前，兩家商店的資料表單也要改；若改回 AdMob，政策要先更新。
- 儲值金鑰沒設定好之前，App 會把所有儲值入口藏起來，不會出現不能買的商品。

## 資料蒐集表單

照 [STORE_LAUNCH_PREP.md](STORE_LAUNCH_PREP.md) 第 3 節填。第一版 production 建置要確認廣告是關閉的；廣告開啟時，兩家的表單都要改。

## 審核備註（App Review notes，英文）

> The app can be played without an account: tap the play button on the sign-in screen. Ranked play and purchases need a
> linked Apple, Google or Facebook account. Players can report and block each other from any player page. Account
> deletion: Settings → Account → Delete account. The microphone is used only after the player taps the voice button to answer; no
> audio is stored.

## 截圖

- iPhone 6.9 吋一組、iPad 13 吋一組（App 支援平板，所以一定要有）、Android 手機一組、Google Play 主題圖片 1024×500。
- 用實機或模擬器的正式畫面：首頁、作答、排位結算、好友房、極限攻防、造型館。圖中不要出現他人的真實暱稱。
