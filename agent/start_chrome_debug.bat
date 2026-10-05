@echo off
setlocal
title MoedaVerde Agent - Abrir Hezilex
cd /d "%~dp0"

echo.
echo ==========================================
echo       MoedaVerde Agent - Hezilex
echo ==========================================
echo.
echo Procurando Brave / Chrome / Edge...

set "BROWSER="
set "BROWSER_NAME="

rem Brave - caminhos mais comuns
if exist "%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe" (
  set "BROWSER=%ProgramFiles%\BraveSoftware\Brave-Browser\Application\brave.exe"
  set "BROWSER_NAME=Brave"
)
if not defined BROWSER if exist "%ProgramFiles(x86)%\BraveSoftware\Brave-Browser\Application\brave.exe" (
  set "BROWSER=%ProgramFiles(x86)%\BraveSoftware\Brave-Browser\Application\brave.exe"
  set "BROWSER_NAME=Brave"
)
if not defined BROWSER if exist "%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe" (
  set "BROWSER=%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe"
  set "BROWSER_NAME=Brave"
)

rem Chrome como fallback
if not defined BROWSER if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
  set "BROWSER_NAME=Chrome"
)
if not defined BROWSER if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
  set "BROWSER_NAME=Chrome"
)
if not defined BROWSER if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" (
  set "BROWSER=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
  set "BROWSER_NAME=Chrome"
)

rem Edge como ultimo fallback
if not defined BROWSER if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
  set "BROWSER_NAME=Edge"
)
if not defined BROWSER if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
  set "BROWSER_NAME=Edge"
)

if not defined BROWSER (
  echo.
  echo [ERRO] Nao encontrei Brave, Chrome nem Edge.
  echo.
  echo Me envie outra captura desta tela.
  echo.
  pause
  exit /b 1
)

set "PROFILE=%LOCALAPPDATA%\MoedaVerde\BrowserProfile"
if not exist "%PROFILE%" mkdir "%PROFILE%" >nul 2>nul

echo Navegador encontrado:
echo %BROWSER_NAME%
echo %BROWSER%
echo.
echo Abrindo uma janela separada para o MoedaVerde...
echo.

start "" "%BROWSER%" ^
  --remote-debugging-port=9222 ^
  --user-data-dir="%PROFILE%" ^
  --new-window ^
  "https://app.hezilex.com/traderoom"

if errorlevel 1 (
  echo.
  echo [ERRO] O Windows nao conseguiu iniciar o navegador.
  echo.
  pause
  exit /b 1
)

timeout /t 3 /nobreak >nul
echo Navegador solicitado com sucesso.
echo Se a janela abriu, pode fechar esta tela.
echo.
timeout /t 4 /nobreak >nul
exit /b 0
