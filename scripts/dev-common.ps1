$ErrorActionPreference = 'Stop'
$script:Repo = Split-Path -Parent $PSScriptRoot
$script:State = Join-Path $Repo '.local-dev'
$script:SettingsPath = Join-Path $State 'settings.json'

function Invoke-Checked {
    param([Parameter(Mandatory)][string]$File, [string[]]$Arguments)
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$File failed (exit $LASTEXITCODE)." }
}

function Get-DevSettings {
    if (-not (Test-Path -LiteralPath $SettingsPath)) { throw 'Run scripts/setup-dev.ps1 first.' }
    Get-Content -Raw -LiteralPath $SettingsPath | ConvertFrom-Json
}

function Write-DevEnv {
    param([string]$Name, [hashtable]$Values)
    $lines = foreach ($entry in $Values.GetEnumerator()) { "$($entry.Key)=$($entry.Value)" }
    Set-Content -LiteralPath (Join-Path $State $Name) -Value $lines -Encoding ascii
}

function Invoke-WithDevEnv {
    param([string]$Name, [scriptblock]$Action, [hashtable]$Overrides = @{})
    $values = @{}
    foreach ($line in Get-Content -LiteralPath (Join-Path $State $Name)) {
        $key, $value = $line -split '=', 2
        $values[$key] = $value
    }
    foreach ($entry in $Overrides.GetEnumerator()) { $values[$entry.Key] = $entry.Value }
    $original = @{}
    try {
        foreach ($entry in $values.GetEnumerator()) {
            $original[$entry.Key] = [Environment]::GetEnvironmentVariable($entry.Key, 'Process')
            [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
        }
        & $Action
    } finally {
        foreach ($entry in $original.GetEnumerator()) {
            [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
        }
    }
}

function Get-DevComposeArguments {
    param([ValidateSet('game', 'cms')][string]$Group)
    $folder = if ($Group -eq 'game') { 'dev' } else { 'directus' }
    $prefix = (Get-DevSettings).composeProject
    if ($prefix -cnotmatch '^ka-windows(?:-[0-9a-f]{8})?$') { throw 'Run scripts/setup-dev.ps1 to initialize the Compose project.' }
    @('compose', '-p', "$prefix-$Group", '--env-file', (Join-Path $State 'compose.env'),
        '-f', (Join-Path $Repo "infra/$folder/docker-compose.yml"),
        '-f', (Join-Path $Repo "infra/$folder/docker-compose.windows.yml"))
}

function Invoke-DevCompose {
    param([ValidateSet('game', 'cms')][string]$Group, [string[]]$Arguments)
    $composeArgs = (Get-DevComposeArguments $Group) + $Arguments
    Invoke-WithDevEnv 'compose.env' { Invoke-Checked 'docker.exe' $composeArgs }
}

function Wait-DevUrl {
    param([string]$Url, [int]$Seconds = 60)
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        try {
            $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
            if ($response.StatusCode -eq 200) { return }
        } catch { Start-Sleep -Milliseconds 500 }
    } while ((Get-Date) -lt $deadline)
    throw "Timed out waiting for $Url. See .local-dev logs and Docker Compose logs."
}

function Get-DevProcess {
    param([string]$Name)
    $record = Join-Path $State "$Name.pid.json"
    if (-not (Test-Path -LiteralPath $record)) { return }
    $saved = Get-Content -Raw -LiteralPath $record | ConvertFrom-Json
    $process = Get-Process -Id $saved.processId -ErrorAction SilentlyContinue
    if ($process -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $saved.startedAt) { $process }
}

function Stop-DevProcess {
    param([string]$Name)
    $process = Get-DevProcess $Name
    if ($process) { Invoke-Checked 'taskkill.exe' @('/PID', [string]$process.Id, '/T', '/F') }
    $record = Join-Path $State "$Name.pid.json"
    if (Test-Path -LiteralPath $record) { Remove-Item -LiteralPath $record }
}

function Start-DevProcess {
    param([string]$Name, [string]$Directory, [int]$Port, [string[]]$Arguments)
    $running = Get-DevProcess $Name
    if ($running) { Write-Host "$Name already running (PID $($running.Id))"; return }
    if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) {
        throw "Port $Port is in use. Stop the other service or choose a different port in .local-dev/settings.json."
    }
    $quoted = $Arguments | ForEach-Object { '"' + $_ + '"' }
    $process = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList $quoted -WorkingDirectory $Directory `
        -WindowStyle Hidden -RedirectStandardOutput (Join-Path $State "$Name.log") `
        -RedirectStandardError (Join-Path $State "$Name.error.log") -PassThru
    @{ processId = $process.Id; startedAt = $process.StartTime.ToUniversalTime().Ticks.ToString() } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $State "$Name.pid.json") -Encoding ascii
}
