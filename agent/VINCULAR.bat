@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title MoedaVerde Agent - Vincular

echo.
echo ==========================================
echo        MoedaVerde Agent - Vincular
echo ==========================================
echo.

MoedaVerdeAgent.exe init
if errorlevel 1 (
  echo.
  echo [ERRO] Nao consegui criar/ler a identidade do Agent.
  echo.
  pause
  exit /b 1
)

set "STATE=%APPDATA%\MoedaVerde\agent.json"
if not exist "%STATE%" (
  if exist "%LOCALAPPDATA%\MoedaVerde\agent.json" set "STATE=%LOCALAPPDATA%\MoedaVerde\agent.json"
)

if not exist "%STATE%" (
  echo.
  echo [ERRO] Nao encontrei o arquivo de identidade do Agent.
  echo.
  pause
  exit /b 1
)

for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "(Get-Content -Raw '%STATE%' | ConvertFrom-Json).install_id"`) do set "MV_ID=%%I"
for /f "usebackq delims=" %%I in (`powershell -NoProfile -Command "(Get-Content -Raw '%STATE%' | ConvertFrom-Json).bridge_token"`) do set "MV_CODE=%%I"

:MENU
cls
echo.
echo ==========================================
echo        MoedaVerde Agent - Vincular
echo ==========================================
echo.
echo ID da instalacao:
echo %MV_ID%
echo.
echo Codigo de pareamento:
echo %MV_CODE%
echo.
echo ------------------------------------------
echo [1] Copiar ID da instalacao
echo [2] Copiar codigo de pareamento
echo [3] Copiar ID + codigo
echo [4] Sair
echo ------------------------------------------
echo.

choice /c 1234 /n /m "Escolha uma opcao: "

if errorlevel 4 goto END
if errorlevel 3 goto COPY_BOTH
if errorlevel 2 goto COPY_CODE
if errorlevel 1 goto COPY_ID

:COPY_ID
<nul set /p "=%MV_ID%" | clip
echo.
echo [OK] ID copiado para a area de transferencia.
timeout /t 2 /nobreak >nul
goto MENU

:COPY_CODE
<nul set /p "=%MV_CODE%" | clip
echo.
echo [OK] Codigo copiado para a area de transferencia.
timeout /t 2 /nobreak >nul
goto MENU

:COPY_BOTH
(
  echo ID: %MV_ID%
  echo CODIGO: %MV_CODE%
) | clip
echo.
echo [OK] ID + codigo copiados para a area de transferencia.
timeout /t 2 /nobreak >nul
goto MENU

:END
exit /b 0
