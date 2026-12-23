# 備份與災難復原

更新：2026-12-11。適用於單一主要雲端環境（`[env.main]`，現在是封閉測試，之後直接升格正式環境）。
設計決策見 [ADR 0021](adr/0021-daily-backups-in-r2.md)。

## 先講結論

- **Supabase 免費方案本身沒有備份。** 官方 FAQ「Does Supabase automatically back up my database on the Free plan?」：No；
  每日備份從 Pro 方案開始，時間點還原（PITR）另外付費（Supabase Database Backups 文件，2026-12-11 讀取）。
  依 Owner 指示**維持免費方案**，不升級 Pro。
- **QuizMan 自己做每日備份**：Worker `quizman-backup` 每天 08:00 UTC（紐約凌晨 3 點）啟動一個小型 Cloudflare
  Container，對遊戲資料庫與 CMS 資料庫各做一份**完整的邏輯備份**，在容器裡實際還原一次檢查每個資料表，加密後放進
  私有 R2 bucket `quizman-backups`。不需要你的電腦。
- **這是完整資料庫備份，不是部分匯出**：遊戲資料庫備份 Supabase Auth（`auth` 整個 schema：帳號、登入方式、session）
  與 QuizMan 的所有 schema（`public`、`content`、`economy`、`game`、`ops`、`analytics`）的結構與全部資料列；CMS 資料庫
  備份 `public` 整個 schema（Directus 的使用者、角色、權限與所有 `ka_` 資料表、草稿）。沒有備份的只有 Supabase 自己
  管理、QuizMan 沒有存資料的 schema（storage、realtime、vault 等）。
- **還沒有部署**：Worker 與容器是新的計費資源，要你核准後依 `OWNER_SETUP_REQUIRED.md` E 節建立。部署之前，正式
  資料仍然沒有任何備份。

## 本機每日備份（Owner 2026-12-12：Free 方案用方案 A，不用付費容器）

Owner 決定現在不升級 Supabase Pro，也不新增付費容器。所以同一份每日備份（同樣的快照、檢查碼、還原測試、加密）
可以改在 Owner 自己的電腦執行，上傳到同一個私有 R2 bucket，格式與檔名和容器版相同，還原步驟完全一樣。
**狀態：本機用 PostgreSQL 16 與模擬的 R2 完整跑過一次備份與還原；真正的 Supabase、R2 與 Windows 排程器還沒有試過。**

### 一次性設定（Windows）

1. 安裝 Node 22 與 PostgreSQL 17（只需要 `pg_dump`、`pg_restore`、`psql`、`initdb`、`pg_ctl`，用來做還原測試）。
   接著產生備份金鑰（不需要備份 Worker）：在 repo 資料夾執行
   `node services\backup\local\local-backup.mjs keygen E:\quizman-backup-private-key.pem`，把路徑換成你的加密隨身碟或其他
   不在這台電腦備份資料夾裡的位置。公開金鑰會存成 `%USERPROFILE%\.quizman-backup\backup-public-key.pem`，畫面會顯示
   金鑰識別碼。私密金鑰只存在你指定的位置，遺失就無法還原任何備份。
2. 建立資料夾 `%USERPROFILE%\.quizman-backup`，在裡面放 `backup.env`（**不要放進 repo**），內容：
   `GAME_DB_URL`、`CMS_DB_URL`（Supabase 的 session pooler 連線字串）、`BACKUP_PUBLIC_KEY_FILE`（公開金鑰檔路徑）、
   `PG_BIN`（PostgreSQL 17 的 bin 資料夾）、`CLOUDFLARE_API_TOKEN`（只給 `quizman-backups` 讀寫權限的 R2 token；
   或先執行一次 `npx wrangler login`）。私密金鑰不要放在這台電腦的同一個資料夾。
3. 在 repo 資料夾執行 `powershell -ExecutionPolicy Bypass -File services\backup\local\register-windows-task.ps1`。
4. 立即測試一次：`powershell -ExecutionPolicy Bypass -File services\backup\local\run-backup.ps1 run`，
   結果寫在 `%USERPROFILE%\.quizman-backup\backup.log`，R2 的 `status/latest.json` 會有 `"runner": "local"`。

