這部分非常重要，因為未來 QuizMan 可能有 50 個以上的主題、10,000 道以上的題目。如果沒有完整的主題管理、圖片封面及遊玩數據，你很難知道哪些內容受到玩家歡迎。

我剛才重新檢查了 GitHub 的 ka_topics 資料結構及主題頁程式碼，目前發現：

功能	目前狀態
主題名稱及描述	已有
主題分類	已有
主題搜尋	已有
主題專屬封面上傳	尚缺
個人主題遊玩紀錄	已有
全體玩家遊玩人數	尚需後台整合
各主題通過率	尚需實作
各難度通過率	尚需實作
選擇題／打字題分類	已有
看圖／文字題玩法分類	主題選單尚未呈現
主題人氣排行	尚需實作

來源：Directus Schema⁠￼ · Topics UI⁠￼

一、重新設計主題遊戲選單

我希望玩家不用點進主題，就能知道這個主題在玩什麼、有哪些作答方式。

主題挑戰

今天想挑戰什麼？

全部

熱門

看圖

文字題

選擇題

打字題

台灣美食

看圖打字

★★★☆☆☆☆☆☆

1,286 人挑戰過

世界國旗

看圖選擇看圖打字

★★★★★★☆☆☆

2,351 人挑戰過

你有多懂台灣？

文字選擇看圖選擇

★★☆☆☆☆☆☆☆

985 人挑戰過

科學冷知識

文字選擇

☆☆☆☆☆☆☆☆☆

768 人挑戰過

動物辨識王

看圖打字

★★★★★★★★★

已精通

世界知名地標

看圖選擇看圖打字

★★★☆☆☆☆☆☆

1,578 人挑戰過

介面設計方向示意。圖片、星級與遊玩人數均為展示用途，正式版本由後台及玩家資料提供。

這種設計也能降低原本過於校園化的感覺。透過不同主題的封面，讓整款遊戲更加豐富、有質感，而不是所有主題都長得一樣。

二、完整題型分類

我們應該把「題目呈現方式」與「玩家作答方式」分開管理。

題型	題目呈現	作答方式
看圖選擇	圖片	四選一
看圖打字	圖片	自行輸入
文字選擇	文字問題	四選一
文字問答	文字問題	自行輸入
圖文選擇	圖片＋文字	四選一
圖文問答	圖片＋文字	自行輸入

如果一個主題同時有圖片題和文字題，可以顯示「混合題型」。

例如世界國旗可以只有看圖打字與看圖選擇，歷史冷知識則只有文字選擇。

不要強迫所有主題都支援全部六種題型。

三、點入主題後的遊戲介面

台灣美食

從夜市小吃到經典台菜，看看你到底有多懂台灣！

1,286 人挑戰過

共 240 道題目

選擇遊玩方式

選擇難度

簡單

★★★

普通

★★☆

困難

☆☆☆

10 道題目

消耗 1 個愛的小手

讓我考考你！

互動設計示意，非目前正式遊戲。

四、Directus 主題營運分析後台

這部分我建議設計得比一般的遊玩次數統計更加完整，這樣你才知道哪些主題值得繼續增加題目、哪些題目可能太難。

主題營運分析

7 天30 天90 天全部

不重複遊玩人數

3,856

總挑戰次數

12,846

整體通過率

67.8%

三星達成率

24.6%

熱門主題

台灣美食

1,286 人

世界國旗

1,102 人

台灣地理

864 人

動物辨識

735 人

科學冷知識

420 人

各主題通過率

主題	簡單	普通	困難
台灣美食	93%	72%	35%
世界國旗	87%	65%	29%
台灣地理	89%	61%	33%
動物辨識	94%	75%	41%
科學冷知識	68%	39%	12%

後台互動概念示意，以上全部為模擬數據。

每個主題需要統計的資料

統計項目	用途
不重複遊玩人數	知道真正有多少玩家挑戰
總遊玩次數	判斷主題熱度
完成場次	判斷玩家是否玩完
中途退出率	發現體驗問題
通過率	判斷主題難度
平均答對率	判斷題目是否合理
三星達成率	評估完美通關難度
九星精通人數	評估完整主題挑戰
首次通過率	判斷新玩家體驗
平均通過所需場次	判斷重複挑戰難度
平均作答時間	判斷時間是否足夠
平均遊玩時間	評估玩家參與程度
選擇題遊玩比例	判斷玩法偏好
打字題遊玩比例	判斷玩法偏好
圖片題正確率	評估圖片辨識難度
各題目檢舉次數	發現錯誤或爭議題目
消耗愛的小手數量	分析遊戲資源使用
發放獎勵總量	分析遊戲經濟

