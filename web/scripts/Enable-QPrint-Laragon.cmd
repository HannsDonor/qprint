@echo off
setlocal EnableExtensions DisableDelayedExpansion

set "qprintNode=%ProgramFiles%\nodejs\node.exe"
if defined ProgramW6432 if exist "%ProgramW6432%\nodejs\node.exe" set "qprintNode=%ProgramW6432%\nodejs\node.exe"
if not exist "%qprintNode%" set "qprintNode=node.exe"
for %%I in ("%~dp0..") do set "qprintWeb=%%~fI"
"%qprintNode%" "%~dp0Configure-QPrint-Laragon.mjs" "C:\laragon\usr\Procfile" "%qprintWeb%"
set "qprintResult=%errorlevel%"
call "%~dp0Start-QPrintSite.cmd"
if errorlevel 1 (
    set "qprintResult=1"
) else (
    start "" "http://127.0.0.1:3000/"
)
if not "%qprintResult%"=="0" pause
exit /b %qprintResult%