macOS 或 Linux 用 cron：`0 */2 * * *` 與 `@reboot` 兩行都執行 `node services/backup/local/local-backup.mjs if-due`。

### 電腦關機或睡眠時

- 排程每天 03:00 起每 2 小時啟動一次，登入時也啟動，錯過的啟動在開機後盡快補跑。`if-due` 只在上次成功超過
  20 小時才真的備份，其他啟動什麼都不做；失敗後 1 小時再試。
- 電腦整天沒開機，那天就沒有備份，下次開機補做一份（備份的是開機當下的資料，不能補回過去某一刻）。
- **逾時警示（免費）**：`quizman-backup` Worker 設 `BACKUP_MODE=local` 時不啟動容器，只每天讀 R2 的
  `status/latest.json`，超過 36 小時沒有成功或有失敗就發到 `ALERT_WEBHOOK_URL`。只用 Worker 排程與 R2，不需要付費容器。
  Worker 部署仍要 Owner 核准。腳本本身在上次成功超過 36 小時時也會在記錄裡警告。
- 本機另外保留最近 7 份加密檔，R2 的保留規則和容器版相同（每天 14、每週 8、每月 6）。

### 之後升級 Pro

升級後 Supabase 每天自己備份，這裡改成每週一次 R2 備份（方案 D），再評估是否加購 PITR。

## 每日備份做了什麼

每個資料庫依序：

1. **一致的快照**：在唯讀、REPEATABLE READ 的交易裡匯出快照（`pg_export_snapshot`），同一個快照裡算出每個資料表的
   列數與不受順序影響的內容檢查碼，`pg_dump --snapshot` 也用同一個快照。所以錢包、帳本、交易彼此一致，不會一半新
   一半舊。
2. **還原測試**：在容器裡建一個全新的 PostgreSQL，把備份還原進去，**每個資料表的列數與檢查碼都必須相同**，必要的
   資料表（`auth.users`、`auth.identities`、`game.profiles`、`economy.wallets`、`economy.ledger`、
   `economy.store_transactions`、`economy.shop_orders`、`economy.play_credit_ledger`、`content.releases`、
   `content.question_versions`、`ops.audit_log`、`ops.owner_confirmations`；CMS 的 `directus_users`、
   `directus_roles`、`directus_policies`、`directus_permissions`、`ka_questions`、`ka_variants`、`ka_options`、
   `ka_releases`、`ka_mail_campaigns`、`ka_cms_migrations`）缺一個就算失敗。
3. **加密**：每個檔案用新的 AES-256-GCM 金鑰分段加密（每段都驗證內容、順序與是否被截斷），這把金鑰再用你的
   RSA-4096 公開金鑰包起來。Cloudflare 上只有公開金鑰；**私密金鑰只在你的密碼管理器**，所以就算 R2 或 Worker 被看到，
   也讀不到備份內容。
4. **上傳與核對**：上傳到 `daily/<日期>/game.qmbk`、`cms.qmbk` 時由 R2 檢查 SHA-256，最後才寫說明檔
   `<資料庫>.manifest.json`（時間、PostgreSQL 版本、每個資料表的列數、兩個 SHA-256、金鑰識別碼、還原測試結果）。
   沒有說明檔的日期視為沒有備份。
5. **保留與清理**：保留最近 14 天每天一份、最近 8 週每週第一份、最近 6 個月每月第一份（`KEEP_DAILY`、`KEEP_WEEKLY`、`KEEP_MONTHLY`，本機版與 Worker 版規則相同，`test/local.test.ts` 核對）。**只有當天兩個資料庫都成功時才清理**，所以連續失敗
   不會刪掉舊的好備份。
6. **狀態與通知**：每次都寫 `status/latest.json`（成功或失敗、每個資料庫的大小與列數、錯誤）。失敗時 Worker 日誌有
   `backup_failed`；若設定了 `ALERT_WEBHOOK_URL`（Discord 或 Slack 的 webhook），會送出中文通知。成功時日誌是
   `backup_ok`。

