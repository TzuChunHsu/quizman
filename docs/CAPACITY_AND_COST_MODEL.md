# 容量與成本模型（CAPACITY_AND_COST_MODEL）

最後更新：2026-12-12。§1–§9 是 2026-12-11 的版本（情境甲、乙、丙）；§10 是 Owner 2026-12-12 最終資料最小化政策（0030）的四情境比較。**§11 是整合分支（PR #13）的最新模型，由 `tools/capacity/model_q4.py` 產生：用的是 §5 效能改版後的量測值（每題約 5 次往返、2 KB），加上 0031–0035 的保存規則與每日備份，取代 §1、§5–§7、§10 的費用結論。**價格取自各家官方定價頁（2026-12-10 到 12-11 讀取），之後以官方頁面為準。

**這是估算，不是量測。** 每單位成本（每題幾句 SQL、讀多少、寫多少）來自本機量測（`PERFORMANCE_BENCHMARK.md` §3.3）；玩家行為、尖峰比例、Workers CPU 時間、對戰次數都是假設，上線兩週後要用真實數據替換（`PRODUCTION_MONITORING.md` §6 每週檢查）。表中沒有任何一列代表「已驗證可支援」。

## 1. 假設與每單位成本

> 本節的每題 20.3 句 SQL、8.0 KB 是效能改版前的量測。整合分支量到每題約 5 次往返、約 2 KB（`docs/benchmarks/2026q4-solo-integrated-rtt2.json`），新數字見 §11。

| 項目                              | 數值                                | 來源                                                           |
| --------------------------------- | ----------------------------------- | -------------------------------------------------------------- |
| 每位每日活躍玩家（DAU）每天答題數 | 60 題（約 3 局）                    | 假設；費用與答題數成正比，答題數減半，用量欄位也減半           |
| 每題 HTTP 請求                    | 2.2 次                              | 本機量測（開題 + 作答，加上分攤的報價、開局、結束）            |
| 每位玩家每天其他請求              | 25 次                               | 假設（登入、個人資料、商店、信箱、排行榜）                     |
| 每題 SQL 陳述式                   | 20.3 句                             | 本機量測                                                       |
| 每題資料庫回傳                    | 8.0 KB                              | 本機量測                                                       |
| 每題資料庫成長                    | 約 2.4 KB（含索引）                 | 本機量測，未扣清理                                             |
| 每題 PostgreSQL CPU               | 約 3.8 ms（本機 2.3 GHz 單核）      | 本機量測；雲端只能當量級參考                                   |
| 每個 Workers 請求 CPU             | 2 ms                                | **假設，未量測**（Workers 只計實際 CPU，不含等待資料庫的時間） |
| 尖峰同時在線                      | DAU 的 6%                           | 假設                                                           |
| 尖峰每位在線玩家每秒答題          | 0.196 題                            | 本機模擬玩家的節奏（一直在玩，偏高）                           |
| 排位對戰                          | 20% 的 DAU 每天 3 場，每場約 4 分鐘 | 假設                                                           |

### 各資料表每答一題的寫入量（含索引，本機）

| 資料表               | 每題位元組 | 改動前保存 | 0028 起保存（Owner 2026-12-11 核准）                       |
| -------------------- | ---------- | ---------- | ---------------------------------------------------------- |
| `solo_question_plan` | 約 480     | 永久       | 永久；**0029 起結算後 7 天刪除**（Owner 2026-12-12，見下） |
| `question_exposures` | 約 257     | 90 天      | 30 天（出題還會讀的列最多 90 天）                          |
| `solo_runs`          | 約 208     | 永久       | 永久（玩家紀錄）                                           |
| `idempotency_keys`   | 約 202     | 到期後刪除 | 不變                                                       |
| `solo_answers`       | 約 163     | 永久       | 180 天後封存到私有 R2（每列約 40 位元組）                  |
| `stat_events`        | 約 51      | 永久       | 永久（未在核准範圍內）                                     |
| `rate_limits`        | 約 47      | 1 天       | 作答限流改放 UNLOGGED 表，1 小時                           |
| 帳本、扣額度、報價   | 約 125     | 永久       | 永久                                                       |

依上表，改動前每題約 1.03 KB 會永久留下；0028 起約 0.86 KB 永久留下，作答明細在 180 天後移到 R2。0029 起 `solo_question_plan` 不再永久留下（結算後 7 天刪除，ADR 0022），永久部分約剩 0.38 KB；7 天窗口內的題目計畫每列約少兩成（本機量測 340 → 273 位元組，`DATA_RETENTION_POLICY.md` 第 4 項）。下文另乘 1.3 估計膨脹（dead tuple、頁面空間）。

## 2. 各服務單價與內含量

| 服務                    | 方案                                | 內含                                                                                     | 超過後                                                                                |
| ----------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Workers                 | Free                                | 每天 10 萬次請求，每請求 CPU 10 ms                                                       | 無法超過                                                                              |
| Workers                 | Paid（每月 5 美元起，整個帳號一次） | 每月 1,000 萬次請求、3,000 萬 CPU ms                                                     | 每百萬次請求 0.30 美元、每百萬 CPU ms 0.02 美元                                       |
| Hyperdrive              | Free                                | 每天 10 萬次查詢，約 20 條 origin 連線                                                   | 無法超過                                                                              |
| Hyperdrive              | Workers Paid                        | 沒有每日查詢上限（以官方頁面為準）                                                       | —                                                                                     |
| Durable Objects         | Workers Paid                        | 每月 100 萬次請求（WebSocket 訊息 20 則算 1 次）、40 萬 GB-秒、5,000 萬列寫入、5 GB 儲存 | 每百萬次請求 0.15 美元、每百萬 GB-秒 12.50 美元、每百萬列寫入 1 美元、每 GB 0.20 美元 |
| R2                      | —                                   | 每月 10 GB（整個帳號共用）                                                               | 每 GB-月 0.0185 美元，流出免費                                                        |
| Containers（CMS、備份） | Workers Paid                        | 見 `BACKUP_COST.md`                                                                      | 兩個容器合計每月不到 1 美元                                                           |
| Supabase                | Free                                | 500 MB 資料庫、每月 5 GB 流出、沒有備份，一週無活動暫停                                  | 無法超過                                                                              |
| Supabase                | Pro（每月 25 美元）                 | 8 GB 磁碟、每月 250 GB 流出、每月 10 美元運算額度、每日備份保留 7 天                     | 磁碟每 GB-月 0.125 美元、流出每 GB 0.09 美元                                          |

