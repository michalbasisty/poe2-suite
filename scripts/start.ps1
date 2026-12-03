# The one click. Checks the machine, sets everything up the first time, then starts:
# the API + web UI, the planner and the in-game overlay. Stop with Ctrl+C or Stop.cmd.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start.ps1 [-ForceSetup]
param([switch]$ForceSetup)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

function Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }

# This checkout lives on a drive where a write can come back EPERM (antivirus scan, a file still being
# released). Vite's config loader also writes a temp file next to the config; both are handled here:
# builds and packaging run once more after stale temp files are cleared.
function Clear-ViteTemp {
  foreach ($p in @("node_modules/.vite-temp", "apps/web/node_modules/.vite-temp", "apps/planner/node_modules/.vite-temp", "apps/overlay/node_modules/.vite-temp")) {
    if (-not (Test-Path -LiteralPath $p)) { continue }
    Get-ChildItem -LiteralPath $p -Force -ErrorAction SilentlyContinue | ForEach-Object {
      try { $_.Attributes = "Normal" } catch {}
      Remove-Item -LiteralPath $_.FullName -Force -Recurse -ErrorAction SilentlyContinue
    }
    Remove-Item -LiteralPath $p -Force -Recurse -ErrorAction SilentlyContinue
  }
}
function Build-WithRetry([string]$what, [scriptblock]$run) {
  & $run
  if ($LASTEXITCODE -eq 0) { return $true }
  Write-Host "$what failed (exit $LASTEXITCODE); clearing build temp files and trying once more..." -ForegroundColor Yellow
  Clear-ViteTemp
  Start-Sleep -Milliseconds 800
  & $run
  return ($LASTEXITCODE -eq 0)
}

# 1. Node is the only thing we cannot install ourselves.
Step "Checking Node"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "Node.js is not installed. Opening the download page; install the LTS (22 or newer), then double-click Start.cmd again." -ForegroundColor Yellow
  Start-Process "https://nodejs.org/en/download"
  Read-Host "Press Enter when Node is installed"
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host "Still no node on PATH. Close this window, install Node, and try again." -ForegroundColor Red; exit 1 }
}
Write-Host ("node " + (node -v))
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue) -and -not (Get-Command pnpm.cmd -ErrorAction SilentlyContinue)) {
  Write-Host "Enabling pnpm through corepack..."
  corepack enable
  corepack prepare pnpm@10.28.0 --activate
}
if (-not (Get-Command pnpm -ErrorAction SilentlyContinue) -and -not (Get-Command pnpm.cmd -ErrorAction SilentlyContinue)) {
  Write-Host "pnpm is still missing. Install it from https://pnpm.io/installation and double-click Start.cmd again." -ForegroundColor Red
  Start-Process "https://pnpm.io/installation"
  exit 1
}

# Two windows setting up at once race on pnpm's lockfile and fail with EPERM, so only one may run.
$mutex = $null
try {
  $mutex = [System.Threading.Mutex]::new($false, "Global\poe2-suite-start-" + [Math]::Abs($root.ToLowerInvariant().GetHashCode()))
  if (-not $mutex.WaitOne(0)) {
    Write-Host "This folder is already being set up or is running in another window." -ForegroundColor Yellow
    Write-Host "If you meant to start it again, use that window or run Stop.cmd first."
    exit 0
  }
} catch {
  $mutex = $null
}

# 2. First run: everything the apps need. Later runs skip this in a second.
$needsSetup = $ForceSetup `
  -or (-not (Test-Path "node_modules")) `
  -or (-not (Test-Path ".env")) `
  -or (-not (Test-Path "apps/web/dist/index.html")) `
  -or (-not (Test-Path "apps/planner/dist/index.html")) `
  -or (-not (Test-Path "apps/planner/public/data/planner-data.json")) `
  -or (-not (Test-Path "overlay-app/PoE2Crafter/PoE2Crafter.exe"))
if ($needsSetup) {
  Step "First run: setting up (a few minutes, mostly the game data download)"
  & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "scripts/setup.ps1") -Quiet
  if ($LASTEXITCODE -ne 0) { Write-Host "Setup failed. See the messages above, or run Setup.cmd for the full report." -ForegroundColor Red; exit 1 }
}

