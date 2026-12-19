[CmdletBinding()]
param([switch]$Mobile, [switch]$VerifyPublish, [ipaddress]$LanAddress)

. "$PSScriptRoot/dev-common.ps1"
$s = Get-DevSettings
if ($LanAddress -and ($LanAddress.AddressFamily -ne 'InterNetwork' -or
    -not (Get-NetIPAddress -IPAddress $LanAddress.IPAddressToString -ErrorAction SilentlyContinue))) {
    throw 'Pass an IPv4 address assigned to this Windows PC.'
}
$deviceHost = if ($LanAddress) { $LanAddress.IPAddressToString } else { '127.0.0.1' }
$bindHost = if ($LanAddress) { '0.0.0.0' } else { '127.0.0.1' }
$api = "http://127.0.0.1:$($s.apiPort)"
$cms = "http://127.0.0.1:$($s.cmsPort)"
$db = "127.0.0.1:$($s.gameDbPort)/knowledge_arena"
$profile = Join-Path $State 'device-host.txt'
# Local stand-ins for the R2 buckets: topic covers and picture questions, and cosmetic art (filled by seed:dev)
$mediaDir = Join-Path $State 'media'
$cosmeticDir = Join-Path $State 'cosmetics'
if ((Test-Path -LiteralPath $profile) -and (Get-Content -LiteralPath $profile) -ne $deviceHost) {
    throw 'The device address changed. Run scripts/stop-dev.ps1 before restarting.'
}

Write-DevEnv 'compose.env' @{
    KA_GAME_DB_PORT = $s.gameDbPort; KA_GAME_DB_PASSWORD = $s.gameDbPassword
    KA_CMS_PORT = $s.cmsPort; CMS_DB_PASSWORD = $s.cmsDbPassword
    DIRECTUS_KEY = $s.directusKey; DIRECTUS_SECRET = $s.directusSecret; DIRECTUS_URL = $cms
    DIRECTUS_ADMIN_EMAIL = $s.directusAdminEmail; DIRECTUS_ADMIN_PASSWORD = $s.directusAdminPassword
    KA_API_URL = "http://host.docker.internal:$($s.apiPort)"; KA_PUBLISH_SIGNING_SECRET = $s.publishSecret
}
Write-DevEnv 'api.env' @{
    ENVIRONMENT = 'development'; POOL_GATE = 'warn'; STORE_ENVIRONMENT = 'SANDBOX'
    PORT = $s.apiPort; DEV_BIND_HOST = $bindHost; DEV_LOCAL_ACCOUNTS = (ConvertTo-Json -InputObject $s.players -Compress)
    DATABASE_URL = "postgres://ka_api:$($s.gameApiPassword)@$db"; JWT_ISSUER = "$api/auth/v1"
    SUPABASE_JWT_SECRET = $s.jwtSecret; PUBLISH_SIGNING_SECRET = $s.publishSecret
    SERVICE_SIGNING_SECRET = $s.serviceSecret; TICKET_SECRET = $s.ticketSecret
    REVENUECAT_WEBHOOK_AUTH = $s.webhookSecret; MEDIA_SIGNING_SECRET = $s.mediaSecret
    PUBLIC_API_URL = "http://$($deviceHost):$($s.apiPort)"
    DEV_MEDIA_DIR = $mediaDir; DEV_COSMETIC_DIR = $cosmeticDir
    REALTIME_PUBLIC_URL = "ws://$($deviceHost):$($s.realtimePort)"
    REALTIME_INTERNAL_URL = "http://127.0.0.1:$($s.realtimePort)"
}
Write-DevEnv 'realtime.env' @{
    API_URL = $api; PUBLIC_WS_URL = "ws://$($deviceHost):$($s.realtimePort)"
    SERVICE_SIGNING_SECRET = $s.serviceSecret; TICKET_SECRET = $s.ticketSecret
    WRANGLER_SEND_METRICS = 'false'
}
Write-DevEnv 'mobile.env' @{
    EXPO_PUBLIC_API_URL = "http://$($deviceHost):$($s.apiPort)"
    EXPO_PUBLIC_SUPABASE_URL = "http://$($deviceHost):$($s.apiPort)"
    EXPO_PUBLIC_SUPABASE_ANON_KEY = $s.anonKey; EXPO_PUBLIC_LOCAL_LOGIN = '1'
    EXPO_PUBLIC_DEV_COSMETIC_CDN = "http://$($deviceHost):$($s.apiPort)/dev-cosmetics"
    EXPO_NO_TELEMETRY = '1'; CI = '1'
}

Invoke-DevCompose 'game' @('up', '-d', '--wait', '--wait-timeout', '90')