應該允許你點進任意主題，進一步查看每種玩法、難度，甚至每一道題目的統計。

統計公式必須清楚

不能將通過率、完成率及答題正確率混為一談。

* 通過率 = 通過場次 ÷ 有效完成場次
* 完成率 = 完成場次 ÷ 有效開始場次
* 答題正確率 = 正確答案數 ÷ 有效作答題數
* 三星達成率 = 三星場次 ÷ 有效完成場次
* 玩家通過率 = 曾經通過的不重複玩家 ÷ 曾經挑戰的不重複玩家

被作廢、作弊、開發測試及重複結算的資料必須排除。

五、主題封面上傳及管理

後台每個主題應該有以下設定。

編輯主題

Directus 主題編輯介面規劃主題名稱

台灣美食

主題描述

從夜市小吃到經典台菜，看看你到底有多懂台灣！

主題封面

上傳或更換封面圖片

建議 1200 × 675 px，JPG、PNG、WebP

主題分類

台灣文化

啟用玩法

看圖選擇

看圖打字

文字選擇

文字問答

圖文選擇

圖文問答

顯示設定

顯示於主題遊戲選單

顯示遊玩人數

顯示公開通過率

首頁推薦主題

以上是管理介面示意，未連接實際後台。

封面圖片應該使用原本規劃的 Cloudflare R2 儲存及快取機制，並提供圖片壓縮、縮圖、自動裁切、授權紀錄及預覽功能。不應每次進入主題頁都重新下載原始大型圖片。

六、給 Claude 的完整追加開發指令

QuizMan — Topic Management, Topic Covers, Game Mode Discovery & Analytics

這是最新新增的 Owner 產品需求，請納入目前完整專案開發任務。

不要只實作 UI。必須完成 Database、API、Mobile App、Directus、Analytics、Permissions、Testing 及 Documentation。

1. 主題封面管理

目前 ka_topics 缺少完整主題封面欄位。

每個主題必須支援獨立圖片上傳。

實作：

* Topic cover image。
* Directus File Upload。
* Image preview。
* Image replacement。
* Image cropping。
* Thumbnail generation。
* Image compression。
* Alternative text。
* Image rights and source tracking。
* Draft and published image versions。
* Fallback cover。
* Safe deletion。
* Cache invalidation。

優先使用既有 ka_media、R2 和內容發布架構，不要建立重複的圖片儲存系統。

建議封面比例為 16:9，提供適合手機列表的最佳化縮圖。

圖片必須能透過 Directus 管理，不需要修改 App 原始碼或重新上架。

不要將不同主題的圖片寫死在 React Native Component 中。

2. 完整題型分類

將題目呈現方式與作答方式分開管理。

Prompt Media Type：

* TEXT
* IMAGE
* IMAGE_TEXT

Answer Mode：

* MULTIPLE_CHOICE
* TEXT_ENTRY

由上述兩種維度形成六種題型：

* 看圖選擇
* 看圖打字
* 文字選擇
* 文字問答
* 圖文選擇
* 圖文問答

另外支援混合題型。

每個主題可以啟用不同題型組合。

Directus 應可管理允許的題型、玩法與難度。

App 顯示的玩法必須根據實際已發布且符合資格的題庫計算，不能只根據管理員勾選的設定顯示。

題庫不足的玩法顯示準備中或不可用。

維持原本選擇題與打字題獨立的星級、紀錄及九星精通徽章。

不要因為新增媒體分類就擅自將兩種原有玩法拆成六套獨立的經濟、排位或星級系統。

若提供純圖片或純文字題型的獨立遊玩入口，必須確認題池容量、選題規則與正式進度政策，避免玩家透過挑選較容易的題型刷取獎勵。

3. 重新設計主題遊戲選單

Mandatory: Use UI Design Skill.

主題列表必須讓玩家一眼辨識主題內容及遊玩方式，不需要先點進主題。

每個 Topic Card 包含：

