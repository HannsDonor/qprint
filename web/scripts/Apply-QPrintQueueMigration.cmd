@echo off
setlocal EnableExtensions DisableDelayedExpansion

node.exe "%~dp0Apply-QPrintQueueMigration.mjs"
set "result=%errorlevel%"
pause
exit /b %result%
