@echo off
chcp 65001 >nul
title TikTok Song Request Studio
cd /d "%~dp0"

if not exist "node_modules" (
  echo [setup] Dang cai dat thu vien lan dau...
  call npm install
)

if not exist "dist\main.js" (
  echo [build] Dang bien dich ma nguon...
  call npm run build
)

:run
node dist/main.js
if %ERRORLEVEL% EQU 42 (
  echo [bot] Dang khoi dong lai voi cau hinh moi...
  timeout /t 1 /nobreak >nul
  goto run
)
pause
