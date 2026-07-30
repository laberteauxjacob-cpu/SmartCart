@echo off
set "SMARTCART_ROOT=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SMARTCART_ROOT%scripts\set-openai-key.ps1"
echo.
pause
