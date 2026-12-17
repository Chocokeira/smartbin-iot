# Smart Dustbin IoT: website + penghubung ESP32

Website pemantau tempat sampah pintar pemilah **sampah basah (bak kiri)** dan **sampah kering (bak kanan)**.
ESP32 mengukur tinggi isi tiap bak dengan 2 sensor ultrasonik, membaca sisa baterai, lalu mengirim semuanya
ke **Firebase Realtime Database**. Website membaca data itu secara real-time.

Fitur website:

- **Banyak tong sampah** dalam satu website: setiap ESP32 cukup diberi `ID_ALAT` berbeda (bagian 5)
- **Daftar alat**: isi kedua bak, baterai, dan status setiap tong, plus ringkasan online / offline / perlu perhatian
- Persen isi bak basah & kering (visual bak, jarak sensor, sisa ruang)
- Status alat **Online / Offline** + kapan terakhir mengirim kabar
- **Sisa baterai** (persen & volt), sinyal WiFi, lama menyala
- **Hitung sampah masuk**: basah & kering hari ini, total sejak awal, log 30 sampah terakhir
- **Riwayat & grafik** isi bak dan baterai (6 jam / 24 jam / 7 hari)
- **Peringatan penuh** (≥ 80%, bisa diubah) dan baterai lemah (≤ 20%)
- **Push notification**: notifikasi browser + notifikasi HP lewat aplikasi **ntfy** (tetap masuk walau website ditutup)
- Mode demo dengan panel simulasi untuk presentasi, tema terang/gelap, tampilan HP, bisa dipasang ke layar utama HP
- Tampilan dirancang sendiri sampai ke detail yang biasanya bawaan browser: scrollbar, tooltip, switch, seleksi teks

```
ESP32 tong-01 ─┐
ESP32 tong-02 ─┼─ WiFi ──► Firebase Realtime Database ──► Website (Firebase Hosting)
      ...     ─┘   │                                        └─► notifikasi browser
                   └──────► ntfy.sh ──► aplikasi ntfy di HP (push notification)
```

> **Status sekarang (8 Desember 2026)**
>
> - Website v1.2 (banyak alat) sudah online: **<https://smartbin-86568.web.app>** (project Firebase `smartbin-86568`,
>   paket gratis Spark). Mode demo berisi 4 alat contoh: <https://smartbin-86568.web.app/?demo=1>
> - Update website 8 Des 2026 (sudah di-deploy): log sampah menampilkan kelembapan, kartu bak menjelaskan kenapa sensor
>   tidak terbaca (dari diagnosa `ping`), info alat menampilkan nomor seri (MAC) dan asal pengaturan unit (HP / config.h).
> - Di laptop ini sudah terpasang aplikasi **SmartBin**: tekan **Windows + S** lalu ketik `smartbin`.
> - Database (Singapura), web app, login Email/Password, `config.js`, akun ESP32 (UID-nya sudah di aturan database),
>   dan `config.h` sudah diisi semua, termasuk WiFi (hotspot HP `hmmmm`, 2,4 GHz).
> - Kode ESP32 **v1.3** = kode pemilah tim (proyek Wokwi `simul_project_v8`) + penghubung website, pin sudah disamakan
>   dengan rangkaian tim. **Sudah di-upload ke ESP32 asli dan online** sejak 8 Des 2026: website menampilkan
>   tong-01 Online, firmware v1.3, isi kedua bak, sinyal WiFi. Upload ulang: klik dua kali **`upload-esp32.bat`** (bagian 8);
>   ganti WiFi (mis. hotspot lain saat presentasi): `upload-esp32.bat --wifi`.
> - Kode **v1.4** (8 Des 2026, malam) memperbaiki pembacaan isi bak: ukuran bak asli 28 cm (dulu 50 cm dari Wokwi,
>   sehingga bak kosong tampil ±55%), ECHO dicatat lewat interrupt (tidak lagi melompat 26 → 38–58 cm saat WiFi sibuk),
>   jeda ping 70 ms (dulu 25 ms, ping gagal berantai sehingga sensor kiri hampir selalu "tidak terbaca"), tidak mengukur
>   saat nampan memilah (dulu terbaca 2 cm = 100%), median 3 siklus, dan sensor IR tidak lagi memicu pemilahan berulang.
>   Status kini membawa diagnosa `ping` per bak (bagian 11 dan 12).
> - Kode **v1.5** (8 Des 2026, sudah di ESP32): produksi massal. Firmware sama untuk semua unit; ID unit, nama, lokasi,
>   dan WiFi diatur lewat HP (tahan **BOOT** 3 detik → WiFi `SmartBin-Setup-XXXX`, password `smartbin`). Bagian 5.
> - Update website 17 Des 2026 (**belum di-deploy**): kalau satu board berganti ID lewat HP (mis. tong-01 → tong-02),
>   ID lamanya tampil *Tidak aktif · Board dipakai sebagai SmartBin 2* (dikenali dari nomor seri yang sama), bukan
>   alarm *Offline*. Tanpa upload ulang ESP32. Panduan deploy untuk anggota tim: **`PANDUAN-DEPLOY.md`**.

## Isi folder

