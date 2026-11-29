@echo off
cd /d "%~dp0"
if not exist "server.mjs" (
  echo Please unzip the whole folder first.
  echo Right-click the zip file and choose "Extract All", then open start.bat in the new folder.
  pause
  exit /b 1
)
rem The Windows package brings its own Node.js in the "node" folder
if exist "node\node.exe" (
  "node\node.exe" server.mjs
  pause
  exit /b
)
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed.
  echo Install the LTS version from https://nodejs.org then double-click this file again.
  pause
  exit /b 1
)
if not exist "node_modules\unpdf\package.json" (
  echo Setting up PDF reading. This happens once and needs the internet.
  call npm install --omit=dev --ignore-scripts --no-audit --no-fund
  if errorlevel 1 echo PDF setup failed. The app still works with Word files and pasted text.
)
node server.mjs
pause
