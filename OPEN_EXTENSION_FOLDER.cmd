@echo off
set "SMARTCART_ROOT=%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%SMARTCART_ROOT%scripts\open-extension-folder.ps1"
echo.
pause