| Path | Isi |
|---|---|
| `public/` | Website (HTML, CSS, JS). `public/js/config.js` sudah diisi untuk project `smartbin-86568` |
| `esp32/SmartBin_ESP32/config.h` | Semua setelan ESP32: ID alat, WiFi, Firebase, pin, ukuran bak, baterai |
| `esp32/SmartBin_ESP32/smartbin_cloud.h` | Modul penghubung ESP32 ke website (tidak perlu diubah) |
| `esp32/SmartBin_ESP32/SmartBin_ESP32.ino` | Sketch utama: pemilah dari kode tim (IR, kelembapan, servo) + pemanggilan modul |
| `upload-esp32.bat`, `alat/upload-esp32.mjs` | Compile + upload ke ESP32 + Serial Monitor dari laptop ini (klik dua kali), sekaligus mengisi WiFi |
| `alat/simulasi-esp32.mjs` | "ESP32 palsu": tes Firebase + website tanpa alat, dan menambah alat simulasi (`--banyak 3`) |
| `alat/server-lokal.mjs`, `jalankan-website.bat` | Menjalankan website di laptop |
| `database.rules.json`, `firebase.json`, `.firebaserc` | Setelan Firebase (aturan database & hosting) |
| `deploy-website.bat` | Upload ulang website + aturan database ke Firebase (klik dua kali) |
| `PANDUAN-DEPLOY.md` | Panduan singkat untuk anggota tim: deploy website, upload ESP32, ganti ID unit lewat HP |
| `pasang-aplikasi-windows.bat`, `alat/pasang-aplikasi.ps1`, `alat/smartbin.ico` | Memasang aplikasi **SmartBin** di Start Menu Windows (dicari lewat Windows + S) |

---

## 1. Lihat dulu tampilannya (mode demo)

Cara tercepat: buka <https://smartbin-86568.web.app/?demo=1>. Di **mode demo** data disimulasikan di browser: ada 4 alat
contoh (salah satunya offline, satu baterainya lemah) dan **panel simulasi** di bagian bawah (buang sampah, kosongkan
bak, baterai lemah, alat offline, tambah alat) untuk menunjukkan semua fitur saat presentasi. Klik kartu di **Daftar alat**
untuk berpindah alat; tombol panel simulasi selalu berlaku untuk alat yang sedang dibuka.
Tanpa `?demo=1`, website menampilkan data asli dari ESP32.

