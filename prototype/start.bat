@echo off
cd /d "%~dp0"
echo Starting AI work map server ...
echo Page:  http://127.0.0.1:8901/
echo Stop:  Ctrl+C
echo.
where py >nul 2>nul
if %errorlevel%==0 (
  py -B bin\wm.py serve --port 8901 %*
) else (
  python -B bin\wm.py serve --port 8901 %*
)
pause
