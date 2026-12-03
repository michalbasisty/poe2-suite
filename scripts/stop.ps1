# Stops what start.ps1 started. It must work even when the id file is missing, unreadable or a stale
# directory left by an interrupted run: recorded ids first, then a sweep of this checkout's processes.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$tag = ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root)))).Replace("-", "").Substring(0, 8)
$candidates = @(
  (Join-Path $root ".data\pids.json"),
  (Join-Path $env:TEMP "poe2-suite-pids-$tag.json"),
  # The old shared file; its ids are only stopped when they are this checkout's (see the check below).
  (Join-Path $env:TEMP "poe2-suite-pids.json")
)

# Every readable id file is used, not just the first: a run whose .data write failed keeps its ids in
# %TEMP%, and a stale .data file must not hide them.
$ids = @{}
$used = @()
$recordedAt = $null
foreach ($path in $candidates) {
  if (Test-Path -LiteralPath $path -PathType Leaf) {
    try {
      $pids = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
      $used += $path
      $at = (Get-Item -LiteralPath $path).LastWriteTime
      if (-not $recordedAt -or $at -gt $recordedAt) { $recordedAt = $at }
      foreach ($prop in $pids.PSObject.Properties) { $ids[[int]$prop.Value] = $prop.Name }
    } catch {
      Write-Host "Could not read $path ($($_.Exception.Message)); falling back to the port sweep." -ForegroundColor Yellow
    }
  } elseif (Test-Path -LiteralPath $path -PathType Container) {
    Write-Host "$path is a directory, not a file; ignoring it (remove it if you want ids recorded there again)." -ForegroundColor Yellow
  }
}
$pids = $ids.Count -gt 0

if ($pids) {
  # Every recorded id, whatever it is called (wrappers, port owners, the overlay). Windows reuses
  # pids, so an id is only killed when the process looks like ours: from this folder, or started when
  # the ids were recorded. Otherwise the number may now belong to something else entirely.
  foreach ($id in $ids.Keys) {
    $name = $ids[$id]
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
    if (-not $proc) { Write-Host "$name was not running (pid $id)."; continue }
    $ours = ($proc.CommandLine -and $proc.CommandLine.Contains($root)) -or ($proc.ExecutablePath -and $proc.ExecutablePath.StartsWith($root, "OrdinalIgnoreCase"))
    if (-not $ours -and $recordedAt) {
      try { $ours = [math]::Abs(([datetime]$proc.CreationDate - $recordedAt).TotalMinutes) -lt 3 } catch {}
    }
    if (-not $ours) {
      Write-Host "pid $id now belongs to $($proc.Name), not this checkout; leaving it alone." -ForegroundColor Yellow
      continue
    }
    cmd /c "taskkill /PID $id /T /F >nul 2>&1"
    if ($LASTEXITCODE -eq 0) { Write-Host "Stopped $name (pid $id)." } else { Write-Host "$name was not running (pid $id)." }
  }
  foreach ($path in $used) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
}

# Whatever is still holding the two ports and belongs to this checkout gets stopped too, so a crashed
# launcher never leaves an invisible server behind.
$ports = 8787, 5174
$listening = @()
try {
  $listening = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort })
} catch {}
$swept = 0
foreach ($id in ($listening | Select-Object -ExpandProperty OwningProcess -Unique)) {
  $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$id" -ErrorAction SilentlyContinue
  if ($proc -and $proc.CommandLine -and $proc.CommandLine.Contains($root)) {
    $port = ($listening | Where-Object { $_.OwningProcess -eq $id } | Select-Object -First 1).LocalPort
    cmd /c "taskkill /PID $id /T /F >nul 2>&1"
    $swept++
    Write-Host "Stopped leftover $($proc.Name) (pid $id) on port $port."
  }
}
Get-Process PoE2Crafter -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.Path -and $_.Path.StartsWith($root)) {
    cmd /c "taskkill /PID $($_.Id) /T /F >nul 2>&1"
    $swept++
    Write-Host "Stopped the overlay (pid $($_.Id))."
  }
}

if (-not $pids -and $swept -eq 0) {
  Write-Host "Nothing recorded as running, and nothing from this folder is holding 8787 or 5174."
}
