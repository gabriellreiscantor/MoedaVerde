@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title MoedaVerde Agent - Diagnostico

if not exist "MoedaVerdeAgent.exe" (
  echo.
  echo [ERRO] Nao encontrei MoedaVerdeAgent.exe nesta pasta.
  echo.
  echo Coloque este arquivo na mesma pasta do MoedaVerdeAgent.exe.
  echo.
  pause
  exit /b 1
)

set "OUT=%TEMP%\MoedaVerdeAgent_Diagnostico.txt"

echo.
echo ==========================================
echo      MoedaVerde Agent - Diagnostico
echo ==========================================
echo.
echo Executando teste...
echo.

MoedaVerdeAgent.exe doctor > "%OUT%" 2>&1

cls
echo.
echo ==========================================
echo      RESULTADO DO DIAGNOSTICO
echo ==========================================
echo.
type "%OUT%"
echo.
echo ==========================================
echo.
echo [1] Copiar TODO o resultado
echo [2] Salvar resultado em TXT nesta pasta
echo [3] Sair
echo.

:MENU
choice /c 123 /n /m "Escolha uma opcao: "

if errorlevel 3 goto END
if errorlevel 2 goto SAVE
if errorlevel 1 goto COPY

:COPY
type "%OUT%" | clip
echo.
echo [OK] Resultado completo copiado.
echo Agora e so colar aqui no ChatGPT com CTRL+V.
echo.
goto MENU

:SAVE
copy /y "%OUT%" "%~dp0diagnostico_moedaverde.txt" >nul
echo.
echo [OK] Salvo em:
echo %~dp0diagnostico_moedaverde.txt
echo.
goto MENU

:END
exit /b 0
