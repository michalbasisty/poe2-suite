# Starts the local API + web UI, the planner and the in-game overlay. Stop with Ctrl+C or Stop.cmd.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

# Everything this script starts is listed here so stop.ps1 can end it later.
$pids = @{}
$dataDir = Join-Path $root ".data"
$logDir = Join-Path $dataDir "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$pnpm = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue)
$pnpm = if ($pnpm) { $pnpm.Source } else { "pnpm.cmd" }

function Need($path, $hint) {
  if (-not (Test-Path $path)) {
    Write-Host "Missing $path" -ForegroundColor Yellow
    Write-Host $hint -ForegroundColor Yellow
    exit 1
  }
}
Need "apps/web/dist/index.html" "Run Setup.cmd first (it builds the web app)."
Need "apps/planner/dist/index.html" "Run Setup.cmd first (it builds the planner)."

Write-Host "Starting the local API and web UI on http://127.0.0.1:8787 ..."
$server = Start-Process -FilePath $pnpm -ArgumentList @("--filter", "@poe2/server", "start") -WorkingDirectory $root -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $logDir "server.log") -RedirectStandardError (Join-Path $logDir "server.err.log")
$pids.server = $server.Id

Write-Host "Starting the planner on http://localhost:5174 ..."
$planner = Start-Process -FilePath $pnpm -ArgumentList @("--filter", "@poe2/planner", "preview") -WorkingDirectory $root -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $logDir "planner.log") -RedirectStandardError (Join-Path $logDir "planner.err.log")
$pids.planner = $planner.Id

# Wait for the API before opening a browser on it.
$up = $false
for ($i = 0; $i -lt 60; $i++) {
  try {
    $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:8787/api/health" -TimeoutSec 2
    if ($r.StatusCode -eq 200) { $up = $true; break }
  } catch { Start-Sleep -Milliseconds 700 }
}
if (-not $up) {
  Write-Host "The API did not answer. See .data/logs/server.err.log" -ForegroundColor Red
} else {
  Write-Host "API is up."
}

$exe = Join-Path $root "overlay-app\PoE2Crafter\PoE2Crafter.exe"
if (Test-Path $exe) {
  Write-Host "Starting the in-game overlay."
  $overlay = Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe) -PassThru
  $pids.overlay = $overlay.Id
} else {
  Write-Host "Overlay not packaged yet; run Setup.cmd or PoE2-Crafter.cmd." -ForegroundColor Yellow
}

$pids | ConvertTo-Json | Set-Content -Path (Join-Path $dataDir "pids.json") -Encoding ASCII

if ($up -and $env:POE2_NO_BROWSER -ne "1") { Start-Process "http://127.0.0.1:8787/" }
Start-Sleep -Seconds 3
if ($env:POE2_NO_BROWSER -eq "1") {
  Write-Host "Browser not opened (POE2_NO_BROWSER=1)."
} else {
  try { Invoke-WebRequest -UseBasicParsing "http://localhost:5174/" -TimeoutSec 2 | Out-Null; Start-Process "http://localhost:5174/" } catch { Write-Host "Planner is still starting; open http://localhost:5174 in a moment." -ForegroundColor Yellow }
}

Write-Host ""
Write-Host "Running. Close this window or press Ctrl+C to stop everything." -ForegroundColor Green
Write-Host "Logs: .data\logs  |  Overlay: Alt+X hide, Alt+Z click-through"
try {
  Wait-Process -Id $server.Id
} finally {
  foreach ($id in $pids.Values) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
  Remove-Item (Join-Path $dataDir "pids.json") -ErrorAction SilentlyContinue
  Write-Host "Stopped."
}
