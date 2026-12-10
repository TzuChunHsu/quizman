[CmdletBinding()]
param([switch]$SkipInstall)

. "$PSScriptRoot/dev-common.ps1"

function New-DevSecret {
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $bytes = New-Object byte[] 32
        $rng.GetBytes($bytes)
        [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    } finally { $rng.Dispose() }
}

$nodeVersion = & node.exe --version
if ($LASTEXITCODE -ne 0 -or [version]$nodeVersion.TrimStart('v') -lt [version]'22.13.0') {
    throw 'Install Node.js 22.13 or later (Node.js 22 LTS recommended).'
}
Invoke-Checked 'docker.exe' @('info', '--format', '{{.ServerVersion}}')
Invoke-Checked 'docker.exe' @('compose', 'version')
if (-not $SkipInstall) {
    Push-Location $Repo
    try {
        Invoke-Checked 'npx.cmd' @('--yes', 'pnpm@10.34.9', 'install', '--frozen-lockfile')
        Set-Location 'apps/mobile'
        Invoke-Checked 'npm.cmd' @('ci', '--no-audit', '--no-fund')
    } finally { Pop-Location }
}

if (-not (Test-Path -LiteralPath $SettingsPath)) {
    [void](New-Item -ItemType Directory -Force -Path $State)
    $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    Invoke-Checked 'icacls.exe' @($State, '/inheritance:r', '/grant:r', "*${sid}:(OI)(CI)F", '*S-1-5-18:(OI)(CI)F')
    [ordered]@{
        apiPort = 8797; realtimePort = 8798; gameDbPort = 54339; cmsPort = 8065; metroPort = 8081
        gameDbPassword = New-DevSecret; gameApiPassword = New-DevSecret
        jwtSecret = New-DevSecret; publishSecret = New-DevSecret; serviceSecret = New-DevSecret
        ticketSecret = New-DevSecret; webhookSecret = New-DevSecret; mediaSecret = New-DevSecret
        cmsDbPassword = New-DevSecret; directusKey = New-DevSecret; directusSecret = New-DevSecret
        directusAdminEmail = 'admin@example.com'; directusAdminPassword = New-DevSecret
        playerEmails = @('player1@quizman.test', 'player2@quizman.test')
        playerPasswords = @((New-DevSecret), (New-DevSecret))
    } | ConvertTo-Json | Set-Content -LiteralPath $SettingsPath -Encoding ascii
}
Invoke-Checked 'node.exe' @((Join-Path $PSScriptRoot 'provision-local.mjs'))
Write-Host 'Windows setup ready. Run scripts/start-dev.ps1 -Mobile to start local services.'
