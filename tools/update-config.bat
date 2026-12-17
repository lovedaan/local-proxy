@echo off
cd /d "%~dp0.."
node "%~dp0update-discovered-nodes.js"
echo.
pause
