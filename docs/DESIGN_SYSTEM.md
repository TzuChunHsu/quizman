# QuizMan 設計系統：「讓我考考你！」

版本 2026-12-11b（取代同日上午的「搶答鈴 × 台灣校園」版本；下面第 1 節以後保留原文作為歷史，與本節衝突時以本節為準）。
程式中的 token 在 `apps/mobile/src/theme.ts`，元件在 `apps/mobile/src/components/`
（`ui.tsx` 基本元件、`campus.tsx` 舞台與狀態畫面、`game.tsx` 遊戲元件、`topic.tsx` 主題卡、`icons.tsx`
圖示）。畫面只組合這些元件，不自己定義顏色或圓角。

## 0. 2026-12-11 修訂：從「台灣校園」到「台灣在地的現代知識競技」

Owner 指示：受眾不只學生，也包括上班族、大學生與喜歡和朋友比的休閒玩家；校園風格太幼稚。比例：現代休閒競技
50%、台灣在地文化 25%、網路迷因與幽默 15%、懷舊校園 10%。保留柯基、搶答鈴、靈感、柯基幣、汪鑽、
造型館與紅筆批改。

### 設計計畫（`frontend-design` skill 的兩段式流程）

| 項目   | 決定                                                                                                                                                                                                      |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 主角   | 「讓我考考你！」對話泡泡＋柯基。取自「考考男」迷因的句型，但轉成朋友間的挑戰：白底、粗藏青框、尾巴指向柯基。只出現在歡迎頁與每局第一題前，是全 App 唯一的大字時刻                                         |
| 顏色   | 城市水泥 `#EEF0F4`（底，無花紋）、夜幕藍 `#1B2A5C`／`#111A3A`（HUD、玩家名片、遊戲舞台）、搶答紅 `#D42A2A`（只給主要動作）、招牌黃 `#FFC83D`（星星、Fever、舞台燈）、柯基橘 `#E9862C`（品牌溫度、經驗值） |
| 路線色 | 主題分類與模式入口用「路線色」區分：紅 `#C8283A`、藍 `#1F5FB8`、綠 `#1F7A55`、橘 `#B85B0F`、棕 `#8A5A2B`、紫 `#6A3FA0`。只用色相與圓形標記，不用捷運標誌、站名牌或任何官方識別。白字對比都 ≥ 4.6:1        |
| 字體   | 維持 QuizMan Round（jf open huninn 子集，OFL）做標題與數字；內文用系統中文字體。圓體留給「品牌聲音」，資訊用系統字，成熟感來自層次與留白而不是換字體                                                      |
| 版面   | 靠左對齊；遊戲內容在深色舞台、閱讀內容在白卡；每個畫面最多一個紅色主要動作                                                                                                                                |
| 原則   | 一個大膽元素（對話泡泡／搶答鈴）；其他安靜。不在每個畫面放黑板、學生證、考卷或重複花紋                                                                                                                    |

**對照通用樣式的檢查與修正：** 初稿想用「深色底＋霓虹螢光色」做夜市感，那是 skill 點名的通用樣式（近黑底＋單一亮色），
改成「淺色城市底＋深藍舞台＋招牌黃燈條」，夜市元素只留在舞台頂端的一排燈泡與首頁看板左側的燈條。也考慮過把模式入口做成
捷運站牌，最後只保留「路線色＋圓形標記」，避免抄襲公共識別。

### 改了什麼、保留什麼

