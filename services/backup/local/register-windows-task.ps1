# Registers the local daily backup in Windows Task Scheduler for the signed-in user (docs/DISASTER_RECOVERY.md
# "本機每日備份"). Run once in PowerShell from the repository folder:
#   powershell -ExecutionPolicy Bypass -File services\backup\local\register-windows-task.ps1
# The task runs `if-due` at 03:00 and every 2 hours after, at log-on, and as soon as possible after a start that was
# missed while the computer was off or asleep. `if-due` backs up only when the last success is 20 hours old, so the
# extra starts cost nothing. Nothing here stores a password: the task runs only while the user is signed in.
$ErrorActionPreference = 'Stop'
$runner = Join-Path $PSScriptRoot 'run-backup.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$runner`" if-due"
$daily = New-ScheduledTaskTrigger -Once -At 3am -RepetitionInterval (New-TimeSpan -Hours 2) `
  -RepetitionDuration (New-TimeSpan -Days 3650)
$logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew -RunOnlyIfNetworkAvailable
Register-ScheduledTask -TaskName 'QuizMan daily backup' -Action $action -Trigger @($daily, $logon) `
  -Settings $settings -Description 'QuizMan encrypted daily backup to R2 (runs only when due)' -Force | Out-Null
Write-Host '已建立排程「QuizMan daily backup」。立即測試：'
Write-Host "  powershell -ExecutionPolicy Bypass -File `"$runner`" run"
