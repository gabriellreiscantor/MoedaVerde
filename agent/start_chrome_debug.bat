@echo off
set "CHROME=%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" (
  echo Google Chrome nao encontrado em:
  echo %CHROME%
  pause
  exit /b 1
)
set "PROFILE=%LOCALAPPDATA%\MoedaVerde\ChromeProfile"
start "" "%CHROME%" --remote-debugging-port=9222 --user-data-dir="%PROFILE%" https://app.hezilex.com/traderoom