| 元素                     | 之前                                           | 現在                                                                                                 |
| ------------------------ | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 背景                     | 磨石子花紋（每頁）                             | 純色城市水泥；`assets/textures/terrazzo.png` 不再使用                                                |
| 遊戲舞台（`Chalkboard`） | 綠色黑板＋粉筆槽                               | 夜幕藍舞台，頂端一排招牌黃燈泡（像益智節目佈景或夜市燈箱）                                           |
| 首頁看板                 | 「今日黑板」＋值日生                           | 夜幕藍看板＋招牌黃燈條；依台北時段的成人口吻句子（「收工了嗎？讓我考考你！」）；有公告時顯示公告標題 |
| 模式入口（`DoorPlate`）  | 教室門牌                                       | 路線牌：白卡、路線色條與圓形標記                                                                     |
| 主題（`TopicCover`）     | 作業簿封面（科目欄）                           | 主題卡：同一套路線色                                                                                 |
| 我的（`StudentId`）      | 學生證                                         | 玩家名片：夜幕藍卡、招牌黃代號，沒有「學生證」字樣                                                   |
| 開局動畫                 | 紅色「開考！」印章                             | 「讓我考考你！」對話泡泡＋柯基（可點擊略過，不影響伺服器計時；減少動態時改靜態）                     |
| 對戰兩側                 | 運動會紅／白                                   | 紅角／藍角                                                                                           |
| 首頁 icon                | 校舍                                           | 房子                                                                                                 |
| 文案                     | 開考、交卷、教室、值日生、作業簿、布告欄、結業 | 開始、送出、房間、（移除）、熱門主題、最新消息、完成                                                 |
| 保留                     | —                                              | 柯基、搶答鈴、靈感、柯基幣集點卡、汪鑽、造型館招牌、紅筆 ◯✕、成績單（結算）                          |

### 遊戲回饋文案（`copy.*`，Directus `ka_config#copy`）

- 分類：答對、答錯、連對、Fever、過關、勝利、敗北、平手、成就。每類 1–40 句，每句 1–24 字，純文字（不收連結、標籤、換行）。
- 版本：每次在 Directus 發布都是新的設定版本；`copy.deckVersion` 標示文案組。舊的已發布設定沒有 `copy` 時，伺服器載入時補預設值（`validateStoredConfig`），不會因為新欄位而停機。
- 顯示：只在伺服器判定或揭曉之後出現（單人答題後、對戰揭曉後、結算），不在作答中出現，不影響計分或計時。
- 不重複：同一刻固定同一句；同一類連續兩次不會是同一句。不用 `Math.random`（`feedback-copy.logic.ts`）。
- 語氣：朋友間的吐槽與鼓勵；不羞辱玩家、不談性別、不說教。測試會擋明顯的貶義字（`feedback-copy.test.ts`）。
- 字型：Directus 新增的字若不在 QuizMan Round 子集內，會由系統字體補字；新增大量文案後請重建字型子集（`tools/brand/build_display_font.py`）。

## 1. 設計方向與選擇理由（2026-12-11 上午版，歷史）

使用 `frontend-design` skill 的流程：先列出兩個方向，對照需求檢查，再實作。

| 方向                   | 內容                                                                                                   | 結果                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| A「夜自習黑板」        | 整個 App 用深綠黑板、粉筆字                                                                            | 不採用：和舊版的黑板＋考卷、以及猜歌王的深色唱片太接近，辨識度不夠；長時間閱讀也累                                                              |
| **B「搶答鈴 × 校園」** | 品牌延伸自 Owner 的柯基 icon（制服藍蝴蝶結、紅色搶答鈴）；世界觀取自台灣校園實物，每個物件對應一種資訊 | **採用**：品牌一致、在地、可長時間閱讀；舊版的米白底配紅色正是 skill 點名的通用樣式（米白底＋單一暖色強調），B 改用磨石子灰綠底與制服藍，避開它 |

**唯一大膽的元素是紅色搶答鈴**：每個畫面最多一個主要動作，用紅色、有「唇」的按鈕表示，按下去會整個壓下去
（`Button kind="primary"`，大廳用 `hero`）。其他元素都安靜、有紀律。

### 校園物件與它們代表的資訊

| 物件               | 用在                                 | 為什麼                                                     |
| ------------------ | ------------------------------------ | ---------------------------------------------------------- |
| 磨石子地板         | 所有畫面的底                         | 台灣學校走廊與教室最常見的地板，低對比、不搶內容           |
| 制服藍（繡學號）   | 玩家自己的東西：HUD、名片、選中狀態  | 「我的」一律在制服藍上，一眼分得出自己和別人               |
| 黑板               | 遊戲內容：題目、今日黑板、計分板     | 題目在黑板上，閱讀模式和選單分開                           |
| 教室門牌（班級牌） | 模式入口：主題挑戰、好友房、排位對戰 | 門牌上方有色帶，三個模式一排像走廊上的三間教室             |
| 作業簿封面         | 主題                                 | 每個分類一種封面色和標記，白色標籤框寫科目，還沒讀字就認得 |
| 集點卡             | 今日里程碑貼紙                       | 校園集點卡的打孔、虛線框                                   |
| 運動會紅白對抗     | 排位與好友房的 VS                    | 紅隊在左、白隊在右                                         |
| 紅筆 ◯ ✕           | 答對、答錯                           | 台灣老師的批改方式；顏色之外一定有形狀                     |
| 獎狀               | 結算                                 | 金框、完成感                                               |
| 造型館價目表       | 商城                                 | 手寫價目、貨架                                             |
| 值日生             | 首頁黑板右下角寫玩家暱稱             | 只有台灣教室才有的細節，讓首頁有「我的班」的感覺           |