* 主題專屬封面。
* 主題名稱。
* 簡短描述，如版面適合。
* 實際支援的遊玩方式。
* 看圖或文字題型圖示。
* 選擇題或打字題標籤。
* 個人星級進度。
* 精通徽章。
* 是否可玩。
* 遊玩人數，可由後台設定是否公開。

提供：

* 主題搜尋。
* 分類。
* 熱門主題。
* 最新主題。
* 推薦主題。
* 看圖題篩選。
* 文字題篩選。
* 選擇題篩選。
* 打字題篩選。
* 已完成及未完成篩選。

使用具有辨識度的主題圖片，不要每個主題都使用相同的分類色塊或 Emoji。

整體 UI 必須符合成年玩家也願意使用的現代台式知識競技遊戲風格。

保留台灣文化特色，但不要過度兒童化。

4. 主題詳細頁

點入主題後，顯示：

* 大型主題封面。
* 主題名稱與描述。
* 支援的題型。
* 遊玩方式選擇。
* 難度選擇。
* 各玩法獨立星級。
* 個人最佳紀錄。
* 精通徽章。
* 題目數量。
* 入場資源消耗。
* 可用狀態。
* 首次通關及三星獎勵。

主要開始遊戲按鈕使用：

讓我考考你！

正式入場前仍應顯示實際資源消耗並取得確認。

不要改變既有經濟或計分規則。

5. 主題營運 Analytics

這是必要的 Directus 後台功能。

Owner 必須能查看每個主題的真實遊玩人數、遊玩次數及通過率。

每個主題至少提供：

* Unique players。
* Total attempts。
* Started runs。
* Completed runs。
* Passed runs。
* Failed runs。
* Abandoned runs。
* Completion rate。
* Pass rate。
* Unique player pass rate。
* First-attempt pass rate。
* Three-star rate。
* Average correct-answer rate。
* Average answer duration。
* Average session duration。
* Average attempts before first pass。
* Mastery count。
* Play-credit consumption。
* Reward issuance。
* Question reports。

所有數據可以依下列維度篩選：

* 日期區間。
* Topic。
* Answer Mode。
* Prompt Media Type。
* Difficulty。
* Guest or registered account。
* First-time or returning player。
* Content release version。

日期統計以 Asia/Taipei 為營運時區，資料庫時間使用 UTC。

Distinct player count 必須正確去重，不能直接將每日不重複人數相加當成每月不重複人數。

6. 統計定義

建立 docs/ANALYTICS_METRICS.md。

至少定義：

* Pass rate = passed completed runs / eligible completed runs。
* Completion rate = completed runs / eligible started runs。
* Accuracy = correct answers / eligible submitted answers。
* Three-star rate = three-star runs / eligible completed runs。
* Unique player pass rate = unique players who passed / unique players who attempted。

正式通過條件使用既有核准的主題通關規則，不自行設定新分數門檻。

清楚定義 timeout、未答題、主動退出、斷線、取消、作廢及作弊對局如何計入統計。

排除測試帳號及 synthetic development runs。

樣本不足時顯示樣本不足，而不是產生誤導性百分比。

7. 題目層級分析

Owner 點進任何主題後，必須可以查看個別題目的資料：

* 題目 ID。
* 題目版本。
* 題目內容。
* 題型。
* 難度。
* 曝光次數。
* 作答次數。
* 答對次數。
* 答錯次數。
* 超時次數。
* 跳過次數。
* 正確率。
* 平均作答時間。
* 選項選擇分布。
* 檢舉次數。
* 最後人工審核時間。

提供難度異常提醒及低正確率題目清單。

不要自動修改題目正確答案或難度，應提供資料給管理員審查。

題目答案及敏感題庫資料只能由具適當權限的管理員查看。

8. Directus Dashboard

新增主題營運分析頁面。

功能：

* 遊玩人數排行榜。
* 遊玩次數排行榜。
* 主題通過率比較。
* 三星達成率比較。
* 每日遊玩趨勢。
* 每週及每月趨勢。
* 各難度比較。
* 選擇題與打字題比較。
* 圖片與文字題型比較。
* 高退出率主題。
* 低正確率題目。
* 題庫準備程度。
* 熱門及冷門主題。
* CSV 匯出。
* 日期及主題篩選。

支援從全體 Dashboard 下鑽至單一主題，再下鑽至單一題目。

Directus 必須具備實際可操作的介面，不接受只有 SQL Query、API 或資料庫欄位。

