@echo off
title Song Bot - Setup Check
rem Double-click after editing .env to verify your TikTok username + Euler key
rem without having to go live first.
set "PATH=C:\Program Files\nodejs;%PATH%"
cd /d "%~dp0"
node --env-file=.env diag.mjs
echo.
pause