不在每個畫面塞滿元素：一個畫面最多用兩種物件。

## 2. 顏色

| Token                               | Hex                               | 用途                                                                               |
| ----------------------------------- | --------------------------------- | ---------------------------------------------------------------------------------- |
| `floor`                             | `#ECEEE8`                         | 背景（加上 `assets/textures/terrazzo.png` 磨石子紋理）                             |
| `plaster`                           | `#FAFAF6`                         | 閱讀內容的面板                                                                     |
| `wainscot` / `wainscotDeep`         | `#CFE2D3` / `#2F6B4F`             | 牆裙綠：次要面板、主題挑戰門牌                                                     |
| `navy` / `navyDeep` / `navySoft`    | `#1D3263` / `#132245` / `#DCE3F2` | 制服藍：玩家身分、選中、標題                                                       |
| `corgi` / `corgiDeep` / `corgiSoft` | `#E9862C` / `#A4520E` / `#FCE8D2` | 柯基橘：經驗、框線、溫度。**白字不可放在 `corgi` 上**（2.7:1），文字用 `corgiDeep` |
| `buzzer` / `buzzerDeep`             | `#D42A2A` / `#9B1717`             | 搶答紅：只給主要動作與紅筆批改                                                     |
| `chalk`                             | `#FFD54A`                         | 粉筆黃：星星、Fever                                                                |
| `board` / `boardText`               | `#21463A` / `#F3F1E7`             | 黑板與粉筆字                                                                       |
| `correct` / `wrong`（含 Soft）      | `#1F7A46` / `#B3261E`             | 答對答錯；一定搭配 ◯ ✕ 形狀與文字                                                  |
| `ink` / `inkSoft`                   | `#17213A` / `#4A5570`             | 內文、次要文字                                                                     |

### 對比（WCAG 2.2，實際計算）

| 組合               | 比值  | 組合                      | 比值 |
| ------------------ | ----- | ------------------------- | ---- |
| ink / floor        | 13.7  | boardText / board         | 9.3  |
| navy / floor       | 10.6  | chalk / board             | 7.4  |
| white / navy       | 12.4  | correct / correctSoft     | 4.6  |
| white / buzzer     | 5.0   | wrong / wrongSoft         | 5.4  |
| inkSoft / floor    | 6.4   | corgiDeep / corgiSoft     | 4.6  |
| inkSoft / plaster  | 7.1   | chalkDeep / goldSoft      | 4.6  |
| navy / wainscot    | 9.2   | white / wainscotDeep      | 6.3  |
| white / 各分類封面 | ≥ 5.1 | white / corgi（**禁止**） | 2.7  |

### 深色模式策略

固定使用一套主題（不跟系統切換深色）：遊戲內的黑板本身就是深色閱讀面，HUD 是制服藍；全面深色會讓「題目在黑板上」
的區分消失。設定裡的 `theme` 選項維持顯示目前狀態，不提供尚未實作的切換（不可用的選項不得顯示為可用）。

## 3. 字型

| 角色             | 字型                                                            | 規則                                                                    |
| ---------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 品牌、標題、數字 | **QuizMan Round**（jf open 粉圓 2.1 子集，OFL 1.1，依授權改名） | 只用在固定文字與數字；`Display`、`Num` 元件；數字用 tabular-nums 不跳動 |
| 內文             | 系統字（iOS 蘋方、Android Noto Sans CJK TC）                    | 伺服器送來的文字（主題名、暱稱）缺字時逐字退回系統字                    |

