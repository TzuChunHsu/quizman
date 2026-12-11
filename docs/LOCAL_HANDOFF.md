# 移到本機繼續開發

## 取得這次的工作

```powershell
Set-Location C:\Projects
git clone https://github.com/TzuChunHsu/quizman.git quizman-phase2   # 或在既有 checkout 執行 git fetch origin
Set-Location quizman-phase2
git switch work/v15-phase2-handoff
```

原本的 `C:\Projects\quizman`（含 `proposal/v15-room-rules` 與未推送的修改）請保留，不要在那裡 reset。
若要比較提案規則，在那個 checkout 執行 `git log --oneline proposal/v15-room-rules -5`，再 `git push origin proposal/v15-room-rules`
把它推上 GitHub，下一次開發就能審閱（ADR 0013）。

## 啟動本機環境

完整步驟見 [LOCAL_SETUP_WINDOWS.md](LOCAL_SETUP_WINDOWS.md)。這次新增 5 個遷移（`0009`–`0013`），
`scripts/start-dev.ps1` 會依序套用；既有的本機資料庫會保留資料並往前遷移。

## 測試指令（這次實際執行過的）

```powershell
npx -y pnpm@10.34.9 install --frozen-lockfile
npx -y pnpm@10.34.9 format:check
npx -y pnpm@10.34.9 lint
npx -y pnpm@10.34.9 typecheck
npx -y pnpm@10.34.9 test
$env:TEST_DATABASE_URL = "postgres://postgres:<password>@127.0.0.1:54339/postgres"   # 只用本機隔離資料庫
npx -y pnpm@10.34.9 test:db
npx -y pnpm@10.34.9 config:coverage
Set-Location apps/mobile; npx tsc --noEmit; npx vitest run
node --test infra/directus/extensions/ka-publish/src/*.test.js
```

`test:db` 會為每個測試檔建立自己的資料庫，**不要**指向有真實玩家的資料庫。

## 這次改了什麼、還剩什麼

- 進度與證據：[STABILIZATION_PHASE_2_REPORT.md](STABILIZATION_PHASE_2_REPORT.md)
- PR 與合併順序：[PR_TRIAGE.md](PR_TRIAGE.md)
- 需要 Owner 開的帳號：[OWNER_SETUP_REQUIRED.md](OWNER_SETUP_REQUIRED.md)
- 需要 Owner 決定的事：[OWNER_DECISIONS.md](OWNER_DECISIONS.md)

## 給下一個 AI 的提醒

- 先讀 `AGENTS.md`；新依賴要 ADR + `DEPENDENCY_REVIEW.md`；遷移只能往前加，不改已套用的檔案。
- 新設定鍵要同時改 `schema.ts`、`registry.ts`、`infra/directus/schema/collections.json`，再跑 `config:coverage`。
- 成就與里程碑的獎勵在 Owner 核准前保持 `reward: null`。