# 3. A desktop shortcut, so later launches are one double-click without finding this folder.
$lnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "PoE 2 tools.lnk"
if (-not (Test-Path $lnk)) {
  try {
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($lnk)
    $sc.TargetPath = (Join-Path $root "Start.cmd")
    $sc.WorkingDirectory = $root
    $sc.IconLocation = "$env:SystemRoot\System32\shell32.dll,13"
    $sc.Save()
    Write-Host "Put 'PoE 2 tools' on your desktop."
  } catch {
    Write-Host "Could not create the desktop shortcut (not fatal)." -ForegroundColor Yellow
  }
}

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

# A built app older than its sources is rebuilt here, so pulling the repo never leaves an old UI or an
# old bundle behind. Cheap: the timestamps decide.
function Stale($sources, $artifact) {
  if (-not (Test-Path $artifact)) { return $true }
  $built = (Get-Item $artifact).LastWriteTimeUtc
  foreach ($s in $sources) {
    if (-not (Test-Path $s)) { continue }
    $newest = Get-ChildItem $s -Recurse -File -ErrorAction SilentlyContinue | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
    if ($newest -and $newest.LastWriteTimeUtc -gt $built) { return $true }
  }
  return $false
}
if (Stale @("apps/web/src", "apps/web/index.html", "apps/web/vite.config.ts") "apps/web/dist/index.html") {
  Write-Host "Rebuilding the web app (its sources are newer than the build)..."
  [void](Build-WithRetry "Web build" { pnpm build })
}
$plannerData = "apps/planner/dist/data/planner-data.json"
if (-not (Test-Path $plannerData)) {
  Write-Host "Building the planner data bundle (first run for this checkout)..."
  [void](Build-WithRetry "Planner data" { pnpm --filter '@poe2/planner' data })
  [void](Build-WithRetry "Planner build" { pnpm --filter '@poe2/planner' build })
} elseif (Stale @("apps/planner/src", "apps/planner/index.html", "apps/planner/vite.config.ts") "apps/planner/dist/index.html") {
  Write-Host "Rebuilding the planner (its sources are newer than the build)..."
  [void](Build-WithRetry "Planner build" { pnpm --filter '@poe2/planner' build })
}
if (Stale @("apps/overlay/src", "apps/overlay/electron", "apps/overlay/index.html") "overlay-app/PoE2Crafter/PoE2Crafter.exe") {
  Write-Host "Repackaging the overlay (its sources are newer than the build)..."
  if (-not (Build-WithRetry "Overlay package" { pnpm --filter '@poe2/overlay' package })) {
    Write-Host "Packaging still failed; the app keeps running the previous build. Close any PoE2Crafter window and run Start.cmd again to retry." -ForegroundColor Yellow
  }
}

Need "apps/web/dist/index.html" "Run Setup.cmd first (it builds the web app)."
Need "apps/planner/dist/index.html" "Run Setup.cmd first (it builds the planner)."
Need "apps/overlay/dist/index.html" "Run Setup.cmd first (it builds the craft page)."
# The craft page loads this next to itself; without it the page shows nothing.
Need "apps/overlay/dist/craft-data.json" "Run Setup.cmd first (it builds the craft data)."

# A previous run still serving means somebody double-clicked again: reuse it instead of fighting over
# the port and failing with EADDRINUSE somewhere in a log file.
$busy = Get-NetTCPConnection -State Listen -LocalPort 8787 -ErrorAction SilentlyContinue | Select-Object -First 1
if ($busy) {
  Write-Host "Already running on http://127.0.0.1:8787 (pid $($busy.OwningProcess))." -ForegroundColor Yellow
  Write-Host "Use that window to stop it, or run Stop.cmd, if you wanted a fresh start."
  if ($env:POE2_NO_BROWSER -ne "1") { Start-Process "http://127.0.0.1:8787/" }
  exit 0
}

Write-Host "Starting the local API and web UI on http://127.0.0.1:8787 ..."
$server = Start-Process -FilePath $pnpm -ArgumentList @("--filter", "@poe2/server", "start") -WorkingDirectory $root -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $logDir "server.log") -RedirectStandardError (Join-Path $logDir "server.err.log")
$pids.server = $server.Id