## 免費方案的限制（誠實評估）

| 限制                        | 影響                                                                                                                            | 做法                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| 沒有 PITR、只有每日備份     | 最多遺失約 24 小時的資料（RPO 24 h）。購買若在這段時間內，兩家商店仍有紀錄                                                      | 遺失後用 App Store Connect 與 Play Console 的交易紀錄補發（`store_transactions` 可對照），並發官方補償信                            |
| 資料傳出流量（egress）      | 每天的備份大小計入 Supabase 免費方案的流量額度（以 Supabase 定價頁為準，本次未重新查證數字）                                    | 封閉測試期間每天只有幾 MB。`status/latest.json` 記錄大小，接近額度前開發端會提出調整（例如改成隔天備份）                            |
| 免費專案閒置會暫停          | CMS 資料庫一週沒有活動可能被暫停；暫停時當天 CMS 備份失敗並通知                                                                 | 到 Supabase 後台按恢復；遊戲不受影響                                                                                                |
| 每個組織最多 2 個啟用中專案 | 遊戲與 CMS 已用掉兩個，無法常駐一個「還原演練用」的 Supabase 專案                                                               | 每日還原測試在容器裡做；真正災難時原專案已不可用，名額會空出來；演練時可先暫停 CMS 專案                                             |
| 備份用 `postgres` 角色連線  | 這組連線字串可以讀取所有資料，只存在 `quizman-backup` 的 secret                                                                 | 只在 Cloudflare 後台貼上；不放在聊天、GitHub 或其他 Worker                                                                          |
| 第一次雲端執行尚未驗證      | 容器安裝 PostgreSQL 17 套件、Supabase session pooler 的快照匯入、`postgres` 角色讀取所有 RLS 資料表，只能在第一次真正執行時確認 | 部署後隔天檢查 `status/latest.json`（E 節）；失敗訊息（不含秘密）告訴開發用 AI                                                      |
| 還原需要能執行指令的環境    | 解密用的私密金鑰只在你手上，所以還原要在你掌控的環境執行（Node 22 與 PostgreSQL 17 用戶端）                                     | 首選 GitHub Codespaces（瀏覽器）；GitHub 帳單問題未解決前可能不能用，這時需要一台電腦。這是唯一可能用到電腦的步驟，且只在真正災難時 |

## 每一部分怎麼復原

| 部分                                     | 資料在哪裡                                                                                  | 保護                                                      | 復原方式                                                                             | 會失去什麼                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------- |
| Worker 程式與設定                        | GitHub `main`、`wrangler.toml`                                                              | Git 歷史                                                  | Workers Builds 重新部署，或在 Cloudflare 後台把 Worker 換回較早的版本（Deployments） | 無                               |
| Worker secrets                           | Cloudflare（只寫入、讀不回來）                                                              | Owner 的密碼管理器                                        | 依 `OWNER_SETUP_REQUIRED.md` B3、C2、E 重新貼上                                      | 沒存的值要重新產生（兩端一起換） |
| 遊戲資料庫結構                           | `supabase/migrations/0001…0026`                                                             | Git                                                       | 新專案 → SQL Editor 貼上 `supabase/bundle/apply_migrations.sql` → 安全檢查           | 無                               |
| 遊戲資料（帳號、玩家、錢包、交易、帳本） | Supabase `quizman-staging`                                                                  | **每日加密備份**（部署後）                                | 下方「還原遊戲資料庫」                                                               | 最近一次備份之後的變更（≤ 24 h） |
| 已發布的題庫與內容版本                   | 遊戲資料庫的 `content` schema                                                               | 同上                                                      | 隨遊戲資料庫還原；或從 CMS 重新發布                                                  | 同上                             |
| CMS 內容（草稿、審核狀態、信件草稿）     | Supabase `quizman-cms`                                                                      | **每日加密備份**（部署後）                                | 下方「還原 CMS 資料庫」                                                              | 最近一次備份之後的草稿修改       |
| CMS 結構、角色、政策、權限、書籤         | Git（`infra/directus/schema`）                                                              | Git                                                       | 全自動：CMS 啟動時建立（見下方「CMS 從零重建」）                                     | 無                               |
| 遊戲媒體（題目圖片、封面）               | R2 `quizman-media-staging`                                                                  | R2 本身的耐久性；沒有版本紀錄                             | 從 CMS 重新處理圖片（CMS 保留原始檔）                                                | 刪錯的物件                       |
| CMS 上傳的原始檔與 ka-publish 擴充       | R2 `quizman-cms-media`                                                                      | 擴充每次啟動由 Worker 重新放入；上傳檔靠 R2 耐久性        | 擴充自動；上傳檔無版本紀錄                                                           | 刪錯的上傳檔                     |
| 外觀素材（各尺寸 WebP、封存檔、原圖）    | R2 `quizman-cosmetics`、`quizman-media-staging` 的 `cosmetic-archive/`、`quizman-cms-media` | 本機每日備份的 `cosmetics` 目標（ASSET-16，下方英文段落） | `restore-cosmetics`（下方）                                                          | 最近一次本機備份之後新增的素材   |
| 備份本身                                 | R2 `quizman-backups`（私有）                                                                | 加密、保留 14 天＋8 週＋6 個月                            | —                                                                                    | 私密金鑰遺失＝所有備份無法還原   |

