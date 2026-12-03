# One-time setup for poe2-suite on Windows. Start.cmd runs this by itself on a fresh checkout;
# run Setup.cmd to repair or force it.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup.ps1 [-Contact you@example.com]
param([string]$Contact = "", [switch]$Quiet)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root

function Step($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host "!! $text" -ForegroundColor Red; exit 1 }

# A write can come back EPERM on this drive (scanner, file not yet released). Clearing vite's config
# temp files and trying once more is enough; `--configLoader runner` in the build scripts means there
# is normally no temp file at all.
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

Step "Checking Node and pnpm"
$node = (node -v 2>$null)
if (-not $node) { Fail "Node.js is not installed. Install Node 22 or newer from https://nodejs.org and run Setup.cmd again." }
$major = [int](($node -replace "^v", "") -split "\.")[0]
if ($major -lt 22) { Write-Host "Node $node found; 22 or newer is expected. Continuing." -ForegroundColor Yellow }
$pnpm = (pnpm -v 2>$null)
if (-not $pnpm) {
  Write-Host "pnpm not found; enabling it through corepack..."
  corepack enable
  corepack prepare pnpm@10.28.0 --activate
  $pnpm = (pnpm -v 2>$null)
  if (-not $pnpm) { Fail "Could not enable pnpm. Install it from https://pnpm.io/installation and run Setup.cmd again." }
}
Write-Host "node $node, pnpm $pnpm"

Step "Installing dependencies (pnpm install)"
# pnpm writes a temp file next to the lockfile. An interrupted run can leave one behind, and a virus
# scanner can hold a fresh one for a moment, which shows up as EPERM. Clear stale ones, prefer a
# frozen install (it does not rewrite the lockfile at all), and retry before giving up.
Get-ChildItem -Path $root -Filter "_tmp_*" -File -Force -ErrorAction SilentlyContinue |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddMinutes(-5) } |
  Remove-Item -Force -ErrorAction SilentlyContinue
$installed = $false
for ($attempt = 1; $attempt -le 3 -and -not $installed; $attempt++) {
  if (Test-Path "pnpm-lock.yaml") { pnpm install --frozen-lockfile } else { pnpm install }
  if ($LASTEXITCODE -eq 0) { $installed = $true; break }
  Write-Host "pnpm install failed (attempt $attempt). Retrying with a plain install in 3 seconds..." -ForegroundColor Yellow
  Start-Sleep -Seconds 3
  pnpm install
  if ($LASTEXITCODE -eq 0) { $installed = $true }
}
if (-not $installed) {
  Write-Host ""
  Write-Host "pnpm install keeps failing (EPERM usually means Windows refused a write in this folder)." -ForegroundColor Red
  Write-Host "Try, in this order:"
  Write-Host "  1. close every other Start.cmd / Setup.cmd window and run it again;"
  Write-Host "  2. if you use Windows Defender Controlled folder access or another antivirus, allow this folder;"
  Write-Host "  3. run this once in the folder to see the same error unfiltered:  pnpm install"
  Write-Host "  4. if it persists, run Start.cmd once with 'Run as administrator'."
  exit 1
}

Step "Environment file (.env)"
if (Test-Path ".env") {
  Write-Host ".env already exists; leaving it alone."
} else {
  $email = if ($Contact) { $Contact } elseif ($Quiet) { "" } else { Read-Host "Contact email for the GGG User-Agent (blank for none)" }
  $agent = if ($email) { "poe2-suite/0.1 (contact: $email)" } else { "poe2-suite/0.1 (local)" }
  $text = [IO.File]::ReadAllText((Join-Path $root ".env.example"))
  $text = $text -replace 'POE2_USER_AGENT=".*"', ('POE2_USER_AGENT="' + $agent + '"')
  [IO.File]::WriteAllText((Join-Path $root ".env"), $text, (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "Wrote .env with: $agent"
}

Step "Game data"
$hasData = $false
if (Test-Path ".cache/gamedata") {
  $hasData = (Get-ChildItem ".cache/gamedata" -Directory | Where-Object { Test-Path (Join-Path $_.FullName "mods.min.json") }).Count -gt 0
}
if ($hasData) {
  Write-Host "Game data present in .cache/gamedata."
} else {
  Write-Host "No game data yet. This downloads the newest patch from GGG's CDN; 2-15 minutes."
  pnpm --filter '@poe2/gamedata' update
  if ($LASTEXITCODE -ne 0) { Write-Host "Game data download failed. The price checker still works; the planner and item import need it." -ForegroundColor Yellow }
}

Step "Planner data bundle and build"
if (-not (Build-WithRetry "Planner data" { pnpm --filter '@poe2/planner' data })) {
  Write-Host "Planner data failed; the planner will ask for it again on first start." -ForegroundColor Yellow
}
if (-not (Build-WithRetry "Planner build" { pnpm --filter '@poe2/planner' build })) { Fail "Planner build failed." }

Step "Building the web app"
if (-not (Build-WithRetry "Web build" { pnpm build })) { Fail "Web build failed." }

Step "Packaging the in-game overlay"
# The craft page reads public/craft-data.json; without this step a fresh checkout has an empty page.
if (-not (Build-WithRetry "Craft data" { pnpm --filter '@poe2/overlay' data })) { Fail "Craft data bundle failed (public/craft-data.json)." }
if (-not (Build-WithRetry "Overlay package" { pnpm --filter '@poe2/overlay' package })) {
  Write-Host "Overlay packaging failed; PoE2-Crafter.cmd can still run it from the repo. Close any PoE2Crafter window and run Setup.cmd again." -ForegroundColor Yellow
}

Step "Checks"
pnpm typecheck
if ($LASTEXITCODE -ne 0) { Fail "Typecheck failed." }
pnpm test
if ($LASTEXITCODE -ne 0) { Fail "Tests failed." }

Step "Desktop shortcut"
try {
  $ws = New-Object -ComObject WScript.Shell
  $lnk = Join-Path ([Environment]::GetFolderPath("Desktop")) "PoE 2 tools.lnk"
  $sc = $ws.CreateShortcut($lnk)
  $sc.TargetPath = (Join-Path $root "Start.cmd")
  $sc.WorkingDirectory = $root
  $sc.IconLocation = "$env:SystemRoot\System32\shell32.dll,13"
  $sc.Save()
  Write-Host "Created $lnk"
} catch {
  Write-Host "Could not create the shortcut (not fatal): $_" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "Setup done." -ForegroundColor Green
Write-Host "Start everything with Start.cmd or the 'PoE 2 tools' desktop shortcut."
Write-Host "How to test each part: TESTING.md"
