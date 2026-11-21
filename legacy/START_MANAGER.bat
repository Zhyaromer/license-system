@echo off
cd /d "%~dp0"
call npm.cmd run start:manager
if errorlevel 1 pause
