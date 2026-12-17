#pragma once
// =====================================================================
//  KONFIGURASI SMART DUSTBIN (ESP32)
//  Semua yang perlu diganti ada di file ini. Jangan upload file ini ke
//  GitHub publik karena berisi password WiFi dan akun ESP32.
// =====================================================================

// ---------------------------------------------------------------- Identitas alat
// Website bisa menampilkan BANYAK tong sampah. Untuk tong berikutnya cukup upload kode yang sama
// ke ESP32 lain dengan ID_ALAT (dan NAMA_ALAT) berbeda. WiFi, akun, dan setelan lain boleh sama.
// ID: huruf kecil, angka, dan tanda minus, maksimal 32 karakter. Contoh: tong-01, tong-02, kantin-1.
#define ID_ALAT            "tong-01"
#define NAMA_ALAT          "SmartBin 1"   // nama yang tampil di website dan notifikasi HP
#define LOKASI_ALAT        ""             // boleh dikosongkan, mis. "Lobi Gedung A"

// ---------------------------------------------------------------- WiFi
// ESP32 hanya bisa WiFi 2.4 GHz (bukan 5 GHz). Hotspot HP juga bisa.
#define WIFI_SSID          "hmmmm"
#define WIFI_PASSWORD      "GANTI_PASSWORD_WIFI"

// ---------------------------------------------------------------- Firebase
// Firebase Console > Project settings > General > Web API Key
#define FIREBASE_API_KEY   "AIzaSyColAuUlaSiEGclFKWz_UPzpEbrPPFJM4E"
// Firebase Console > Realtime Database > alamat di bagian atas (tanpa garis miring di akhir)
#define FIREBASE_DB_URL    "https://smartbin-86568-default-rtdb.asia-southeast1.firebasedatabase.app"
// Akun khusus ESP32 yang dibuat di Firebase Console > Authentication > Users > Add user.
// Sengaja memakai domain example.com (domain cadangan yang tidak bisa menerima email), jadi
// tidak ada orang yang bisa mengambil alih akun ini lewat "lupa password".
#define PERANGKAT_EMAIL    "esp32-smartbin@example.com"
#define PERANGKAT_PASSWORD "GANTI_PASSWORD_AKUN_ESP32"
// Lokasi data di database. HARUS sama dengan pathData di public/js/config.js
#define PATH_DATA          "smartbin"

// ---------------------------------------------------------------- Notifikasi HP (ntfy)
// Topik HARUS sama dengan ntfyTopik di public/js/config.js. Isi "" untuk mematikan.
#define NTFY_SERVER        "https://ntfy.sh"
#define NTFY_TOPIK         "smartbin-i865v53d2z68mokf"
// Halaman yang dibuka saat notifikasi ditekan (alamat website setelah deploy). Boleh "".
#define NTFY_KLIK_URL      "https://smartbin-86568.web.app"

// ---------------------------------------------------------------- Pin sensor ultrasonik (HC-SR04)
// Bak KIRI = sampah basah, bak KANAN = sampah kering. Pin mengikuti rangkaian tim (diagram Wokwi v8).
// PENTING: ECHO HC-SR04 keluar 5V, pasang pembagi tegangan (1k seri + 2k ke GND) sebelum masuk ESP32,
// atau pakai HC-SR04P / RCWL-1601 yang bisa 3,3V. Pin pemilah (IR, kelembapan, servo) ada di SmartBin_ESP32.ino.
#define PIN_TRIG_BASAH     14
#define PIN_ECHO_BASAH     35
#define PIN_TRIG_KERING    4
#define PIN_ECHO_KERING    32

// ---------------------------------------------------------------- Ukuran bak (cm)
// Ukur sendiri: jarak dari sensor ke DASAR bak saat kosong, dan jarak sensor ke permukaan
// sampah saat bak dianggap penuh (minimal 3 cm, HC-SR04 tidak bisa membaca < 2 cm).
// Dasar bak ~28 cm dari sensor (diukur di tong asli 5 & 8 Des 2026; nilai Wokwi tim dulu 50 cm).
#define BASAH_JARAK_KOSONG_CM   28.0
#define BASAH_JARAK_PENUH_CM     8.0
#define KERING_JARAK_KOSONG_CM  28.0
#define KERING_JARAK_PENUH_CM    8.0

// ---------------------------------------------------------------- Baterai
// Baterai(+) --- R1 ---+--- R2 --- GND
//                      |
//                 PIN_BATERAI   (harus pin ADC1 yang masih kosong: 33, 36 (VP), atau 39 (VN).
//                                32, 34, 35 sudah dipakai; ADC2 tidak jalan saat WiFi aktif)
// Tegangan di PIN_BATERAI tidak boleh lebih dari 3,1 V. Dengan R1 = 100k dan R2 = 47k:
// baterai maksimal = 3,1 x (100+47)/47 = 9,6 V  -> aman untuk 1 sel (4,2 V) atau 2 sel (8,4 V) Li-ion.
// Rangkaian tim belum punya pembagi tegangan ini, jadi sensor baterai dimatikan (website menulis
// "Sensor baterai tidak dipakai"). Pin yang tidak tersambung terbaca acak dan memicu notifikasi palsu.
#define PAKAI_SENSOR_BATERAI  0          // isi 1 setelah pembagi tegangan dipasang
#define PIN_BATERAI           33
#define BATERAI_R1_KOHM       100.0
#define BATERAI_R2_KOHM       47.0
#define BATERAI_JUMLAH_SEL    2          // 18650 seri: 1 sel = 3,7 V, 2 sel = 7,4 V
#define BATERAI_KOREKSI       1.00       // kalibrasi: (tegangan multimeter) / (volt di Serial Monitor)
// Bukan baterai Li-ion (mis. 4x AA atau 9V)? Hapus tanda // di dua baris ini dan isi tegangannya:
// #define BATERAI_V_MIN      6.0        // tegangan saat dianggap habis
// #define BATERAI_V_MAX      9.0        // tegangan saat penuh

// ---------------------------------------------------------------- Batas & interval
#define BATAS_PENUH_PERSEN     80        // kirim peringatan "hampir penuh" mulai persen ini
#define BATAS_BATERAI_PERSEN   20        // kirim peringatan "baterai lemah" mulai persen ini
#define INTERVAL_UKUR_MS       3000UL    // seberapa sering sensor dibaca
#define INTERVAL_HEARTBEAT_MS  30000UL   // kirim status walau tidak ada perubahan (penanda online)
#define INTERVAL_RIWAYAT_MS    300000UL  // simpan titik grafik tiap 5 menit (lebih cepat kalau isi berubah)
