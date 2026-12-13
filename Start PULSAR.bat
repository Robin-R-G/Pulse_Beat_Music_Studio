@echo off
cd /d "%~dp0"
rem Give the server a moment to start before the browser opens.
start "" /b cmd /c "ping -n 2 127.0.0.1 >nul & start http://localhost:3000"
node server.js
pause
