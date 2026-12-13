@echo off
cd /d "%~dp0"
set "POWERSHELL_TELEMETRY_OPTOUT=1"
set "DOTNET_CLI_TELEMETRY_OPTOUT=1"
set "VSCMD_SKIP_SENDTELEMETRY=1"
set "HF_HUB_DISABLE_TELEMETRY=1"
set "DO_NOT_TRACK=1"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-jaitts.ps1" %*
pause
