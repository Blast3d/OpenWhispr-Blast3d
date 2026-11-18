@echo off
setlocal
cd /d "%~dp0"
if not defined OPENWHISPR_CHANNEL set "OPENWHISPR_CHANNEL=staging"
node scripts\run-electron.js --workspace
