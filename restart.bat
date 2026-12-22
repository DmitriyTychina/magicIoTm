@echo off
chcp 65001 >nul
title magicIoTm - Restart
cd /d "%~dp0"
set "LOG=%~dp0magicIoTm.log"
echo [%DATE% %TIME%] restart.bat: restart requested >> "%LOG%"
echo Restarting magicIoTm...

rem Stop the previous server instance: kills its python (from this folder),
rem closes the old server window and waits until port 5005 is released.
call stop.bat
echo [%DATE% %TIME%] restart.bat: old instance stopped >> "%LOG%"

rem Extra safety delay before starting the fresh instance.
rem ping вместо timeout: timeout не работает без консоли (автоперезапуск).
ping -n 3 127.0.0.1 >nul

rem Start a new server window (same as before).
start "" "%~dp0run.bat"
echo [%DATE% %TIME%] restart.bat: new server window started >> "%LOG%"
echo Restart complete.
rem Close this helper console (the server keeps its own window).
exit