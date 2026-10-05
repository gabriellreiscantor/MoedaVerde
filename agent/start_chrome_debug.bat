@echo off
setlocal
title MoedaVerde Agent - Abrir Hezilex
cd /d "%~dp0"

echo.
echo ==========================================
echo        MoedaVerde Agent - Hezilex
echo ==========================================
echo.
echo Procurando Google Chrome...

set "CHROME="

if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
)

if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
)

if not defined CHROME if exist "%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe" (
  set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
)

if not defined CHROME (
  for /f "tokens=2,*" %%A in ('reg query "HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" /ve 2^>nul ^| find "REG_SZ"') do set "CHROME=%%B"
)

if not defined CHROME (
  for /f "tokens=2,*" %%A in ('reg query "HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe" /ve 2^>nul ^| find "REG_SZ"') do set "CHROME=%%B"
)

if not defined CHROME (
  echo.
  echo [ERRO] Nao encontrei o Google Chrome neste computador.
  echo.
  echo Instale o Google Chrome ou me envie uma captura desta tela.
  echo.
  pause
  exit /b 1
)

if not exist "%CHROME%" (
  echo.
  echo [ERRO] O Chrome foi localizado no registro, mas o arquivo nao existe:
  echo %CHROME%
  echo.
  pause
  exit /b 1
)

set "PROFILE=%LOCALAPPDATA%\MoedaVerde\ChromeProfile"
if not exist "%PROFILE%" mkdir "%PROFILE%" >nul 2>nul

echo Chrome encontrado:
echo %CHROME%
echo.
echo Abrindo uma janela separada para o MoedaVerde...
echo.

start "" "%CHROME%" ^
  --remote-debugging-port=9222 ^
  --user-data-dir="%PROFILE%" ^
  --new-window ^
  "https://app.hezilex.com/traderoom"

if errorlevel 1 (
  echo.
  echo [ERRO] O Windows nao conseguiu iniciar o Chrome.
  echo.
  pause
  exit /b 1
)

timeout /t 3 /nobreak >nul

echo Chrome solicitado com sucesso.
echo Se a janela abriu, pode fechar esta tela.
echo.
timeout /t 4 /nobreak >nul
exit /b 0