字級（pt）：caption 12、small 13、body 16、lead 18、title 22、display 28、hero 36、mega 56。行高：內文 1.5、
標題 1.22。中文不用全大寫、不加字距標籤；分段標題用左側柯基橘短條（`SectionTitle`），不用英文 eyebrow。

字型檔由 `tools/brand/build_display_font.py` 產生：從 App 原始碼收集用到的字，加上 ASCII 與常用標點，子集後約
250 KiB（完整字型 4.9 MB）。新增畫面文字後重跑一次。

## 4. 間距、格線、安全區

- 4 pt 基準：`xxs 2, xs 4, sm 8, md 12, lg 16, xl 24, xxl 32, xxxl 48`。
- 單欄格線，左右 16 pt；模式門牌三等分、間距 8；作業簿封面 132 pt 寬橫向捲動。
- `Screen` 處理安全區：分頁畫面 `edges={[]}`，無 header 畫面 `top+bottom`；主要動作放在 `footer`，固定在底部安全區上方
  （參考猜歌王的固定開始鈕）。首頁 HUD 自己加上狀態列高度。
- 最小觸控 48 pt（`touch`）。
- 平板（operations-ready §8）：`app.json` 開啟 `supportsTablet`，iPad 維持直式全螢幕（`UIRequiresFullScreen`）。
  頁面內容用 `contentColumn`（最寬 680 pt、置中），`Screen`、首頁和商店都套用；手機寬度小於 680，畫面不變。
  背景（大廳主題、裝備的背景）仍鋪滿整個畫面。

## 5. 形狀與層次

圓角代表物件，不是一個數字用到底：`plate 6`（印刷品：門牌、學生證、考卷）、`tile 14`（可互動面板）、`pill`
（計數器、標籤）、`sheet 24`（底部面板、大廳搶答鈴）。

層次用「唇」（實心下緣，`lip 2/4/6`），不用模糊陰影、不用玻璃擬態、不用裝飾漸層。可按的東西按下時唇消失、整個往下
移一點（按壓回饋）。

## 6. 元件

