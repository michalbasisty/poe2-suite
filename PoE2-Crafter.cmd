@echo off
rem PoE 2 crafting overlay: double-click to start. Builds the data bundle and panel the first time.
setlocal
cd /d "%~dp0"
if not exist "apps\overlay\dist\index.html" (
  echo Building the crafter overlay for the first time...
  call pnpm --filter @poe2/overlay data
  call pnpm --filter @poe2/overlay build
)
start "" "apps\overlay\node_modules\electron\dist\electron.exe" "apps\overlay\electron\main.cjs"
