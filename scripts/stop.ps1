# Stops what start.ps1 started (if its window was closed without stopping the processes).
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$file = Join-Path $root ".data\pids.json"
if (-not (Test-Path $file)) { Write-Host "Nothing recorded as running (no .data\pids.json)."; exit 0 }
$pids = Get-Content $file -Raw | ConvertFrom-Json
$stopped = 0
foreach ($name in "overlay", "planner", "server") {
  $id = $pids.$name
  if ($id) {
    & taskkill /PID $id /T /F 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) {
      Write-Host "Stopped $name (pid $id)."
      $stopped++
    } else {
      Write-Host "$name was not running (pid $id)."
    }
  }
}
Remove-Item $file -ErrorAction SilentlyContinue
if ($stopped -eq 0) { Write-Host "Nothing was running." }
