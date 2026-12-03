@echo off
rem PoE 2 crafting overlay: double-click to start.
rem Prefers the packaged build (overlay-app\PoE2Crafter); falls back to Electron from the repo.
setlocal
cd /d "%~dp0"
if exist "overlay-app\PoE2Crafter\PoE2Crafter.exe" (
  start "" "overlay-app\PoE2Crafter\PoE2Crafter.exe"
  exit /b 0
)
if not exist "apps\overlay\dist\index.html" (
  echo Building the crafter overlay for the first time...
  call pnpm --filter @poe2/overlay data
  call pnpm --filter @poe2/overlay build
)
start "" "apps\overlay\node_modules\electron\dist\electron.exe" "apps\overlay\electron\main.cjs"