Supabase 運算規格（每月價格，Pro 的 10 美元額度可抵）：Micro 10 美元（直連 60 條）、Small 15 美元（90 條）、Medium 60 美元（120 條）、Large 110 美元（2 核心專用，160 條）、XL 210 美元（4 核心專用）、2XL 410 美元。PITR（時間點還原）另加每月 100 美元起。Micro 到 Medium 是共享 CPU，長時間高負載會用完突發額度。

## 3. 方案門檻：什麼時候要升級

| 門檻                     | 依本模型大約在            | 說明                                                                              |
| ------------------------ | ------------------------- | --------------------------------------------------------------------------------- |
| Hyperdrive Free 查詢上限 | 約 80 DAU                 | 每 DAU 每天約 1,220 句 SQL；每天 10 萬句就滿                                      |
| Workers Free 請求上限    | 約 630 DAU                | 每 DAU 每天約 157 次請求                                                          |
| Supabase Free 500 MB     | 100 DAU 約 2 個月         | 現行保存規則下每 DAU 每月約 2.6 MB                                                |
| Supabase Free 5 GB 流出  | 約 350 DAU（未含備份）    | 每 DAU 每月約 14 MB；每日備份另外會用掉大量流出（§7）                             |
| Supabase Pro 250 GB 流出 | 約 17,000 DAU（未含備份） | 含每日完整備份會提早很多（§7）                                                    |
| 運算規格                 | 見 §5 的建議欄            | 依尖峰 PostgreSQL CPU 推估，需要真實雲端測試確認（`PERFORMANCE_BENCHMARK.md` §6） |

結論：**公開上線就需要 Workers Paid 與 Supabase Pro**。Free 方案只適合內部測試；Hyperdrive 的每日查詢上限最先用完。

## 4. 各 DAU 的每月用量

| DAU    | Workers 請求／月 | 每天 SQL | 尖峰在線 | 尖峰每秒答題 | 尖峰每秒 SQL | 尖峰 PG CPU（本機核心當量） | 遊戲流出／月 |
| ------ | ---------------- | -------- | -------- | ------------ | ------------ | --------------------------- | ------------ |
| 100    | 47 萬            | 12 萬    | 6        | 1.2          | 24           | 0.005                       | 1.4 GB       |
| 500    | 235 萬           | 61 萬    | 30       | 5.9          | 119          | 0.02                        | 7.2 GB       |
| 1,000  | 471 萬           | 122 萬   | 60       | 12           | 239          | 0.04                        | 14 GB        |
| 5,000  | 2,355 萬         | 609 萬   | 300      | 59           | 1,194        | 0.22                        | 72 GB        |
| 10,000 | 4,710 萬         | 1,218 萬 | 600      | 118          | 2,387        | 0.45                        | 144 GB       |
| 50,000 | 2 億 3,550 萬    | 6,090 萬 | 3,000    | 588          | 11,936       | 2.2                         | 720 GB       |

連線：本機在 2,000 位模擬在線玩家、25 條連線時，同時處理中的連線最多 15 條、沒有鎖等待。建議的 Hyperdrive 上限 25 在 10,000 DAU（尖峰 600 人）以內應有餘裕；50,000 DAU 時要在雲端實測後再決定是否提高（同時要升級運算規格，才有更高的直連上限）。

## 5. 每月費用估算

兩種情境，備份都維持每日加密完整備份（Owner 2026-12-11 不核准改為每週）：

- **甲：改動前** — 出題紀錄 90 天、作答明細永久、限流全部在持久表。
- **乙：0028 起** — Owner 核准的三項變更（`DATA_RETENTION_POLICY.md`）。

**這是估算，不是量測**，假設見 §1。兩個 Supabase 專案目前都在 Free，以下是「公開上線改用 Pro 之後」的月費；Free 期間的實際帳單是 0，但 Free 的 500 MB 在 100 DAU 時約 55 天用完（甲約 50 天），因為前 30 天兩種情境的成長完全相同。

上線第 6 個月與第 12 個月的月費（美元，四捨五入）：

| DAU    | Workers | Supabase 方案＋運算 | Durable Objects（上限） | 第 6 個月 甲 | 第 6 個月 乙 | 第 12 個月 甲 | 第 12 個月 乙 |
| ------ | ------- | ------------------- | ----------------------- | ------------ | ------------ | ------------- | ------------- |
| 100    | 5       | 25（Micro）         | 4                       | **34**       | **34**       | **34**        | **34**        |
| 500    | 5       | 25（Micro）         | 5                       | **35**       | **35**       | **39**        | **36**        |
| 1,000  | 5       | 25（Micro）         | 7                       | **43**       | **41**       | **68**        | **62**        |
| 5,000  | 9       | 30（Small）         | 21                      | **185**      | **174**      | **311**       | **280**       |
| 10,000 | 17      | 75（Medium）        | 38                      | **403**      | **382**      | **655**       | **594**       |
| 50,000 | 81      | 225（XL）           | 176                     | **1,941**    | **1,836**    | **3,203**     | **2,898**     |

計算方式：

