# Quizman 本機開發與整合測試

## 安裝

使用 Windows PowerShell 5.1 或 PowerShell 7、Node 22 LTS、Git 和啟用 Linux containers 的 Docker Desktop。Compose 需支援 `!override`，至少為 2.24.4。Android 需要 Android Studio、ADB、已啟用硬體加速的 AVD 和 JDK。這台電腦使用 Node 22.18.0、Docker 28.1.1、Compose 2.36.0 和 JDK 21.0.6。

在 GitHub 的 `dev/windows-local-verification` 分支或已合併此變更的 checkout 開啟 PowerShell。這次驗證使用 `C:\Projects\quizman-windows-dev`，原本的 `C:\Projects\quizman` 可繼續保留交接變更。

```powershell
Set-Location C:\Projects\quizman-windows-dev
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/setup-dev.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/start-dev.ps1 -Mobile
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/check-health.ps1 -Mobile
```

`setup-dev.ps1` 會依 lockfile 安裝 pnpm 10.34.9 的工作區與獨立的 Expo npm 專案，並產生本機密碼。`start-dev.ps1` 為各 checkout 啟動獨立的 Game 與 CMS Compose 專案，套用遷移，對空資料庫發布 synthetic fixture，啟用兩個本機玩家，啟動 Game API、Durable Objects、Directus 及選用的 Metro。對現有 synthetic fixture，腳本會在 App 版本改變時發布相符的測試版本。已發布內容、資料庫和帳號會保留。

| 服務            | Windows 位址                                                        |
| --------------- | ------------------------------------------------------------------- |
| Game API        | `http://127.0.0.1:8797/health` 與 `http://127.0.0.1:8797/v1/config` |
| 本機登入        | `http://127.0.0.1:8797/auth/v1/health`                              |
| Durable Objects | `http://127.0.0.1:8798/health` 與 `ws://127.0.0.1:8798`             |
| Directus Studio | `http://127.0.0.1:8065/admin`                                       |
| Game PostgreSQL | `127.0.0.1:54339`，資料庫 `knowledge_arena`                         |
| Metro           | `http://127.0.0.1:8081/status`                                      |

CMS 有獨立的 PostgreSQL 資料庫和帳密，並以 HMAC 簽署的 `/internal/*` 請求存取 Game API。

關閉由腳本啟動的服務並保留資料。腳本使用 PID 與程序啟動時間識別 API、Wrangler 和 Metro。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/stop-dev.ps1
```

## 開發登入與環境變數

本機帳號資料在 git-ignored 的 `.local-dev/settings.json`。下列指令只在你自己的 PowerShell 視窗使用。`player1@quizman.test` 和 `player2@quizman.test` 各有一組獨立密碼。Directus 使用 `admin@example.com`。開發版登入畫面會顯示「本機開發帳號登入」。

```powershell
$settings = Get-Content -Raw .local-dev/settings.json | ConvertFrom-Json
$settings | Select-Object directusAdminEmail,directusAdminPassword
$settings.playerEmails[0]
$settings.playerPasswords[0]
```

| 檔案                      | 用途                                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.local-dev/api.env`      | `ENVIRONMENT=development`、`DATABASE_URL`、`JWT_ISSUER`、`SUPABASE_JWT_SECRET`、`DEV_LOCAL_ACCOUNTS`（密碼雜湊）、`REALTIME_INTERNAL_URL`、`REALTIME_PUBLIC_URL`、內部簽署金鑰與開發 webhook 設定 |
| `.local-dev/realtime.env` | `API_URL`、`PUBLIC_WS_URL`、與 Game API 相同的 `SERVICE_SIGNING_SECRET` 和 `TICKET_SECRET`                                                                                                        |
| `.local-dev/compose.env`  | Docker ports、兩個資料庫密碼、Directus 管理員密碼、`KA_API_URL` 與 CMS 發布簽署金鑰                                                                                                               |
| `.local-dev/mobile.env`   | `EXPO_PUBLIC_API_URL`、`EXPO_PUBLIC_SUPABASE_URL`、`EXPO_PUBLIC_SUPABASE_ANON_KEY`、`EXPO_PUBLIC_LOCAL_LOGIN=1`                                                                                   |

Mobile 的 `EXPO_PUBLIC_*` 會進入 JavaScript bundle，只放公開設定。本機登入以 scrypt 驗證兩個預先建立的 sandbox 帳號，並以 Supabase client 相容的格式發出 10 分鐘 JWT。Game API 照常驗證簽章、issuer、audience 及到期時間。登出或 API 重啟會撤銷本機 refresh session，已發行的 access JWT 則在期限到達時失效。正式環境的 Supabase Auth、JWKS 與付款驗證由既有的 Worker 流程處理。

## Directus 發布與玩法驗證

