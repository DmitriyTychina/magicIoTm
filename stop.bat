@echo off
chcp 65001 >nul
title magicIoTm - Stop
cd /d "%~dp0"
echo Stopping magicIoTm...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0stop.ps1"
exit /b