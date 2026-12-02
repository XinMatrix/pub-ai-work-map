@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required.
  pause
  exit /b 1
)
if "%~1"=="" (
  node connect.mjs --dashboard --open
) else (
  node server.mjs --open %*
)
if errorlevel 1 pause
