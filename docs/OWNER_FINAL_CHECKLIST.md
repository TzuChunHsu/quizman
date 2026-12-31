# QuizMan 整合驗收清單

> 最新的待做清單在 [OWNER_ACTION_REQUIRED.md](OWNER_ACTION_REQUIRED.md)。這份是 2026-12-12 的逐項步驟，留作細節參考；第 5、7、10、14 項已完成。

2026-12-12 · 已合併 [PR #13](https://github.com/TzuChunHsu/quizman/pull/13)（到 `a151a97`）· 草稿 [PR #14](https://github.com/TzuChunHsu/quizman/pull/14) · [本機測試與證據](https://github.com/TzuChunHsu/quizman/blob/8bbf48bab6aec2c45471ec06aa3a68f943f75103/docs/INTEGRATION_PROGRESS.md)

**PR #13 已在 2026-12-12 18:17 UTC 由 Owner 合併到 main（內容到 `a151a97`）。** 之後的工作在草稿 PR #14，合併 main 會觸發正式部署。請勿分別合併 #10、#11、#12。以下每一項都要有實際結果才能勾選。尚未連線到正式環境，也未變更方案或進行付款。

## 只需要你本人做的事（逐項步驟）

下面每一項都需要你的帳號、私密金鑰、裝置、付款資料或決定，開發端無法代做。其他工程工作已在 PR #13（已合併）與 PR #14（草稿）完成並有測試，
證據見 [需求追溯表](REQUIREMENT_TRACEABILITY.md) 與 [最終稽核](https://github.com/TzuChunHsu/quizman/blob/8bbf48bab6aec2c45471ec06aa3a68f943f75103/docs/FINAL_PROJECT_AUDIT.md)。費用欄是依官方價格頁的估算，
以實際帳單為準。建議依編號順序做：1–3 先確認資料能復原，再做 4 之後。

| #   | 事項                                      | 什麼時候                 | 費用                            |
| --- | ----------------------------------------- | ------------------------ | ------------------------------- |
| 1   | 設定本機每日備份（方案 A）                | 任何遷移之前             | R2 儲存，免費額度內             |
| 2   | 試一次完整還原                            | 1 完成後                 | 免費                            |
| 3   | 確認 hello@codegi.org 能收信              | 任何時候                 | 免費                            |
| 4   | 確認 CMS 授權與啟動報告                   | CMS 啟動後               | 免費（Open Innovation Grant）   |
| 5   | 在測試庫試跑遷移 0027–0035                | 1、2 之後                | 免費（Supabase Free）           |
| 6   | Cloudflare 流量保護（與 Songla 共用額度） | 開放測試之前             | 免費方案內的規則與通知          |
| 7   | 決定 Bundle ID、邀請網域、隱私與條款網址  | 建置正式版之前           | 網域費用依你的註冊商            |
| 8   | AdMob、兩家商店的帳號與商品               | 封閉測試之前             | Apple 年費、Google 一次性註冊費 |
| 9   | Google、Facebook、Apple 登入憑證          | 封閉測試之前             | 免費                            |
| 10  | 核准 `frame-geo-neon-corgi` 素材與權利    | 開賣首儲包之前           | 免費                            |
| 11  | 兩部實機測試                              | 8、9 完成後              | 免費（沙盒，不實際扣款）        |
| 12  | 決定排位網路品質限制（ADR 0025）          | 新版成為最低版本後       | 免費                            |
| 13  | 0036 刪除舊表                             | 正式 0031 比對完成後     | 免費                            |
| 14  | 授權合併與部署                            | 以上都通過後             | 依當時方案                      |
| 15  | 商店送審                                  | 合併部署並通過實機測試後 | 免費（帳號年費見 8）            |
| 16  | （可選）備份頻率與免費流量的取捨          | DAU 接近 30–80 時        | 見說明                          |

### 1. 設定本機每日備份（方案 A）

- **步驟**：照 [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)「本機每日備份 → 一次性設定」：
  1. 安裝 Node 22 與 PostgreSQL 17。
  2. 在 repo 資料夾執行 `node services\backup\local\local-backup.mjs keygen E:\quizman-backup-private-key.pem`（把路徑換成加密隨身碟等不在備份資料夾裡的位置）。公開金鑰會存到 `%USERPROFILE%\.quizman-backup\backup-public-key.pem`，把這個路徑填進 `BACKUP_PUBLIC_KEY_FILE`。私密金鑰離線保存。
  3. 在 `%USERPROFILE%\.quizman-backup\backup.env` 填 `GAME_DB_URL`、`CMS_DB_URL`、`BACKUP_PUBLIC_KEY_FILE`、`PG_BIN`、`CLOUDFLARE_API_TOKEN`（只給 `quizman-backups` 讀寫）。
  4. 在 repo 資料夾執行 `powershell -ExecutionPolicy Bypass -File services\backup\local\register-windows-task.ps1`。
  5. 立即跑一次 `powershell -ExecutionPolicy Bypass -File services\backup\local\run-backup.ps1 run`。
- **預期結果**：`backup.log` 最後一行成功；R2 的 `status/latest.json` 有 `"runner": "local"` 與這次的時間、大小與 SHA-256。
- **驗證**：工作排程器裡看得到這個工作；隔天再看 `status/latest.json` 的時間有更新。
- **風險**：私密金鑰遺失就無法解密任何備份；電腦整天沒開機那天就沒有備份。沒有時間點還原（PITR），最多可能遺失約一天的資料。
- **費用**：只有 R2 儲存，每天兩個加密檔，在免費額度內。

### 2. 試一次完整還原

- **步驟**：每次備份已在本機自動做一次還原測試，這一步是確認你手上的私密金鑰真的解得開。從 R2 下載最新的 `game.qmbk` 與 `game.manifest.json`，在你電腦上的 PostgreSQL 17 建一個空白資料庫，把它的連線字串設成 `RESTORE_DATABASE_URL`，執行 `node tools/backup/restore.mjs --key <私密金鑰> --in game.qmbk --manifest game.manifest.json --mode full`。不要指向任何 Supabase 專案。
- **預期結果**：工具顯示 SHA-256 相符，最後逐表比對列數沒有不同。
- **驗證**：對 `cms.qmbk` 再做一次。真正災難時改還原到新的 Supabase 專案，步驟在 [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md)「還原遊戲資料庫」；Supabase Free 只能有兩個進行中的專案，你已經有兩個，所以平常的演練用本機資料庫就好。
- **風險**：連線字串指錯會把資料寫進別的資料庫，所以只用剛建的空白本機資料庫。
- **費用**：免費。

### 3. 確認 hello@codegi.org 能收信

- **步驟**：用另一個信箱寄一封信到 hello@codegi.org。
- **預期結果**：收件匣收到，沒有退信。
- **驗證**：回覆那封信，確認寄出也正常。
- **風險**：商店聯絡信箱與 App 內聯絡方式都用這個地址，收不到信會漏掉玩家與商店審核的來信。
- **費用**：免費。

### 4. 確認 CMS 授權與啟動報告

- **步驟**：CMS 啟動後，登入並在同一個瀏覽器開 `/license` 與 `/__cms/boot-report`（詳見 [OWNER_SETUP_REQUIRED.md](OWNER_SETUP_REQUIRED.md) C0 第 5 步與 C7）。若啟動失敗，把啟動頁第一個「失敗」那一行與「Directus bootstrap」那一行貼給我，不要貼任何密碼或金鑰。
- **預期結果**：`/license` 顯示 `"status":"active"`，名稱不是 `Core`，資料表沒有上限或大於 QuizMan 需要的數量；啟動報告每一行都是成功。
- **驗證**：CMS 裡看得到六個角色；GameOps 帳號打不開交易帳本與玩家錢包。
- **風險**：若授權沒生效，Directus 只允許 25 個資料表，QuizMan 需要 30 個，CMS 會停在建表。不要更換 `DIRECTUS_SECRET`，也不要重建 CMS 資料庫，否則授權要重新啟用。
- **費用**：免費。

### 5. 在測試庫試跑遷移 0027–0038

**已完成（2026-12-31 核對）**：正式資料庫已到 0073。

- **步驟**：做完 1、2 之後，在 SQL Editor 先查 `SELECT name, applied_at FROM public.schema_migrations ORDER BY name DESC LIMIT 6;`，再貼整份 `supabase/bundle/apply_migrations.sql`（只會套用還沒套用的），接著貼 `supabase/checks/security_validation.sql`。
- **預期結果**：最新一筆是 `0038_retention_v3_history_cleanup`；安全檢查每一列都是 `true`。0038 只新增兩個清理函式，套用時不刪任何資料；新的保存期限要等第 17 項打開旗標才生效。
- **驗證**：之後幾天查 `ops.job_runs`，各清理工作的 `consecutive_failures` 是 0。
- **風險**：0030–0032 會刪除超過保留期的作答明細與舊紀錄，刪了只能從備份還原，所以一定要先完成 1、2。目前 Worker 用的就是這個資料庫，建議離峰時做。
- **費用**：免費。

### 6. Cloudflare 流量保護（與 Songla 共用額度）

- **步驟**：在 Cloudflare 後台：
  1. Security → WAF → Rate limiting rules，對 QuizMan 的 API 網址加一條每個 IP 的速率限制（建議值與理由見 [SECURITY_AUDIT.md](SECURITY_AUDIT.md) §7）。
  2. Notifications 加 Workers 用量通知。
  3. Supabase 兩個專案確認 Spend cap 維持開啟。
- **預期結果**：規則與通知都顯示為啟用。
- **驗證**：用一般網路正常玩一局不受影響。不要對正式網址做壓力測試。
- **風險**：QuizMan 和 Songla 在同一個 Cloudflare 帳號。[OWNER_SETUP_REQUIRED.md](OWNER_SETUP_REQUIRED.md) 記錄帳號已開通 Workers Paid，這時有人灌流量不會讓兩個專案停擺，但每多 100 萬次請求多 0.30 美元，費用算在同一個帳號。若後台顯示仍是 Free 方案，每天 10 萬次請求共用，用完時兩個專案會一起停到 UTC 00:00。
- **費用**：免費方案內的規則與通知不收費；不要升級方案。

### 7. 決定 Bundle ID、邀請網域、隱私與條款網址

**已完成（2026-12-31 核對）**：`org.codegi.quizman` 與官網的隱私、條款網址；邀請網域還沒決定。

- **步驟**：決定正式 Bundle ID／Package 名稱（目前是佔位的 `com.example.knowledgearena`）、邀請網域（目前 `invite.example.com`），準備隱私權政策與服務條款並放到公開網址。把 Bundle ID 與網域告訴我，我會改進設定；隱私與條款網址填進 EAS 環境變數 `EXPO_PUBLIC_PRIVACY_URL`、`EXPO_PUBLIC_TERMS_URL`。
- **預期結果**：App 設定頁出現「條款與隱私」兩個連結並能打開。
- **驗證**：在測試版點兩個連結。
- **風險**：Bundle ID 上架後不能改。法律文件內容由你負責。
- **費用**：網域依你的註冊商；其他免費。

### 8. AdMob、兩家商店的帳號與商品

- **步驟**：照 [STORE_LAUNCH_PREP.md](STORE_LAUNCH_PREP.md) 第 2 節與 [ADS_AND_IAP_INTEGRATION_STATUS.md](ADS_AND_IAP_INTEGRATION_STATUS.md)：建立 AdMob App 與獎勵廣告單元並設定伺服器驗證回呼；照 [STORE_PURCHASE_SETUP.md](STORE_PURCHASE_SETUP.md) 設定兩家商店的金鑰與通知；在兩家商店建立 13 個商品（首儲包為消耗型，月卡在 Apple 是非續訂型訂閱），價格與 CMS 一致。密鑰放進 Cloudflare Secrets，不要貼到聊天。
- **預期結果**：CMS 的商品、商店商品 ID 與價格三方一致；App 顯示商品而不是「尚未開放」。
- **驗證**：用沙盒帳號在 11 驗證。
- **風險**：價格或商品 ID 不一致時，伺服器會拒絕發放（設計如此），玩家會看到購買失敗。
- **費用**：Apple Developer 年費、Google Play 一次性註冊費（以官方頁面為準）；AdMob 免費。

### 9. Google、Facebook、Apple 登入憑證

- **步驟**：在 Google Cloud Console 建立 OAuth 用戶端（iOS、Android、Web 各一），在 Meta for Developers 建立 App 並開 Facebook Login，在 Apple Developer 建立 Sign in with Apple 的 Services ID 與金鑰。把各家的 Client ID 與密鑰填進 Supabase 遊戲專案 → Authentication → Providers，回呼網址用 Supabase 該頁顯示的網址。密鑰不要貼到聊天。
- **預期結果**：三個 Provider 在 Supabase 顯示為啟用。
- **驗證**：在測試版用訪客身分進入，再分別用三種方式綁定，確認訪客的進度與錢包保留。
- **風險**：Apple 規定提供第三方登入時要同時提供 Sign in with Apple；回呼網址填錯會讓登入失敗。
- **費用**：免費（Apple 需已有 Developer 帳號）。

### 10. 核准 `frame-geo-neon-corgi` 素材與權利

**已完成（2026-12-31 核對）**：CMS 狀態是 approved。

- **步驟**：在 CMS 打開這個頭框草稿，確認圖片你有權使用，然後發佈。
- **預期結果**：首儲包出現在商店頁。發佈前首儲包會自動隱藏，這是刻意的保護。
- **驗證**：沙盒購買首儲包後頭框出現在造型館。
- **風險**：素材權利不清會造成下架風險。
- **費用**：免費。

### 11. 兩部實機測試

- **步驟**：iOS、Android 各一台，照 [DEVICE_TEST_PLAN.md](DEVICE_TEST_PLAN.md) 與上面「測試環境驗收」第 2–5 項，用沙盒與測試廣告。
- **預期結果**：D1–D5、廣告驗證、購買與退款、斷線重連、深淺色切換都符合描述。
- **驗證**：每一項記錄結果與截圖，不符的告訴我，我修。
- **風險**：用正式帳號購買會真的扣款，只用沙盒帳號。
- **費用**：免費。

### 12. 決定排位網路品質限制（ADR 0025）

- **背景**：模擬顯示 600 ms 延遲時答對率差距約 5.4 個百分點，超過 5 的門檻。我做了一個預設關閉的限制 `matchmaking.maxRttMs`。
- **步驟**：決定要不要開。若要開，等新版成為最低支援版本後，在 CMS 的設定版本把 `matchmaking.maxRttMs` 設成 400 並發佈。
- **預期結果**：網路延遲中位數超過 400 ms 的玩家在排位會看到「網路較慢」並建議好友房。
- **驗證**：用較慢的網路排位，確認出現提示。
- **風險**：開啟後舊版 App 無法配對排位；慢網路玩家等待變長。
- **費用**：免費。

### 13. 0036 刪除舊表

- **步驟**：正式環境套用 0031 並比對戰績、賽季、連勝與最高分一致，且 `support_requests_open_review.sql` 沒有未結案件後，貼 `supabase/checks/retire_tables_precheck.sql`；全部通過才執行 `supabase/prepared/0036_…`。
- **預期結果**：precheck 全部通過，0036 套用後 `rating_history` 與舊客服表不存在。
- **驗證**：再跑一次 `security_validation.sql`。
- **風險**：刪表不可逆，只能從備份還原。
- **費用**：免費。

### 14. 合併與部署（已改由整合任務處理）

**已完成（2026-12-31 核對）**：合併 main 後自動部署。

- **現況**：依你 2026-12-12 的指示，驗證通過的工作由整合任務直接合併 main，每次合併後確認 GitHub 檢查與四個 Workers Builds（api、cms、realtime、invite）都成功，並記在 [FINAL_COMPLETION_TRACKER.md](FINAL_COMPLETION_TRACKER.md) 的合併紀錄。你不需要再按合併。
- **你可以做的**：想確認時，到 Cloudflare → Workers & Pages → 各 Worker → Deployments 看目前上線的 commit 是否和合併紀錄一致。
- **風險**：合併 main 會自動部署到正式環境，所以需要遷移的新功能都留在關閉的旗標後面；正式資料庫仍在 0026，遷移要等你照第 5 項套用。
- **費用**：依當時方案。

### 15. 商店送審

- **步驟**：14 完成且實機測試通過後，在 App Store Connect 與 Google Play Console 上傳 EAS production 建置，填好 [STORE_LAUNCH_PREP.md](STORE_LAUNCH_PREP.md) 列的隱私標籤、Data safety、分級問卷、截圖與說明，然後送審。我不會代為送審。
- **預期結果**：兩家商店收到審核申請。
- **驗證**：審核通過後用商店版本登入並玩一局，確認商品頁顯示正確。不要用真實付款測試購買。
- **風險**：資料揭露與 App 實際行為不符會被退件或下架。
- **費用**：送審免費。

### 16. （可選）備份頻率與免費流量的取捨

- **背景**：容量模型（[CAPACITY_AND_COST_MODEL.md](CAPACITY_AND_COST_MODEL.md) §11）顯示 Supabase Free 每月 5 GB 外流量會最先用完，大約在 DAU 27–81，主因是每天完整備份要讀出整個資料庫。
- **步驟**：DAU 接近這個範圍時，決定是改成每兩天備份一次、升級 Supabase Pro，還是接受停用。
- **風險**：降低頻率會讓可能遺失的資料變多；超過額度時 Free 專案會被限制。
- **費用**：Supabase Pro 依官方價格頁。

### 17. 開啟資料保存 V3（issue #15）

- **步驟**：第 1、2 項（備份與完整還原）通過，且測試庫與正式庫都套用到 0038 之後，在 CMS 的設定版本把 `flags.retentionV3` 改成 `true`，照兩人核准流程發布。
- **預期結果**：排程改用新期限：單人與排位紀錄 14 天、好友房 7 天（兩者共用最新 20 場）、已關閉房間 7 天、主題逐題明細 14 天、出題紀錄最多 30 天。
- **驗證**：之後幾天看 `ops.job_runs` 的 `historyPurge`、`lifecycle`、`analyticsDetailPurge` 沒有失敗；戰績頁只顯示新期限內的紀錄；成就、最高分、排行榜、錢包都不變。
- **風險**：打開後超過新期限的舊紀錄會被刪除，只能從備份還原。若要立刻停用，用 runtime kill switch 關掉 `retentionV3`，已刪的不會回來。
- **費用**：免費。

## 驗收概要（原清單）

### 先確認資料可復原

- [ ] 用隔離的 Supabase 測試專案與 R2 測試前綴執行 [備份與還原流程](DISASTER_RECOVERY.md)。記錄備份時間、費用、加密檔大小、還原耗時與可接受的資料遺失時間。私鑰離線保存。驗證遊戲、登入資料、交易帳本、CMS 草稿和權限。媒體物件與服務密鑰另外盤點。
- [ ] Windows 用實際排程帳號驗證關機漏跑、開機補跑、重複啟動、失敗告警、最後有效備份及保留期限。先試一次完整下載解密還原。失敗就保留原備份，停下遷移。
- [ ] 核對測試庫遷移歷史和 checksum，在與正式庫相同的起點試跑至 0034。檢查 0031 摘要、0032 清理角色、0033 經濟資料、0034 廣告保留與凍結資料。執行 supabase/checks/security_validation.sql。不要重編已執行的遷移。
- [ ] 保留 rating_history，直到正式 0031 前後的戰績、賽季、連勝與最高分比對完成。保留 ops.support_requests，直到由獲授權者執行 supabase/checks/support_requests_open_review.sql 並處理未結案件。確認 hello@codegi.org 實際收信。刪表需另行審查。

### 測試環境驗收

- [ ] 先確認部署目標、費用、備份與回復方案。測試 Directus access 0004，Owner、GameOps 可讀 ana_liveops，其他角色不可讀、任何角色不可透過此集合改錢。交叉核對過去 30 天各廣告位置與商品數量，及當下有效月卡人數。
- [ ] 用兩部實機測 iOS 和 Android 的訪客綁定、登入、跨日、斷線重連、好友房、排位、題目切換、重送與超時。核對 D1–D5，尤其退款後首儲資格與好友房有效局。另依 [ADR 0009](adr/0009-rtt-fairness-gate.md) 處理 600 ms 公平性門檻。在決策前保留原本標準。
- [ ] 逐頁檢查深淺色熱切換、大字體、小螢幕、減少動態效果、語音輔助、倒數與連對。驗證四種成績圖卡都能透過分享選單開啟，沒有玩家資訊或房號。檢查失敗時的文字分享。
- [ ] 依 [廣告與內購設定](ADS_AND_IAP_INTEGRATION_STATUS.md) 建置原生測試版。只用測試裝置與沙盒。驗證拒絕同意、取消、無填充、逾時、重放、跨玩家、錯誤單元、月卡每日領獎和延遲回呼。禁止只憑裝置事件發獎。
- [ ] 兩家商店、CMS 對齊 13 項商品及平台價格。建立並核對 frame-geo-neon-corgi 的素材權利及發放。測購買、取消、重送、延遲入帳、退款、重開 App 與訪客禁購。未通過前維持關閉。
- [ ] 量測測試環境下的實際延遲、冷啟動、快取未命中、尖峰併發、資料庫流量和費用。每題數字不包含建局。保留 15 個靜態設定缺口的逐項追蹤。

### 上線前

- [ ] 確認最新 SHA 與 CI，含 Gitleaks、OSV、行動端中度相依風險到期日。核准 ADR 0024、資料保留、角色授權、經濟、排行與權益。核對隱私告知、同意流程、商店揭露及素材權利。
- [ ] 記錄回退版本、資料相容性、停用廣告與購買的方式、負責人與監控時間。另行授權正式資料庫操作、合併部署及上架。未取得授權前保持草稿。

### Content review (question bank and Category Survival answer bank)

All 121 questions (6 topics) and 40 categories (2,974 answers) are AI drafts: disabled, unpublished and not
reviewed. They cannot appear in the game until these steps are done. Details: [QUESTION_BANK_STATUS.md](QUESTION_BANK_STATUS.md).

- [ ] Name a human reviewer (name and role) for every question topic and every category, and have each item
      fact-checked against a real source. AI is never the reviewer; the tools refuse an AI draft marked approved.
- [ ] Decide the wording policy for politically sensitive answers in `countries` and `world-capitals` (Taiwan, China,
      Jerusalem). The drafts carry reviewer notes on those answers.
- [ ] Check on real iPhone and Android keyboards that the rare characters for elements 104–118 in
      `chemical-elements` (for example 𨧀, 鿬) can be typed; the element symbols are already accepted as aliases.
- [ ] Before publishing a question topic, grow it to at least 60 fact families (the pool minimum); each draft topic
      has about 20 questions today.
- [ ] Category covers and icons are being drawn by the launch art workstream (`cs-cover-<id>`, `cs-icon-<id>`);
      approve them with the rest of the art in ASSET_RIGHTS.md.

## V4 owner gates

- Treat the hosted game and CMS inventory as metadata baselines. Approve access to actual usage charts separately for physical disk, egress, Hyperdrive, Workers, DO, R2 and cache hit rates.
- Run the Windows backup and complete an isolated hosted restoration of both databases with media hash checks and financial reconciliation before Retention V3 activation. Keep migration 0038 and the default-off flag sequence in the existing checklist. Verify scheduler backlog and CMS projection acknowledgments afterwards.
- Decide whether reports older than 90 days require exact arbitrary-range distinct players. The proposed monthly and lifetime statistics cannot reconstruct that metric without retained player-level history for supported filters.
- Set content rollback and quarantine windows after confirming all retained backups can still recover their media. No irreversible cleanup is activated by the V4 changes.

- Before opting into shared question banks, follow migration 0039 and the pointer-aware release and restore checks in [Content release deduplication](CONTENT_RELEASE_DEDUPLICATION.md). The hosted inventory found game migration 0026 and no active release.
- Use the private-media copy audit in [Disaster recovery](DISASTER_RECOVERY.md) during the isolated hosted drill. Record missing derivative checksums and original-file integrity separately from SQL restoration and wallet reconciliation.