Push-Location $Repo
try {
    $oldDatabaseUrl = $env:DATABASE_URL
    $oldEnvironment = $env:ENVIRONMENT
    $env:DATABASE_URL = "postgres://postgres:$($s.gameDbPassword)@$db"
    $env:ENVIRONMENT = 'development'
    $oldMediaDir = $env:DEV_MEDIA_DIR
    $oldCosmeticDir = $env:DEV_COSMETIC_DIR
    $env:DEV_MEDIA_DIR = $mediaDir
    $env:DEV_COSMETIC_DIR = $cosmeticDir
    Invoke-Checked 'npx.cmd' @('--yes', 'pnpm@10.34.9', 'db:migrate')
    $active = Invoke-DevCompose 'game' @('exec', '-T', 'gamedb', 'psql', '-U', 'postgres', '-d',
        'knowledge_arena', '-At', '-c', "SELECT r.release_id, r.config #>> '{global,minClientVersion}', coalesce(r.config #>> '{flags,cosmeticAssets}', 'false') FROM content.active_release a JOIN content.releases r USING (release_id)")
    $activeId, $fixtureVersion, $hasArt = $active -split '\|', 3
    $artMissing = -not (Test-Path -LiteralPath $cosmeticDir) -or $hasArt -ne 'true'
    $app = Get-Content -Raw -LiteralPath (Join-Path $Repo 'apps/mobile/app.json') | ConvertFrom-Json
    # reseed a synthetic release made for another app version, or one from before the local art setup
    if (-not $activeId -or ($activeId -like 'dev-synthetic-*' -and ($fixtureVersion -ne $app.expo.version -or $artMissing))) {
        Invoke-Checked 'npx.cmd' @('--yes', 'pnpm@10.34.9', '--filter', '@ka/api', 'seed:dev')
    }
    if ($s.gameApiPassword -cnotmatch '^[a-zA-Z0-9_-]{43}$') { throw 'Invalid local DB password format.' }
    $gameArgs = Get-DevComposeArguments 'game'
    Invoke-WithDevEnv 'compose.env' {
        "ALTER ROLE ka_api LOGIN PASSWORD '$($s.gameApiPassword)';" | docker.exe @gameArgs exec -T gamedb `
            psql -U postgres -d knowledge_arena -v ON_ERROR_STOP=1
        if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the local API database role.' }
    }
} finally {
    $env:DATABASE_URL = $oldDatabaseUrl
    $env:ENVIRONMENT = $oldEnvironment
    $env:DEV_MEDIA_DIR = $oldMediaDir
    $env:DEV_COSMETIC_DIR = $oldCosmeticDir
    Pop-Location
}

Set-Content -LiteralPath $profile -Value $deviceHost -Encoding ascii
Invoke-WithDevEnv 'api.env' {
    Start-DevProcess 'api' (Join-Path $Repo 'services/api') $s.apiPort @('--import', 'tsx', 'src/node-server.ts')
} @{ SUPABASE_JWKS_URL = $null }
Wait-DevUrl "$api/v1/config"
Wait-DevUrl "$api/auth/v1/health"
Invoke-WithDevEnv 'realtime.env' {
    Start-DevProcess 'realtime' (Join-Path $Repo 'services/realtime') $s.realtimePort @(
        'node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--config', 'wrangler.local.toml',
        '--env-file', (Join-Path $State 'realtime.env'), '--ip', $bindHost,
        '--port', [string]$s.realtimePort, '--persist-to', (Join-Path $State 'durable-objects'))
}
Wait-DevUrl "http://127.0.0.1:$($s.realtimePort)/health"

if ($Mobile) {
    $metroHost = if ($LanAddress) { '--lan' } else { '--localhost' }
    Invoke-WithDevEnv 'mobile.env' {
        Start-DevProcess 'metro' (Join-Path $Repo 'apps/mobile') $s.metroPort @(
            'node_modules/expo/bin/cli', 'start', '--dev-client', $metroHost, '--port', [string]$s.metroPort)
    }
    Wait-DevUrl "http://127.0.0.1:$($s.metroPort)/status"
}

Invoke-DevCompose 'cms' @('up', '-d', '--wait', '--wait-timeout', '120')
Wait-DevUrl "$cms/server/ping" 120
Invoke-WithDevEnv 'compose.env' {
    Invoke-Checked 'node.exe' @((Join-Path $Repo 'infra/directus/scripts/bootstrap.mjs'))
    if ($VerifyPublish) {
        Invoke-Checked 'node.exe' @((Join-Path $Repo 'infra/directus/scripts/e2e-publish.mjs'))
    }
} @{ DIRECTUS_TOKEN = $null; KA_API_URL = $api }

Write-Host "Game API $api | CMS $cms/admin | WebSocket ws://$($deviceHost):$($s.realtimePort)"