- Workers、Supabase 運算、Durable Objects 的算法與上一版相同（兩情境一樣）。若帳號因 Songla 已在 Workers Paid，5 美元與內含量是共用的。
- 磁碟：§6 的資料庫大小減 8 GB 內含，× 0.125。
- 流出：遊戲流出（每 DAU 每月約 14 MB）＋每日完整備份流出（§7），減 250 GB 內含，× 0.09。
- R2：備份壓縮檔（約資料庫的三成）＋作答封存檔，扣掉 10 GB 免費額度，× 0.0185。兩情境都在 1 到 8 美元之間。
- R2 cosmetic art (ASSET, ADR 0029; estimate, not measured on R2): one asset version is about 0.02 to 0.35 MB across its variants (registry targets), so 600 versions take under about 200 MB of the shared 10 GB and cost nothing extra. Writes are one Class A operation per new file at render time (a few thousand per catalog), and reads are Class B only on CDN cache misses because objects are immutable for a year; egress is free. The local backup mirrors the same bytes once and then only new hashes.
- 第 6 個月時作答封存還沒開始（要等局結束滿 180 天），差異只來自出題紀錄。
- Supabase Pro 預設開啟 Spend Cap：開著時超過內含量不會收費，而是被限制用量，對遊戲來說等於變慢或中斷。表中的超額費用是「關掉 Spend Cap」時的金額。

改善幅度：第 12 個月約少 6% 到 10%，DAU 越多越明顯。費用最大的一項仍是每日完整備份的流出量（§7），這是 Owner 選擇保留每日備份的結果，等流量優化與還原測試完成、有實際用量後再決定是否調整。

## 6. 資料庫大小：保存期限的影響

以 1.3 倍膨脹估算，單位 GB。**估算，不是量測。**

| DAU    | 6 個月 甲 | 6 個月 乙 | 12 個月 甲 | 12 個月 乙 | 24 個月 甲 | 24 個月 乙 | 24 個月時 R2 封存 |
| ------ | --------- | --------- | ---------- | ---------- | ---------- | ---------- | ----------------- |
| 100    | 1.6       | 1.5       | 3.1        | 2.7        | 5.9        | 5.1        | 0.1               |
| 500    | 8.1       | 7.5       | 15         | 14         | 30         | 26         | 0.7               |
| 1,000  | 16        | 15        | 31         | 27         | 60         | 51         | 1.3               |
| 5,000  | 81        | 75        | 153        | 136        | 297        | 257        | 6.5               |
| 10,000 | 162       | 150       | 306        | 272        | 595        | 514        | 13                |
| 50,000 | 811       | 751       | 1,532      | 1,358      | 2,974      | 2,571      | 65                |

- 6 個月時少約 7%（出題紀錄只留 30 天），12 個月時少約 11%，24 個月時少約 14%（作答明細移到 R2）。之後資料庫每月的成長速度少約 16%。
- 改善有限的原因：永久留下的部分以 `solo_question_plan`（每局整份題目計畫）最大，這一項不在 2026-12-11 的核准範圍內。

### 0029 起（丙）：題目計畫只保存到結算後 7 天

**估算，不是量測。** 以「乙」減去題目計畫的永久部分（每題 480 位元組 × 1.3），再加回 8 天窗口（7 天＋進行中，每題約 385 位元組 × 1.3，依本機量測的新格式比例換算）。

| DAU    | 6 個月 丙 | 12 個月 丙 | 24 個月 丙 | 窗口內的題目計畫 |
| ------ | --------- | ---------- | ---------- | ---------------- |
| 100    | 0.8       | 1.4        | 2.4        | 0.02             |
| 500    | 4.2       | 7.3        | 12         | 0.1              |
| 1,000  | 8.4       | 14         | 24         | 0.2              |
| 5,000  | 42        | 69         | 122        | 1.2              |
| 10,000 | 84        | 138        | 243        | 2.4              |
| 50,000 | 422       | 687        | 1,216      | 12               |

- 和「乙」相比，6 個月時約少 44%，12 個月約少 49%，24 個月約少 53%。題目計畫這一項不再隨累計局數成長，只隨每日局數成長。
- 每日完整備份讀出的資料量（§7）也按同樣比例減少。
- 剩下的永久成長主要是 `solo_runs`（玩家紀錄，保留）、帳本與報價、`stat_events`、`analytics.*`；其中報價、`stat_events`、`analytics.topic_answers` 的提案見 `DATA_RETENTION_POLICY.md` 最後一節。
- 停玩玩家的出題紀錄最多保留到 90 天，和改動前相同，不會因為「保留出題還會讀的列」而累積。
- 財務、退款、稽核、帳本與玩家戰績（`solo_runs`）都不刪。

## 7. 每日完整備份的流出量

`BACKUP_COST.md` 的備份容器每天用 `pg_dump` 讀出整個資料庫，流出量約為資料庫大小的五到七成，算在 Supabase 流出額度內。Owner 2026-12-11 決定：兩個專案都在 Free，Supabase 不提供自動每日備份，所以不能依賴內建備份，**維持每日加密備份與 R2 儲存**，也暫時不啟用計費的備份容器。上一版的「方案 I：改為每週」不採用。

| DAU    | 第 12 個月資料庫（乙） | 每日完整備份的月流出 | 加上遊戲流出後超出 Pro 內含的費用（乙） |
| ------ | ---------------------- | -------------------- | --------------------------------------- |
| 1,000  | 27 GB                  | 約 490 GB            | 約 23 美元                              |
| 5,000  | 136 GB                 | 約 2,440 GB          | 約 204 美元                             |
| 10,000 | 272 GB                 | 約 4,890 GB          | 約 430 美元                             |
| 50,000 | 1,358 GB               | 約 24,400 GB         | 約 2,240 美元                           |

資料庫越小，備份流出越少，所以保存期限的改善也直接降低這一項。另外資料庫超過約 1.5 GB 後，`basic` 容器的磁碟放不下傾印加還原測試（`BACKUP_COST.md` 已註明）。之後要調整時可考慮的方向（都需要 Owner 決定，沒有改程式）：財務表每天匯出、其他表降低頻率；或升級 Pro 後評估內建備份。

## 8. 寫入量（WAL）

本機量測（`PERFORMANCE_BENCHMARK.md` §8.2）：每次作答限流的 WAL 從約 211 位元組降到約 40 位元組，但整體每題 WAL 約 4.6–4.9 KB，所以 1,000 位模擬在線玩家時每題只少約 3%（4,721 → 4,581 位元組），500 人時量不出差異。Supabase 不直接依 WAL 計費；WAL 影響的是磁碟 I/O、複寫與未來 PITR 的保存量，所以這一項對月費的影響很小。

