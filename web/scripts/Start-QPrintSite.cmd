@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "qprintNode=%ProgramFiles%\nodejs\node.exe"
if not exist "%qprintNode%" set "qprintNode=node.exe"
"%qprintNode%" "%~dp0Start-QPrintSite.mjs"
exit /b %errorlevel%
