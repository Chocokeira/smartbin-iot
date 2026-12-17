# Panduan deploy SmartBin (untuk anggota tim)

Folder ini berisi seluruh kode SmartBin: website, kode ESP32, dan alat bantu. Dokumentasi lengkap ada di
`README.md`; panduan ini hanya merangkum tugas deploy.

> **Password tidak ikut di paket ZIP.** Di `esp32/SmartBin_ESP32/config.h`, baris `WIFI_PASSWORD` dan
> `PERANGKAT_PASSWORD` sengaja berisi `GANTI_...`. Untuk deploy website (bagian A) keduanya tidak dibutuhkan.
> Untuk upload ke ESP32 (bagian B), minta password akun ESP32 ke pemilik project lewat chat pribadi.

## Isi folder

| Path | Isi |
|---|---|
| `public/` | Website (HTML, CSS, JavaScript). Folder inilah yang di-deploy ke Firebase Hosting |
| `esp32/SmartBin_ESP32/` | Kode ESP32 (Arduino C++): `SmartBin_ESP32.ino` (pemilah), `smartbin_cloud.h` (kirim data + mode setup HP), `config.h` (setelan) |
| `database.rules.json`, `firebase.json`, `.firebaserc` | Setelan Firebase: aturan database, hosting, nama project `smartbin-86568` |
| `deploy-website.bat` | Deploy website + aturan database |
| `jalankan-website.bat` | Mencoba website di laptop (http://localhost:5500) |
| `upload-esp32.bat` | Compile + upload ke ESP32 |
| `alat/` | Skrip bantu (Node.js) |

## A. Deploy website (tugas utama)

**Disiapkan sekali:**

1. Pasang **Node.js versi LTS** dari <https://nodejs.org> (pilihan bawaan saja).
2. Pemilik project menambahkan akun Google kamu: <https://console.firebase.google.com> → project
   **smartbin-86568** → ikon ⚙ di samping *Project Overview* → *Users and permissions* → *Add member* →
   isi email Google kamu → role **Editor** → *Add member*. Project tetap di paket gratis (Spark), tanpa billing.

**Setiap kali deploy:**

1. Ekstrak ZIP (klik kanan → *Extract All*), lalu buka folder `SmartBin-IoT`.
2. (Opsional) Coba dulu di laptop: klik dua kali `jalankan-website.bat`. Browser membuka
   <http://localhost:5500> dengan data asli (hanya membaca). Tutup jendela hitamnya kalau sudah.
3. Klik dua kali **`deploy-website.bat`**.
   - Pertama kali: dua pertanyaan `Y/n` dijawab `n`, lalu browser terbuka. Login dengan akun Google yang sudah
     ditambahkan, lalu klik *Allow*.
   - Tunggu sampai muncul **`Deploy complete!`**. Deploy pertama agak lama karena firebase-tools diunduh dulu.
4. Buka <https://smartbin-86568.web.app> lalu tekan **Ctrl+F5**. Di bawah halaman harus tertulis
   *Data langsung dari Firebase Realtime Database*, dan *Daftar alat* berisi unit SmartBin.

**Kalau gagal:**

- Muncul error izin (*permission*, *403*) atau project tidak ditemukan: akun belum ditambahkan, atau yang login akun
  lain. Jalankan `npx firebase-tools logout` di Command Prompt, lalu ulangi langkah 3.
- `'node' is not recognized`: Node.js belum terpasang, atau jendela belum dibuka ulang setelah memasang.

`deploy-website.bat` juga meng-upload `database.rules.json`. Aturan itu yang membuat hanya ESP32 yang boleh menulis
data, jadi **jangan diubah**: salah ubah bisa membuat ESP32 ditolak atau database terbuka untuk siapa saja.

## B. Upload kode ke ESP32 (hanya kalau kode ESP32 diubah)

ESP32 sudah berisi firmware **v1.5**. Langkah ini tidak dibutuhkan untuk deploy website.

1. Buka `esp32/SmartBin_ESP32/config.h` dengan Notepad, lalu isi:
   - `PERANGKAT_PASSWORD`: password akun ESP32 dari pemilik project. Jangan disebar.
   - `WIFI_PASSWORD`: password WiFi/hotspot. Boleh dibiarkan `GANTI_...`, lalu WiFi diatur lewat HP setelah upload
     (bagian C), atau diketik saat menjalankan `upload-esp32.bat --wifi` (tidak terlihat saat diketik).
2. Pilih salah satu cara upload:
   - **Arduino IDE 2**: *Boards Manager* → **esp32 by Espressif** versi **2.0.17**; *Library Manager* →
     **ESP32Servo**; board **ESP32 Dev Module**, *Upload Speed* **230400**. Buka `SmartBin_ESP32.ino`, lalu *Upload*.
   - **arduino-cli** di `%LOCALAPPDATA%\Programs\arduino-cli`, lalu klik dua kali `upload-esp32.bat`
     (README bagian 8).
3. Board memakai chip USB **CP2102**. Kalau port COM tidak muncul, pasang driver Silicon Labs lewat
   *Windows Update → Advanced options → Optional updates → Driver updates*.
4. Cek hasilnya di website: unit tampil *Online* dengan firmware v1.5. Jangan biarkan Serial Monitor terbuka lama,
   karena driver CP210x pernah membuat laptop blue screen. Pantau lewat website saja.

## C. Ganti ID unit lewat HP (1 board jadi Unit 1–4)

1. Saat ESP32 menyala, **tahan tombol BOOT 3 detik** sampai LED biru berkedip. Jangan tekan tombol EN/RST.
2. Sambungkan HP ke WiFi **`SmartBin-Setup-XXXX`** dengan password `smartbin`. Halaman *Atur SmartBin* akan
   terbuka sendiri; kalau tidak, buka <http://192.168.4.1>.
   - Kalau hotspot yang dipakai alat berasal dari HP yang sama, pakai HP atau laptop lain untuk langkah ini, atau
     nyalakan lagi hotspot setelah menekan *Simpan*.
3. Ketuk **Unit 2**, lalu **Simpan & mulai ulang**. Password WiFi cukup dikosongkan kalau WiFi tidak diganti.
4. Sekitar 30 detik kemudian, **SmartBin 2 (`tong-02`)** online di website. SmartBin 1 tampil
   *Tidak aktif · Board dipakai sebagai SmartBin 2*, bukan *Offline*, karena nomor seri board-nya sama.
5. Untuk kembali ke unit awal, ulangi langkah 1–3 dan pilih **Unit 1** (atau tombol
   *Kembalikan ke pengaturan config.h*).

Data setiap ID (isi bak, hitungan, log, grafik) terpisah dan tidak hilang saat berganti unit.

## Jangan

- Jangan bagikan `config.h` yang sudah berisi password, baik di grup, LMS, maupun GitHub.
- Jangan ubah `database.rules.json`, dan jangan mengaktifkan billing (paket Blaze).
- Jangan jalankan `alat/simulasi-esp32.mjs` ke database asli kecuali memang ingin menambah data uji. Hapus lagi
  dengan `--reset` (README bagian 4).

## Teknologi yang dipakai (untuk laporan / presentasi)

- **ESP32**: C++ (Arduino core esp32 2.0.17), FreeRTOS dua core, HTTPS REST ke Firebase. Mode setup HP memakai
  WebServer, DNSServer (captive portal), dan Preferences (flash NVS).
- **Cloud**: Firebase Realtime Database (Singapura), Firebase Authentication (akun khusus ESP32), Firebase Hosting.
- **Website**: HTML, CSS, dan JavaScript (ES modules) tanpa framework; Firebase JS SDK 10.14.1; Chart.js 4.4.1.
- **Notifikasi**: ntfy.sh (HP) dan Notification API browser.
- **Alat bantu laptop**: Node.js, file `.bat`, PowerShell.