## 9. 不確定性與要先量的東西

| 項目                            | 影響                       | 怎麼量                                             |
| ------------------------------- | -------------------------- | -------------------------------------------------- |
| 每位玩家每天答題數              | 所有用量與費用等比例       | 上線後分析表 `analytics.topic_runs` 與 `solo_runs` |
| Workers 每請求實際 CPU          | Workers 費用               | Cloudflare Workers Metrics 的 CPU time             |
| 雲端資料庫每題 CPU              | 運算規格選擇               | `PERFORMANCE_BENCHMARK.md` §6 的獨立帳號雲端測試   |
| 對戰次數與 DO 實際 GB-秒        | DO 費用（表中是上限）      | Cloudflare DO Metrics                              |
| 尖峰比例                        | 運算規格與連線數           | Supabase 與 Hyperdrive 的每小時圖表                |
| Songla 與其他專案已用的共用額度 | Workers、R2 免費額度剩多少 | Cloudflare 帳單頁                                  |

## 10. 最終資料最小化：四情境比較（Owner 2026-12-12 §12）

**全部是估算，不是量測，也不是雲端壓測結果。** 沒有在共用 Cloudflare 帳號或 Supabase 上跑過任何流量；表中沒有任何一列代表「已驗證可支援」該人數。重算：`python3 tools/capacity/model.py`（純 Python，不連資料庫）。

### 四個情境

| 代號 | 名稱          | 保存方式                                                                                                                                                                                                                                                                            |
| ---- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A    | 原始          | 出題紀錄 90 天，其他全部永久                                                                                                                                                                                                                                                        |
| B    | 0028          | 出題紀錄 30 天；單人作答明細 180 天後封存到 R2；作答限流改 UNLOGGED 1 小時                                                                                                                                                                                                          |
| C    | 0029          | B ＋ 單人題目計畫結算後 7 天刪除                                                                                                                                                                                                                                                    |
| D    | 本 PR（0030） | 單人作答明細與題目計畫結算後 7 天刪除、**不封存到 R2**；過期未用報價 7 天；過期每日計數 8 天；`stat_events` 30 天；一般鎖定事件 90 天；已結束房間 30 天；對戰計畫 7 天；投影 outbox 確認後 14 天；分析明細 30 天後只留每日彙總；已結束經典局刪除進行中的引擎狀態；備份多留每週 8 份 |

### 假設（每一項都會直接改變結果）

| 項目                      | 數值                                                                                                    | 來源                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 每位 DAU 每天答題         | 60 題                                                                                                   | 假設                                                                      |
| 主題模式占答題比例        | 30%                                                                                                     | 假設（分析明細只寫主題局）                                                |
| 排位對戰                  | 每位 DAU 每天 0.6 場                                                                                    | 假設（20% DAU × 3 場）                                                    |
| 每表每題位元組            | §1 的本機量測；`solo_runs` 經典局壓縮後約少 30 位元組                                                   | 本機量測：569 局經典局壓縮後資料少 8%（`DATA_MINIMIZATION_REPORT.md` §2） |
| 對戰計畫                  | 原本每場約 6 KB，精簡後約 1.5 KB                                                                        | **假設**（本機負載資料沒有對戰，未量測）                                  |
| 每日彙總 `question_daily` | 每天最多 9,000 列、每列約 300 位元組                                                                    | 假設（活躍題目變體 × 作答方式 × 難度 × 對象）                             |
| 膨脹                      | 1.3 倍                                                                                                  | 假設                                                                      |
| 索引占比                  | 40%                                                                                                     | 假設；量測值本來就含索引，這欄只是拆開看                                  |
| 每題 WAL                  | A 4,721、其他 4,581 位元組；每刪一列再加約 100 位元組                                                   | 本機量測（`PERFORMANCE_BENCHMARK.md` §8.2）＋假設                         |
| 備份                      | 每日 14 份＋每月 6 份（D 再加每週 8 份，其中 2 份與每日重疊）；壓縮後約資料庫三成；每天讀出約資料庫六成 | `BACKUP_COST.md` 的量級                                                   |
| Workers、Hyperdrive、DO   | 每 DAU 每天 157 個請求、1,220 句 SQL；每請求 CPU 2 ms（未量測）；DO 用上一版上限                        | §1、§5                                                                    |
| Supabase 運算規格         | 1k 以下 Micro、5k Small、10k Medium、50k XL、100k 2XL                                                   | **假設**，要用獨立帳號雲端測試確認                                        |
| 價格                      | §2（2026-12-10/11 讀取）                                                                                | 官方定價頁                                                                |

<!-- generated: capacity -->
<!-- generated by tools/capacity/model.py; estimates, not measurements -->

### A. 遊戲資料庫大小（GB，含索引與 1.3 倍膨脹）

