@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "qprintNode=%ProgramFiles%\nodejs\node.exe"
if defined ProgramW6432 if exist "%ProgramW6432%\nodejs\node.exe" set "qprintNode=%ProgramW6432%\nodejs\node.exe"
if not exist "%qprintNode%" set "qprintNode=node.exe"
if not defined RAYON_NUM_THREADS set "RAYON_NUM_THREADS=2"
if not defined UV_THREADPOOL_SIZE set "UV_THREADPOOL_SIZE=2"

if /i "%~1"=="--serve" goto qprint_serve

schtasks.exe /Query /TN "QPrint Laragon Site" >NUL 2>&1
if not errorlevel 1 (
    schtasks.exe /Run /TN "QPrint Laragon Site" >NUL 2>&1
    if not errorlevel 1 (
        "%qprintNode%" "%~dp0Start-QPrintSite.mjs" --wait
        if not errorlevel 1 exit /b 0
    )
)

"%qprintNode%" "%~dp0Start-QPrintSite.mjs"
exit /b %errorlevel%

:qprint_serve
"%qprintNode%" "%~dp0Start-QPrintSite.mjs" --serve
exit /b %errorlevel%
