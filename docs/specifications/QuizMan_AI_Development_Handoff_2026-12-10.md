# QuizMan 考考你 — 完整剩餘開發與 AI 交接規格

**基準日期：2026-12-10｜Code Studio｜iOS / Android｜台灣繁體中文優先**

## 0. 給接手 AI 的執行命令

你是接手 QuizMan 的資深全端、React Native、遊戲系統、DB、Security、QA、DevOps 與 UI/UX 工程師。請先讀完本文件、完整 v1.5 規格及 AGENTS.md，再依工作包執行實際程式碼修改、測試與文件更新。不要只交付計畫，不要從零重寫已有功能，不要以畫面、mock、型別檢查或文件代替驗收。每完成一個工作包便留下可復現證據，未受阻的下一項繼續做。外部帳號、付費、正式部署、規則與安全政策需要 Owner 核准；其他任務不必等待。若工作階段或工具額度終止，保存小型 commits、測試輸出與剩餘工作，下一個 AI 能無損接續。

### 來源和事實界線

- GitHub： https://github.com/TzuChunHsu/quizman ，私人 repo。
- 最新遠端 `audit/v15-stabilization`：`72f89472e6e1673add7bf9cd8113f40c84dfaed9`；`dev/windows-local-verification`：`6f6c80b8c92b935ab3a26b6e9aa6c2a4ade7c825`；`main`：`0c14cff3fcc17ad64f16cc2e4184effca2d11197`。
- PR #8（dev → main）：https://github.com/TzuChunHsu/quizman/pull/8；PR #9（audit → dev）：https://github.com/TzuChunHsu/quizman/pull/9；兩者仍 open。Dependabot #1–#7 仍 open。不可擅自 merge。
- `proposal/v15-room-rules`（文件記載 `656be11`）未出現在遠端；需從 Owner 的本機找回並比較，不能假設已合併。
- 原始 157 項矩陣： https://github.com/TzuChunHsu/quizman/blob/72f89472e6e1673add7bf9cd8113f40c84dfaed9/docs/REQUIREMENT_TRACEABILITY.md 。25 PASS、84 PARTIAL、6 FAIL、41 NOT IMPLEMENTED、1 NOT VERIFIED。132 項尚未 PASS，其中部分狀態已過時。附錄 A 逐項列出。
- 設定矩陣： https://github.com/TzuChunHsu/quizman/blob/72f89472e6e1673add7bf9cd8113f40c84dfaed9/docs/CONFIGURATION_MATRIX.md 。234 列中實際標記 210 READ、24 NOT READ；摘要為 212/22，需校正。靜態讀取不等於行為驗證。附錄 B 為全部 24 個 NOT READ。
- 本機測試報告： https://github.com/TzuChunHsu/quizman/blob/72f89472e6e1673add7bf9cd8113f40c84dfaed9/reports/v15-stabilization-local.md 。155 workspace、44 DB、32 mobile、4 manifest tests 通過，兩種 ranked 與兩人好友房 smoke 通過；這些是 repo 報告記錄，非本文件作者重新執行。實機、iOS、真實雲端壓測未驗收。
- 已知問題： https://github.com/TzuChunHsu/quizman/blob/72f89472e6e1673add7bf9cd8113f40c84dfaed9/docs/KNOWN_ISSUES.md 。安全審查、裝置計畫、ADR、TASKS 等同一 commit。
- Owner 提供的 Claude 交接：Phase 2 額外 25 項，7 完成、9 部分、9 未開始。原始 exports 在 `C:\Projects\quizman-exports\2026-12-10\`；本文件未直接讀取該電腦路徑，接手 AI 應讀 README.md、01_requirements_157.csv、02_requirements_not_passed.csv、03_config_234.csv、04_config_unread.csv、05_known_issues.csv、06_phase2_request_checklist.csv，並逐項併入追蹤。不得推測未見的 25 項細節。
- 完整產品規格 `Knowledge_Arena_v1.5_Complete_Development_Plan.md`（v1.5-review, 2026-12-09）由 Owner 提供。v1.1 為已核准基準，v1.5 為候選；依 Owner 最新明示決策優先。GitHub PRODUCT_PLAN.md 只是指標，不是全文。
- 本文件後續工作包與未來建議是新增的實作規劃，不代表 GitHub 已有這些 ID 或 Owner 已核准所有候選數值。無法自行核實的項目維持未驗收。

## 1. 不可變更的產品原則與範圍

- 台灣市場、zh-TW 優先；首發 iOS 與 Android，沒有玩家完整 Web 版的首發要求；保留邀請落地頁、客服與帳號刪除等必要網站，以及 Web 管理後台。
- 經典、主題、好友房、1v1 排位均有選擇與打字玩法，各自成績與排位獨立。題型支援文字、圖片、圖文，答案不提前下發。好友房現有 2–12 上限不擅改。
- 愛的小手（入場資源）、好寶寶貼紙（免費貨幣）、滿分考卷（付費貨幣）。經典／主題每局 1 個愛的小手；好友房與排位免費。5 自然上限、60 分鐘恢復、20 儲備上限、100 貼紙／10 考卷兌換 1 個是待平衡核准的初值，不是擅自固定的新決策。復活／商品不得提供排位付費優勢。
- 不設 Banner、強制插頁、App Open、強制影片；僅自願 Rewarded Ads，預設關閉直至 Owner 核准獎勵、年齡／隱私和平台要求。
- 伺服器核發分數、貨幣、獎勵；所有交易原子化、可稽核、去重；客戶端不可信。正式訪客不得交易、獲可交易獎勵或進正式榜；教學免費。
- 校園考試風格但必須是成熟原生遊戲 UI。個人主頁展示成就、統計、里程碑、裝扮；小齒輪開獨立 Settings。成就／里程碑是最新明示功能，提升為近期實作優先，獎勵數值待核准。
- 不做即時 AI 正式出題、語音辨識、自由文字聊天、付費隨機抽卡；未審題不能正式發布。自建兌換碼依平台審核 gate，保持無公開入口；不得為追求完成率而啟用。
- 架構保留 Expo/React Native、TS、Hono Workers、Durable Objects、Supabase PostgreSQL/Auth、Hyperdrive、R2、Directus（獨立 DB）、RevenueCat，除非提出 ADR 並核准替代方案。

## 2. 工作包 A — 版本整合、規格、文件與核准（現在開始）

- [ ] A01: `git status`, fetch refs, 比較 PR #8/#9、main、audit、dev；以最新適合的 commit 開獨立 branch；保留本機修改、stash、proposal。禁止 force push、破壞性 reset、未核准 merge。
- [ ] A02: 找回完整 v1.5 文件、Claude exports 與 proposal；記錄實際 SHA/diff，去重所有需求；建立追加需求 NEW-*，保留 157 ID、Phase 2 25 項與未批准候選，不覆蓋原規格。
- [ ] A03: 更新 T04-03、T05-01、T05-V15-01：已有修正而文件仍 FAIL，保守記 PARTIAL 待實測／核准；T04-01 60 秒舊描述更正為現行 30 秒提案；KI-REV-03 更新為先持久化再廣播／真實 eviction 待驗；repo 已 private，修正文檔 public 舊說法。
- [ ] A04: 更新 REQUIREMENT_TRACEABILITY、TASKS、KNOWN_ISSUES、IMPLEMENTATION_AUDIT、SECURITY_AUDIT、API_SPEC、相關 ADR、TEST_PLAN、DEVICE_TEST_PLAN、CONFIGURATION_MATRIX、README 等受影響文件；補 STABILIZATION_PHASE_2_REPORT.md。不要猜 Claude 所指的 6 份文件，從 exports 查。
- [ ] A05: ADR 0009、0011–0015 各寫一頁決策摘要（現況、風險、替代方案、建議、待核准、回退）；其他 ADR 仍 proposed 的也列入核准表。ADR 0015 包括 30 秒 single-use session-bound ticket、活動鎖、跨裝置所有權、棄權鎖何時釋放、重連端點、API/DO 配套升級。ADR 0014 列出每個寫入端點 idempotency 政策。
- [ ] A06: proposal/v15-room-rules 前後規則比較、排行榜訪客／封鎖過濾、好友打字速度門檻與 pressure trial（候選 32%/64%、合格鎖定、PASS、max(start+12s, received+8s)），寫 golden/regression tests；不可擅自啟用或合併。
- [ ] A07: clean install 全套本機測試、GitHub CI、分支保護／required review；記錄 OS、Node、pnpm、npm、Expo、Docker、commit、測試日期及結果。

## 3. 工作包 B — 高優先缺陷、遊戲穩定與安全（首發阻擋）

| ID | 工作 | 驗收 |
|---|---|---|
| B01 KI-REV-01 | 題目編輯後 immutable version identity、子項 ID、manifest hash、發布交易 | 更改 prompt/answer/alias/media 後第二版正確；舊版可讀、進行中對局固定舊版；重播、rollback、錯 hash、併發發布測試 |
| B02 KI-REV-05 | refund-before-purchase，保留 pending 事件並正確 reconciliation，官方優惠碼流程 | 正反事件順序、重複、併發、sandbox／production 隔離、債務、已花費貨幣，皆無重複發放或遺失退款 |
| B03 KI-SEC-01/02, DEV-01 | 修補 PostgreSQL、Directus、Expo 等依賴，掃描 lockfiles／image／Git 歷史，建立 CVE/GHSA 清單、SBOM、expiry | 不盲合 PostgreSQL 18 major upgrade；先驗 migration、備份還原、相容；記錄風險和剩餘 findings；不得帶未處置 critical/high 正式部署 |
| B04 KI-REV-04 | 所有 mutation 分類：錢包、購買、結算、進房、答案、刪帳、設定、客服、管理；Idempotency-Key、payload hash、DB unique、CAS、業務去重 | 重播相同結果；同 key 異 payload 拒絕；跨帳隔離；併發僅一次業務效果；符合 ADR 0014 |
| B05 KI-REV-07/QB | 題池 readiness、有效期、審核日期、revocation、配額、fact family、媒體、跨模式 | 發布／排位開放／選題一致的可行性；不足時清楚禁用、無扣費、無 rating 損失 |
| B06 KI-REV-08 | 政策生效時間、lazy regen、free-first、reserve、pending grants、跨台北午夜、refund/source lots | 歷史設定切換不錯算；滿額與溢出處理正確；不擅改既有付費餘額 |
| B07 KI-REV-06 | 已結束單人局完整 reward breakdown、成績單與重新開啟 | 重新登入／重裝後分數、XP、貼紙、星數與當時一致；不再次發獎 |
| B08 KI-REV-02/03 | 核對已修排位 handoff、雙鎖原子化、房間持久化順序、pending settlement、重試、舊 socket | 真實 DO eviction、alarm/restart、API crash、通知遺失與結算重播測試；需 ADR 0015 核准 |
| B09 | 活動鎖測試：跨裝置接手、cancel/join race、no-show/forfeit、孤兒鎖、API restart、較新活動不被舊結算解除 | 2+ sessions 併發，不同活動互斥、合法退出可恢復、不會永久卡住 |
| B10 | Live ticket replay/cross-room/跨使用者/過期/竊換 session、限流與 frame 限制 | 僅授權本房成員可取得有效憑證；拒絕不洩漏秘密；本機安全測試後在授權 staging 驗證 |
| B11 | 遊戲作弊、濫用與費用保護：auth before expensive work、per user/IP/device/room limits、payload/TTL、request budget、kill switches | 防刷房、刷查詢、刷邀請、重複 WS 連線、刷獎；不洩漏答案、管理密鑰或其他玩家資料；以測試與預算警報驗證 |
| B12 KI-SEC-04 | 打字答案保留期限、排程清除、隱私與帳號刪除 | 依核准保留期刪除 private_text，公開結果無 raw text；不破壞合法需留存的帳本與結算 |
| B13 KI-RULE-01 | 依核准 proposal 實作房間規則及 leaderboard 資格 | 訪客/封鎖玩家正式榜排除；兩模式規則一致；舊賽季與歷史不擅改 |
| B14 | 完成負面與 race tests：100 同時購買、重複結算、跨午夜、config 快照與舊客戶端、IDOR、RLS、HMAC、webhooks | 實際提交測試與日誌；原矩陣 PASS 亦核對，不把不充分的測試當完成 |

### 公平性工作包（B15）

保留 5 個百分點門檻。原 20,000 場模擬 600 ms 場景 MC 5.39 pp、TEXT 5.20 pp。釐清舊文件 RTT/one-way 命名，區分往返與單向延遲。測 0/100/300/600 ms、jitter、掉包、重送、late-arrival、題目圖片載入、IME、同等／不同實力與相關作答。固定 seed、多 seed、樣本量、95% 信賴區間，列輸贏與平局、答對較多者勝率、延遲偏差。比較保守改善、速度權重調整等候選，勿在未核准下修改正式計分。真實台灣不同裝置、網路驗收；未過不得開該排位。

## 4. 工作包 C — 全 App 原生遊戲 UI/UX 與使用者流程（新需求）

設計原則：不堆白卡、不依賴 emoji、不是管理表單型網頁；校園風格但有品牌特色。參考自有猜歌遊戲（https://github.com/TzuChunHsu/guess-song 及 https://codegi.org/games/），只參考互動與清晰度；研究其他遊戲不照抄素材。建立設計 tokens、字體層級、色彩／對比、間距、原創或合法 icon、safe area、原生 tab/stack、骨架、空狀態、錯誤、動畫／低效能模式、無障礙。逐頁實作並拍攝實際運行前後對比；UI mock 不算實機證據。

| ID | 頁面／功能 | 必做 |
|---|---|---|
| NEW-UI-01 | 品牌與 design system | Logo/Icon/splash、圖示、元件、字體、主次動作、動效與回饋、統一素材權利清單 |
| NEW-UI-02 | 首頁 | 明確主遊玩入口、玩家身份、XP、三資源、推薦主題、集點卡、公告、下一里程碑；不要過度儀表板化 |
| NEW-UI-03 | 我的（優先） | 頭像、邊框、名牌、稱號、暱稱、ID、XP、精簡統計、雙排位、成就展示、下一里程碑、收藏；小齒輪獨立 Settings，編輯個人資料獨立 |
| NEW-UI-04 | Settings | 音效、Fever/鎖答、震動、減少動態、隱藏他人特效、關表情、匿名榜、省流量、分析同意、字體大小；隱私、客服、FAQ、規則、帳號連結、登出及刪除移至此頁；每個開關真正作用 |
| NEW-UI-05 | 主題 | 類別搜尋、主題插圖、三階難度、各模式星級與 PB、精通徽章、題庫不足提示、費用與餘額、推薦 |
| NEW-UI-06 | 對戰／排位 | 雙排位各自段位／分數、時間／規則、賽季、佇列等待狀態、取消、歷史、好友房入口；無假在線人數 |
| NEW-UI-07 | 房間 | Create/join/code/link、share、ready、host、容量、離開、重連、mute/emote/report、rematch、滿房／過期友善提示 |
| NEW-UI-08 | 進行中答題 | MC/TEXT、圖文、清楚 timer、生命、Fever、Combo、正誤、解析、PASS／送出、中文輸入法；動畫不吃答題時間、先載圖才開題 |
| NEW-UI-09 | 結算 | 紅筆成績單、得分、星級、題數、正確率、XP、獎勵、成就解鎖、里程碑、PB、排位變動、再玩／返回；重開可恢復 |
| NEW-UI-10 | 榮譽榜 | Classic/Topic/兩種 Ranked，各自成績、賽季、分頁、匿名、同分處理、個人名次、有效資格、快取與查詢優化 |
| NEW-UI-11 | 商城與收藏 | 頭像／邊框／名牌／稱號／效果、商品詳情／稀有度／試穿／預覽、owned/equipped、購買確認、真實價格、餘額、購買結果／重試 |
| NEW-UI-12 | 首次啟動與教學 | 訪客免費教程、練習、登入／綁定引導、題型與資源說明、不要求付費；首次流程以實測改善 |
| NEW-UI-13 | 支援／錯誤 | FAQ、客服單、問題回報、封鎖檢舉、服務條款、隱私、版本、離線／更新／維護與重試狀態 |
| NEW-UI-14 | 跨裝置 | Android/iOS、小螢幕、鍵盤、注音／拼音／手寫、VoiceOver/TalkBack、最大字型、減少動態、省電、省流量、效能 |

## 5. 工作包 D — 玩家統計、成就、里程碑、裝扮（新需求）

- [ ] NEW-PROF-01: Server-authoritative stats projection。定義並記錄每個 metric 的分母、有效局條件、時間窗與各模式；完成場次、題數、答對／答錯、正確率、遊玩時間、連勝／最高連勝、最高 combo、最高分／關數、主題星數與精通、收藏進度。勝敗和局限於適當 PvP，void/作弊/重播不污染，缺值顯示無紀錄而非造數。
- [ ] NEW-PROF-02: 各模式及賽季 match/run history、最高 rating、W/L/D、win rate、streak、當季／歷史；分頁、索引、快取、隱私。
- [ ] NEW-PROF-03: 成就 definitions/version、condition whitelist、category、icon、rarity、progress/target、unlock time、visibility、可選 reward；新手、知識、經典、主題、排位、社交、收藏、長期成長。無任意 SQL/JS，條件及獎勵預算待核准。
- [ ] NEW-PROF-04: 可配置 milestone families、各階閾值、下一階進度、完成與一次性獎勵；同義事件/重試不重發。
- [ ] NEW-PROF-05: 伺服器 settlement events、outbox／可重放 projections、唯一授予鍵、歷史 backfill；與既有 ledger 同一交易／去重，不能平行錢包；測併發／取消／void／guest／ban／跨裝置。
- [ ] NEW-PROF-06: achievement showcase 選擇已解鎖項、locked/in-progress/unlocked、隱藏成就、查看全部及分類；個人可見性／公開資料 DTO；避免暴露私密資料。
- [ ] NEW-PROF-07: 各 topic × answer mode 獨立 9-star mastery badge，雙玩法可 18 星，新增玩法不撤銷既得 badge；合法美術與 stable IDs。
- [ ] NEW-PROF-08: avatar/frame/title/nameplate/effects 裝備、收藏、預覽；自訂名牌以安全模板／審核文字為主，非任意上傳；展示於玩家卡、房間、戰績、排行榜（匿名及隱私優先）。
- [ ] NEW-PROF-09: Directus 成就／里程碑／統計／裝扮管理、權限、發布、audit、reward budget、變更版本與回滾；每種事件真實測試。

## 6. 工作包 E — 所有原有遊戲功能與經濟補全

- [ ] E01: 四個 solo 組合從扣 1 個愛的小手到結算全流程（Classic MC/TEXT, Topic MC/TEXT）；三階、星星、Fever、Combo、XP、生命、復活、checkpoint deterministic chest、日上限、逾時、重開局、進度未通關不誤計；禁止客端計分。
- [ ] E02: 2/6/12 人好友房、兩種玩法、host transfer、TTL、邀請 Universal/App Links 及未安裝 fallback；shared selection、exposure union、reconnect、privacy、settlement、emote/mute/report、rematch、獎勵反刷。
- [ ] E03: 兩種排位獨立 queue、Elo、段位、規則、賽季、營運時段、配額、關閉競態、cancel/no-show/forfeit/void、match history、result breakdown、老版本相容；不加假對手。
- [ ] E04: 自然恢復、reserve、pending entitlement、跨日 caps、source lots、首次三星回補、兌換、報酬／回補、價格、同時購買、帳本與補償、refund/debt。30/90 日 casual/regular/grinder 等多情境模擬、付費及廣告情境、反 collusion 與通膨；數值變更提案待核准。
- [ ] E05: 真實登入與訪客綁定、Google/Apple/Facebook（依核准首發規格）、PKCE、refresh/logout、account link collision、secure storage、delete/revoke、跨裝置恢復。訪客不進正式榜、無購買及可交易獎勵。
- [ ] E06: 實際聲音素材／音量／播放 preload、Fever／鎖答／開考／交卷；效果開關真正有效；低效能／低流量模式；音效權利記錄。

## 7. 工作包 F — Directus 真正可用的 Web 營運後台

- [ ] F01: Admin dashboard：DAU/WAU/MAU、D1/D7、首局完成率、對局、排位等待 P95、活躍房間、斷線、題目檢舉、營收、退款、廣告、貨幣發放／消耗、settlement/outbox、費用及健康；資料來源與 consent，非虛構，聚合與有界查詢。
- [ ] F02: 題庫 create/edit/draft/import/export/review/publish/rollback/revoke，題型、答案／別名／干擾項／解析／來源／審核時間／授權／origin。`ka_questions.origin` 及 draft→human-reviewed 溯源；非人工核准禁止發布，不得只把 AI 標籤改掉。
- [ ] F03: Topic/category、封面、三階、啟用玩法、排序、曝光、fact family、配額、容量 readiness、媒體；在後台顯示不可開放原因。批次驗證／發布、編輯版本回歸。
- [ ] F04: 完成所有 234 設定（附錄 B），型別化表單、描述、範圍、權限、diff、dry run、審核、發布、runtime consumer、逐鍵 behavior test、rollback 與生效時點。固定規則或未批准功能明示不可調；不用無效 JSON 欄位充數。
- [ ] F05: 商品、價格版本、稀有度、期間、上架、素材、preview、store SKU、正式商店價格權威；保留歷史購買；成就里程碑同樣具管理表單與審核。
- [ ] F06: Player search、history、stats、wallet ledger、inventory、rank、ban/unban、補償、退款／交易異常；敏感操作 request→approve→execute→audit，不直接改餘額。
- [ ] F07: 公告、FAQ、maintenance、feature flags、開關、最低 app version、活動日曆、發布排程、kill switches；只允許 safe content／URL allowlist，不下發任意 JS/HTML／執行碼。
- [ ] F08: 玩家／問題回報、客服票單、狀態、原因、指派、處理記錄、回覆與 SLA；防濫用、隱私保護、後台權限。
- [ ] F09: 實際建立 editor/reviewer/publisher/operator 等現有 role matrix、最小權限、正反測試、雙人審核、MFA、Access/Tunnel、獨立 DB、backup/restore；CMS 不持 game DB 高權限憑證；Directus licence 待 Owner 確認。
- [ ] F10: 建 ADMIN_GUIDE/CONTENT_OPERATIONS，實際演示非工程師從編題、審核、修改設定、發布、回滾、補償、處理客服到看數據的流程。

## 8. 工作包 G — 正式題庫與內容生產

- [ ] G01: 既有 CSV/JSON 工具完整化，AI 草稿 schema、來源、答案、別名、fact family、語言、難度、權利、圖片、reviewer、日期；CSV 支援中文、引號、換行、安全 export；import transactional／dry-run／row errors。
- [ ] G02: 自動驗證重複／近重複、選項答案洩漏、alias collision、難度／媒體／類別分布、題目時效、權利；人工審核不可被跳過，AI 草稿未核准不可發布。
- [ ] G03: 第一個 milestone：100 人工查證題、5 主題；再擴至 3,000–5,000 reviewed unique questions。當前證據只有 10 未審樣本與 synthetic fixtures，不可充數；需要實際編輯與審核人力。
- [ ] G04: v1.5 候選首發 MC 12–15 主題、TEXT 3–5 主題，每啟用玩法各三階 `max(60,3N)` distinct fact families，約 2,700–3,600 reviewed 題目關聯（不是唯一題數）；排位每模式 600 合格獨立題及可行 quotas；長局另測容量。未達標縮範圍／延後該玩法，不能放寬品質。
- [ ] G05: 題庫編輯流程與查證工時小批實測；圖片自製或合法商用／公有領域、來源權利逐件確認；不要抄題庫、不要假造引用。
- [ ] G06: 題目 exposure、重複率、correct-rate 樣本門檻、難度校準、過期提醒、回報、退役、復審與保留歷史；制定每週更新流程。

## 9. 工作包 H — 營利、付款、廣告與合規

- [ ] H01: RevenueCat Apple/Google 官方產品映射、sandbox、webhook 驗證、pending/deferred/cancel/retry、交易狀態、退款先到、reconciliation、debt；只從伺服器核發滿分考卷。store price 權威，無硬編價格誤導。
- [ ] H02: 官方 offer codes 依平台實際能力提供入口、sandbox 測試；自建碼獨立 policy gate，不和官方碼混淆。
- [ ] H03 NEW-ADS: 僅 rewarded ads（例如自願補充愛的小手，候選用途待核准）；先做 disabled integration、測試 ad unit、SSV/簽章驗證、unique reward transaction、限額、consent、age/region、no-fill、cancel、kill switch。不上 live ads，不影響排位、不強迫消費或觀看。
- [ ] H04: 商城商品／幣值／定價及收入／成本情境，不是假定獲利；台幣顯示、平台費用／稅／退款、使用者公平性；Owner 審批。
- [ ] H05: in-app delete、公開 web deletion page、Supabase session revoke、私密回答清理、必要帳本／法律留存、隱私政策、條款、客服、退款政策、兒少／年齡／地區、資料安全與 SDK disclosures，商業及稅務／營運資格由 Owner 尋求專業確認。

## 10. 工作包 I — 雲端、費用、安全、QA 與上架

- [ ] I01: 本機與 staging/production 完全隔離，Cloudflare Workers/DO/Hyperdrive、Supabase/Auth、R2、Directus、RevenueCat 的 config、env validation、secrets、DNS、domain association；未授權不得建付費資源或部署正式站。
- [ ] I02: R2 private drafts/public assets、signed uploads/downloads、MIME/size、image preload、cache、signed URL、刪除及授權；Hyperdrive transaction POC 與台灣實際 latency。
- [ ] I03: Rate limits、WAF/abuse、DO hibernation 與 duration、WebSocket 頻率、DB indices/EXPLAIN、連線、快取、聚合、egress、CPU/request budget、cost alert、kill switch；budget alert 不是硬上限；測單場、每千場、100/1000/5000 CCU 成本與 p95。
- [ ] I04: CI/CD、pinned deps/actions、掃描、migration forward-only、API/DO protocol 相容、staging smoke、rollback/restore、舊客戶端與 active match 安全升級。
- [ ] I05: Unit/DB/API/WS/integration/property/e2e/Maestro 或等效、故障注入（restart/evict/drop/reorder）、真實多房 2/6/12、兩種排位、100 concurrent purchases；全部記錄 seed 與 logs。使用隔離授權環境。
- [ ] I06: 完整 DEVICE_TEST_PLAN：fresh install、OAuth、guest/tutorial/link/delete、solo 四組、background/restart、network retry、0 credit、注音拼音手寫、deep link/fallback、12 player、雙排位、shop/refund、a11y、cold start、圖慢載、30 分鐘 memory；補新功能截圖及端到端流程。已知裝置驗收大多未做，不以 socket smoke 代替實機。
- [ ] I07: 負載測試 100 → 1,000 → 5,000 CCU 分階段，設定預算／停止條件，真實雲端經 Owner 核准；負面安全測試與獨立滲透測試；容器升級、SBOM、backup restore、RPO/RTO。
- [ ] I08: Monitoring & alerts：errors、latency、DB connections、outbox、settlement、refund discrepancies、ranked wait、abuse、Cloudflare fees；測告警、值班、incident/runbook、降級。
- [ ] I09: TestFlight、Play internal/closed beta，真實玩家測首局完成率、D1/D7、場次、延遲、公平性、錯題、付款、每千場成本；修 P0、Owner go/no-go。
- [ ] I10: iOS/Android bundle/application ID、signing、app icon/splash、metadata、截圖、review demo、privacy labels/data safety、age rating、support/deletion URLs、IAP/ads metadata；核對平台當前規定；Owner 才能提交及正式上架。
- [ ] I11: 分批 rollout（平台可用時小量→25%→100%，否則 flags）、kill switches、補償／公告、回退、日對帳、週內容與成本、月 restore、漏洞修補、客服 SLA。

## 11. 外部服務與 Owner 決策（不可假定已註冊）

接手 AI 建 `docs/OWNER_SETUP_REQUIRED.md`，每項填：必要性、是否已有帳號/資源（只能以證據確認）、官方網址、目前價格／免費限額（查官方）、精確註冊步驟、project/app IDs、env variable names、權限與 secret 儲存、阻擋任務、可否本機先做、是否收費、Owner action。不要索取私密 secret 於聊天或提交 repo，不用個人帳號試正式付款。

| 服務 | 用途／Owner 必做 | 時機 |
|---|---|---|
| GitHub | 核准 PR、branch protection、CI 權限；已有 private repo | 現在 |
| Cloudflare https://dash.cloudflare.com/ | 現有帳號下獨立 QuizMan staging/prod Workers、DO、R2、Hyperdrive、DNS、least privilege token；不共用猜歌 secrets | staging 前 |
| Supabase https://supabase.com/dashboard | 建隔離 projects、region/DB、Auth redirects、providers、備份與連線設定 | staging 前 |
| Directus https://directus.com/ | 確認授權資格、patched hosting、獨立 DB、staff MFA、Access/Tunnel | staging 前 |
| Expo/EAS https://expo.dev/ | project association、development builds、iOS/Android signing，是否需付費由實際需求決定 | 裝置／發行前 |
| Apple Developer https://developer.apple.com/programs/ | developer enrollment、App Store Connect、bundle ID、Apple sign-in、IAP、sandbox、TestFlight | iOS/付款驗收前 |
| Google Play Console https://play.google.com/console/ | developer account、app ID、signing、Billing、測試軌、商店要求 | Android/付款驗收前 |
| RevenueCat https://app.revenuecat.com/ | Apple/Google products、webhook、sandbox/prod 分離 | IAP 驗收前 |
| Google Cloud / Meta Developers | Google、Facebook OAuth（依核准範圍），redirects、驗證與 consent | 真實登入前 |
| AdMob https://admob.google.com/ | rewarded only，test ad units、SSV、age/consent；開關關閉 | 廣告核准後 |
| 監控／客服信箱／網站 | 選 Sentry 或現有方案、support email/URL、deletion/terms/privacy pages，推播及 transactional email 依需求 | Beta 前 |
| 人力及素材 | 實體 iPhone、Android、測試者、題庫 reviewer、合法美術與音效、法律及商業營運資格 | 盡早並行 |

核准清單：產品候選規則與 ADR（0009、0011–0015 優先）；訪客／榜單資格；活動鎖解除和票券授權；公平性方案；資源與商品價格、廣告獎勵、成就獎勵；Directus licence、hosting／預算、題庫首發縮放；品牌／年齡／隱私／資料保留／商店合規；所有 paid service 與 production deploy／merge／store submit。

## 12. 未來擘畫（不取代首發，功能需實測與核准）

### V1.0 首發：公平知識競技與基本長期成長

完成 A–I，P0 與新個人主頁／成就／里程碑、收藏優先。iOS/Android，核心四模式雙玩法、獨立排位、好友房、正式題庫、可營運 CMS、非 pay-to-win 商城、核准後 voluntary rewarded ads。所有首發 gate 有證據，內容不足則延後對應模式，不推出假完整版本。

### V1.1：每日回流與學習（原始 P1）

- [ ] FUT-01: 每日挑戰（原候選先 MC、固定版本 10 題、15s/題、台北日界、一日一次正式記錄、不復活、不重領；練習與榜分離，撤題需作廢／補償政策；獎勵 50 貼紙 + 答對≥8另 50 為候選值）。TEXT 擴充另行規格。
- [ ] FUT-02: 每日／每週任務（server event、去重、到期與領取、typed definitions、可配置預算；原候選每日 3×30、每週 3×100 貼紙，待核准）；不強迫消費、看廣告或拉人。
- [ ] FUT-03: 成就及里程碑擴充、賽季紀念稱號、收藏套組，首發基礎已前移；獎勵不得重複發放。
- [ ] FUT-04: 錯題本：本人已揭曉題目版本、解析、收藏／篩選、退役標記；不得下載正式題庫、競技中不提供答案查詢。
- [ ] FUT-05: 好友系統：非順序好友碼、邀請/接受/拒絕/移除/封鎖、隱私、限流；候選好友 100、邀請 20/day 待核准；不加自由聊天、無邀請直接獎勵。
- [ ] FUT-06: 公告／活動／推播（opt-in、安靜時段、退訂、分地區／版本／語言、allowlist URLs；禁任意 executable code）。
- [ ] FUT-07: Custom redemption codes 只有平台政策、Owner 與安全 gate 全過才設計後台批次生成、限期、用量、權限、單次原子兌換、猜碼防護、稽核；未核准維持無 route。

### V1.2–1.x：長期營運與內容擴張（建議）

- [ ] FUT-08: 題庫擴張至 10,000+ 人工審核題、50+ 主題；台灣文化、歷史、地理、生活、科學等內容，依真實數據分配；多媒體權利與品質管線。
- [ ] FUT-09: 主題週、季節活動、校園考試季、紀念外觀、主題精通與個人挑戰；非隨機付費，不假稀缺，規則與預算審核。
- [ ] FUT-10: 依真實 beta/營運資料改善推薦、排名體驗、難度、無障礙、低端手機、載入與成本；KPI: 首局完成、D1/D7、每日場次、ranked wait P95、disconnect、question report、付費轉換、每千場成本；先量基準，不造 KPI。
- [ ] FUT-11: 更完整的客服、異常偵測、營運 cohort 分析、內容校準、反作弊、審核流程、負載與成本預算；保留私隱與資料最小化。

### V2.0+（原始 P2／候選，不自動排進首發）

- [ ] FUT-12: 離線練習，僅獨立授權練習題，無正式排位／可交易貨幣、不得暴露正式答案庫。
- [ ] FUT-13: 組隊競技、2v2 等模式，先定 matchmaking、隊伍公平性、反 collusion、成本及玩家需求，獨立規則／榜。
- [ ] FUT-14: 公會／校園社團，先定 moderation、隱私、加入與離開、權限、管理負擔；不預設開自由聊天。
- [ ] FUT-15: 通行證、賽季任務／固定透明 cosmetic rewards，先審查經濟／商店及用戶價值；無競技付費優勢、無強迫廣告。
- [ ] FUT-16: 玩家投稿題目（draft only）、來源與授權、人工審核、反垃圾、撤回與爭議；不得直接發布 AI 或玩家未審題。
- [ ] FUT-17: 如真實需求及預算支持，活動專用房／賽事、更多語言／市場、跨區伺服器、完整 Web 版；均是新提案，不是既定目標。避免增加首發負擔。

## 13. 執行順序與交付驗收

1. A/B 先處理高優先缺陷、權限及文件；C/D、F/G 可在隔離 branch 按依賴並行；避免兩個 AI 同時改同一檔案。
2. B 的核心安全與發布 gate、E 的端到端回歸、F/G 題庫與後台同步；H 的本機／測試整合可先完成，正式資源等待 Owner。
3. I 的 staging/真實裝置/壓測/商店門檻，使用批准的預算及帳號；未通過不正式上線。Future V1.1+ 可先規格、schema/feature flags 或隔離 branch，不阻礙首發，不自行啟用。
4. 每個工作包提交：ID、commit、diff、實作檔案、測試命令/結果/日期、screenshots（若 UI）、風險、尚待 Owner 決策、下一任務；任何 blocker 都以 OWNER ACTION REQUIRED 明確描述並繼續未阻擋工作。
5. `PASS` = 實作及該條需求實際驗收完成；`PARTIAL` = 有程式但缺證據／缺功能；`FAIL` = 驗收失敗；`NOT IMPLEMENTED` = 未做；`NOT VERIFIED` = 尚未測；`OWNER ACTION REQUIRED` 作為 blocker 欄位，不取代技術狀態。記錄 Owner 最終核准另欄，不偽造。
6. 最終 deliverables：程式碼、forward migrations、完整 mobile/後台、正式內容審核報告、Owner setup、測試與安全報告、截圖、release checklist、ADMIN_GUIDE、CONTENT_OPERATIONS、DESIGN_SYSTEM、ACHIEVEMENTS、PLAYER_STATISTICS、MILESTONES、MONETIZATION、DEPLOYMENT_GUIDE、OPERATIONS_RUNBOOK、決策表、原始+新增需求矩陣。
7. 建議未完成 gate 儀表：總需求及各狀態、P0 尚未通過、Owner blocker、已核准／未核准、234 鍵有效行為覆蓋、真實題數與每池 readiness、實機測試與雲端測試、成本估算與測得數字。不可用主觀百分比替代驗收。

## 附錄 A：原 157 項矩陣所有 132 項尚未 PASS 的逐項清單

以下按 GitHub `72f8947` 矩陣原始狀態列出（P0/P1 為原優先級）。`PARTIAL`／`FAIL` 不一定代表程式仍有該缺陷；需結合工作包 A 校正。原矩陣 PASS 的 25 項仍保留在 repo 並需回歸。NEW/FUT 需求額外追蹤。

| ID | 優先 | 原狀態 | 尚需核對或完成的需求 |
|---|---|---|---|
| T00-01 | P0 | PARTIAL | 單一正式規格、change log、ADR 狀態 |
| T00-02 | P0 | NOT IMPLEMENTED | 地區、語言、年齡、玩法與訪客資格核准 |
| T00-04 | P0 | PARTIAL | 計分模擬、RTT、late arrival |
| T00-05 | P0 | PARTIAL | 經濟、上限、預算、通膨 |
| T00-06 | P0 | PARTIAL | Wireframe／可點擊原型與設計驗收 |
| T00-08 | P0 | NOT IMPLEMENTED | 預算、內容計畫、帳號、Directus 授權 |
| T00-09 | P0 | NOT IMPLEMENTED | 市場研究、競品實測、訪談 |
| T00-10 | P0 | PARTIAL | 新增規則與 golden fixtures 審核 |
| T00-11 | P0 | NOT IMPLEMENTED | 兌換碼平台政策矩陣 |
| T00-V13-01 | P0 | PARTIAL | 資源命名、入場政策、主題階層核准 |
| T00-V13-02 | P0 | PARTIAL | 30/90 日三資源模擬 |
| T00-V13-03 | P0 | PARTIAL | 題庫容量計畫與可行性演算法 |
| T00-V14-01 | P0 | PARTIAL | 命名、六種題目／答題組合、計分核准 |
| T00-V14-02 | P0 | PARTIAL | 分模式計分模擬含 IME／延遲 |
| T00-V15-01 | P0 | PARTIAL | v1.5 規則核准及可復現平衡模擬 |
| T00-V15-02 | P0 | NOT IMPLEMENTED | 內容工時、權利帳本、原型、玩家實測 |
| T01-01 | P0 | PARTIAL | 私人 repo、workspace、strict TS、lint、lockfiles（repo 已 private） |
| T01-02 | P0 | PARTIAL | Expo dev build 實體裝置 |
| T01-03 | P0 | PARTIAL | Hono/Zod、requestId、錯誤、health、4xx |
| T01-04 | P0 | PARTIAL | Supabase local/staging、migration、RLS、roles |
| T01-05 | P0 | NOT IMPLEMENTED | Hyperdrive transaction POC、台灣 latency |
| T01-06 | P0 | PARTIAL | Directus compose、獨立 DB、Access/MFA、備份 |
| T01-07 | P0 | PARTIAL | 單題發布 POC、重播／rollback（staging） |
| T01-08 | P0 | PARTIAL | CI、掃描、staging/prod approval |
| T01-09 | P0 | PARTIAL | R2 草稿／公開素材、signed upload、MIME/size |
| T01-10 | P0 | NOT IMPLEMENTED | Native OAuth/IAP SDK POC、domains、sandbox |
| T01-11 | P0 | PARTIAL | Directus 表單的受限管理操作 |
| T01-12 | P0 | PARTIAL | config schema、public DTO、dry-run、版本相容 |
| T01-V13-01 | P0 | PARTIAL | 上游／授權、SBOM、依賴掃描 |
| T01-V13-02 | P0 | PARTIAL | CI dependency/secret/image 掃描 |
| T01-V14-01 | P0 | NOT VERIFIED | 中文 IME、鍵盤遮擋、圖片 POC |
| T01-V15-01 | P0 | PARTIAL | Directus/Workers/supply chain POC、媒體、鍵盤 |
| T02A-02 | P0 | NOT IMPLEMENTED | 員工角色、MFA、負面權限測試 |
| T02A-03 | P0 | PARTIAL | CSV/JSON 匯入、AI draft schema、去重、來源 |
| T02A-04 | P0 | FAIL | 審核、批次發布、immutable manifest、rollback |
| T02A-05 | P0 | PARTIAL | 發布查詢、選題、曝光、退役 |
| T02A-06 | P0 | NOT IMPLEMENTED | 100 人工查證題、5 主題 |
| T02A-07 | P1 | NOT IMPLEMENTED | 內容統計、檢舉佇列 |
| T02A-08 | P0 | PARTIAL | config collections、typed forms、鍵對應 |
| T02A-09 | P0 | PARTIAL | 審核有效期、容量驗證、denylist |
| T02A-V13-01 | P0 | PARTIAL | 三階題庫、難度、fact family、dashboard |
| T02A-V14-01 | P0 | PARTIAL | Directus prompt types、variants、alias、media |
| T02A-V14-03 | P0 | PARTIAL | 分模式題池、跨模式去重、媒體配額 |
| T02A-V15-01 | P0 | PARTIAL | 分模式題池、提示／別名 collision、授權 |
| T02B-01 | P0 | PARTIAL | Google/Facebook/Apple、JWT、PKCE |
| T02B-02 | P0 | PARTIAL | profile、暱稱、guest、帳號綁定 |
| T02B-04 | P0 | PARTIAL | idempotency store、同 key 不同 payload |
| T02B-05 | P0 | PARTIAL | 結算契約、台北跨日計數 |
| T02B-06 | P0 | PARTIAL | ops projections、受限 admin action |
| T02B-07 | P1 | NOT IMPLEMENTED | 自建兌換碼（政策 gate） |
| T02B-08 | P0 | PARTIAL | source lots、免費／付費、refund debt、reservations |
| T02B-V13-01 | P0 | PARTIAL | 愛的小手、lazy regen、free-first、migration |
| T02B-V13-03 | P0 | PARTIAL | 資源／價格設定、compensation API |
| T02B-V14-01 | P0 | PARTIAL | 顯示映射、退款 lots、文案 |
| T02B-V15-01 | P0 | PARTIAL | 確定性獎勵、refill、pending entitlement |
| T03-02 | P0 | PARTIAL | REST run lifecycle、revision、deadline、locks |
| T03-03 | P0 | PARTIAL | iOS/Android 單人 UI |
| T03-04 | P0 | PARTIAL | 結果、首次通關／三星、XP、PB、一次性獎勵 |
| T03-06 | P0 | PARTIAL | 每三關 checkpoint、上限、跨日、replay |
| T03-08 | P0 | PARTIAL | Fever、音效、震動、loading/error/offline |
| T03-10 | P0 | PARTIAL | 教程、音效／震動／動態／字體／隱私設定 |
| T03-V13-01 | P0 | PARTIAL | 原子入場扣費及計畫、無重扣、退款 |
| T03-V141-01 | P0 | PARTIAL | 入場單位簡化回歸（5/3600 s/20） |
| T03-V13-02 | P0 | PARTIAL | 分模式主題星級、首次獎勵、9-star badge |
| T03-V13-03 | P0 | PARTIAL | 開考章、餘額／恢復、補充 UI |
| T03-V14-01 | P0 | PARTIAL | 雙單人模式、PASS/timeout、獨立 PB |
| T03-V15-01 | P0 | PARTIAL | 雙單人模式、紅筆成績單、分開進度 |
| T04-03 | P0 | FAIL | durable checkpoints、hibernation、alarms（已修部分，待核准及實測） |
| T04-05 | P0 | PARTIAL | settlement inbox、unique match、retry、dead letter |
| T04-06 | P0 | PARTIAL | 房間 UI、share link、Universal/App Links、fallback |
| T04-07 | P0 | PARTIAL | 30s reconnect、seq、host offline |
| T04-10 | P0 | PARTIAL | invite token、TTL、socket replace、payload limits |
| T04-V13-01 | P0 | PARTIAL | 2–12 人 shared selection、exposure union、免費入場 |
| T04-V14-01 | P0 | PARTIAL | 固定 answer mode、ACK privacy、image/reconnect |
| T04-V15-01 | P0 | PARTIAL | 雙人鎖答揭曉、raw answer 隱私、20s、reconnect |
| T05-01 | P0 | FAIL | 排位 queue、widening、cancel race、無 bots（已修部分） |
| T05-05 | P0 | PARTIAL | ranked UI、結果明細 |
| T05-06 | P0 | PARTIAL | leaderboards、ties、cache、EXPLAIN |
| T05-07 | P0 | FAIL | 公平性門檻驗收 |
| T05-V13-01 | P0 | PARTIAL | ranked quotas、速度公平性、pool no-contest |
| T05-V14-01 | P0 | PARTIAL | 雙 queue、分離 Elo/boards/seasons |
| T05-V14-02 | P0 | PARTIAL | MC 回歸、TEXT 8/16s、×1.5、PASS、schedule |
| T05-V15-01 | P0 | FAIL | 雙 queue、台北開放時間、closing race、TEXT ×1.5（已修部分） |
| T06-02 | P0 | PARTIAL | 原子購買、100 concurrent 僅一次扣款 |
| T06-03 | P0 | PARTIAL | 商城／復活 UX、餘額與價格、replay |
| T06-04 | P0 | PARTIAL | cosmetics/effects、server asset IDs |
| T06-05 | P0 | PARTIAL | 商城／config publish、projections |
| T06-08 | P1 | NOT IMPLEMENTED | Directus 兌換碼選單（政策 gate） |
| T06-09 | P1 | NOT IMPLEMENTED | 批次產碼（政策 gate） |
| T06-10 | P1 | NOT IMPLEMENTED | App 兌換碼入口（政策 gate） |
| T06-11 | P0 | PARTIAL | 所有首發設定可管理、逐鍵覆蓋 |
| T06-12 | P0 | PARTIAL | ops projection、metrics、alerts |
| T06-V13-01 | P0 | PARTIAL | Directus credits/pool/display、emergency stop |
| T06-V14-01 | P0 | PARTIAL | Directus config、dashboard、alias reports |
| T06-V15-01 | P0 | PARTIAL | 逐鍵 form→publish→consumer→test |
| T07-01 | P0 | NOT IMPLEMENTED | store SKU、RevenueCat mapping |
| T07-03 | P0 | PARTIAL | pending/deferred/cancel、purchase status query |
| T07-04 | P0 | FAIL | refund-before-purchase、debt |
| T07-05 | P0 | PARTIAL | delete account、external page、session revoke |
| T07-06 | P0 | NOT IMPLEMENTED | privacy、terms、ratings、data safety |
| T07-07 | P0 | PARTIAL | Apple/Google 官方優惠碼 sandbox |
| T07-08 | P1 | NOT IMPLEMENTED | 自建碼合規 gate |
| T07-V13-01 | P0 | NOT IMPLEMENTED | 虛擬入場資源與退款的商店審查 |
| T07-V15-01 | P0 | PARTIAL | official codes、IAP、退款、無自建碼路由 |
| T08-01 | P0 | PARTIAL | 全 suites、Maestro device flows |
| T08-02 | P0 | PARTIAL | 安全測試、critical/high release gate |
| T08-03 | P0 | NOT IMPLEMENTED | realtime fault injection |
| T08-04 | P0 | NOT IMPLEMENTED | 100→1000→5000 CCU 負載 |
| T08-05 | P0 | NOT IMPLEMENTED | RTT、弱網、裝置、無障礙 |
| T08-06 | P0 | NOT IMPLEMENTED | backup/restore、RPO/RTO |
| T08-07 | P0 | NOT IMPLEMENTED | 3000–5000 reviewed 題、12–15 主題 |
| T08-08 | P0 | NOT IMPLEMENTED | TestFlight／Play 封測 |
| T08-09 | P0 | NOT IMPLEMENTED | Dashboard／告警 |
| T08-10 | P1 | NOT IMPLEMENTED | 兌換碼猜測防禦與 race tests（政策 gate） |
| T08-11 | P0 | NOT IMPLEMENTED | 市場 beta 與 usability |
| T08-12 | P0 | PARTIAL | config per-key E2E acceptance |
| T08-V13-01 | P0 | PARTIAL | network/drift/concurrency/跨日/舊 client |
| T08-V13-02 | P0 | NOT IMPLEMENTED | 題庫容量與難度校準壓測 |
| T08-V14-01 | P0 | NOT IMPLEMENTED | 分模式題池數量、權利、IME、低端機 |
| T08-V15-01 | P0 | NOT IMPLEMENTED | 內容、等待、IME、公平性、load |
| T09-01 | P0 | NOT IMPLEMENTED | production env、secret、smoke |
| T09-02 | P0 | NOT IMPLEMENTED | store metadata、screenshots、review 帳號 |
| T09-03 | P0 | NOT IMPLEMENTED | store submission、相容 migrations |
| T09-04 | P0 | PARTIAL | staged rollout、kill switches |
| T09-05 | P0 | NOT IMPLEMENTED | 營運 runbooks |
| T09-06 | P1 | NOT IMPLEMENTED | P1 roadmap |
| T09-07 | P0 | NOT IMPLEMENTED | 上架公告、campaign runbooks |
| T09-V13-01 | P0 | NOT IMPLEMENTED | 上架前重掃、rollback、告警 |
| T09-V14-01 | P0 | NOT IMPLEMENTED | 公開規則、截圖、獨立 mode switch |
| T09-V15-01 | P0 | NOT IMPLEMENTED | 上架公告、per-mode switches、monitoring |
| T10-01 | P1 | NOT IMPLEMENTED | 每日挑戰、任務、成就、好友（成就已明示前移） |
| T10-V15-01 | P1 | NOT IMPLEMENTED | 核准後自建碼、更多內容 |

## 附錄 B：矩陣實際標記 NOT READ 的 24 個設定

矩陣摘要 212/22 與逐列 210/24 不符；兩個 hints 列同時有 runtime 引用和 NOT READ。從同一 commit clean checkout 重跑生成器，檢查分類優先順序、nested keys、known-gaps 及間接讀取，追蹤數字一致性。禁止手改 generated matrix。逐鍵建立 form→permission→validation→publish→runtime→behavior test，記錄固定規則／gated 例外。所有已 READ 的 210 項也需要行為驗收；不能只測 lexical read。

| Key | 處理方向 |
|---|---|
| `topic.enabledAnswerModesDefault.MULTIPLE_CHOICE` | 確認新 topic defaults 與個別設定優先級 |
| `topic.enabledAnswerModesDefault.TEXT_ENTRY` | 同上 |
| `pvp.tiePolicy` | 固定 draw 為核准候選；若固定則標明不可編輯，而非假設支援任意 tie policy |
| `room.textSpeedReferenceMs` | 與本機 proposal 規則一起核准驗收 |
| `room.visibilityDefault` | 現有 private room；公開房若未批准保留固定／gated |
| `room.inviteTtlMs` | 與 lobby TTL 分離並驗過期、撤銷、重連 |
| `pool.familyDedup` | 不降低必要去重；固定或受控設定，核准後實測 |
| `pool.selectionAlgorithm` | 目前僅一演算法；標明固定或候選，禁止假功能 |
| `pool.verificationDays.volatile` | 審核時效進 readiness、selection |
| `pool.verificationDays.stable` | 同上 |
| `pool.minStatsN` | 題目正確率統計最小樣本、避免不可靠展示 |
| `pool.mediaWeights.MULTIPLE_CHOICE.TEXT` | 配額、權重與 pool feasibility |
| `pool.mediaWeights.MULTIPLE_CHOICE.IMAGE` | 同上 |
| `pool.mediaWeights.MULTIPLE_CHOICE.IMAGE_TEXT` | 同上 |
| `pool.mediaWeights.TEXT_ENTRY.TEXT` | 同上 |
| `pool.mediaWeights.TEXT_ENTRY.IMAGE` | 同上 |
| `pool.mediaWeights.TEXT_ENTRY.IMAGE_TEXT` | 同上 |
| `text.defaultProfile` | matcher fallback、驗證及版本 |
| `text.hints.categoryLabel` | 已列 runtime 引用但 NOT READ；查 coverage 分類與行為 |
| `text.hints.lengthHint` | 同上 |
| `text.hints.firstCharInPractice` | 依核准提示規則實作及隱私測試 |
| `text.hints.firstCharInRanked` | 預設 false；競技公平性政策，不可任意啟用 |
| `flags.customRedeem` | 故意保持未讀、無路由，直到平台及 Owner 核准；記錄 gated 例外 |
| `presentation.soundAssetIds` | 合法音效、preload、映射、開關與裝置測試 |

## 附錄 C：交接驗證與現有測試指令

依 README、`docs/LOCAL_SETUP_WINDOWS.md` 和 `package.json` 的實際指令為準。基礎命令：`pnpm install --frozen-lockfile`、`pnpm format:check`、`pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm test:db`（使用隔離 DB）、`pnpm config:coverage`、`pnpm simulate`、mobile 目錄 `npm ci` / `npm run typecheck` / `npm test`、Directus manifest tests、local smoke `node scripts/smoke-game.mjs`。先設定隔離本機環境；不在真實玩家 DB 跑 seed 或破壞性測試。根據 repo 版本確認指令，不得假造未執行的輸出。

下一個 AI 第一次回報必須列：目前 SHA / 工作分支、完整規格是否取得、Claude exports 是否取得、核准狀態、優先缺陷、實際完成的變更與已執行測試、剩餘 blocker。持續依本文件實作直到所有可完成工作有證據；不因外部帳號尚未開通而停止其他開發。
