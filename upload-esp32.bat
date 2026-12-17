@echo off
setlocal
title SmartBin - upload kode ke ESP32
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto tanpanode

rem Pilihan: --wifi (ganti WiFi), --cek (compile saja), --port COM5, --tanpa-monitor. Lihat --help.
node alat\upload-esp32.mjs %*
goto akhir

:tanpanode
echo Node.js belum terpasang. Unduh dari https://nodejs.org lalu jalankan file ini lagi.

:akhir
echo.
pause