## 目標

| 項目                        | 目標                                                                         |
| --------------------------- | ---------------------------------------------------------------------------- |
| 遊戲資料最多遺失多少（RPO） | 24 小時（電腦每天開機時）；電腦關機期間會更長，超過 36 小時沒有成功會通知    |
| 遊戲恢復時間（RTO）         | 半天內：建新專案 → 貼遷移 → 還原備份 → 改 Hyperdrive 與 App 的 Supabase 網址 |
| CMS 恢復時間                | 約 1 小時：建新專案 → 還原備份 → 改 CMS 設定 → 啟動                          |

## 確認備份是好的（只用瀏覽器）

**每天（自動）**：容器內的還原測試。失敗會通知。

**每週看一次**：Cloudflare → R2 → `quizman-backups` → `status/latest.json` → 下載打開，`ok` 應為 `true`，
`finishedAt` 是當天。

**每季一次，或換金鑰之後**：證明你的私密金鑰真的解得開備份。

1. R2 → `quizman-backups` → `daily/<最近日期>/` → 下載 `game.qmbk` 與 `game.manifest.json`（CMS 同樣做一次）。
2. 開 `https://quizman-backup.xuzijun0201.workers.dev/verify`，選私密金鑰、備份檔、說明檔 → 開始檢查。
3. 每一行都應是 ✓，最後一行「這份備份可以用你的私密金鑰還原」。檔案只在瀏覽器裡解密，不會上傳。
4. 看完刪掉下載的檔案。

## 還原遊戲資料庫（真正的災難）

需要：私密金鑰、Node 22、PostgreSQL 17 用戶端（Codespaces 裡用 `sudo apt-get install postgresql-client-17` 或
官方說明安裝）。開發用 AI 不會也不應該拿到私密金鑰，所以這幾步由你執行；不確定時先問。

1. 新建 Supabase 專案（設定與 `quizman-staging` 相同：東京、Data API 關、匿名登入），SQL Editor 貼上
   `supabase/bundle/apply_migrations.sql`（與備份同一版遷移），跑完安全檢查。
2. 從 R2 下載要還原那天的 `game.qmbk` 與 `game.manifest.json`，先用 `/verify` 確認。
3. 在 Codespace（`TzuChunHsu/quizman`）的終端機：

   ```sh
   read -s RESTORE_DATABASE_URL   # 貼上新專案 Session pooler 的連線字串（不會顯示、不會留在歷史紀錄）
   export RESTORE_DATABASE_URL
   node tools/backup/restore.mjs --key quizman-backup-private-key.pem --in game.qmbk \
     --manifest game.manifest.json --mode supabase-data
   ```

   工具會解密、核對 SHA-256、還原帳號與所有 QuizMan 資料，最後逐表比對列數，列出不同的地方。

