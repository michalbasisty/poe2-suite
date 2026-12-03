@echo off
rem Start the API + web UI, the planner and the in-game overlay. Close the window to stop.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1"