| DAU     | 月  | A 原始 | B 0028 | C 0029 | D 本 PR | D 其中索引 | D 比 A 少 |
| ------- | --- | ------ | ------ | ------ | ------- | ---------- | --------- |
| 100     | 1   | 0.36   | 0.36   | 0.27   | 0.23    | 0.09       | 36%       |
| 100     | 3   | 1.07   | 0.95   | 0.63   | 0.43    | 0.17       | 59%       |
| 100     | 6   | 1.96   | 1.83   | 1.18   | 0.72    | 0.29       | 63%       |
| 100     | 12  | 3.73   | 3.38   | 2.04   | 1.29    | 0.52       | 65%       |
| 100     | 24  | 7.29   | 6.47   | 3.76   | 2.44    | 0.98       | 67%       |
| 1,000   | 1   | 3.59   | 3.58   | 2.68   | 2.21    | 0.88       | 38%       |
| 1,000   | 3   | 11     | 9.50   | 6.32   | 4.02    | 1.61       | 62%       |
| 1,000   | 6   | 20     | 18     | 12     | 6.56    | 2.63       | 66%       |
| 1,000   | 12  | 37     | 34     | 20     | 12      | 4.66       | 69%       |
| 1,000   | 24  | 73     | 65     | 38     | 22      | 8.74       | 70%       |
| 5,000   | 1   | 18     | 18     | 13     | 11      | 4.25       | 41%       |
| 5,000   | 3   | 54     | 47     | 32     | 19      | 7.52       | 65%       |
| 5,000   | 6   | 98     | 92     | 59     | 30      | 12         | 69%       |
| 5,000   | 12  | 187    | 169    | 102    | 53      | 21         | 72%       |
| 5,000   | 24  | 364    | 323    | 188    | 99      | 40         | 73%       |
| 10,000  | 1   | 36     | 36     | 27     | 21      | 8.45       | 41%       |
| 10,000  | 3   | 107    | 95     | 63     | 37      | 15         | 65%       |
| 10,000  | 6   | 196    | 183    | 118    | 60      | 24         | 69%       |
| 10,000  | 12  | 373    | 338    | 204    | 105     | 42         | 72%       |
| 10,000  | 24  | 729    | 647    | 376    | 195     | 78         | 73%       |
| 50,000  | 1   | 179    | 179    | 134    | 105     | 42         | 41%       |
| 50,000  | 3   | 535    | 475    | 316    | 185     | 74         | 65%       |
| 50,000  | 6   | 979    | 917    | 588    | 297     | 119        | 70%       |
| 50,000  | 12  | 1,867  | 1,690  | 1,019  | 520     | 208        | 72%       |
| 50,000  | 24  | 3,644  | 3,234  | 1,880  | 967     | 387        | 73%       |
| 100,000 | 1   | 359    | 358    | 268    | 210     | 84         | 41%       |
| 100,000 | 3   | 1,070  | 950    | 632    | 370     | 148        | 65%       |
| 100,000 | 6   | 1,959  | 1,835  | 1,176  | 593     | 237        | 70%       |
| 100,000 | 12  | 3,735  | 3,379  | 2,038  | 1,039   | 416        | 72%       |
| 100,000 | 24  | 7,287  | 6,468  | 3,760  | 1,931   | 772        | 74%       |

### B. 第 12 個月的每日寫入、刪除與 WAL（GB／天）

| DAU     | A 新增 | A 刪除 | A WAL | D 新增 | D 刪除 | D WAL | D 淨成長 |
| ------- | ------ | ------ | ----- | ------ | ------ | ----- | -------- |
| 100     | 0.01   | 0.00   | 0.03  | 0.01   | 0.01   | 0.03  | 0.00     |
| 1,000   | 0.11   | 0.03   | 0.30  | 0.09   | 0.07   | 0.33  | 0.02     |
| 5,000   | 0.53   | 0.15   | 1.51  | 0.46   | 0.36   | 1.65  | 0.10     |
| 10,000  | 1.05   | 0.30   | 3.01  | 0.91   | 0.72   | 3.29  | 0.19     |
| 50,000  | 5.26   | 1.52   | 15    | 4.54   | 3.60   | 16    | 0.94     |
| 100,000 | 11     | 3.04   | 30    | 9.08   | 7.20   | 33    | 1.88     |

### C. R2：作答封存與備份（GB）

| DAU     | 月  | B／C 作答封存 | A 備份 | C 備份 | D 備份 |
| ------- | --- | ------------- | ------ | ------ | ------ |
| 100     | 12  | 0.04          | 21     | 11     | 9.49   |
| 100     | 24  | 0.13          | 42     | 22     | 18     |
| 1,000   | 12  | 0.44          | 205    | 113    | 86     |
| 1,000   | 24  | 1.32          | 419    | 217    | 165    |
| 5,000   | 12  | 2.22          | 1,027  | 566    | 391    |
| 5,000   | 24  | 6.60          | 2,093  | 1,083  | 748    |
| 10,000  | 12  | 4.44          | 2,054  | 1,132  | 772    |
| 10,000  | 24  | 13            | 4,186  | 2,166  | 1,477  |
| 50,000  | 12  | 22            | 10,272 | 5,660  | 3,823  |
| 50,000  | 24  | 66            | 20,930 | 10,829 | 7,306  |
| 100,000 | 12  | 44            | 20,544 | 11,320 | 7,636  |
| 100,000 | 24  | 132           | 41,859 | 21,658 | 14,593 |

### D. 與保存期限無關的用量（每月）

| DAU     | Workers 請求 | Hyperdrive 查詢 | Workers 美元 | Durable Objects 美元（上限） | 運算規格（假設） |
| ------- | ------------ | --------------- | ------------ | ---------------------------- | ---------------- |
| 100     | 0.5 百萬     | 3.7 百萬        | 5            | 4                            | Micro            |
| 1,000   | 4.8 百萬     | 37.1 百萬       | 5            | 7                            | Micro            |
| 5,000   | 23.9 百萬    | 185.4 百萬      | 10           | 21                           | Small            |
| 10,000  | 47.7 百萬    | 370.9 百萬      | 18           | 38                           | Medium           |
| 50,000  | 238.6 百萬   | 1,854.4 百萬    | 83           | 176                          | XL               |
| 100,000 | 477.3 百萬   | 3,708.8 百萬    | 164          | 348                          | 2XL              |

### E. 每月費用（美元；Supabase Pro、Workers Paid、關閉 Spend Cap 時）