4. 新專案設定 `quizman_api` 密碼（A3），Hyperdrive 改連新專案，`quizman-api` 的 Supabase issuer、JWKS 網址由開發
   用 AI 改在 `wrangler.toml`；App 的 `EXPO_PUBLIC_SUPABASE_URL` 也要改（OTA 更新或新建置）。
5. 玩家帳號、訪客 ID、錢包、交易、戰績都在；因為新專案的簽章金鑰不同，玩家可能需要重新登入一次（預期可行，
   尚未實測）。
6. 用 App Store Connect 與 Play Console 的交易紀錄比對備份之後的購買，缺的用官方補償補上。

**不要**直接把備份還原到還在使用中的原專案上。只是某些資料改錯時，先找開發用 AI 做針對性的修正。

## 還原 CMS 資料庫

1. 新建 Supabase 專案 `quizman-cms`（或在原專案被刪除後重建）。
2. 下載 `cms.qmbk`、`cms.manifest.json`，用 `/verify` 確認，然後同上執行，但 `--mode full`。
3. 新的 Host、User 告訴開發用 AI 寫進 `services/cms/wrangler.toml`，新密碼貼到 `CMS_DB_PASSWORD`，`quizman-backup` 的
   `CMS_DB_URL` 也換成新的連線字串。
4. 開啟 CMS：使用者、角色、草稿、審核狀態都在；ka-publish 只會補上缺少的權限版本。**不需要**再設定第一位管理員。

## 換金鑰

私密金鑰外流或遺失時：開 `/keygen` 產生新的一組，把新的公開金鑰貼到 `BACKUP_PUBLIC_KEY`。之後的備份用新金鑰；
舊備份只能用舊私密金鑰解開，保留期過後自動清掉。遺失私密金鑰時，請當天就換，避免之後的備份也無法還原。

## CMS 從零重建（沒有任何備份時）

1. 新建（或恢復）Supabase 專案 `quizman-cms`，把新的 Host、User 告訴開發端寫進 `services/cms/wrangler.toml`；新的資料庫密碼貼到 Worker secret `CMS_DB_PASSWORD`。
2. **先**在 Worker `quizman-cms` 暫時加回 `DIRECTUS_ADMIN_EMAIL` 與 `DIRECTUS_ADMIN_PASSWORD` 兩個 secret。Directus 在空資料庫第一次啟動時用它們建立第一位管理員；沒有設定的話，Directus 會自己產生一組隨機密碼並寫進日誌，這不安全。
3. 開啟 CMS。啟動時自動完成：
   - Worker 把 ka-publish 擴充與結構檔放進 R2；
   - Directus 建立自己的系統資料表與第一位管理員（只在資料庫是空的時候）；
   - ka-publish 建立所有資料表、欄位、關聯、儀表板、六個角色、七個政策、全部權限與角色書籤，並在 `ka_cms_access_reports` 寫一份報告。
4. 登入後刪除那兩個管理員 secret。重新建立其他使用者帳號、指派角色、填 `ka_staff_id`（這一步刻意不自動化）。
5. 遊戲完全不受影響：已發布的內容在遊戲資料庫裡，官方信件與數據分析在 API 排程裡。

## 休眠、重啟、版本更新後資料是否還在

CMS 容器的磁碟不保存任何東西：資料在 Postgres，檔案與擴充在 R2（`services/cms/test/directus-env.test.ts` 有測試確保設定沒有用到本機磁碟）。所以休眠、重啟、Directus 版本更新都不會遺失資料。角色權限的自動建立是可重複執行的：已套用的版本記在 `ka_cms_migrations`，重啟時不會重複建立，也不會重設管理員密碼（Directus 只在空資料庫建立第一位管理員）。

上線前在真實環境驗證一次（瀏覽器即可）：

