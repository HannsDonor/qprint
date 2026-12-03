@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "qprintPowerShell=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "qprintReader=%~dp0Watch-QPrintPrinter.ps1"

if /i "%~1"=="--probe" (
    "%qprintPowerShell%" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%qprintReader%" -Probe
    exit /b
)

"%qprintPowerShell%" -NoLogo -NoProfile -STA -ExecutionPolicy RemoteSigned -File "%qprintReader%" -PdfRenderer Windows -Setup
if errorlevel 1 pause
