@echo off
title SmartBin - website lokal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terpasang. Unduh dari https://nodejs.org lalu jalankan file ini lagi.
  pause
  exit /b 1
)
start "" http://localhost:5500
node alat\server-lokal.mjs
pause
