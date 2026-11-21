@echo off
cd /d "%~dp0"
call npm.cmd run start:generator
if errorlevel 1 pause