啟動時會檢查 Studio 管理員、安裝 collections 並列出實際角色。六個角色與權限在啟動時依 `infra/directus/schema/access/` 的版本檔自動建立（`roles.json` 是文字說明）。下列測試透過兩個本機 Administrator 驗證發佈需要獨立簽核，並在驗證後恢復原本的 active release。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/start-dev.ps1 -VerifyPublish
node scripts/smoke-game.mjs
# 測試帳號的愛的小手用完時，可單獨重跑雙人房及雙排位
node scripts/smoke-game.mjs --multiplayer-only
```

`smoke-game.mjs` 會花費本機 fixture 帳號的愛的小手並留下測試戰績。兩名玩家登入後可在 App 開啟「經典闖關」或「主題測驗」，選選擇題或打字。Synthetic 題庫的選擇題選題幹指定的代號，打字題可依題號 N 輸入 `代號N` 或 `codeN`。用第二個玩家從房間代碼加入、準備，再由房主開始。首發排位的 `TEXT_ENTRY` 使用 `Asia/Taipei` 的時段設定，synthetic 題庫有測試專用時段。

## Android 模擬器與實機

在 Android Studio 的 Device Manager 開啟 AVD。USB 實機要開 USB debugging 並在手機確認電腦授權。`adb devices -l` 同時會列出兩種裝置。請用實際 serial 取代範例 `emulator-5554`。

```powershell
adb devices -l
$serial = 'emulator-5554'
foreach ($port in 8081,8797,8798) { adb -s $serial reverse "tcp:$port" "tcp:$port" }
Push-Location apps/mobile
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
& "$env:ANDROID_HOME\cmdline-tools\latest\bin\android.exe" sdk install 'ndk;27.1.12297006' 'build-tools;37.0.0' 'cmake;3.22.1'
[Environment]::SetEnvironmentVariable('ORG_GRADLE_PROJECT_expo.android.cmakeObjectPathMax', '259', 'Process')
npm.cmd run android -- --device $serial --no-bundler
Pop-Location
adb -s $serial shell am force-stop com.example.knowledgearena
adb -s $serial shell "am start -W -a android.intent.action.VIEW -d 'exp+knowledge-arena://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081' com.example.knowledgearena"
```

ADB reverse 讓 Android 上的 `127.0.0.1` 經 USB 或模擬器連回 Windows。實機須依其 ABI 建置。Android 可以採用下列 LAN 模式。

## iPhone 與 LAN

先讓手機與 PC 連同一個可信任的私人 Wi-Fi。找出 PC 的實際 IPv4，然後用該 IP 啟動服務。Windows Firewall 只需在必要時為私人網路開放 TCP `8081`、`8797` 與 `8798`，範圍使用 `LocalSubnet`。在手機瀏覽器開啟 `http://<PC-IP>:8797/health` 驗證連線。LAN 測試傳輸使用 HTTP/WS，只使用此本機 sandbox 帳號。

```powershell
Get-NetIPConfiguration | Where-Object IPv4DefaultGateway
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/stop-dev.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/start-dev.ps1 -Mobile -LanAddress 192.168.1.20
```

若已有 Expo 專案和有效的 Apple Developer Program 帳號，可由 Owner 在 `apps/mobile` 使用 `eas.json` 的 internal development profile。請使用你的專案擁有者、正式註冊的 iOS Bundle ID 和 Apple Team，並確認帳號有可用的 EAS 額度。

```powershell
Set-Location apps/mobile
npx.cmd --yes eas-cli@28.2.0 login
npx.cmd --yes eas-cli@28.2.0 project:info
# 如果尚未連結，改用擁有者既有的 EAS project ID
# npx.cmd --yes eas-cli@28.2.0 init --id <EAS_PROJECT_ID>
npx.cmd --yes eas-cli@28.2.0 device:create
npx.cmd --yes eas-cli@28.2.0 build --platform ios --profile development
```

手機依 EAS 的安裝連結安裝後，在系統的「隱私權與安全性」啟用「開發者模式」，接受 App 的本機網路提示。在 Development Client 選擇輸入 URL，填 `http://<PC-IP>:8081`。Windows 可以發起 EAS 雲端編譯，iOS Simulator 和本機 Xcode 編譯需要 Mac。請參考 [Expo internal distribution](https://docs.expo.dev/build/internal-distribution/) 與 [iOS Developer Mode](https://docs.expo.dev/guides/ios-developer-mode/)。

## 故障排除

| 症狀                        | 檢查方式                                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker 無法啟動             | 啟動 Docker Desktop 並切到 Linux containers，跑 `docker info` 與 `docker compose version`。                                                                                         |
| 埠被占用                    | 執行 `Get-NetTCPConnection -State Listen` 找到占用程序。保留其他開發程序時，在停止此 stack 後，設定 `.local-dev/settings.json` 內同名 port 再啟動。                                 |
| Expo 找不到 API / WebSocket | 確認 ADB reverse 三個埠都已對應，或確認 LAN 地址、Windows 私人防火牆與 Wi-Fi 裝置隔離。更換 host 模式後須重新啟動 Metro。                                                           |
| 建置在 Ninja 路徑失敗       | 使用 SDK 的 CMake 3.22.1 並設定上方 `cmakeObjectPathMax`。使用短的 checkout 路徑可降低 Windows 路徑長度問題。                                                                       |
| Directus 發布失敗           | 用 `docker ps --filter name=ka-windows` 找容器，再用 `docker logs <Directus容器名> --tail 80`，確認有另一位 reviewer、`expected_active` 仍是當前 release、CMS 可連到 `KA_API_URL`。 |
| API 或 Worker 啟動失敗      | 查看 `.local-dev/api.error.log` 和 `.local-dev/realtime.error.log`。預設 API port 是 `8797`，Worker port 是 `8798`。                                                                |
| 登入一直失敗                | 確認 Metro 已讀取 `.local-dev/mobile.env`，以 `.test` 測試帳號登入。驗證 `/auth/v1/health` 正常。                                                                                   |

`pnpm test:db` 的測試 fixture 會設定 `ka_api` 的密碼，請使用獨立的測試 PostgreSQL container，避免把 `TEST_DATABASE_URL` 指向正在服務 App 的 DB instance。詳見 [測試計畫](TEST_PLAN.md)。
