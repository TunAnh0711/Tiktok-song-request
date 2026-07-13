@echo off
setlocal
set "SILENT=%~1"
title TikTok Song Request Bot
cd /d "%~dp0"

rem ── Find Node.js: bundled runtime first, then a system install, else download ──
if exist "runtime\node.exe" (
  set "PATH=%~dp0runtime;%PATH%"
  goto have_node
)
set "PATH=C:\Program Files\nodejs;%PATH%"
where node >nul 2>nul
if not errorlevel 1 goto have_node

echo First-time setup: downloading Node.js (about 35 MB)...
echo This only happens once. Please wait...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest 'https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip' -OutFile 'node-tmp.zip'; Expand-Archive 'node-tmp.zip' -DestinationPath 'node-tmp' -Force; Move-Item 'node-tmp\node-v24.18.0-win-x64' 'runtime'; Remove-Item 'node-tmp.zip' -Force; Remove-Item 'node-tmp' -Recurse -Force"
if not exist "runtime\node.exe" (
  echo Could not download Node.js. Check your internet connection and run this again.
  goto fail
)
set "PATH=%~dp0runtime;%PATH%"
:have_node

rem ── Install dependencies if they are not bundled ──
if not exist "node_modules" (
  echo Installing components... this happens once and takes a minute or two.
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo Install failed - check your internet connection and run this again.
    goto fail
  )
)

rem ── Build if dist is missing (dev machines; shared zips come prebuilt) ──
if not exist "dist\main.js" (
  echo Preparing the app...
  call npm install --no-audit --no-fund
  call npm run build
  if errorlevel 1 (
    echo Build failed. See the error above.
    goto fail
  )
)

rem ── Run; exit code 42 means "settings changed, restart me" ──
:run
node dist\main.js
if %errorlevel%==42 goto run

if not "%SILENT%"=="silent" (
  echo.
  echo Bot stopped. You can close this window.
  pause
)
exit /b 0

:fail
if not "%SILENT%"=="silent" pause
exit /b 1
