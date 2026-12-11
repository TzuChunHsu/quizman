# PR 與分支整理（2026-12-11）

這份是盤點與建議，**沒有合併任何 PR**。合併、關閉或改 base 都需要 Owner 決定。

## 分支關係

```
main 0c14cff ← dev/windows-local-verification 6f6c80b ← audit/v15-stabilization 72f8947 ← work/v15-phase2-handoff
```

四條分支是一直線，沒有分岔，所以依序合併不會有衝突。`work/v15-phase2-handoff` 是這次交接開發的工作分支，
從 `72f8947` 開出，所有新提交都在上面（見 `docs/STABILIZATION_PHASE_2_REPORT.md`）。

## 開著的 PR

| PR  | 內容                                     | 方向              | 狀態                                           | 建議                                                          |
| --- | ---------------------------------------- | ----------------- | ---------------------------------------------- | ------------------------------------------------------------- |
| #8  | Windows 本機開發環境                     | dev → main        | **已合併** 2026-12-11（`6a42e94`）             | Owner 指示，第 2 步                                           |
| #9  | v1.5 配對與即時對戰穩定化                | audit → dev       | **已合併** 2026-12-11（`72f79cf`）             | Owner 指示，第 1 步                                           |
| #1  | Postgres 16 → 18（infra/dev）            | dependabot → main | CI 在 format:check 失敗（main 的 README 格式） | **暫緩**：大版本升級，需另外驗證遷移與 Supabase 版本一致      |
| #2  | Postgres 16 → 18（infra/directus）       | dependabot → main | 同上                                           | **暫緩**，與 #1 一起決定                                      |
| #3  | vitest 4 → 5（mobile）                   | dependabot → main | 同上                                           | 單獨處理：大版本，需跑 mobile 測試                            |
| #4  | react-native-reanimated 4.7.1 → 4.8.1    | dependabot → main | `npm ci` 失敗：需要 react-native-worklets 0.14 | 等 Expo SDK 58 支援的版本；不要單獨合併                       |
| #5  | react + @types/react                     | dependabot → main | 需與 #6 同時                                   | 與 #6 合成一次升級                                            |
| #6  | react-dom 19.3.0 → 19.3.1                | dependabot → main | 單獨會讓 `npm ci` 失敗（需要 react 19.3.1）    | 與 #5 合成一次升級                                            |
| #7  | react-native-gesture-handler 3.3 → 3.5.1 | dependabot → main | 未逐一驗證                                     | 先在本機跑 `npx expo install --check`，確認 SDK 58 支援再合併 |

所有 dependabot PR 的 CI 失敗原因相同：`main` 上的 README 沒有通過 prettier。`main` 合併 #8 之後再 rebase，
這個失敗就會消失。

2026-12-11 依 Owner 指示合併 #9、#8。合併前在本機對合併後的同一份程式（tree `a96a408`）跑了 format、lint、
typecheck、`pnpm test`、`pnpm test:db`、mobile tsc 與 vitest，全部通過。GitHub Actions 沒有啟動，原因是帳戶付款失敗或
用量上限（GitHub 的訊息：recent account payments have failed or your spending limit needs to be increased），需要
Owner 到 GitHub 的 Billing 處理；在那之前所有 PR 都不會有 CI 結果。

## 建議合併順序

1. #9（audit → dev）：把 phase 1 穩定化併進 dev。
2. #8（dev → main）：Windows 開發環境與穩定化一起進 main。合併前請先讓 CI 跑一次（移除 `[skip ci]` 或手動觸發）。
3. **已完成** 2026-12-11：Owner 指示不開 PR，`work/v15-phase2-handoff` 在本機跑完全套測試後直接快轉推上 `main`
   （`3b37b6e`，沒有改寫歷史）。內含資料庫遷移 0009–0019，套用到 staging 或正式資料庫前請先在 staging 驗證。
4. 請 dependabot rebase（在 PR 留言 `@dependabot rebase`），再依上表處理：#5+#6 一起，#7、#3 各自，#1/#2/#4 暫緩。

## 需要 Owner 做的事

- 決定是否依上面順序合併（開發用 AI 不會自行合併）。
- Branch protection：私有 repo 需要 GitHub 付費方案，見 `docs/OWNER_SETUP_REQUIRED.md` 第 1 項。
