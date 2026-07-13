@echo off
setlocal
title Package Song Bot for sharing
cd /d "%~dp0"
set "PATH=%~dp0runtime;C:\Program Files\nodejs;%PATH%"

echo [1/5] Building the app...
call npm install --no-audit --no-fund
call npm run build
if errorlevel 1 (echo Build failed - fix the error above first. & pause & exit /b 1)

echo [2/5] Bundling a portable Node.js runtime (so your friend installs nothing)...
if not exist "runtime\node.exe" (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; Invoke-WebRequest 'https://nodejs.org/dist/v24.18.0/node-v24.18.0-win-x64.zip' -OutFile 'node-tmp.zip'; Expand-Archive 'node-tmp.zip' -DestinationPath 'node-tmp' -Force; Move-Item 'node-tmp\node-v24.18.0-win-x64' 'runtime'; Remove-Item 'node-tmp.zip' -Force; Remove-Item 'node-tmp' -Recurse -Force"
)
if not exist "runtime\node.exe" (echo Could not download the runtime - check your internet. & pause & exit /b 1)

echo [3/5] Arranging files: launcher + instructions on top, everything else in "app"...
set "STAGE=%TEMP%\songbot-share"
if exist "%STAGE%" rmdir /s /q "%STAGE%"
mkdir "%STAGE%\app"
robocopy dist "%STAGE%\app\dist" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto copyfail
robocopy public "%STAGE%\app\public" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto copyfail
robocopy node_modules "%STAGE%\app\node_modules" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto copyfail
robocopy runtime "%STAGE%\app\runtime" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto copyfail
copy /y package.json "%STAGE%\app\" >nul
copy /y start-bot.cmd "%STAGE%\app\" >nul
copy /y "Start Song Bot.vbs" "%STAGE%\" >nul
copy /y "tools\READ-ME-FIRST.txt" "%STAGE%\READ ME FIRST.txt" >nul

echo [4/5] Pre-filling your service keys so your friend only enters their username...
node tools\make-share-env.mjs "%STAGE%\app"
if errorlevel 1 (echo Could not prepare the shared settings. & pause & exit /b 1)

echo [5/5] Creating the zip on your Desktop (takes a minute)...
set "OUT=%USERPROFILE%\Desktop\TikTok-Song-Bot.zip"
if exist "%OUT%" del "%OUT%"
rem Personal values are NOT included (your TikTok username, your Spotify
rem login). Your Euler + Spotify app keys ARE included - only share with
rem people you trust.
tar -a -c -f "%OUT%" -C "%STAGE%" "Start Song Bot.vbs" "READ ME FIRST.txt" app
if errorlevel 1 (echo Could not create the zip. & pause & exit /b 1)
rmdir /s /q "%STAGE%"

echo.
echo Done! Send this file to your friend:
echo   %OUT%
echo.
echo When they unzip it they see just two things: "Start Song Bot" and
echo "READ ME FIRST". They double-click Start Song Bot, type their TikTok
echo username, connect their Spotify - done. No windows, browser only.
echo.
echo ONE thing left on your side: add your friend's Spotify account email in
echo your Spotify app (developer.spotify.com/dashboard - your app - User
echo Management), or Spotify will refuse their login.
pause
exit /b 0

:copyfail
echo Could not copy the app files. Close anything using this folder and retry.
pause
exit /b 1
