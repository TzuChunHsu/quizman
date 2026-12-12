# Runs the local daily backup (services/backup/local/local-backup.mjs) with the settings of the Owner's own file
# %USERPROFILE%\.quizman-backup\backup.env (KEY=value lines, never in the repository). Task Scheduler starts this file;
# see docs/DISASTER_RECOVERY.md "本機每日備份".
param([ValidateSet('if-due', 'run', 'status')][string]$Command = 'if-due')
$ErrorActionPreference = 'Stop'
$stateDir = Join-Path $env:USERPROFILE '.quizman-backup'
$envFile = Join-Path $stateDir 'backup.env'
if (-not (Test-Path $envFile)) { Write-Error "找不到 $envFile"; exit 2 }
foreach ($line in Get-Content $envFile) {
  if ($line -match '^\s*#' -or $line -notmatch '=') { continue }
  $k, $v = $line -split '=', 2
  [Environment]::SetEnvironmentVariable($k.Trim(), $v.Trim(), 'Process')
}
$env:BACKUP_STATE_DIR = $stateDir
$script = Join-Path $PSScriptRoot 'local-backup.mjs'
$log = Join-Path $stateDir 'backup.log'
& node $script $Command *>> $log
exit $LASTEXITCODE