1. 在 CMS 建一題草稿，記下題號。
2. 關掉分頁等 6 分鐘以上（超過 5 分鐘閒置會休眠）。Worker 日誌應出現 `cms_container_stopped`。
3. 重新開啟 CMS：草稿還在；`ka_cms_access_reports` 沒有新的一列（代表沒有任何權限需要變更）；日誌有 `cms_extension_synced` 且 `written` 為 0。
4. 開發端之後更新 Directus 版本或權限版本時，重複第 3 步，報告會列出套用的版本。

## V4 backup egress and restore evidence

The approved Windows full-dump workflow and the 14 daily, 8 weekly and 6 monthly retention schedule are still the operational design. Encryption, archive verification, failure alerts and the 36-hour stale threshold are unchanged. Local PostgreSQL 17.12 regression runs restored the game and CMS fixtures from encrypted backups, checked schema and table counts, and verified accounts, ledger/wallet state, active content and editorial records. Local tests use loopback TCP in this development environment. Hosted authorization, R2 media restoration and Windows scheduling remain separate acceptance requirements.

Measure daily database egress from Supabase's organization usage with game and CMS by origin, including shared pooler traffic if used. Take a before/after sample around a full backup run with its UTC timestamps and other traffic accounted for. The encrypted R2 archive size is a separate storage measure. The capacity model's backup egress is an estimate.

A future immutable baseline may retain verified bank, private media and reproducible release artifacts with every daily mutable database snapshot. A full restore must prove update/delete consistency, auth, app state and active-release ordering. Timestamp-filtered exports alone cannot reconstruct deletions or cross-table dependencies. Keep full dumps until an isolated drill restores both databases, validates every referenced media checksum, and reconciles ledger/wallet/entitlement and unsettled records.

With a successful daily schedule the nominal snapshot RPO is up to approximately 24 hours, plus any execution delay. It can be longer when the PC is offline or a job fails. The 36-hour alert detects a late backup but does not bound data loss. Planned RTO remains unverified for hosted data and depends on archive size, replay and media availability. No hosted PITR or automatic activation was requested by this increment.

### Verify restored media copies

After restoring to isolated game and CMS databases, use a private snapshot of game-media derivatives and the corresponding private Directus file snapshot. Use the snapshot paired with the database backup date and retain the originals and derivatives required by the oldest retained database backup. Run for each restored database with `RESTORE_DATABASE_URL` pointing to the corresponding isolated database:

```sh
node tools/backup/verify-media.mjs --target game --derivatives /private-copy/game-media
node tools/backup/verify-media.mjs --target cms --derivatives /private-copy/game-media --cms-files /private-copy/cms-files
```

The tool streams the restored database's references and verifies file length and SHA-256 for derivatives. Directus originals and report files use file length because their restored file rows have no reference checksum. Keep the object backup's own SHA-256 inventory for full original-file integrity evidence. An invalid, missing or mismatched file produces a failing exit code. Reconnect the restored Worker and CMS to the corresponding private media copies during the restore drill and keep service validation and restore time with the drill record. The utility reads files and database metadata only.

### Local database wire measurement

Run `BENCH_BACKUP_TARGET=game BENCH_BACKUP_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:54337/ka_test_backup_restore pnpm --filter @ka/api exec node --import tsx bench/backup-egress.ts` after the local backup/restore integration test, leaving its disposable game source cluster running. Set `BENCH_BACKUP_TARGET=cms` and use the URL of a separate disposable Directus fixture for the CMS run. Provide `PG_BIN` for the PostgreSQL client tools. The benchmark uses the same source snapshot checks and compressed `pg_dump` workflow as the backup runner.

| Local sample               | Bytes from PostgreSQL | Compressed archive bytes |
| -------------------------- | --------------------: | -----------------------: |
| Game restore fixture       |             1,662,026 |                  486,092 |
| 5,010 synthetic CMS drafts |             1,232,094 |                  219,202 |

