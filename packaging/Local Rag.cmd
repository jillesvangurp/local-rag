@echo off
setlocal
set "NODE=%~dp0runtime\node.exe"
if not exist "%NODE%" (
  where node.exe >nul 2>nul || (
    echo Install Node.js 24.12 or newer from https://nodejs.org/ and try again.
    pause
    exit /b 1
  )
  set "NODE=node"
)
"%NODE%" "%~dp0start.mjs" %*
if errorlevel 1 (
  pause
  exit /b 1
)
