@echo off
chcp 65001 >nul
title magicIoTm - Configurator
cd /d "%~dp0"
echo [%DATE% %TIME%] run.bat: starting magicIoTm >> "%~dp0magicIoTm.log"
echo Starting magicIoTm...
python app.py
pause
