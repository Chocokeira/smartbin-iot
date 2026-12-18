# Panduan deploy SmartBin (untuk anggota tim)

Folder ini berisi seluruh kode SmartBin: website, kode ESP32, dan alat bantu. Dokumentasi lengkap ada di
`README.md`; panduan ini hanya merangkum tugas deploy.

> **Ini paket versi 3 (17 Des 2026).** Isinya: halaman *Keamanan & edge computing* (`public/sistem.html`) dan fitur
> baru **Ganti ID unit dari website** (login admin, firmware ESP32 **v1.6**, aturan database baru). Hapus ZIP pertama
> dan ZIP v2, lalu deploy hanya dari paket ini.

> **Password tidak ikut di paket ZIP.** Di `esp32/SmartBin_ESP32/config.h`, baris `WIFI_PASSWORD` dan
> `PERANGKAT_PASSWORD` sengaja berisi `GANTI_...`. Untuk deploy website (bagian A) keduanya tidak dibutuhkan.
> Untuk upload ke ESP32 (bagian B), minta password akun ESP32 ke pemilik project lewat chat pribadi.

## Isi folder

| Path | Isi |
|---|---|
| `public/` | Website (HTML, CSS, JavaScript), termasuk `sistem.html` (Keamanan & edge computing) dan `js/admin.js` (login admin untuk Ganti ID). Folder inilah yang di-deploy ke Firebase Hosting |
| `esp32/SmartBin_ESP32/` | Kode ESP32 (Arduino C++) v1.6: `SmartBin_ESP32.ino` (pemilah), `smartbin_cloud.h` (kirim data, mode setup HP, perintah dari website), `config.h` (setelan) |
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
   *Data langsung dari Firebase Realtime Database*, *Daftar alat* berisi unit SmartBin, dan kartu alat punya tombol
   **Ganti ID unit**.
5. Klik **ikon perisai** di kanan atas (atau buka <https://smartbin-86568.web.app/sistem.html>), lalu tekan
   **Jalankan uji**. Hasil yang benar: *Baca tanpa login: Diizinkan · HTTP 200*, *Tulis tanpa login: Ditolak · HTTP 401*,
   dan *Perintah ganti ID tanpa login: Ditolak · HTTP 401*.

**Apa yang terjadi saat deploy:**

- Website lama diganti isi folder `public/` dalam hitungan detik, tanpa website mati. Pengunjung cukup menekan Ctrl+F5.
- Data (isi bak, log, grafik) tersimpan di database, bukan di hosting, jadi tidak hilang dan tidak berubah.
- Aturan database ikut di-upload dan **kali ini berubah**: ditambah bagian `admin` (daftar akun admin) dan `perintah`
  (perintah ganti ID). Bagian untuk ESP32 tidak berubah, jadi ESP32 yang masih v1.5 tetap mengirim data seperti biasa.
- Selama ESP32 masih v1.5, tombol *Ganti ID unit* hanya menjelaskan bahwa firmware v1.6 perlu di-upload dulu.
- **Yang terakhir deploy, versinya yang tampil.** Sepakati siapa yang deploy, dan selalu deploy dari paket terbaru.
  Kalau paket lama (v1/v2) di-deploy, `sistem.html` atau fitur Ganti ID hilang lagi, dan aturan database kembali ke
  versi lama (login admin akan gagal).
- Kalau hasil deploy bermasalah, kembalikan versi website sebelumnya: Firebase Console → **Hosting** → tabel
  *Release history* → ikon ⋮ pada versi sebelumnya → **Rollback**. (Rollback hanya untuk website; aturan database
  kembali dengan deploy ulang dari paket yang benar.)

**Kalau gagal:**

- Muncul error izin (*permission*, *403*) atau project tidak ditemukan: akun belum ditambahkan, atau yang login akun
  lain. Jalankan `npx firebase-tools logout` di Command Prompt, lalu ulangi langkah 3.
- `'node' is not recognized`: Node.js belum terpasang, atau jendela belum dibuka ulang setelah memasang.

`deploy-website.bat` juga meng-upload `database.rules.json`. Aturan itu yang membuat hanya ESP32 yang boleh menulis
data alat dan hanya admin yang boleh mengirim perintah ganti ID, jadi **jangan diubah**: salah ubah bisa membuat ESP32
ditolak atau database terbuka untuk siapa saja.

## B. Upload kode ke ESP32 (sekali, supaya bisa diganti ID dari website)

ESP32 masih berisi firmware **v1.5**. Paket ini berisi **v1.6**, yang bisa menerima perintah *Ganti ID unit* dari
website. Upload cukup sekali, oleh orang yang sedang memegang alat. Deploy website (bagian A) tidak menunggu langkah ini.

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
4. Cek hasilnya di website: unit tampil *Online* dengan firmware **v1.6**. Jangan biarkan Serial Monitor terbuka lama,
   karena driver CP210x pernah membuat laptop blue screen. Pantau lewat website saja.

Pengaturan yang pernah dibuat lewat HP atau website tetap dipakai setelah upload ulang **selama bagian identitas dan WiFi
di `config.h` tidak berubah**. Kalau berubah (mis. `WIFI_PASSWORD` masih `GANTI_...` padahal dulu berisi password asli),
`config.h` yang dipakai, jadi WiFi perlu diatur lagi lewat HP (bagian E). Paling aman: upload dari laptop pemilik
project, yang `config.h`-nya masih lengkap.

## C. Akun admin (sekali, untuk tombol Ganti ID unit)

Dibuat oleh orang yang akan memakai fitur ini (pemilik project, atau anggota tim berrole Editor). Password admin
dipilih dan diketik sendiri, **jangan dibagikan**.

1. Firebase Console → project **smartbin-86568** → **Authentication → Users → Add user**: email (boleh email sendiri)
   dan password kuat (≥ 12 karakter, tidak dipakai di tempat lain). Salin **User UID**-nya.
2. **Realtime Database → Data** → arahkan kursor ke baris paling atas → **+** → *Key* `admin`, lalu **+** di dalamnya →
   *Key* = UID tadi, *Value* = `true` (tanpa tanda kutip) → *Add*. Hasilnya `admin/<UID>: true`.
3. Buka website → klik unit → **Ganti ID unit** → login dengan akun itu. Kalau muncul *akun ini belum terdaftar sebagai
   admin*, UID yang tampil di dialog itulah yang harus ditambahkan di langkah 2.

Login admin tidak disimpan: setelah halaman dimuat ulang, login lagi.

## D. Ganti ID unit dari website (1 board jadi Unit 1–4, tanpa HP)

Syarat: website paket v3 sudah di-deploy (A), ESP32 sudah v1.6 (B), akun admin sudah ada (C).

1. Buka <https://smartbin-86568.web.app>, klik unit di *Daftar alat*, lalu **Ganti ID unit** di kartu alat.
2. Login admin, ketuk **Unit 2**, lalu **Kirim ke unit**.
3. Dialog menunjukkan *Perintah tersimpan* → *Diterima unit* (unit mengecek tiap 20 detik) → *Unit menyala lagi sebagai
   tong-02*. Biasanya 30–60 detik. SmartBin 1 lalu tampil *Tidak aktif · Board dipakai sebagai SmartBin 2*.
4. Untuk kembali, buka unit mana saja dari board itu → **Ganti ID unit** → **Unit 1** → **Kirim ke unit**.

- Unit harus online. Perintah untuk unit yang offline menunggu sampai unit online lagi, dan bisa dibatalkan.
- WiFi tidak bisa diganti dari website (sengaja); ganti WiFi tetap lewat HP (bagian E).
- Mau mencoba tanpa alat dan tanpa akun: <https://smartbin-86568.web.app/?demo=1> → *Ganti ID unit* (di mode demo
  email/password apa saja diterima).

