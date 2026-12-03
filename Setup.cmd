@echo off
rem One-time setup: dependencies, .env, game data, builds, checks, desktop shortcut.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup.ps1"
echo.
pause