# Wait for the API before opening a window on it. The planner is served by this same process under
# /planner/, so there is no second port and nothing else to start.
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
$hubStarted = $false
if ((Test-Path $exe) -and $env:POE2_NO_BROWSER -ne "1") {
  Write-Host "Starting the tools window (Price check, Stash, Planner, Craft). The in-game overlay opens on demand from its menu, Alt+X."
  $overlay = Start-Process -FilePath $exe -ArgumentList "--hub" -WorkingDirectory (Split-Path -Parent $exe) -PassThru
  $pids.overlay = $overlay.Id
  $hubStarted = $true
} elseif (-not (Test-Path $exe)) {
  Write-Host "Overlay not packaged yet; run Setup.cmd or PoE2-Crafter.cmd." -ForegroundColor Yellow
}

# The wrapper pnpm started can exit while the server stays listening; record the process that actually
# holds the port too. Stop.cmd kills every id in this map.
function Port-Owner($port) {
  $c = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($c) { return $c.OwningProcess }
  return $null
}
$owner = Port-Owner 8787; if ($owner) { $pids.serverPort = $owner }

# Recording the ids is best effort: an unwritable .data (ACLs, Controlled Folder Access, another
# account) must not kill a running set of apps. If .data is not writable the temp file is used instead.
$pidsFile = $null
$pidsError = $null
$pidsJson = $pids | ConvertTo-Json
try {
  $pidsFile = Join-Path $dataDir "pids.json"
  if (Test-Path -LiteralPath $pidsFile -PathType Leaf) { Set-ItemProperty -Path $pidsFile -Name IsReadOnly -Value $false -ErrorAction SilentlyContinue }
  # One EPERM here should not lose the ids: try again before falling back to %TEMP%.
  for ($i = 1; $i -le 3; $i++) {
    try {
      [IO.File]::WriteAllText($pidsFile, $pidsJson, [Text.Encoding]::ASCII)
      $pidsError = $null
      break
    } catch {
      $pidsError = $_.Exception.Message
      if ($i -lt 3) { Start-Sleep -Milliseconds 300 }
    }
  }
  if ($pidsError) { $pidsFile = $null }
} catch {
  $pidsError = $_.Exception.Message
  $pidsFile = $null
}
if (-not $pidsFile) {
  try {
    # Namespaced by checkout: %TEMP% is shared, and two checkouts must not stop each other's app.
    $tag = ([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($root)))).Replace("-", "").Substring(0, 8)
    $pidsFile = Join-Path $env:TEMP "poe2-suite-pids-$tag.json"
    [IO.File]::WriteAllText($pidsFile, ($pids | ConvertTo-Json), [Text.Encoding]::ASCII)
    Write-Host "Could not write .data\pids.json ($pidsError); recorded the ids in $pidsFile instead." -ForegroundColor Yellow
    Write-Host "Stop.cmd checks that file too, so stopping still works." -ForegroundColor Yellow
  } catch {
    Write-Host "Could not record the process ids. Close this window to stop everything." -ForegroundColor Yellow
  }
}

if ($env:POE2_NO_BROWSER -eq "1") {
  Write-Host "No windows opened (POE2_NO_BROWSER=1)."
} elseif (-not $hubStarted) {
  # No packaged app: fall back to the browser. The planner is a page on the same server.
  if ($up) { Start-Process "http://127.0.0.1:8787/" }
}

Write-Host ""
Write-Host "Running. Close this window or press Ctrl+C to stop everything." -ForegroundColor Green
Write-Host "Logs: .data\logs  |  Overlay: Alt+X hide, Alt+Z click-through"
try {
  Wait-Process -Id $server.Id
} finally {
  foreach ($id in $pids.Values) { cmd /c "taskkill /PID $id /T /F >nul 2>&1" }
  Remove-Item (Join-Path $dataDir "pids.json") -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $env:TEMP "poe2-suite-pids.json") -ErrorAction SilentlyContinue
  try { if ($mutex) { $mutex.ReleaseMutex() } } catch {}
  Write-Host "Stopped."
}