Menjalankan di laptop: klik dua kali **`jalankan-website.bat`** (butuh [Node.js](https://nodejs.org)), browser akan membuka
`http://localhost:5500` (tambahkan `?demo=1` untuk mode demo).
Alternatif: buka folder ini di VS Code lalu klik kanan `public/index.html` > *Open with Live Server*.
Website juga otomatis masuk mode demo selama `config.js` masih berisi `GANTI` (misalnya untuk project baru).

> File `index.html` tidak bisa dibuka langsung dengan klik dua kali (alamat `file://`), harus lewat server di atas.

## 2. Firebase (project `smartbin-86568` sudah dibuat)

Sudah dikerjakan:

- Project **SmartBin** (`smartbin-86568`), Google Analytics dan Gemini dimatikan.
- **Realtime Database** di Singapore (`asia-southeast1`):
  `https://smartbin-86568-default-rtdb.asia-southeast1.firebasedatabase.app`
- Web app **SmartBin Web** sudah didaftarkan. `firebaseConfig` sudah ada di `public/js/config.js`, Web API Key dan alamat
  database sudah ada di `config.h`.
- **Authentication → Email/Password** sudah aktif.
- **Akun ESP32** `esp32-smartbin@example.com` sudah dibuat (4 Desember 2026). Password acaknya langsung tersimpan ke
  `PERANGKAT_PASSWORD` di `config.h`, dan UID-nya (`X3aVnM3lGJgSQH9NDIiE47nfjB83`) sudah diisi ke `database.rules.json`.
- Aturan database versi banyak alat sudah di-publish: **hanya akun ESP32 itu yang bisa menulis** data.

Langkah di bawah ini sudah selesai untuk project ini. Simpan sebagai catatan kalau suatu saat akun ESP32 perlu dibuat ulang
(dikerjakan oleh pemilik project, atau anggota tim yang sudah ditambahkan lewat **Project settings → Users and permissions**;
Firebase Console mewajibkan verifikasi 2 langkah (2SV) di akun Google):

1. **Buat akun ESP32** (satu akun dipakai bersama oleh semua tong).
   <https://console.firebase.google.com/project/smartbin-86568> → **Build → Authentication → Users → Add user**: email
   `esp32-smartbin@example.com` (sudah tertulis di `config.h`), password acak (hindari tanda `"` dan `\`).
   Isi password itu ke `PERANGKAT_PASSWORD` di `config.h`, lalu salin **User UID** yang muncul.

   Domain `example.com` sengaja dipakai: domain cadangan ini tidak bisa menerima email, jadi tidak ada orang yang bisa
   mengambil alih akun lewat *lupa password*.
2. Buka `database.rules.json`, ganti `GANTI_DENGAN_UID_AKUN_ESP32` dengan UID dari langkah 1, lalu klik dua kali
   **`deploy-website.bat`**. Bisa juga dengan menempel isi file itu di **Realtime Database → Rules** lalu **Publish**.
3. Tes dengan `node alat/simulasi-esp32.mjs --cek` (bagian 4).

Aturan ini membuat **semua orang bisa membaca** data (website tidak perlu login) tetapi **hanya akun ESP32 yang bisa
menulis**, dan hanya di tempat data alat (`/smartbin/status/<ID alat>` dan seterusnya, lihat bagian 11).

> Mau membuat project baru dari nol? Urutannya: **Add project** → **Realtime Database** (Singapore, *locked mode*) →
> **Authentication** Email/Password → daftarkan web app (ikon `</>` di Project settings) → salin `firebaseConfig` ke
> `config.js`, Web API Key dan alamat database ke `config.h` → ganti project id di `.firebaserc`.

## 3. Isi config (yang ditandai ★ harus sama di kedua file)

**`public/js/config.js`** (website)

| Kolom | Isi |
|---|---|
| `firebase` | ✔ sudah diisi (`firebaseConfig` project `smartbin-86568`) |
| `pathData` | biarkan `"smartbin"` ★ |
| `ntfyTopik` | ✔ sudah diisi: nama topik notifikasi HP yang sulit ditebak ★ |

**`esp32/SmartBin_ESP32/config.h`** (ESP32)

| Define | Isi |
|---|---|
| `ID_ALAT` | ✔ `"tong-01"`. **Wajib beda untuk setiap ESP32** (bagian 5) |
| `NAMA_ALAT`, `LOKASI_ALAT` | ✔ `"SmartBin 1"` dan `""`: nama & lokasi yang tampil di website dan notifikasi |
| `WIFI_SSID`, `WIFI_PASSWORD` | ✔ hotspot HP `"hmmmm"` (2,4 GHz). Nama harus sama persis dengan WiFi yang benar-benar ada. Ganti lewat `upload-esp32.bat --wifi` (password tidak terlihat saat diketik) |
| `FIREBASE_API_KEY` | ✔ sudah diisi (Web API Key) |
| `FIREBASE_DB_URL` | ✔ sudah diisi (alamat database) |
| `PERANGKAT_EMAIL`, `PERANGKAT_PASSWORD` | ✔ sudah diisi (akun ESP32 dari bagian 2) |
| `PATH_DATA` | `"smartbin"` ★ |
| `NTFY_TOPIK` | ✔ sudah diisi, sama dengan `ntfyTopik` ★ |
| `NTFY_KLIK_URL` | ✔ sudah diisi: `https://smartbin-86568.web.app` (dibuka saat notifikasi ditekan, langsung ke alat pengirimnya) |
| pin HC-SR04, ukuran bak, baterai | ✔ disamakan dengan rangkaian tim (bagian 7); dasar bak 28 cm dari sensor, diukur di tong asli (bagian 9) |

> `config.h` berisi password WiFi dan akun ESP32: jangan diunggah ke GitHub publik.

## 4. Tes tanpa alat (simulator ESP32)

Simulator membaca `config.h` yang sama dan mengirim data **persis seperti ESP32** (cara login, alamat, dan bentuk datanya sama).
Jalankan dari folder ini:

```bash
node alat/simulasi-esp32.mjs --cek                 # tes sekali: login, tulis, baca balik. Menjelaskan kalau ada yang salah.
node alat/simulasi-esp32.mjs                       # simulasi 1 alat (ID sim-01) terus-menerus, Ctrl+C untuk berhenti
node alat/simulasi-esp32.mjs --banyak 3            # 3 alat sekaligus: sim-01, sim-02, sim-03
node alat/simulasi-esp32.mjs --id tong-02 --nama "SmartBin Kantin" --lokasi "Kantin lantai 1"
node alat/simulasi-esp32.mjs --isi 85 --ntfy       # mulai dari bak 85% + kirim notifikasi HP (untuk demo peringatan)
node alat/simulasi-esp32.mjs --reset --id sim-01 --ya   # hapus data satu alat
node alat/simulasi-esp32.mjs --reset --semua --ya       # hapus data SEMUA alat (mis. sebelum presentasi)
node alat/simulasi-esp32.mjs --help                # daftar perintah
```

Kalau `--cek` lulus semua (termasuk langkah "tulis tanpa login harus ditolak"), berarti Firebase, aturan database, dan
website sudah benar; tinggal ESP32-nya. Tanpa `--ya`, perintah `--reset` hanya menampilkan apa yang akan dihapus.

> ID bawaan simulator adalah `sim-01`, sengaja beda dengan ESP32 asli (`tong-01`) supaya datanya tidak tercampur.
> `--cek` meninggalkan data uji alat `sim-01` di database asli (status dan 1 titik riwayat): website menampilkannya
> **Online** selama ±35 detik, lalu **Offline**. Setelah selesai mengecek, hapus dengan
> `node alat/simulasi-esp32.mjs --reset --id sim-01 --ya` (data ESP32 asli tidak ikut terhapus).

## 5. Banyak tong sampah (ganti ID alat)

Satu website dan satu database bisa menampung banyak tong sampah. Untuk mencobanya tidak perlu merakit alat baru:
yang membedakan setiap tong hanya **ID alat**-nya.

**Cara produksi massal (v1.5, disarankan): satu firmware untuk semua unit, ID diatur lewat HP**

1. Upload firmware yang **sama persis** ke semua ESP32 (`upload-esp32.bat`). Tidak perlu mengubah `config.h` per unit.
2. Di unit yang sudah menyala, **tahan tombol BOOT 3 detik** sampai LED biru berkedip. ESP32 membuat WiFi
   **`SmartBin-Setup-XXXX`** (XXXX = 4 digit terakhir nomor seri chip), password **`smartbin`**.
3. Sambungkan HP ke WiFi itu. Halaman **Atur SmartBin** terbuka sendiri (kalau tidak, buka `http://192.168.4.1`).
4. Ketuk **Unit 1 / 2 / 3 / 4** (mengisi ID `tong-0N` dan nama `SmartBin N`) atau isi ID sendiri, isi lokasi, pilih WiFi
   dari daftar (password boleh dikosongkan kalau WiFi tidak diganti), lalu **Simpan & mulai ulang**.
5. ±30 detik kemudian unit itu muncul di **Daftar alat** website dengan ID barunya.

- Pengaturan HP disimpan di flash ESP32 dan **tetap ada walau firmware di-upload ulang**. Tombol *Kembalikan ke
  pengaturan config.h* di halaman setup menghapusnya. Kalau `config.h` diubah setelah pengaturan HP (mis.
  `upload-esp32.bat --wifi`), yang dipakai adalah yang paling akhir diubah.
- `ID_ALAT "auto"` di `config.h`: setiap unit baru langsung punya ID unik dari nomor seri chip (mis. `tong-3fa91c`),
  sebelum diberi ID rapi lewat HP.
- Data `status` setiap unit memuat **nomor seri (MAC)** (`mac`) dan asal pengaturannya (`pengaturan`:
  `hp` / `config.h`), jadi unit fisik bisa dicocokkan dengan ID-nya.
- **Demo 4 unit dengan 1 ESP32**: ganti unit lewat mode setup (Unit 2, lalu 3, lalu 4), lalu kembali ke Unit 1 dengan
  cara yang sama (atau *Kembalikan ke pengaturan config.h*). Setiap ID punya data sendiri (isi bak, hitungan, log,
  grafik) dan tetap ada di Daftar alat. Unit yang board-nya sedang dipakai ID lain tampil
  *Tidak aktif · Board dipakai sebagai SmartBin N* (website mencocokkan nomor seri/MAC; ID dengan kabar terbaru = yang
  aktif), tanpa alarm atau notifikasi offline. Kalau website memilih unit sendiri (bukan diklik), tampilannya ikut
  pindah ke ID baru board itu.
- Selama mode setup, pemilah tetap bekerja; hanya pengiriman data yang berhenti. Mode setup berhenti sendiri setelah
  10 menit. Setelan: `PIN_TOMBOL_SETUP` (0 = BOOT), `PIN_LED_SETUP` (2), `SETUP_AP_PASSWORD`, `SETUP_LAMA_MENIT`,
  `JUMLAH_UNIT_CEPAT` (nilai bawaan di `smartbin_cloud.h`, boleh ditimpa di `config.h`).
- Catatan keamanan untuk laporan: semua unit memakai satu akun Firebase (cukup untuk prototipe). Pada produk nyata,
  setiap unit sebaiknya punya kredensial sendiri supaya satu unit yang dibongkar tidak bisa menulis data unit lain.

**Cara lama (tanpa HP)**

- **Tong berikutnya**: upload kode yang sama ke ESP32 lain, cukup ubah bagian *Identitas alat* di `config.h`:

  ```cpp
  #define ID_ALAT     "tong-02"          // wajib beda untuk setiap ESP32
  #define NAMA_ALAT   "SmartBin Kantin"  // nama di website & notifikasi
  #define LOKASI_ALAT "Kantin lantai 1"  // boleh ""
  ```

  WiFi, akun Firebase, dan topik ntfy boleh sama. Alat baru otomatis muncul di website begitu menyala, tanpa mengubah
  website atau aturan database.
- **Aturan ID**: huruf kecil, angka, dan tanda minus, maksimal 32 karakter (mis. `tong-01`, `kantin-2`). Huruf besar,
  spasi, `_`, dan `.` diubah otomatis (`Tong 01` → `tong-01`); ID yang dipakai tertulis di Serial Monitor.
- **Di website**: kartu **Daftar alat** menampilkan semua tong (isi kedua bak, baterai, online/offline, peringatan) dan
  ringkasan seperti *3 alat · 2 online · 1 offline · 1 perlu perhatian*. Klik kartu untuk membuka detail alat itu; alat
  terakhir yang dibuka diingat. Alamat `https://smartbin-86568.web.app/?alat=tong-02` langsung membuka alat tertentu
  (cocok untuk QR code di setiap tong).
- **Notifikasi**: notifikasi browser memantau semua alat, judulnya memuat nama alat (mis. *SmartBin Kantin: bak kering
  hampir penuh*). Notifikasi HP (ntfy) memakai topik yang sama, judulnya juga memuat nama alat, dan saat ditekan langsung
  membuka alat itu.
- **Presentasi tanpa alat tambahan**: mode demo sudah berisi 4 alat contoh (tombol *Tambah alat (ID baru)* menambah lagi).
  Dengan data asli di Firebase: `node alat/simulasi-esp32.mjs --banyak 3` menjalankan 3 alat simulasi di samping ESP32 asli.

## 6. Website online (Firebase Hosting, gratis)

Website sudah online di **<https://smartbin-86568.web.app>** dan bisa dibuka dari HP atau laptop mana pun.
Untuk presentasi tanpa alat, pakai mode demo: <https://smartbin-86568.web.app/?demo=1>.

**Upload ulang setelah ada perubahan** (misalnya `public/` diubah atau UID di `database.rules.json` diisi):
klik dua kali **`deploy-website.bat`**. Pertama kali akan diminta login Google: pilih akun pemilik project
`smartbin-86568`. Cara lewat terminal:

```bash
npx firebase-tools login
npx firebase-tools deploy             # upload website + aturan database
```

**Deploy dari laptop anggota tim lain**: pemilik project menambahkan akun Google-nya di Firebase Console
(*Project settings → Users and permissions → Add member*, role **Editor**), lalu anggota itu menjalankan
`deploy-website.bat` dan login dengan akunnya sendiri. Langkah lengkapnya ada di **`PANDUAN-DEPLOY.md`**.

**Aplikasi di Windows**: klik dua kali **`pasang-aplikasi-windows.bat`**, lalu tekan **Windows + S** dan ketik `smartbin`.
Aplikasi terbuka di jendela sendiri tanpa bilah alamat (memakai Chrome, atau Edge kalau Chrome tidak ada).
Untuk menghapusnya: `powershell -ExecutionPolicy Bypass -File alat\pasang-aplikasi.ps1 -Hapus`.

**Di HP Android (Chrome)**: buka alamat website → menu ⋮ → *Install app / Tambahkan ke layar utama*.

## 7. Rangkaian ESP32

Sama dengan diagram Wokwi tim (`diagram.json` di `Kuliah\IOT\simul_project_v8.rar`), board ESP32 DevKit-C:

| Komponen | Pin komponen | Pin ESP32 | Catatan |
|---|---|---|---|
| HC-SR04 bak **basah** (kiri) | VCC / GND | 5V / GND | dipasang di tutup, menghadap ke bawah, tepat di atas bak kiri |
| | TRIG | GPIO 14 | |
| | ECHO | GPIO 35 | **lewat pembagi tegangan** 1 kΩ (seri) + 2 kΩ (ke GND), karena ECHO keluar 5V (r1–r3 di diagram) |
| HC-SR04 bak **kering** (kanan) | TRIG / ECHO | GPIO 4 / GPIO 32 | ECHO juga lewat pembagi tegangan (r4–r6) |
| Sensor IR (FC-51) | OUT / VCC / GND | GPIO 23 / 3V3 / GND | OUT = LOW saat ada sampah. Di Wokwi diganti tombol hijau |
| Sensor kelembapan (resistif, LM393) | AO / VCC / GND | GPIO 34 / GPIO 22 / GND | VCC dari GPIO 22, dinyalakan hanya saat mengukur supaya probe tidak cepat berkarat |
| Servo pemilah | sinyal / V+ / GND | GPIO 26 / 5V / GND | lebih aman diberi 5V sendiri (GND disatukan) + kapasitor 470–1000 µF ≥ 10 V di rel 5V |
| Baterai (+), opsional | → R1 100 kΩ → titik tengah → R2 47 kΩ → GND | titik tengah ke GPIO 33 | **belum ada di rangkaian tim**, jadi `PAKAI_SENSOR_BATERAI 0`. Setelah dipasang, isi `1` |

- Pin HC-SR04 dan baterai diatur di `config.h`; pin pemilah (IR, kelembapan, servo) di bagian atas `SmartBin_ESP32.ino`.
- Pin analog (baterai, kelembapan) **wajib pin ADC1**: 32, 33, 34, 35, 36, 39. Pin ADC2 (mis. 25, 26, 27, 14, 12, 13, 4, 2, 15)
  tidak bisa membaca analog saat WiFi aktif. Yang masih kosong untuk baterai: 33, 36 (VP), 39 (VN).
- Sensor ultrasonik 3,3 V (HC-SR04P / RCWL-1601) tidak perlu pembagi tegangan di ECHO.

## 8. Upload ke ESP32

**Dari laptop ini (tanpa Arduino IDE):** colok ESP32 dengan kabel USB data, lalu klik dua kali **`upload-esp32.bat`**.
Kalau WiFi di `config.h` belum diisi, jendela itu menanyakan nama dan password WiFi dulu (password tidak terlihat saat
diketik dan langsung disimpan ke `config.h`). Setelah itu kode di-compile, di-upload, dan Serial Monitor terbuka
(tutup dengan Ctrl+C). Pilihan lain: `--wifi` (ganti WiFi, mis. pindah ke hotspot HP saat presentasi), `--cek`
(compile saja), `--port COM5`, `--tanpa-monitor`. Contoh: buka Command Prompt di folder ini lalu `upload-esp32.bat --wifi`.

- Sudah terpasang di laptop ini: [arduino-cli](https://github.com/arduino/arduino-cli) 1.6.0
  (`%LOCALAPPDATA%\Programs\arduino-cli`), paket **esp32 2.0.17** (Espressif), library **ESP32Servo** 3.2.1.
- Board ESP32 dengan chip USB **CP2102** butuh driver Silicon Labs: **Settings → Windows Update → Advanced options →
  Optional updates → Driver updates → Silicon Laboratories Inc. - Ports** → *Download & install*.

**Dengan Arduino IDE (laptop lain):** *Boards Manager* → **esp32 by Espressif** (versi 2.0.17 sudah diuji) → board
**ESP32 Dev Module**, *Tools → Upload Speed* **230400** (di board ini 921600 sempat macet); *Library Manager* → **ESP32Servo**. Buka `esp32/SmartBin_ESP32/SmartBin_ESP32.ino`, isi WiFi di
`config.h`, upload, buka Serial Monitor 115200.

Pesan Serial Monitor yang diharapkan:

```
Tong Sampah Pintar siap.
[SmartBin] v1.3 mulai sebagai alat "tong-01" - SmartBin 1, menyambung ke WiFi "..."...
[SmartBin] WiFi terhubung, IP 192.168.1.20, sinyal -61 dBm
[SmartBin] Login Firebase berhasil
[SmartBin] Total tercatat: 0 basah, 0 kering
[Kepenuhan] basah=12% kering=40% (-1 = sensor error) | IR: kosong | dipilah sejak menyala: 0 basah, 0 kering
[Sortir] raw=1830 kelembapan=69% -> BASAH          (saat sampah masuk)
[SmartBin] Sampah basah tercatat di website
```

**Kode pemilah lain** (bukan `SmartBin_ESP32.ino`) cukup ditambah **3 baris** (salin `config.h` dan `smartbin_cloud.h`
ke folder sketch-nya):

```cpp
#include "config.h"
#include "smartbin_cloud.h"                 // 1

void setup() {
  // ... setup kalian
  smartbinMulai();                          // 2  (WiFi + ukur isi bak + kirim data, jalan sendiri di core 0)
}

// di tempat servo selesai memilah:
smartbinLaporSampah(SAMPAH_BASAH, persenKelembapan);   // 3  atau SAMPAH_KERING; persen kelembapan boleh tidak diisi
```

Modul berjalan di task terpisah, jadi `loop()` pemilah tidak pernah tertahan menunggu internet. Kalau WiFi
putus, sampah yang terdeteksi disimpan di antrian (maks. 20) dan dikirim lagi dengan jam yang benar saat tersambung.
Fungsi tambahan: `smartbinPersen(SAMPAH_BASAH)` dan `smartbinBaterai()` (misalnya untuk LCD/LED).

## 9. Kalibrasi

- **Isi bak**: ukur jarak sensor ke dasar bak saat kosong → `BASAH_JARAK_KOSONG_CM` / `KERING_JARAK_KOSONG_CM`
  (sekarang 28 cm, hasil ukur tong asli; kode tim dulu 50 cm). Tentukan jarak saat bak dianggap penuh (≥ 3 cm, sensor
  tidak bisa membaca < 2 cm) → `..._JARAK_PENUH_CM` (sekarang 8 cm). Jarak terukur juga tampil di website.
  Rumus: `persen = (jarak_kosong − jarak_terukur) / (jarak_kosong − jarak_penuh) × 100`.
  Cara cepat: kosongkan bak, tunggu 1 menit, lihat `jarak_cm` di website / Firebase, isi nilai itu, upload ulang.
- **Yang bisa "dilihat" sensor ultrasonik**: hanya permukaan sampah **tepat di bawah sensor** (berkas ±15°, di
  kedalaman 28 cm lebarnya ±7 cm). Benda kecil di pojok bak, atau benda lembek/miring (kantong plastik, kain, kertas
  remas) sering tidak memantulkan suara kembali. Untuk tes, taruh benda datar dan keras (kotak, buku) tepat di bawah
  sensor dan tunggu ±10 detik (hasil diambil median 3 siklus ukur).
- Setelan pembacaan (nilai bawaan di `smartbin_cloud.h`, boleh ditimpa di `config.h`): `SENSOR_SAMPEL` 7,
  `SENSOR_JEDA_PING_MS` 70, `SENSOR_TOLERANSI_CM` 8 (lebih jauh dari dasar bak + 8 cm = pantulan nyasar),
  `SENSOR_TANPA_GEMA_KOSONG` 1 (sensor menjawab tapi pantulan tidak kembali = bak kosong),
  `SENSOR_JEDA_SETELAH_MEMILAH_MS` 1500.
- **Baterai**: ukur tegangan baterai dengan multimeter, bandingkan dengan volt di website, isi
  `BATERAI_KOREKSI = volt_multimeter / volt_website`. Atur `BATERAI_JUMLAH_SEL` (1 untuk 3,7 V, 2 untuk 7,4 V).
  Persen dihitung dari kurva baterai Li-ion; untuk baterai lain isi `BATERAI_V_MIN` dan `BATERAI_V_MAX`.
- **Basah/kering** (di `SmartBin_ESP32.ino`): nilai bawaan tim berasal dari simulasi Wokwi, jadi ukur ulang dengan
  sensor asli. Lihat angka `raw=` di Serial Monitor (`[Sortir] raw=... kelembapan=...%`): saat probe kering di udara →
  `SOIL_DRY_RAW`, saat probe dicelup air → `SOIL_WET_RAW`. Sampah dianggap basah mulai `WET_THRESHOLD_PCT` (40%).
- **Servo**: `SERVO_CENTER` (tertutup, 120), `SERVO_WET` (ke bak basah, 20), `SERVO_DRY` (ke bak kering, 360). Sudut
  dibatasi 0–180 oleh library, jadi 360 sama dengan 180.

## 10. Notifikasi

| Jenis | Kapan muncul | Cara mengaktifkan |
|---|---|---|
| **Notifikasi HP (ntfy)** | walau website & browser ditutup; dikirim langsung oleh setiap ESP32 | pasang aplikasi **ntfy** (Play Store/App Store) → **+** → langganan topik `NTFY_TOPIK` |
| **Notifikasi browser** | selama dashboard terbuka (boleh di tab belakang), untuk semua alat | ikon lonceng → *Izinkan notifikasi* |

Yang dikabari: bak hampir penuh (≥ `BATAS_PENUH_PERSEN`) dan penuh (≥ 98%), baterai lemah (≤ `BATAS_BATERAI_PERSEN`) dan kritis (≤ 10%),
alat offline/online lagi (browser), dan opsional setiap sampah masuk (browser, hanya alat yang sedang dibuka). Judul
notifikasi memuat nama alat. Peringatan tidak berulang terus: dikirim sekali, lalu baru aktif lagi setelah bak dikosongkan /
baterai diisi.

Di iPhone, notifikasi browser hanya bisa setelah website dipasang ke layar utama (Share → *Add to Home Screen*, iOS 16.4+).
Notifikasi ntfy tidak punya batasan ini.

## 11. Struktur data di Firebase (untuk laporan)

```json
{
  "smartbin": {
    "status": {
      "tong-01": {
        "id": "tong-01", "nama": "SmartBin 1", "lokasi": "Lobi Gedung A", "mac": "A4:CF:12:3F:A9:1C", "pengaturan": "hp",
        "basah":  { "persen": 45, "jarak_cm": 19, "kosong_cm": 28, "penuh_cm": 8, "ping": { "ok": 7, "tanpa_gema": 0, "diam": 0, "buang": 0 } },
        "kering": { "persen": 70, "jarak_cm": 14, "kosong_cm": 28, "penuh_cm": 8, "ping": { "ok": 7, "tanpa_gema": 0, "diam": 0, "buang": 0 } },
        "baterai": { "dipakai": true, "persen": 82, "volt": 7.91 },
        "rssi": -61, "ip": "192.168.1.20", "uptime_s": 5230,
        "batas_penuh": 80, "batas_baterai": 20, "interval_s": 30, "versi": "1.5",
        "updated_at": 1764770000000
      },
      "tong-02": { "…": "alat kedua, bentuknya sama" }
    },
    "hitung":  { "tong-01": { "basah": 125, "kering": 98 } },
    "sampah":  { "tong-01": { "e3fa91c0d-17": { "jenis": "basah", "t": 1764769990000, "lembap": 69 } } },
    "riwayat": { "tong-01": { "-Nx…": { "t": 1764769800000, "basah": 45, "kering": 70, "baterai": 82 } } }
  }
}
```

- Data dikelompokkan per jenis, lalu per **ID alat**. Alat baru cukup menulis dengan ID-nya sendiri dan langsung muncul di website.
- Website membaca `status` semua alat sekaligus (untuk daftar alat); `hitung`, `sampah`, dan `riwayat` hanya dibaca untuk
  alat yang sedang dibuka, jadi tetap ringan walau alatnya banyak.
- `status` ditimpa setiap ada perubahan ≥ 2% atau tiap 30 detik (tanda alat masih online; website menganggap offline kalau tidak ada kabar 85 detik).
- `sampah` bertambah satu setiap sampah dipilah; `hitung` adalah totalnya. `lembap` (sejak v1.3, opsional) adalah persen
  kelembapan sampah itu saat dipilah, dari sensor kelembapan (pengganti `field3` ThingSpeak di kode Wokwi).
- Sejak v1.4 setiap bak di `status` juga berisi `ping: { ok, tanpa_gema, diam, buang }`: hasil 7 ping pada siklus ukur
  terakhir (diagnosa sensor; website tidak memakainya).
- Tanpa sensor baterai (`PAKAI_SENSOR_BATERAI 0`), `baterai` hanya berisi `{ "dipakai": false }` dan website menulis
  "Sensor baterai tidak dipakai".
- Kunci `sampah` (`e` + kode acak tiap ESP32 menyala + `-` + nomor urut) unik untuk setiap sampah, jadi pengiriman ulang hanya menimpa data yang sama dan tidak membuat log ganda.
- `riwayat` bertambah tiap 5 menit, atau lebih cepat (maks. 1 per menit) kalau isi bak berubah ≥ 5%.
- Semua `t`/`updated_at` adalah waktu server Firebase (milidetik), jadi jam ESP32 tidak perlu disetel.
- Aturan database (`database.rules.json`): baca untuk semua orang; tulis hanya untuk akun ESP32, hanya di
  `/smartbin/<status|hitung|sampah|riwayat>/<ID alat>`, dan ID-nya harus sesuai aturan ID (bagian 5).

## 12. Kalau ada masalah

| Gejala | Penyebab & solusi |
|---|---|
| Website "Gagal membaca data / Akses ditolak" | Aturan database belum di-publish: klik dua kali `deploy-website.bat` (bagian 2 langkah 2) |
| Website "Belum ada data dari alat" | ESP32 belum pernah berhasil mengirim. Cek Serial Monitor, atau tes dengan `node alat/simulasi-esp32.mjs --cek` |
| Alat yang dibuka lewat `?alat=...` tidak pernah muncul | ID di alamat beda dengan `ID_ALAT` ESP32. Lihat ID yang tertulis di Serial Monitor saat ESP32 menyala |
| Dua tong tampil sebagai satu alat (angka loncat-loncat) | Kedua ESP32 memakai ID yang sama. Beri ID berbeda lewat mode setup (tahan BOOT 3 detik, bagian 5), atau ubah `ID_ALAT` lalu upload ulang |
| Alat lama / simulator masih ada di daftar alat | Hapus datanya: `node alat/simulasi-esp32.mjs --reset --id <ID alat> --ya` |
| `upload-esp32.bat`: "ESP32 tidak terdeteksi" | Kabel USB hanya untuk cas (ganti kabel data), atau driver CP2102 belum terpasang (bagian 8) |
| Upload berhenti di `Connecting....` | Tekan dan tahan tombol **BOOT** di ESP32 sampai upload mulai; tutup Serial Monitor lain yang memakai port yang sama |
| Upload macet / gagal di tengah jalan | Turunkan *Upload Speed* ke 230400 atau 115200 (`upload-esp32.bat` sudah memakai 230400) |
| ESP32 restart setiap servo bergerak (`Brownout detector was triggered`) | Daya kurang: beri servo catu 5V sendiri (GND disatukan) + kapasitor 470–1000 µF |
| Laptop *blue screen* `ATTEMPTED_SWITCH_FROM_DPC` saat Serial Monitor terbuka | Bug driver CP210x (`silabser.sys` 11.2.0.167): saat data USB masuk, driver ini menunggu di tempat yang dilarang Windows (terbukti dari crash dump 5 Des 2026). Tutup Serial Monitor kalau sudah selesai dan pantau lewat website; beri servo catu 5V sendiri supaya USB tidak terganggu; simpan pekerjaan lain sebelum upload |
| Sampah basah terbaca kering (atau sebaliknya) | Kalibrasi `SOIL_DRY_RAW`, `SOIL_WET_RAW`, `WET_THRESHOLD_PCT` (bagian 9) |
| Serial: `Akun ESP32 belum diisi` | Akun ESP32 belum dibuat; pemilah tetap jalan, data belum dikirim (bagian 2) |
| Serial: `Login Firebase gagal ... INVALID_LOGIN_CREDENTIALS` | Email/password akun ESP32 salah, atau user belum dibuat |
| Serial: `PUT /status/tong-01 gagal (HTTP 401)` | UID di `database.rules.json` tidak sama dengan UID akun ESP32, atau rules belum di-deploy |
| Serial: `gagal (HTTP 404)` | `FIREBASE_DB_URL` salah |
| WiFi tidak pernah tersambung | ESP32 hanya 2,4 GHz; cek nama & password; hotspot HP: aktifkan "kompatibilitas 2,4 GHz" |
| Serial: `WiFi "..." belum tersambung: jaringan tidak ditemukan` | Nama WiFi harus jaringan yang benar-benar ada (huruf besar/kecil sama) dan memancar 2,4 GHz; nyalakan hotspot-nya, atau ganti dengan `upload-esp32.bat --hanya-wifi` lalu upload ulang |
| Serial: `... ditolak, kemungkinan password WiFi salah` | Isi ulang password dengan `upload-esp32.bat --hanya-wifi`, lalu upload ulang |
| Serial: `... ditolak router` | Jaringan penuh, atau keamanannya hanya WPA3; ubah hotspot ke WPA2 |
| Persen selalu "—" / "Sensor tidak terbaca" | Kabel TRIG/ECHO tertukar, tidak ada daya 5V, atau ECHO tanpa pembagi tegangan. Lihat `status/<ID>/<bak>/ping` di Firebase: `diam` tinggi = sensor tidak menjawab (kabel/daya), `tanpa_gema` tinggi = sensor hidup tapi pantulan tidak kembali, `buang` tinggi = bacaan di luar ukuran bak |
| Barang di bak tidak terdeteksi, tangan terdeteksi | Sensor ultrasonik hanya melihat permukaan tepat di bawahnya. Benda kecil di pinggir atau benda lembek/miring tidak memantulkan suara; tangan datar dan dekat memantul kuat. Pasang sensor tegak lurus di tengah atas bak, jangan sampai kantong plastik menutupi atau mengibas di depannya (bagian 9) |
| Persen loncat-loncat | Sensor tidak tegak lurus atau terlalu dekat dinding bak; pastikan tidak saling berhadapan dengan sensor lain |
| Bak terbaca 100% sesaat setelah memilah | Nampan masuk ke depan sensor. Sejak v1.4 isi bak tidak diukur selama memilah (`smartbinMulaiMemilah` / `smartbinSelesaiMemilah`) |
| Alat memilah terus tiap ±6 detik tanpa ada sampah baru | Sampah tersangkut di nampan atau IR berkedip saat nampan bergerak. Sejak v1.4 IR harus kosong ≥ 0,3 detik dulu; kalau ada sampah tersangkut, angkat sampahnya. Sudut ke bak kering hanya 60° (120 → 180), jadi sampah ringan bisa tertahan |
| Baterai 0% atau angka aneh | Pin baterai bukan ADC1, GND baterai tidak tersambung, atau nilai R1/R2 di `config.h` tidak sesuai |
| Status alat offline padahal menyala | ESP32 kehilangan WiFi/internet. Lihat Serial Monitor |
| Notifikasi HP tidak masuk | Topik di aplikasi ntfy beda dengan `NTFY_TOPIK`; coba tombol *Kirim tes ke HP* di dialog lonceng |

Catatan keamanan untuk laporan: koneksi HTTPS ESP32 memakai `setInsecure()` (enkripsi aktif, tetapi sertifikat
server tidak diverifikasi). Untuk produk nyata, tambahkan sertifikat root Google dengan `tls.setCACert(...)`.

## 13. Tanya jawab: MQTT dan LoRa

**Apakah proyek ini memakai MQTT? Perlu?** Tidak memakai, dan tidak wajib. Yang biasanya dicari dari MQTT (data
langsung sampai ke dashboard tanpa di-*refresh*) sudah diberikan Firebase Realtime Database: ESP32 mengirim lewat HTTPS,
website menerima perubahan seketika lewat koneksi WebSocket. Firebase sekaligus menyimpan riwayat untuk grafik, mengatur
siapa yang boleh menulis, dan meng-*hosting* website, jadi tidak perlu menyewa atau menjalankan broker MQTT sendiri. Kalau
dosen mewajibkan MQTT, bisa ditambahkan sebagai jalur kedua (ESP32 + library PubSubClient ke broker seperti HiveMQ atau
EMQX), tetapi data tetap perlu disimpan di database supaya riwayat dan grafik tetap ada.

**Perlu LoRa?** Tidak untuk proyek ini: tong sampah berada di area yang ada WiFi (kampus atau gedung). LoRa cocok kalau
tong berada jauh dari WiFi (jarak sampai beberapa kilometer, mis. TPS di luar gedung). Syaratnya: modul LoRa (mis.
SX1276) di setiap tong dan satu *gateway* yang tersambung ke internet. Data LoRa kecil dan lambat, tapi cukup untuk persen
isi dan baterai. Ini bisa ditulis sebagai rencana pengembangan di laporan.