| 元件                                                                     | 檔案                | 說明                                                                                                                                  |
| ------------------------------------------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `Screen` / `Floor`                                                       | ui.tsx              | 磨石子底、安全區、可捲動、固定底部 `footer`                                                                                           |
| `Button`                                                                 | ui.tsx              | 遊戲按鍵：底部有厚度、按下會沉下去。`primary` 金色（`hero` 大廳尺寸）、`secondary` 藍色、`quiet` 灰藍、`danger` 紅色；`detail` 放消耗 |
| `Card`                                                                   | ui.tsx              | 牆面面板，`tone`：plaster 閱讀、wainscot 群組、navy 自己的、board 遊戲內容                                                            |
| `Banner`                                                                 | ui.tsx              | info / success / warn / error，可帶一個動作；錯誤一律是中文、說明怎麼做                                                               |
| `Display` / `Num`                                                        | ui.tsx              | 粉圓字標題與等寬數字                                                                                                                  |
| `PlayerHud` / `HudCounter`                                               | game.tsx            | 首頁玩家列：頭像＋等級徽章、經驗尺、三種資源（可補充的資源有黃色「＋」）                                                              |
| `DoorPlate`                                                              | game.tsx            | 模式入口（班級門牌），色帶＋圖示＋名稱＋一行說明＋「免費」等標記                                                                      |
| `PlayerCard` / `Tag`                                                     | game.tsx            | 公開名片：暱稱或匿名代號（繡學號樣式）、等級、段位、稱號；永遠不顯示 user id                                                          |
| `VsBanner`                                                               | game.tsx            | 運動會紅白對抗                                                                                                                        |
| `Sheet` / `Dialog`                                                       | game.tsx            | 底部面板（入場確認、商品預覽）／置中對話框（綁定提醒、離開對局、需要更新）                                                            |
| `CostLine`                                                               | game.tsx            | 「消耗 [資源] 1　開始後剩 4」：入場前一定看得到                                                                                       |
| `Chalkboard` / `Chalk`                                                   | campus.tsx          | 黑板與粉筆字                                                                                                                          |
| `PaperSheet`                                                             | campus.tsx          | 考卷（紅色邊線）                                                                                                                      |
| `RedStamp` / `Stamp`                                                     | campus.tsx / ui.tsx | 紅筆印章、答對答錯章                                                                                                                  |
| `StickerCard`                                                            | campus.tsx          | 今日集點卡                                                                                                                            |
| `LivesBar` / `ProgressDots` / `FeverBadge` / `MultiplierBadge` / `Stars` | campus.tsx          | 生命、題目進度、Fever、最終題倍率、星等                                                                                               |
| `Chip` / `ProgressBar`                                                   | campus.tsx          | 篩選、尺規式進度條（深色底用 `tone="chalk"`）                                                                                         |
| `LoadingView` / `SkeletonRows` / `EmptyView` / `ErrorView` / `Mascot`    | campus.tsx          | 柯基主持人的狀態畫面；空畫面一定給下一步，錯誤一定給重試                                                                              |
| `TopicCover`                                                             | topic.tsx           | 作業簿封面                                                                                                                            |
| `StudentId`                                                              | game.tsx            | 「我的」學生證：制服藍校名帶、大頭照位、暱稱、繡學號（公開代號）、經驗尺、鉛筆編輯                                                    |
| `StatTile` / `MenuGroup` / `MenuRow`                                     | game.tsx            | 成績單大數字；查詢與帳號的導覽列（圖示、名稱、值、箭頭；`danger` 給刪除帳號）                                                         |
| `SwitchRow` / `Segmented`                                                | game.tsx            | 設定列（名稱、一行「會改變什麼」、開關）；分段選擇（文字大小、作答方式、題數、秒數、人數）                                            |
| `Badge`                                                                  | PlayerRecord.tsx    | 成就徽章：稀有度決定外框色，未解鎖是虛線空框，隱藏成就達成前不揭曉                                                                    |
| `RoomCode` / `SeatChart`                                                 | match.tsx           | 房號字卡（一格一字）；座位表（房主、已準備、離線、單一玩家表情靜音）                                                                  |
| `ScoreStrip` / `Standings`                                               | match.tsx           | 對戰計分：兩人用紅白對抗條、多人用名牌列（不在題中重排）；結算名次                                                                    |
| `Certificate`                                                            | results.tsx         | 獎狀：單人結算、對戰成績、教學結業；印章只動一次、可點掉、尊重減少動態                                                                |
| `Icon` / `ResourceIcon` / `StarMark` / `GradeMark` / `PawMark`           | icons.tsx           | Owner 提供的美術圖；沒有素材時只用文字符號，不自行畫圖示（docs/ART_REQUESTS.md）                                                      |

## 7. 圖示

自繪、原創（ASSET_RIGHTS IC-01）。24×24 格、2 pt 圓頭線條；資源是彩色實心物件，不用 emoji：

- **靈感**：張開的手掌，掌心一顆小紅心（鼓勵，不是處罰）。
- **柯基幣**：金色波浪邊貼紙，中間紅星。
- **汪鑽**：考卷上紅筆寫的 100。

分頁圖示：校舍（首頁）、課本（主題）、搶答鈴（對戰）、造型館遮雨棚（造型館）、學生證（我的）。選中的分頁放在制服藍
膠囊上，狀態不只靠顏色。Emoji 不再當正式圖示；伺服器設定中的 `glyph` 只在沒有對應 SVG 時當備援。

## 8. 動態、觸覺、聲音

| Token       | ms  | 用途                               |
| ----------- | --- | ---------------------------------- |
| `tap`       | 90  | 按壓下沉                           |
| `quick`     | 160 | 選項鎖定、切換                     |
| `standard`  | 240 | 面板開關                           |
| `reveal`    | 420 | 答案揭曉                           |
| `celebrate` | 900 | 開考章、結算獎勵（都可點一下略過） |

- 一個畫面只有一個「被安排的時刻」：開考章、答案揭曉、結算獎章。不做每個區塊淡入。
- 動畫只畫在伺服器狀態之上，不延後計時、不影響分數。
- **減少動態效果**（App 設定或系統設定）：移動改成直接出現；載入的柯基不再呼吸閃爍。
- 觸覺：答對 success、答錯 error、鎖定與印章 selection（`lib/feedback.ts`，可在設定關閉）。
- 聲音：`correct / wrong / lock / fever / stamp` 五個 cue，尚無授權音檔（KI-UX-04），目前只有觸覺。

## 9. 狀態畫面

