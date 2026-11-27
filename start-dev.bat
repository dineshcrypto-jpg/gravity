@echo off
cd /d "%~dp0"
set "PATH=%~dp0..;C:\Users\jasma\Downloads\Dinesh;%PATH%"
echo ===================================================
echo   KSN Super Store - Starting Local Server
echo   Open in your browser: http://localhost:3000
echo ===================================================
call npm.cmd run dev
pause
