@echo off
set "SMARTCART_ROOT=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SMARTCART_ROOT%scripts\set-extension-id.ps1"
echo.
pause
