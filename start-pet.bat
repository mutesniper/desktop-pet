@echo off
cd /d "%~dp0"
if not exist "%~dp0node_modules\electron\dist\electron.exe" goto missing
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0

:missing
echo Electron is not installed. Please run: npm install
pause
exit /b 1
