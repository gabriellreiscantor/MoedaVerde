@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Rode setup_windows.bat primeiro.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" run_agent.py doctor
echo.
pause
