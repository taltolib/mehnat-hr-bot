# Copies the HR site's newest backup from the server to this Windows computer.
#
#   powershell -ExecutionPolicy Bypass -File hr-backup.ps1            -> copy now
#   powershell -ExecutionPolicy Bypass -File hr-backup.ps1 -Install   -> also every day at 10:00
#
# The server keeps its newest backup in backups/latest: the database (every day) and the
# uploaded files (every 10 days). Only files this computer does not have yet are fetched.
# Kept here: database dumps 30 days, files archives the newest 3. The files are encrypted
# (GPG, AES-256) on the server; this computer never sees the passphrase.
# Needs the key made with ssh-keygen (see docs/DEPLOY.md, section 4); the server lets
# that key only read files over SFTP.

param(
  [switch]$Install,
  [string]$Server = "norahara@192.0.2.34",
  [string]$Dest = "",
  [string]$Key = "$env:USERPROFILE\.ssh\hr_backup"
)

$ErrorActionPreference = "Stop"
$Remote = "/home/norahara/Mehnat HR bot/backups/latest"
if (-not $Dest) { $Dest = if (Test-Path "D:\") { "D:\HR_backup" } else { "C:\HR_backup" } }
New-Item -ItemType Directory -Force $Dest | Out-Null
$Log = Join-Path $Dest "backup.log"
function Say($msg) { $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm"), $msg; Write-Host $line; Add-Content $Log $line }

if ($Install) {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`" -Dest `"$Dest`""
  $trigger = New-ScheduledTaskTrigger -Daily -At 10:00
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2)
  Register-ScheduledTask -TaskName "HR sayt backup" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  Say "Har kuni soat 10:00 da avtomatik nusxa olish yoqildi (Task Scheduler: 'HR sayt backup')."
}

if (-not (Test-Path $Key)) { Say "XATO: kalit topilmadi: $Key"; exit 1 }
$ssh = @("-i", $Key, "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-q")

# What the server has now.
$listing = "cd `"$Remote`"`nls -1`n" | & sftp @ssh -b - $Server 2>&1
if ($LASTEXITCODE -ne 0) { Say "XATO: serverga ulanib bo'lmadi: $listing"; exit 1 }
$names = $listing | ForEach-Object { "$_".Trim() } | Where-Object { $_ -match '^(mehnat_hr|uploads)_[0-9_-]+\.(dump|tar\.gz)\.gpg$' }
if (-not $names) { Say "XATO: serverda nusxa topilmadi."; exit 1 }

$got = 0
foreach ($n in $names) {
  $target = Join-Path $Dest $n
  if (Test-Path $target) { continue }
  $part = "$target.part"
  "cd `"$Remote`"`nget `"$n`" `"$part`"`n" | & sftp @ssh -b - $Server | Out-Null
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $part)) { Say "XATO: $n yuklab olinmadi."; exit 1 }
  Move-Item -Force $part $target
  Say ("Olindi: {0} ({1:N1} MB)" -f $n, ((Get-Item $target).Length / 1MB))
  $got++
}
if ($got -eq 0) { Say "Yangi nusxa yo'q, hammasi bor." }

# Keep: database dumps 30 days, the newest 3 files archives (names carry the date).
Get-ChildItem $Dest -Filter "mehnat_hr_*.dump.gpg" | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-30) } | Remove-Item -Force
Get-ChildItem $Dest -Filter "uploads_*.tar.gz.gpg" | Sort-Object Name -Descending | Select-Object -Skip 3 | Remove-Item -Force
Get-ChildItem $Dest -Filter "*.part" | Remove-Item -Force -ErrorAction SilentlyContinue
