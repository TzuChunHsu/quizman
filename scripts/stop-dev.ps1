[CmdletBinding()]
param()

. "$PSScriptRoot/dev-common.ps1"
if (-not (Test-Path -LiteralPath (Join-Path $State 'compose.env'))) { Write-Host 'No local stack to stop.'; return }
foreach ($component in @('metro', 'realtime', 'api')) { Stop-DevProcess $component }
Invoke-DevCompose 'cms' @('stop')
Invoke-DevCompose 'game' @('stop')
$profile = Join-Path $State 'device-host.txt'
if (Test-Path -LiteralPath $profile) { Remove-Item -LiteralPath $profile }
