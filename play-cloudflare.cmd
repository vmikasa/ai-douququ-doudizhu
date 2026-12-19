@echo off
setlocal
cd /d "%~dp0"
node launch.js --online --cloudflare
if errorlevel 1 pause
