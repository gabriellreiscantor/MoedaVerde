@echo off
cd /d "%~dp0"
title MoedaVerde Agent - Diagnostico
MoedaVerdeAgent.exe doctor
echo.
pause