## E. Ganti ID unit lewat HP (cara tanpa website)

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

Data setiap ID (isi bak, hitungan, log, grafik) terpisah dan tidak hilang saat berganti unit, baik lewat website
maupun HP.

## Jangan

- Jangan bagikan `config.h` yang sudah berisi password, baik di grup, LMS, maupun GitHub.
- Jangan bagikan password akun admin, dan jangan menambah admin selain yang benar-benar perlu.
- Jangan ubah `database.rules.json`, dan jangan mengaktifkan billing (paket Blaze).
- Jangan deploy paket lama (ZIP pertama atau v2) setelah v3.
- Jangan jalankan `alat/simulasi-esp32.mjs` ke database asli kecuali memang ingin menambah data uji. Hapus lagi
  dengan `--reset` (README bagian 4).

## Teknologi yang dipakai (untuk laporan / presentasi)

- **ESP32**: C++ (Arduino core esp32 2.0.17), FreeRTOS dua core, HTTPS REST ke Firebase. Mode setup HP memakai
  WebServer, DNSServer (captive portal), dan Preferences (flash NVS). Sejak v1.6 ESP32 juga mengambil perintah ganti
  ID dari Firebase tiap 20 detik.
- **Cloud**: Firebase Realtime Database (Singapura), Firebase Authentication (akun khusus ESP32 dan akun admin),
  Firebase Hosting.
- **Website**: HTML, CSS, dan JavaScript (ES modules) tanpa framework; Firebase JS SDK 10.14.1; Chart.js 4.4.1. Login
  admin memakai REST API Firebase Authentication.
- **Notifikasi**: ntfy.sh (HP) dan Notification API browser.
- **Keamanan dan edge computing**: analisis lengkap di `README.md` bagian 14 dan 15; versi web di `sistem.html`.
- **Alat bantu laptop**: Node.js, file `.bat`, PowerShell.
