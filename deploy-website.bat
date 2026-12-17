@echo off
setlocal
title SmartBin - upload website ke Firebase
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto tanpanode

echo [1/2] Login Firebase
echo       Jawab dua pertanyaan Y/n dengan n, lalu browser akan terbuka:
echo       pilih akun Google pemilik project dan klik Izinkan / Allow.
echo       Kalau sudah pernah login, langkah ini langsung lewat.
echo.
rem Login dijalankan dari folder TEMP: login berlaku untuk semua folder, dan
rem CLI menolak berjalan kalau .firebaserc di folder ini masih berisi placeholder.
pushd "%TEMP%"
call npx --yes firebase-tools login --interactive
set HASIL_LOGIN=%errorlevel%
popd
if not "%HASIL_LOGIN%"=="0" goto gagal

findstr /c:"GANTI" .firebaserc >nul
if not errorlevel 1 goto belumproject

echo.
echo [2/2] Upload website dan aturan database...
call npx --yes firebase-tools deploy --only hosting,database
if errorlevel 1 goto gagal
echo.
echo Selesai. Website bisa dibuka di alamat "Hosting URL" di atas.
goto akhir

:belumproject
echo.
echo Login berhasil. Project Firebase belum diisi di file .firebaserc,
echo jadi belum ada yang di-upload. Buat project dulu - lihat README bagian 2 -
echo lalu jalankan file ini lagi.
goto akhir

:tanpanode
echo Node.js belum terpasang. Unduh dari https://nodejs.org lalu jalankan file ini lagi.
goto akhir

:gagal
echo.
echo Gagal. Baca pesan error di atas.

:akhir
echo.
pause
