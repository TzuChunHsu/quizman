[CmdletBinding()]
param([switch]$Mobile)

. "$PSScriptRoot/dev-common.ps1"
$s = Get-DevSettings
Invoke-DevCompose 'game' @('exec', '-T', 'gamedb', 'pg_isready', '-U', 'postgres', '-d', 'knowledge_arena')
Invoke-DevCompose 'cms' @('exec', '-T', 'cmsdb', 'pg_isready', '-U', 'directus', '-d', 'directus')
$endpoints = [ordered]@{
    'Game API' = "http://127.0.0.1:$($s.apiPort)/v1/config"
    'Development Auth' = "http://127.0.0.1:$($s.apiPort)/auth/v1/health"
    'Durable Objects Worker' = "http://127.0.0.1:$($s.realtimePort)/health"
    'Directus' = "http://127.0.0.1:$($s.cmsPort)/server/ping"
}
if ($Mobile) { $endpoints['Metro'] = "http://127.0.0.1:$($s.metroPort)/status" }
foreach ($item in $endpoints.GetEnumerator()) {
    Wait-DevUrl $item.Value 5
    Write-Host "OK $($item.Key) $($item.Value)"
}
