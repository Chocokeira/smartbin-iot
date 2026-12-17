@echo off
title SmartBin - pasang aplikasi Windows
cd /d "%~dp0"
echo Memasang SmartBin ke Start Menu...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "alat\pasang-aplikasi.ps1"
echo.
pause