| 狀態         | 呈現                                                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 載入         | 柯基頭像＋問號泡泡、一句在地化文字（「柯基老師正在點名…」）；清單用 `SkeletonRows`                                                                       |
| 空           | 柯基思考＋一句說明＋一個下一步按鈕                                                                                                                       |
| 錯誤         | 淡紅底、難過的柯基、中文原因、「再試一次」；不顯示英文伺服器訊息                                                                                         |
| 維護中       | 全螢幕「停課公告」（`MaintenanceScreen`）：發布設定 `maintenance` 或任何 `MAINTENANCE` 回應觸發，「重新查看」重抓設定；伺服器仍自行擋（`lib/guards.ts`） |
| 需要更新     | 全螢幕、柯基＋說明（`UpdateGateScreen`）                                                                                                                 |
| 網路中斷     | 頂端一條「網路不穩，連上後會自動重試」（`OfflineStrip`），任何回應回來就收起；畫面本身再給錯誤＋重試；對戰中有重連狀態                                   |
| 沒有額度     | 開考鈕停用，旁邊直接給「看看怎麼補充」；不是錯誤畫面                                                                                                     |
| 未完成的考試 | 伺服器回 `ACTIVE_RUN_EXISTS` 時，錯誤列帶「回到那場考試」                                                                                                |

## 10. 無障礙與顯示設定

- 大字：App 內文字大小（0.9／1／1.15／1.3）乘上系統字級；所有元件用 `useFont`。
- 每個可按的元件有 `accessibilityRole` 與中文 label；資源計數器念出「靈感 5/5」。
- 顏色不是唯一訊號：答對答錯有 ◯ ✕、選中有勾、分頁有膠囊、題目進度用實心／環／空心。
- 省流量：查詢不在切回前景時重抓、延長快取（既有 `queryPolicy`）。

## 11. 預覽與驗證

在沒有模擬器的環境（雲端容器）用 web 預覽截圖檢查版面（ADR 0018）：

```sh
scripts/dev-linux.sh web          # PostgreSQL + 合成題庫 + 本機 API + realtime（wrangler local）+ Metro web
node scripts/screens.mjs reports/screens/after --as=player2
```

截圖腳本會：走過每個分頁與子頁、玩一場新手教學、玩一場經典闖關到復活與成績單、兩個帳號開一場好友房從
座位表打到成績公布，並且只在瀏覽器端攔截 `/v1/config`／中斷 API 來拍維護、需要更新、離線三種狀態（不改伺服器
與設定）。測試帳號沒有靈感時會拍「沒有額度」狀態並跳過經典闖關，不會去改餘額。`--tall` 用 2400 px 高的
視窗拍整頁，`--small` 用 iPhone SE 尺寸，`--tablet` 用 iPad Pro 11 直式尺寸。

### 只顯示真的有作用的設定

`SETTING_CAPABILITIES`（`lib/settings.logic.ts`）記錄 App 目前做得到的事：沒有授權音檔（KI-UX-04）所以音效
開關與音量隱藏，App 不蒐集分析資料所以同意開關隱藏。儲存的設定鍵與伺服器 schema 都不動，能力存在時改成
`true` 就會出現。

Web 預覽只用來檢查版面與狀態，不代表原生行為（輸入法、觸覺、商店付款、瀏海安全區）；那些仍需實機
（`docs/DEVICE_TEST_PLAN.md`）。

## Match pages (2026-12-22)

- A live match never scrolls. `lib/stage-fit.logic.ts` divides the free height between the question and the answers:
  short answers sit two by two, long ones get a full row each, and the letters shrink before anything is cut.
- A picture fills its card edge to edge over a soft copy of itself, and opens full screen with a tap.
- With the keyboard open (`lib/use-keyboard-cover.ts`) the scoreboard gives way to the clock, and the answer row sits right
  above the keys. The picture always keeps the room between them.
- Nothing is explained during a match. 復盤 (`components/match-recap.tsx`) opens from the result: a number row coloured by
  right and wrong, then one card per question with the answer, my choice, who got it and the explanation. Its data is
  `GET /v1/me/matches/:matchId/review`, only for a player of that match and only after settlement.
- Level-up is a full page: the corgi on the stage with the level on its medal, the rewards, one button and the road
  ahead. Rewards are taken on the page itself.