9. 主題管理功能

管理員可以：

* 建立主題。
* 編輯名稱。
* 編輯描述。
* 上傳封面。
* 管理分類。
* 調整排序。
* 指定推薦位置。
* 管理遊玩方式。
* 管理題型。
* 管理難度。
* 設定可見時間。
* 發布及下架。
* 查看題庫容量。
* 查看玩家統計。
* 查看通過率。
* 查看題目表現。
* 設定是否公開遊玩人數。
* 設定是否公開通過率。

正式主題變更須遵循既有版本化發布及權限流程。

10. Analytics Architecture and Performance

不要在每次 App 開啟主題頁時，重新掃描所有 solo_runs 或逐題作答資料。

實作適當的：

* Server-authoritative gameplay events。
* Idempotent settlement events。
* Daily aggregate tables。
* Topic-level aggregates。
* Question-level aggregates。
* Indexed queries。
* Incremental aggregation。
* Materialized or cached public statistics。
* Historical backfill。
* Reconciliation。
* Corrected and voided event handling。

Public topic metadata should be cached.

個人進度與公開主題統計可以分開取得，避免個人資料破壞公開快取效率。

統計資料不需要每秒即時更新。

可採用分鐘級或批次更新策略，依實際效能和成本決定。

不得因 Analytics 導致 Cloudflare Workers、Durable Objects 或 Supabase 費用不必要地增加。

尊重 Analytics Consent 及隱私政策，區分遊戲運作必要的結算紀錄與選擇性行為追蹤。

11. API and Database

擴充既有 /v1/topics 及相關 DTO。

至少提供：

* topicId
* name
* description
* category
* coverImage
* thumbnail
* supportedAnswerModes
* supportedMediaTypes
* availableGameFormats
* availableDifficulties
* playerProgress
* masteryStatus
* publicPopularityStats
* availability

新增適當的受保護 Admin Analytics API。

沿用既有內容發布、安全、RLS、Migration 和 Directus Projection 架構。

所有新增欄位應有向後相容策略。

不得將正確答案或未公開的題庫內容暴露在公開主題 API。

12. Testing

新增完整測試：

* 主題封面上傳。
* 封面發布及回滾。
* 無圖片 fallback。
* 圖片更新。
* 題型組合驗證。
* 題池不足。
* 正確玩法標籤。
* 遊玩人數去重。
* 正確通過率計算。
* 首次通過率。
* 跨日與跨月。
* 重複結算。
* 作廢對局。
* 作弊對局。
* 題目版本變更。
* 訪客與正式帳號。
* 帳號綁定後去重。
* 管理員權限。
* 大量歷史資料效能。
* 手機畫面及小螢幕。
* 圖片載入失敗。
* 省流量模式。

使用實際 App 或瀏覽器預覽提供新版截圖。

實機尚未驗證時必須誠實標記。

13. Deliverables

新增或更新：

* docs/TOPIC_MANAGEMENT.md
* docs/ANALYTICS_METRICS.md
* docs/ADMIN_GUIDE.md
* docs/UI_DESIGN.md
* docs/API_SPEC.md
* docs/DATABASE.md
* docs/REQUIREMENT_TRACEABILITY.md
* docs/COMPLETE_PRODUCT_STATUS.md
* docs/OWNER_SETUP_REQUIRED.md

建立 NEW-TOPIC 與 NEW-ANALYTICS Requirement IDs。

保留所有之前的需求，包括：

* 訪客方案 C。
* 官方獎勵信箱。
* 玩家統計。
* 成就。
* 里程碑。
* 自訂名牌。
* 商城。
* Directus。
* Rewarded Ads。
* 未來遊戲功能。

不要因為收到這次新增需求，就停止其他尚未完成的工作。

如果需要我開通 Cloudflare R2、設定 Directus Storage 或其他外部服務，直接告訴我需要的服務、設定步驟及費用。

先完成所有可於本機實作及測試的功能。

我建議主題遊玩人數可以公開給玩家看，但通過率預設只在後台顯示。

公開遊玩人數能讓玩家發現熱門主題，而通過率主要是給你作為營運、難度調整與題庫品質管理的依據。未來也可以由後台決定是否公開。

這次我已經檢查 GitHub 現有主題架構，但尚未提交這份新增規格或修改遊戲程式碼。上述指令可以直接追加給正在開發的 Claude。