| DAU     | 月  | A 原始 | B 0028 | C 0029 | D 本 PR | D 其中備份流出 | D 比 A 少 |
| ------- | --- | ------ | ------ | ------ | ------- | -------------- | --------- |
| 100     | 6   | 34     | 34     | 34     | 34      | 0              | 0%        |
| 100     | 12  | 34     | 34     | 34     | 34      | 0              | 1%        |
| 100     | 24  | 34     | 34     | 34     | 34      | 0              | 1%        |
| 1,000   | 6   | 51     | 49     | 38     | 38      | 0              | 26%       |
| 1,000   | 12  | 84     | 78     | 53     | 39      | 0              | 54%       |
| 1,000   | 24  | 151    | 136    | 85     | 56      | 15             | 63%       |
| 5,000   | 6   | 225    | 213    | 152    | 100     | 33             | 55%       |
| 5,000   | 12  | 392    | 359    | 233    | 144     | 71             | 63%       |
| 5,000   | 24  | 725    | 649    | 395    | 232     | 146            | 68%       |
| 10,000  | 6   | 484    | 461    | 338    | 233     | 88             | 52%       |
| 10,000  | 12  | 817    | 751    | 501    | 319     | 163            | 61%       |
| 10,000  | 24  | 1,484  | 1,331  | 824    | 492     | 311            | 67%       |
| 50,000  | 6   | 2,343  | 2,228  | 1,616  | 1,085   | 528            | 54%       |
| 50,000  | 12  | 4,012  | 3,681  | 2,428  | 1,512   | 894            | 62%       |
| 50,000  | 24  | 7,347  | 6,581  | 4,046  | 2,366   | 1,627          | 68%       |
| 100,000 | 6   | 4,680  | 4,450  | 3,226  | 2,163   | 1,077          | 54%       |
| 100,000 | 12  | 8,018  | 7,355  | 4,849  | 3,016   | 1,809          | 62%       |
| 100,000 | 24  | 14,688 | 13,156 | 8,086  | 4,721   | 3,273          | 68%       |

<!-- /generated: capacity -->

### 怎麼讀

- 資料庫大小：D 在第 12 個月約比 A 少七成、比 C 少約一半。剩下的永久成長主要是 `solo_runs`（玩家戰績）、帳本與扣額度、已使用的報價（財務紀錄，保留）、對戰結果與 `analytics.topic_runs`。
- D 的每日刪除量接近每日新增量（第 12 個月淨成長約為新增的兩成），代表大部分資料進入「固定窗口」，不再隨時間累積。
- WAL：D 每天多出刪除的 WAL（約一成），但 Supabase 不直接按 WAL 收費；影響的是磁碟 I/O 與未來 PITR。清理以小批次執行，避免尖峰。
- R2：D 沒有作答封存；備份因資料庫變小而減少，雖然多了每週 8 份，總量仍比 C 少約三成。
- 費用：D 在第 12 個月約比 A 少六成。最大的一項仍是每日完整備份的流出量（約占 D 的一半以上），這是 Owner 選擇保留每日備份的結果。
- DAU 100 時四個情境都在內含量內，費用相同；差異從 DAU 1,000 第 12 個月開始出現。
- 與保存期限無關的 Workers、Hyperdrive、DO 用量在四個情境相同。

## 2026Q4 改版的影響

- 沒有新增付費服務。AdMob 與兩家商店的購買驗證不另外收費，廣告驗簽金鑰快取在 Worker 記憶體。
- 新增寫入：每次看廣告 1 列 `ad_sessions` + 1 列帳本；每天每位活躍玩家最多約 12 次廣告。以 DAU 1,000、平均每天 3 次估算，
  每天約 3,000 列 session、每列不到 300 bytes；0034 的 90 天清除上線後穩定在約 0.1 GB（已計入 §11）。
- 每週補給、今日進度、月卡每日領取各是一筆帳本列，量級與現有每日獎勵相同。

## 11. 整合分支的容量與費用（Owner 2026-12-12 §14）

由 `python3 tools/capacity/model_q4.py` 產生（純計算，不連資料庫、不連網路）。每個數字的標籤：

- **MEASURED**：本分支本機量測（PostgreSQL 16，經 2 ms 延遲代理）。每題往返與流出、開局與結算的成本來自 `docs/benchmarks/2026q4-solo-integrated-rtt2.json`；每列大小來自 `model_v2.py`。不是 Workers、Hyperdrive 或 Supabase 上的量測。
- **SIMULATED**：本表用 MEASURED 成本乘上 ASSUMED 玩家行為算出的數字（下表所有用量、大小與費用）。
- **OFFICIAL**：官方定價頁的價格與限制。Supabase 與 Hyperdrive 於 2026-12-12 重新讀取，Workers 與 Durable Objects 於 2026-12-11、R2 於 2026-12-10 讀取。價格以官方頁面為準。
- **ASSUMED**：玩家行為（題數、MAU 比、廣告與對戰次數）、其他請求每天 25 次、每個 Workers 請求 2 ms CPU、Supabase 運算規格（Micro 到 2XL，需要在獨立帳號壓測後才能定）。
- **UNVERIFIED**：Cloudflare 帳號同時跑 Songla，免費額度（Workers 每天 10 萬請求、Hyperdrive 每天 10 萬查詢、R2 10 GB）是兩邊共用，Songla 已經用掉多少我無法查證。實際天花板會比表 B 更低。

保存規則：每位玩家單人與對戰各留最新 20 筆且不超過 30 天、作答明細 7 天、題目統計 30 天後彙總（0031/0032），廣告 session 90 天（0034），已刪除帳號的補給列清除（0035）。備份是 Owner 方案 A：每天從 Owner 的 Windows 電腦做一次完整 dump，所以每天會從 Supabase 讀出一次整個資料庫，算進流出量。

> 帳號方案：`OWNER_SETUP_REQUIRED.md` 進度表記錄 Workers Paid 已在 2026-12-11 開通（以 Cloudflare 後台為準）。
> 在 Workers Paid 上，下表 C 裡「Hyperdrive 每天 10 萬查詢」與「Workers 每天 10 萬請求」兩列不適用，超出部分改成按量計費
> （表 D 已計入 Workers 5 美元起）。最先碰到的上限仍是 Supabase Free 的每月 5 GB 流出。

<!-- generated: capacity-q4 -->

<!-- generated by tools/capacity/model_q4.py; SIMULATED from MEASURED per-request costs and ASSUMED players; prices OFFICIAL as dated in the script -->

### A. 三個情境的假設（ASSUMED）與每位 DAU 每天的用量（SIMULATED）

| 情境 | 每人每天題數 | MAU÷DAU | 每人每天看廣告 | 每人每天對戰 | Hyperdrive 查詢 | Workers 請求 | 資料庫流出 KB |
| ---- | ------------ | ------- | -------------- | ------------ | --------------- | ------------ | ------------- |
| 低   | 20           | 3       | 1              | 0.3          | 285             | 73           | 245           |
| 中   | 40           | 5       | 3              | 0.6          | 498             | 123          | 441           |
| 高   | 60           | 10      | 6              | 1.0          | 716             | 175          | 637           |

