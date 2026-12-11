# 待 Owner 決定的事項（2026-12-11）

每一項都有一頁 ADR，這裡是一段話的摘要與建議。表格中的「狀態」只有 Owner 能改成「已核准」或「已拒絕」。
在 Owner 決定之前，程式維持目前寫在「現況」欄的行為。

| #   | 事項                                                                       | 現況                                                                                                | 建議                                                                             | 狀態       |
| --- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------- |
| 1   | [ADR 0009](adr/0009-rtt-fairness-gate.md) 網路延遲公平性                   | 模擬結果：0 vs 600 ms 延遲時，選擇題勝率差 5.39 pp、打字 5.20 pp，超過 5 pp 門檻；100–300 ms 都通過 | 上線先用選項 1：600 ms 視為跨區，不開排位；用實際網路量測再決定是否調整加分      | 待決定     |
| 2   | [ADR 0011](adr/0011-expo-development-client.md) Expo development client    | 已加入 `expo-dev-client 58.0.22`，本機 Android debug build 可用                                     | 核准；iPhone 建置需要 Apple 帳號（`OWNER_SETUP_REQUIRED.md` #6）                 | 待核准     |
| 3   | [ADR 0012](adr/0012-windows-development-auth.md) Windows 本機登入          | 本機用兩個 sandbox 帳號與自簽 JWT；正式環境仍走 Supabase                                            | 核准，僅限開發環境                                                               | 待核准     |
| 4   | [ADR 0013](adr/0013-v15-local-verification-owner-gates.md) v1.5 規則與權限 | 排行資格、壓力測驗資格、好友房計分維持原本規則；提案分支 `proposal/v15-room-rules` 不在 GitHub      | 請把提案分支推上 GitHub 或提供匯出，才能審閱                                     | 待提供資料 |
| 5   | [ADR 0014](adr/0014-idempotency-scope.md) Idempotency-Key 範圍             | 六個動到金錢、點數、道具或結果的路由要求此標頭；其他用 revision、requestId 或天然冪等               | 選項 1：縮小 AGENTS.md 不變式 6 的文字，並補四個重送測試                         | 待決定     |
| 6   | [ADR 0015](adr/0015-ranked-handoff-stabilization.md) 排位交接與連線憑證    | 30 秒單次使用的 WebSocket 票證、配對時再檢查開放時段、交接先存檔                                    | 核准後在 staging 以兩台裝置驗證；部署順序 API 與 realtime 要一起                 | 待核准     |
| 7   | WebSocket 票證 60 秒 → 30 秒                                               | 程式已是 30 秒（`WS_TICKET_TTL_MS`）；原企劃寫 60 秒，重連前 App 會換新票證                         | 核准 30 秒                                                                       | 待核准     |
| 8   | [ADR 0016](adr/0016-brand-icon-and-splash.md) App 圖示、啟動畫面、名稱     | 使用 Owner 提供的柯基圖示，名稱「QuizMan 考考你」                                                   | 請確認圖示的著作權歸屬（`ASSET_RIGHTS.md`）                                      | 待確認權利 |
| 9   | [ADR 0017](adr/0017-question-version-identity.md) 題目版本識別             | 已實作：內容改了就是新版本 id；舊 id 配新內容會被拒絕                                               | 工程決定，不影響金錢、排名、權限；僅供知悉                                       | 已實作     |
| 10  | 打字答案保存 30 天                                                         | 單人打字答案 30 天後清空，刪帳時立即清空（KI-SEC-04）                                               | 請確認 30 天符合隱私政策；若要改天數，改 `TYPED_ANSWER_RETENTION_DAYS`           | 待確認     |
| 11  | 成就與里程碑獎勵                                                           | 全部 `reward: null`，解鎖只記錄、不發幣                                                             | 請決定每個成就／里程碑是否給獎勵與每月預算（`ACHIEVEMENTS.md`、`MILESTONES.md`） | 待決定     |
| 12  | 成就名稱與門檻                                                             | 15 個成就、4 組里程碑為提案                                                                         | 請審閱名稱、稀有度、門檻；之後要不要搬到 Directus 管理（NEW-PROF-09）            | 待審閱     |
| 13  | 被作廢的對局是否從戰績扣回                                                 | 目前不扣（作廢流程尚未實作）                                                                        | 作廢時寫一筆負向修正（`PLAYER_STATISTICS.md`）                                   | 待決定     |
