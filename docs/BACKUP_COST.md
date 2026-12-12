# 每日加密備份：費用估算

> 給 Owner 決定是否啟用 `quizman-backup` 容器。價格取自下列官方頁面（2026-12-10 到 12-11 讀取），之後以官方頁面為準。
> 時間與大小是開發用 AI 的估算，不是量測值；第一次真實備份後，`status/latest.json` 會記錄實際的時間與大小，再回來更新這份。
> 架構與還原步驟見 [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) 與 [ADR 0021](adr/0021-daily-backups-in-r2.md)。

> **Owner 2026-12-12**：現在不啟用付費容器，改用本機執行（`DISASTER_RECOVERY.md`「本機每日備份」），費用只有 R2
> 儲存（每天兩個加密檔，遠低於 R2 免費額度，以官方頁面為準）與免費的 Worker 逾時警示。以下是之後若改用容器的估算。

## 規格

| 項目       | 設定                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 容器類型   | `basic`：1/4 vCPU、1 GiB 記憶體、4 GB 磁碟；最多 1 個，只在備份時執行，做完就停                                                              |
| 排程       | 每天 08:00 UTC（紐約 03:00）一次                                                                                                             |
| 每次做的事 | 安裝 PostgreSQL 17 用戶端、`pg_dump` 遊戲庫與 CMS 庫、在容器內還原測試、加密、上傳到 R2 `quizman-backups`                                    |
| 保留期限   | 最近 14 天每天一份、最近 8 週每週第一份、最近 6 個月每月第一份（最多約 28 份，重疊時更少；`KEEP_DAILY`、`KEEP_WEEKLY`、`KEEP_MONTHLY` 可改） |
| 需要的方案 | Containers 只在 Workers Paid（每個帳號每月最低 5 美元）提供；帳號已是 Workers Paid 就不會多這 5 美元                                         |

## 估算的執行時間

| 兩個資料庫合計大小  | 每天執行時間  | 說明                                                    |
| ------------------- | ------------- | ------------------------------------------------------- |
| 現在（數十 MB）     | 約 3–5 分鐘   | 大部分是容器啟動與安裝 PostgreSQL 用戶端                |
| 500 MB（Free 上限） | 約 15–20 分鐘 | 還原測試在 1/4 vCPU 上最花時間                          |
| 約 1.5 GB 以上      | —             | `basic` 的 4 GB 磁碟放不下傾印加還原，要改 `standard-1` |

## 每月費用

單價（Cloudflare Containers，超過內含量才計費）：記憶體每 GiB-秒 0.0000025 美元、CPU 每 vCPU-秒 0.000020 美元、
磁碟每 GB-秒 0.00000007 美元。Workers Paid 每月內含 25 GiB-小時記憶體、375 vCPU-分鐘、200 GB-小時磁碟。
記憶體與磁碟按容器規格計，CPU 按實際使用計，容器停下後就不計費。

`basic` 每天跑 50 分鐘以內，三項都在內含量裡。

| 情境                     | 容器                                       | R2 儲存與操作              | Supabase 流出流量                     |
| ------------------------ | ------------------------------------------ | -------------------------- | ------------------------------------- |
| 現在（數十 MB）          | 0（在內含量內）                            | 約 0.3 GB，0（免費額度內） | 每月約 1–2 GB，佔 Free 的 5 GB        |
| 兩庫共 500 MB，仍是 Free | 0                                          | 約 3–6 GB，0（免費額度內） | 每月約 9–18 GB，**超過 Free 的 5 GB** |
| 遊戲庫 4 GB，已升 Pro    | 約 1.5 美元（`standard-1`，每天約 1 小時） | 約 16 GB，約 0.11 美元     | 每月約 70 GB，在 Pro 的 250 GB 內     |

- **R2**：標準儲存每 GB-月 0.0185 美元，Class A 每百萬次 4.50 美元，Class B 每百萬次 0.36 美元，流出免費。每月免費
  10 GB-月、100 萬次 Class A、1,000 萬次 Class B。備份每天只寫幾個檔，操作次數可以忽略。**免費額度是整個 Cloudflare
  帳號共用**，Songla 與 QuizMan 媒體也用 R2 的話，可能已經用掉一部分。
- **容器流出到 R2**：按 Containers 流出價計（北美與歐洲每 GB 0.025 美元，每月內含 1 TB），備份量遠低於內含量。
- **Supabase 流出流量**：`pg_dump` 透過 Session pooler 讀出整個資料庫，算 Shared Pooler Egress。粗估每天流出量約是
  資料庫大小的五到七成（索引不會傳）。Free 每月 5 GB，超過時會收到通知並進入寬限期，之後可能被限制，到下個計費週期
  才恢復。Pro 每月內含 250 GB，超過每 GB 0.09 美元。遊戲本身的 API 流量也算在同一個額度裡。

## 資料量成長後

- 每多 1 GB 的資料：Supabase 流出每月多約 15–20 GB；R2 多約 6–8 GB（最多約 28 份壓縮加密後的備份）；每天多約 10–20 分鐘。
- 在 Free 方案，兩庫合計超過約 100 MB 時，每日完整備份就會吃掉大半的 5 GB 流出額度。那時可以改成每 2–3 天備份一次
  （改 cron 即可），或升級 Pro。
- 超過約 1.5 GB 時改 `instance_type = "standard-1"`（1/2 vCPU、4 GiB、8 GB 磁碟）。這是程式審查的變更。

## 和 CMS 容器共用內含量

CMS（`quizman-cms`）也是一個 `basic` 容器，閒置一段時間（`CMS_IDLE_MINUTES`）後自己停下，兩者共用同一份內含量。
例如 CMS 每天開 2 小時、備份每天 5 分鐘：記憶體每月約 62 GiB-小時，超出約 37 GiB-小時，約 0.33 美元；CPU 只算實際
使用，最多約再加 0.65 美元。合計每月不到 1 美元（帳號已是 Workers Paid 時）。

## 和 Supabase Pro 比較

| 項目     | 自建每日備份（這個 Worker）                                | Supabase Pro                                                                  |
| -------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 月費     | 現在約 0 美元（帳號已是 Workers Paid 時）；不是的話 5 美元 | 每月 25 美元起，含 10 美元運算額度（一個 Micro）；CMS 也升 Pro 約再加 10 美元 |
| 保留期限 | 14 天每日 + 8 週每週 + 6 個月每月                          | 7 天每日；時間點還原另計，每 7 天保留期每月 100 美元                          |
| 存放位置 | Cloudflare R2，與 Supabase 分開                            | Supabase 內                                                                   |
| 加密     | 以 Owner 的公鑰加密，私鑰只在 Owner 手上                   | Supabase 管理                                                                 |
| 還原測試 | 每次備份都實際還原一次                                     | 不會自動測試                                                                  |
| 其他好處 | —                                                          | 不會因閒置暫停、8 GB 資料庫、250 GB 流出、不必自己維護                        |

兩者不互斥：上線後升 Pro 時，自建備份仍可留著當作 Supabase 之外的第二份。

## 來源

- Cloudflare Containers 價格：https://developers.cloudflare.com/containers/platform/pricing/
- Cloudflare Workers 價格（Workers Paid 最低 5 美元）：https://developers.cloudflare.com/workers/platform/pricing/
- Cloudflare R2 價格：https://developers.cloudflare.com/r2/pricing/
- Supabase 方案：https://supabase.com/pricing
- Supabase 流出流量：https://supabase.com/docs/guides/platform/manage-your-usage/egress