### B. 免費方案的天花板（大約在多少 DAU 用完；SIMULATED，限制為 OFFICIAL）

| 限制                                  | 低    | 中  | 高  |
| ------------------------------------- | ----- | --- | --- |
| Hyperdrive 每天 10 萬查詢             | 351   | 201 | 140 |
| Workers 每天 10 萬請求                | 1,370 | 813 | 571 |
| Supabase 500 MB（第 12 個月）         | 170   | 86  | 54  |
| Supabase 每月 5 GB 流出（含每日備份） | 81    | 42  | 27  |

### C. 遊戲資料庫大小（GB，SIMULATED）

| DAU     | 情境 | 第 1 月 | 第 3 月 | 第 6 月 | 第 12 月 | 第 24 月 |
| ------- | ---- | ------- | ------- | ------- | -------- | -------- |
| 100     | 低   | 0.08    | 0.14    | 0.20    | 0.30     | 0.51     |
| 100     | 中   | 0.15    | 0.27    | 0.38    | 0.58     | 1.00     |
| 100     | 高   | 0.24    | 0.46    | 0.61    | 0.93     | 1.55     |
| 1,000   | 低   | 0.79    | 1.45    | 1.96    | 3.00     | 5.07     |
| 1,000   | 中   | 1.51    | 2.62    | 3.55    | 5.40     | 9.12     |
| 1,000   | 高   | 2.30    | 4.27    | 5.51    | 7.98     | 12.93    |
| 10,000  | 低   | 7.31    | 12.64   | 16.01   | 22.75    | 36.23    |
| 10,000  | 中   | 14.12   | 23.29   | 29.70   | 42.51    | 68.14    |
| 10,000  | 高   | 22.07   | 39.84   | 49.33   | 68.29    | 106.22   |
| 50,000  | 低   | 36.11   | 61.91   | 77.47   | 108.61   | 170.89   |
| 50,000  | 中   | 70.18   | 115.16  | 145.91  | 207.42   | 330.44   |
| 50,000  | 高   | 109.94  | 197.94  | 244.07  | 336.33   | 520.86   |
| 100,000 | 低   | 72.11   | 123.49  | 154.31  | 215.94   | 339.22   |
| 100,000 | 中   | 140.25  | 230.00  | 291.19  | 413.56   | 658.32   |
| 100,000 | 高   | 219.76  | 395.57  | 487.51  | 671.39   | 1,039.15 |

### D. 每月費用（美元，SIMULATED；Free＝全部在免費額度內；規格為 ASSUMED）

| DAU     | 情境 | 第 1 月 | 第 3 月 | 第 6 月 | 第 12 月 | 第 24 月 | 第 12 月方案 | 第 12 月流出 GB |
| ------- | ---- | ------- | ------- | ------- | -------- | -------- | ------------ | --------------- |
| 100     | 低   | 0       | 0       | 0       | 32       | 32       | Micro        | 6               |
| 100     | 中   | 0       | 34      | 34      | 34       | 34       | Micro        | 12              |
| 100     | 高   | 36      | 36      | 36      | 36       | 36       | Micro        | 19              |
| 1,000   | 低   | 33      | 34      | 34      | 34       | 34       | Micro        | 62              |
| 1,000   | 中   | 37      | 37      | 37      | 38       | 38       | Micro        | 112             |
| 1,000   | 高   | 42      | 42      | 42      | 43       | 44       | Micro        | 165             |
| 10,000  | 低   | 104     | 110     | 117     | 130      | 156      | Medium       | 489             |
| 10,000  | 中   | 143     | 160     | 173     | 197      | 246      | Medium       | 909             |
| 10,000  | 高   | 194     | 228     | 246     | 283      | 356      | Medium       | 1,439           |
| 50,000  | 低   | 431     | 481     | 511     | 571      | 690      | XL           | 2,354           |
| 50,000  | 中   | 638     | 724     | 783     | 901      | 1,138    | XL           | 4,454           |
| 50,000  | 高   | 885     | 1,054   | 1,143   | 1,320    | 1,675    | XL           | 7,104           |
| 100,000 | 低   | 858     | 957     | 1,016   | 1,135    | 1,372    | 2XL          | 4,685           |
| 100,000 | 中   | 1,269   | 1,441   | 1,559   | 1,794    | 2,264    | 2XL          | 8,884           |
| 100,000 | 高   | 1,761   | 2,099   | 2,276   | 2,629    | 3,336    | 2XL          | 14,184          |

### E. 第 12 個月費用拆分（中情境，美元，SIMULATED）

| DAU     | Workers | Supabase | Durable Objects（上限） | R2 備份 | 合計  |
| ------- | ------- | -------- | ----------------------- | ------- | ----- |
| 100     | 5       | 25       | 4                       | 0.00    | 34    |
| 1,000   | 5       | 25       | 7                       | 0.65    | 38    |
| 10,000  | 14      | 139      | 38                      | 6.42    | 197   |
| 50,000  | 65      | 628      | 176                     | 32.05   | 901   |
| 100,000 | 129     | 1,253    | 348                     | 64.08   | 1,794 |

<!-- /generated: capacity-q4 -->

### 怎麼讀

- 免費方案最早被用完的是 **Supabase 每月 5 GB 流出**：中情境約 DAU 40 就會超過，主因是每天整份資料庫的備份讀取。其次是 Hyperdrive 每天 10 萬查詢（中情境約 DAU 200）。這兩個門檻表示：只要有穩定玩家，就要規劃 Supabase Pro（25 美元起）與 Workers Paid（5 美元起）。
- DAU 1,000 以內，每月約 33–44 美元，幾乎全是兩個方案的月費。DAU 1 萬約 100–360 美元，主要多在 Supabase 運算規格與流出量。DAU 10 萬約 860–3,300 美元。
- Durable Objects 一欄是上限估計（`model.py` 的 `do_usd`，按對戰次數縮放），對戰少時會更低。
- 若要讓免費方案撐久一點，可以把每日完整備份改成每週完整加每日只備份帳本與玩家資料。這會改變 Owner 已確認的備份方案（RPO 從 24 小時變長），所以我沒有改，只列在 `OWNER_FINAL_CHECKLIST.md` 當作選項。
- 表中沒有任何一列代表「已驗證可支援」。上線兩週後要用 `PRODUCTION_MONITORING.md` 的實際數字替換 ASSUMED 欄位，再重跑此腳本。