These PostgreSQL 17.12 loopback measurements include the snapshot checks and wire protocol. They exclude TLS overhead, destination restore, encryption and R2 transfer. Actual billed origin egress still requires the provider's usage data around a full Windows run. The local encrypted game restore also verified an active release that reuses another release's bank, with equivalent candidate results after restoration. [Raw PostgreSQL wire results](benchmarks/dbopt-v4-backup-wire-local.jsonl)

## Cosmetic art backup and restore drill (ASSET-16)

The game database backup already holds every cosmetic row (`content.cosmetic_asset_versions`, the revocation log) and
the CMS database backup holds `ka_cosmetic_assets`. The bytes live in R2 and are covered by the `cosmetics` target of
the local daily backup (`services/backup/local/cosmetics-backup.mjs`), which runs after the two database targets in
`local-backup.mjs run` and `if-due`:

- **Derivatives**: every sha256 named by any published asset version is mirrored into
  `BACKUP_STATE_DIR/cosmetics/files/<aa>/<sha256>.webp`, read from the public CDN (`COSMETIC_CDN_URL`, allowlisted host
  only, no credential). A file that only revoked versions use is no longer on the CDN and is read from
  `cosmetic-archive/<sha256>.webp` in the media bucket (`MEDIA_BUCKET_NAME`, default `quizman-media-staging`) through the
  same wrangler R2 path as the backup upload.
- **Masters and extra sources** (sprite sheets, stickers) of every CMS asset version row, read from the CMS bucket
  (`CMS_BUCKET`, default `quizman-cms-media`) by their Directus storage key, into `cosmetics/masters/<aa>/<sha256>`.
  This needs `CMS_DB_URL`.
- **Index**: `cosmetics/index.json` (version → files, masters, problems) and `cosmetics/index.manifest.json` (format
  `quizman-cosmetics-backup/1`, the index's sha256, counts and bytes). The restore refuses an index that does not match
  its manifest. The backup tooling has no signing key, so this is a checksum manifest like the database manifests, not
  a cryptographic signature.
- **Incremental and verified**: each run downloads only hashes it does not hold, re-hashes every held file and fetches a
  damaged copy again. Every download is compared with its expected sha256 before it is kept.
- **Status and watchdog**: the result is a `cosmetics` line in `status/latest.json`, so the cloud watchdog alerts on a
  failure exactly as for the database targets. `local-backup.mjs status` prints the last index summary. On a game
  database without migration 0056 the target reports `skipped` and does not fail the run. `COSMETICS_BACKUP=0` turns
  it off.

### Restore drill

```sh
node services/backup/local/local-backup.mjs restore-cosmetics quizman-cosmetics-test \
  --archive-bucket quizman-cosmetics-test --masters-bucket quizman-cosmetics-test
```

The command puts every mirrored derivative into the named bucket as `<sha256>.webp` with
`Cache-Control: public, max-age=31536000, immutable`, puts files that only revoked versions use under
`cosmetic-archive/` in the archive bucket (never into the public bucket), and puts masters into the masters bucket
under their Directus keys. It then reads every object back and compares its sha256, and writes the result to
`cosmetics/restore-<time>.json`. A production bucket (`quizman-cosmetics`, `quizman-cms-media`,
`quizman-media-staging`) is refused unless `--live` is given, which is only for a real disaster.

### Evidence

| Date       | Check                                                                              | Result                                                                                                                                                                             |
| ---------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-17 | Mirror, incremental run, damaged-copy refetch, archive fallback, restore read-back | Passed in `services/backup/test/cosmetics.test.ts` with in-memory CDN and buckets                                                                                                  |
| 2026-12-17 | `GAME_SQL` and `CMS_SQL` against PostgreSQL 16                                     | Passed against a migrated test database and a CMS fixture with a stand-in `ka_cosmetic_assets` table                                                                               |
| —          | Drill against real R2 (`quizman-cosmetics-test`)                                   | **Not run**: `quizman-cosmetics-test` does not exist yet and no art has been imported (Owner setup, docs/COSMETIC_ASSETS.md). Run it before approving ASSET-17 and record it here. |