## V4 provider inputs reviewed on 2026-12-13

Cloudflare R2 Standard storage is currently $0.015/GB-month. New pay-as-you-go subscriptions from January 1, 2027 pay $0.0185/GB-month. Existing pre-January pay-as-you-go subscriptions transition on March 15, 2027. Standard Class A/B operations are $4.50/$0.36 per million over included usage. Internet egress is free, with separate storage, operation and Worker costs. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)

Workers Standard includes 10 million requests and 30 million CPU milliseconds monthly. Overages are $0.30 and $0.02 per million respectively. Paid DO includes 1 million requests and 400,000 GB-seconds, plus separate storage dimensions. Hyperdrive Free includes 100,000 queries per day; paid query count is unlimited under the pricing schedule. Account totals can include Songla. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) · [Hyperdrive pricing](https://developers.cloudflare.com/hyperdrive/platform/pricing/)

Supabase Free includes 500 MB of database size per project and 5 GB of uncached egress plus a separate 5 GB cached allowance per organization. Pro includes 8 GB of provisioned disk per project and 250 GB of uncached egress per organization; overage rates are $0.125/GB-month for gp3 disk and $0.09/GB uncached egress where billing is enabled. Logical database size and physical disk allocation need separate tracking. [Supabase billing](https://supabase.com/docs/guides/platform/billing-on-supabase) · [Disk size](https://supabase.com/docs/guides/platform/manage-your-usage/disk-size) · [Egress](https://supabase.com/docs/guides/platform/manage-your-usage/egress)

These official inputs update the assumptions for the next projection run. The baseline tables above retain their original scenario assumptions.

## V4 content, media and shared-usage projections

[60 modeled projections](benchmarks/dbopt-v4-cost-projections.csv) cover 100, 1,000, 10,000, 50,000 and 100,000 DAU at months 1, 6, 12 and 24. Regenerate with `python3 tools/capacity/model_v4.py --write`, or pipe the script output to compare alternate shared Workers traffic using `--shared-worker-requests` and `--shared-worker-cpu-ms`. The checked-in scenario uses zero shared usage as a reference because Songla usage was unavailable. R2 and DO allowances are also account-wide; verify shared usages before relying on a remaining allowance. Supabase egress and MAU counters combine both projects in the organization. Subject to spend cap, the overage estimates show the rates if overages can be billed.

| Scenario | Question count at months 1 / 24 | Variants/question | Image share and average size | Releases/month | Cold starts | Public edge hits |
| -------- | ------------------------------- | ----------------: | ---------------------------- | -------------: | ----------: | ---------------: |
| Low      | 6,000 / 29,000                  |                 1 | 5% at 100 KB                 |              1 |          5% |              95% |
| Medium   | 15,000 / 130,000                |               1.5 | 15% at 160 KB                |              4 |         20% |              85% |
| High     | 90,000 / 1,000,000              |                 2 | 35% at 250 KB                |             12 |         60% |              60% |

The scenarios hold DAU constant. They inherit the older retention assumptions and model existing duplicated release snapshots, not an activated V3 policy or future deduplication. Cold transfer scales with matching variants, calibrated to the selection wire benchmark's packing. That assumption is sensitive to distribution, release reuse, start-cache churn and the 60,000-row admission limit. Content metadata row sizes and physical disk headroom are assumptions. Daily full backups add estimated origin transfer of 65% of combined logical game/CMS allocation per run, and compression affects modeled R2 storage separately. Worker/DO CPU, SQLite rows, public cache hits, monthly readers and cloud compute are estimates.

Organization uncached egress is the first modeled Free constraint across the three workloads when tracking a new deployment over time; the low scenario at 100 DAU starts within modeled quotas. High snapshots also rapidly exceed the game database quota on content growth alone. The model excludes taxes, paid account changes, Cloudflare CMS container compute, provider-specific retries/background maintenance, verified traffic from other projects, and staffing costs. It is a workload sensitivity exercise, not a monthly invoice or a capacity certification.

## 12. 經濟帳本：10 萬名每日活躍玩家（2026-12-23）

本機用 40 萬列實測（含索引）：`economy.ledger` 每列 382 位元組、`economy.play_credit_ledger` 每列 338 位元組。假設每人每天 8 筆柯基幣或汪鑽、5 筆靈感：

| 每日活躍玩家 | 每天新增 | 每月    | 一年   | 一年後的磁碟費（每 GB-月 0.125 美元） |
| ------------ | -------- | ------- | ------ | ------------------------------------- |
| 1,000        | 4.7 MB   | 0.14 GB | 1.7 GB | 含在 Pro 的 8 GB 內                   |
| 10,000       | 47 MB    | 1.4 GB  | 17 GB  | 約每月 1 美元                         |
| 100,000      | 475 MB   | 14 GB   | 173 GB | 約每月 21 美元                        |

- 寫入量 130 萬列／天，平均每秒 15 列，尖峰估每秒 100 列左右。玩家讀餘額只讀 `economy.wallets` 一列，不掃帳本，所以帳本變大不會讓遊戲變慢；受影響的是備份時間與磁碟。
- 2026-12-23 起兩張帳本會到期（ADR 0044）：儲值、月卡與退款永久保存，其他汪鑽 120 天、其他柯基幣與靈感 14 天。上表是不刪除時的數字；10 萬名每日活躍玩家時，會到期的列停在約 11 GB；永久保存的列以 2,000 名月卡玩家每天領一次估算，一年約增加 0.4 GB。
- 後台的每日經濟彙總另外保存 730 天。
