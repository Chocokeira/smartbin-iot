#pragma once
/*
 * smartbin_cloud.h - penghubung Smart Dustbin (ESP32) ke website
 * ---------------------------------------------------------------------------
 * Yang dikerjakan modul ini, di task terpisah (core 0) sehingga loop() kalian
 * tidak ikut tertahan saat ESP32 mengirim data:
 *   1. Mengukur tinggi isi bak basah & kering (2 sensor ultrasonik HC-SR04)
 *   2. Mengukur sisa baterai lewat pembagi tegangan
 *   3. Mengirim status, riwayat grafik, dan log sampah ke Firebase Realtime Database
 *   4. Mengirim push notification ke HP (ntfy) saat bak hampir penuh / baterai lemah
 *
 * Cara pakai di sketch kalian (cukup 3 baris):
 *   #include "config.h"
 *   #include "smartbin_cloud.h"
 *   setup():                     smartbinMulai();
 *   setelah servo memilah:       smartbinLaporSampah(SAMPAH_BASAH);  // atau SAMPAH_KERING
 *                                smartbinLaporSampah(SAMPAH_BASAH, 63);  // boleh ditambah persen kelembapan
 *   (disarankan) sekitar gerakan servo: smartbinMulaiMemilah(); ... smartbinSelesaiMemilah();
 *                                supaya nampan yang miring tidak ikut terukur sebagai isi bak
 *
 * Tidak butuh library tambahan: hanya WiFi, WiFiClientSecure, HTTPClient bawaan board ESP32.
 * Include file ini di SATU file .ino saja.
 *
 * Banyak tong sampah (produksi massal, v1.5): semua unit di-upload firmware yang SAMA. ID unit, nama,
 * lokasi, dan WiFi diatur per unit lewat HP: tahan tombol BOOT 3 detik -> sambungkan HP ke WiFi
 * "SmartBin-Setup-XXXX" (password SETUP_AP_PASSWORD) -> pilih Unit 1..N atau isi ID sendiri -> Simpan.
 * Tanpa pengaturan HP, dipakai ID_ALAT di config.h ("auto" = ID dari nomor seri chip, mis. tong-3fa91c).
 * Sejak v1.6 ID unit juga bisa diganti dari website oleh akun admin (tombol pensil di kartu alat):
 * alat mengecek /<PATH_DATA>/perintah/<nomor seri> tiap INTERVAL_PERINTAH_MS, lalu mulai ulang dengan ID baru.
 * Akun Firebase sama untuk semua unit. Data tiap alat disimpan terpisah di database:
 *   /<PATH_DATA>/status/<ID_ALAT>    status terakhir (isi bak, baterai, sinyal, nama, lokasi)
 *   /<PATH_DATA>/hitung/<ID_ALAT>    total sampah sejak awal
 *   /<PATH_DATA>/sampah/<ID_ALAT>    log setiap sampah yang dipilah
 *   /<PATH_DATA>/riwayat/<ID_ALAT>   titik grafik isi bak
 *   /<PATH_DATA>/perintah/<seri>     perintah ganti ID dari website (seri = MAC tanpa titik dua, huruf kecil)
 * Website otomatis menampilkan semua alat di "Daftar alat".
 */

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <time.h>
#include <sys/time.h>
#if defined(__has_include)
#if __has_include(<esp_random.h>)
#include <esp_random.h>  // esp_random() untuk tag boot (core 3.x tidak lagi menyertakannya lewat esp_system.h)
#endif
#endif
#include <esp_timer.h>      // esp_timer_get_time(): penanda waktu mikrodetik yang aman dipakai di interrupt
#include <soc/gpio_reg.h>   // GPIO_IN_REG / GPIO_IN1_REG: membaca pin ECHO langsung di interrupt
#include <Preferences.h>    // simpan ID / nama / lokasi / WiFi di flash (diatur lewat HP, tanpa upload ulang)
#include <WebServer.h>      // halaman mode setup
#include <DNSServer.h>      // supaya halaman setup langsung terbuka di HP (captive portal)
#include "config.h"

#define SMARTBIN_VERSI "1.6"

// Mode setup (v1.5): tahan tombol BOOT 3 detik saat alat menyala -> ESP32 membuat WiFi
// "SmartBin-Setup-XXXX"; sambungkan HP, lalu atur ID unit, nama, lokasi, dan WiFi dari halaman yang terbuka.
// Semua unit memakai firmware yang SAMA; yang membedakan hanya pengaturan yang disimpan di flash tiap unit.
#ifndef PIN_TOMBOL_SETUP
#define PIN_TOMBOL_SETUP 0               // tombol BOOT di board ESP32 DevKit
#endif
#ifndef PIN_LED_SETUP
#define PIN_LED_SETUP 2                  // LED biru bawaan board (berkedip saat mode setup); -1 = tidak dipakai
#endif
#ifndef SETUP_AP_PASSWORD
#define SETUP_AP_PASSWORD "smartbin"     // password WiFi mode setup, minimal 8 karakter
#endif
#ifndef SETUP_LAMA_MENIT
#define SETUP_LAMA_MENIT 10              // mode setup berhenti sendiri (alat mulai ulang) setelah sekian menit
#endif
#ifndef JUMLAH_UNIT_CEPAT
#define JUMLAH_UNIT_CEPAT 4              // tombol pilihan cepat "Unit 1".."Unit N" di halaman setup
#endif
// Ganti ID dari website (v1.6): selang alat mengecek perintah dari website. 0 = fitur dimatikan.
// Tiap cek = 1 request HTTPS (±5 KB), jadi 20 detik ≈ 0,6 GB/bulan per unit (kuota Spark 10 GB/bulan).
#ifndef INTERVAL_PERINTAH_MS
#define INTERVAL_PERINTAH_MS 20000UL
#endif

// Setelan pembacaan HC-SR04. Nilai bawaan ini cukup untuk kebanyakan tong; kalau perlu, timpa di config.h.
#ifndef SENSOR_SAMPEL
#define SENSOR_SAMPEL 7                  // ping per bak setiap siklus ukur (hasilnya diambil median)
#endif
#ifndef SENSOR_JEDA_PING_MS
#define SENSOR_JEDA_PING_MS 70           // jeda antar-ping; datasheet HC-SR04 minimal 60 ms
#endif
#ifndef SENSOR_JARAK_MIN_CM
#define SENSOR_JARAK_MIN_CM 2.0f         // HC-SR04 tidak bisa membaca lebih dekat dari ~2 cm
#endif
#ifndef SENSOR_TOLERANSI_CM
#define SENSOR_TOLERANSI_CM 8.0f         // bacaan lebih jauh dari dasar bak + ini = pantulan nyasar, dibuang
#endif
#ifndef SENSOR_TANPA_GEMA_KOSONG
#define SENSOR_TANPA_GEMA_KOSONG 1       // 1 = sensor menjawab tapi tanpa pantulan dianggap bak kosong
#endif
#ifndef SENSOR_JEDA_SETELAH_MEMILAH_MS
#define SENSOR_JEDA_SETELAH_MEMILAH_MS 1500UL  // tunggu nampan diam setelah memilah sebelum mengukur lagi
#endif

#ifndef NTFY_SERVER
#define NTFY_SERVER "https://ntfy.sh"
#endif
// Nilai bawaan untuk config.h lama yang belum punya bagian "Identitas alat".
#ifndef ID_ALAT
#define ID_ALAT "tong-01"
#endif
#ifndef NAMA_ALAT
#define NAMA_ALAT ""
#endif
#ifndef LOKASI_ALAT
#define LOKASI_ALAT ""
#endif

enum JenisSampah : uint8_t { SAMPAH_BASAH = 0, SAMPAH_KERING = 1 };

namespace smartbin {

struct Kejadian {
  uint8_t jenis;
  int8_t lembap;  // persen kelembapan sampah saat dipilah (0-100), -1 = tidak diukur
  uint32_t ms;  // millis() saat sampah dipilah
  uint32_t nomor;  // nomor urut sejak menyala (1, 2, 3, ...), bagian dari kunci di /sampah
};

static const char* const NAMA[2] = {"basah", "kering"};
static const char* const POSISI[2] = {"kiri", "kanan"};
static const uint8_t PIN_TRIG[2] = {PIN_TRIG_BASAH, PIN_TRIG_KERING};
static const uint8_t PIN_ECHO[2] = {PIN_ECHO_BASAH, PIN_ECHO_KERING};
static const float JARAK_KOSONG[2] = {BASAH_JARAK_KOSONG_CM, KERING_JARAK_KOSONG_CM};
static const float JARAK_PENUH[2] = {BASAH_JARAK_PENUH_CM, KERING_JARAK_PENUH_CM};

// hasil pengukuran terakhir
static float jarakCm[2] = {-1, -1};
static volatile int persen[2] = {-1, -1};
#if PAKAI_SENSOR_BATERAI
static float voltBaterai = -1;
#endif
static volatile int persenBaterai = -1;

// koneksi Firebase
static QueueHandle_t antrian = nullptr;
static String urlDb;
// Identitas & WiFi yang dipakai: dari pengaturan HP (mode setup) kalau ada, kalau tidak dari config.h.
static String idAlat;      // ID yang sudah dibersihkan (lihat bersihkanId), dipakai di semua alamat data
static String namaAlat;
static String lokasiAlat;
static String wifiSsid;
static String wifiPass;    // jangan pernah dicetak
static String macAlat;     // nomor seri unit (alamat MAC chip), mis. "A4:CF:12:3F:A9:1C"
static String seriAlat;    // nomor seri untuk alamat data perintah, mis. "a4cf123fa91c"
static bool identitasDariHp = false, wifiDariHp = false;
static bool identitasDariWeb = false;  // identitas di flash berasal dari perintah website, bukan HP
static String tPerintahTerakhir;       // cap waktu perintah website terakhir yang sudah dijalankan
static String idToken;
static uint32_t tokenDiambil = 0;
static uint32_t tokenUmur = 0;
static bool loginGagal = false;

// total sampah sejak awal (disimpan di /hitung)
static long hitung[2] = {0, 0};
static bool hitungSiap = false;
static bool hitungPerluDikirim = false;

// Kunci setiap sampah di /sampah: "e" + tagBoot (hex) + "-" + nomor urut, mis. e3fa91c0d-17
static uint32_t tagBoot = 0;      // angka acak, dipilih sekali di smartbinMulai()
static uint32_t nomorSampah = 0;  // nomor urut terakhir, hanya ditambah di smartbinLaporSampah()

// Selisih waktu dengan millis() selalu pakai sejak(t) >= lama (pengurangan unsigned),
// supaya tetap benar saat millis() berputar kembali ke 0 setelah ~49 hari.
static inline uint32_t sejak(uint32_t t) { return millis() - t; }
static inline bool ok(int kode) { return kode >= 200 && kode < 300; }

// ============================================================ identitas alat
// ID alat menjadi bagian alamat data (/status/<id>, ...), jadi hanya boleh huruf kecil, angka,
// dan tanda minus, maksimal 32 karakter. Huruf besar dikecilkan, spasi / _ / . menjadi '-',
// karakter lain dibuang. Contoh: "Tong 01" -> "tong-01".
static String bersihkanId(const char* mentah) {
  String s;
  for (const char* p = mentah; *p && s.length() < 32; p++) {
    char c = *p;
    if (c >= 'A' && c <= 'Z') c = c - 'A' + 'a';
    if (c == ' ' || c == '_' || c == '.') c = '-';
    bool sah = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-';
    if (!sah || (c == '-' && s.length() == 0)) continue;  // tidak boleh diawali '-'
    s += c;
  }
  return s.length() > 0 ? s : String("tong-01");
}

// Teks bebas (nama, lokasi) sebagai string JSON: tanda kutip, backslash, dan karakter kontrol di-escape.
static String teksJson(const char* teks) {
  String o = "\"";
  for (const char* p = teks; *p; p++) {
    unsigned char c = (unsigned char)*p;
    if (c == '"' || c == '\\') {
      o += '\\';
      o += (char)c;
    } else if (c < 0x20) {
      char buf[8];
      snprintf(buf, sizeof(buf), "\\u%04x", c);
      o += buf;
    } else {
      o += (char)c;
    }
  }
  return o + "\"";
}

// Nama alat untuk judul notifikasi HP. Header HTTP hanya aman untuk huruf ASCII, jadi karakter
// lain dibuang. Tanpa nama, dipakai ID-nya (sama seperti di website).
static String namaJudul() {
  String s;
  for (const char* p = namaAlat.c_str(); *p && s.length() < 40; p++) {
    if (*p >= 0x20 && *p < 0x7f) s += *p;
  }
  s.trim();
  return s.length() > 0 ? s : idAlat;
}

// Baris penjelas di isi notifikasi HP: "Alat: SmartBin 1 (tong-01), Lobi Gedung A".
static String infoAlat() {
  String s = "\nAlat: ";
  if (namaAlat.length() > 0) {
    s += namaAlat;
    s += " (";
    s += idAlat;
    s += ")";
  } else {
    s += idAlat;
  }
  if (lokasiAlat.length() > 0) {
    s += ", ";
    s += lokasiAlat;
  }
  return s;
}

// ============================================================ sensor
// Cara membaca HC-SR04 (v1.4):
//  - Lebar pulsa ECHO dicatat oleh interrupt (waktu naik & turun dalam mikrodetik), bukan pulseIn().
//    pulseIn() menunggu sambil berputar di core 0 yang juga dipakai WiFi; kalau WiFi menyela di tengah
//    pulsa, pulsa terhitung lebih panjang dan bak terbaca lebih kosong (26 cm melompat ke 38-58 cm).
//  - Sebelum ping, ditunggu dulu sampai ECHO turun. Ping yang tidak mendapat pantulan membuat ECHO
//    tetap HIGH ~38 ms (atau lebih); kalau langsung di-ping lagi, sensor mengabaikannya dan beberapa
//    ping berikutnya ikut gagal. Jeda antar-ping SENSOR_JEDA_PING_MS (datasheet: minimal 60 ms).
//  - Setiap ping digolongkan: ada pantulan / sensor menjawab tapi tanpa pantulan / sensor diam (kabel
//    atau daya) / dibuang (di luar jangkauan bak). Jumlahnya ikut dikirim di status ("ping") untuk diagnosa.
//  - Hasil yang dilaporkan = median 3 siklus terakhir, jadi satu siklus aneh tidak langsung tampil.
//  - Tidak mengukur saat nampan sedang memilah (nampan masuk ke depan sensor dan terbaca 2-5 cm).
enum HasilPing : uint8_t { PING_OK, PING_TANPA_GEMA, PING_DIAM, PING_SIBUK };
enum { DIAG_OK = 0, DIAG_TANPA_GEMA, DIAG_DIAM, DIAG_BUANG, DIAG_N };

struct Gema {
  uint32_t reg;              // alamat register input GPIO tempat pin ECHO berada
  uint32_t mask;             // bit pin ECHO di register itu
  volatile bool aktif;       // ISR hanya mencatat saat sedang ada ping
  volatile uint32_t naik;    // waktu ECHO naik (mikrodetik), 0 = belum
  volatile uint32_t turun;   // waktu ECHO turun (mikrodetik), 0 = belum
};
static Gema gema[2];
static uint8_t diagPing[2][DIAG_N];  // hasil ping siklus terakhir per bak, dikirim di status

// Riwayat 3 siklus terakhir yang terbaca, untuk median antar-siklus.
static float siklusJarak[2][3];
static uint8_t siklusJumlah[2] = {0, 0};
static uint8_t siklusGagal[2] = {0, 0};  // siklus berturut-turut yang tidak terbaca

static inline bool echoTinggi(const Gema& g) { return (*(volatile uint32_t*)g.reg & g.mask) != 0; }

static void IRAM_ATTR isrGema(void* arg) {
  Gema* g = static_cast<Gema*>(arg);
  if (!g->aktif) return;
  uint32_t t = (uint32_t)esp_timer_get_time();
  if (t == 0) t = 1;  // 0 berarti "belum"
  if ((*(volatile uint32_t*)g->reg & g->mask) != 0) {
    if (g->naik == 0) g->naik = t;
  } else if (g->naik != 0 && g->turun == 0) {
    g->turun = t;
  }
}

// Saat nampan sedang memilah (diisi lewat smartbinMulaiMemilah / smartbinSelesaiMemilah dari core 1).
static volatile bool memilah = false;
static volatile uint32_t memilahSelesaiMs = 0;
static bool sedangMemilah() {
  return memilah || sejak(memilahSelesaiMs) < (uint32_t)SENSOR_JEDA_SETELAH_MEMILAH_MS;
}

static HasilPing ping(int i, float* jarak) {
  Gema& g = gema[i];
  uint32_t t = millis();
  while (echoTinggi(g)) {  // sensor masih menyelesaikan ping sebelumnya
    if (sejak(t) > 250) return PING_SIBUK;
    vTaskDelay(1);
  }
  g.aktif = false;
  g.naik = 0;
  g.turun = 0;
  g.aktif = true;
  digitalWrite(PIN_TRIG[i], LOW);
  delayMicroseconds(4);
  digitalWrite(PIN_TRIG[i], HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_TRIG[i], LOW);
  HasilPing h = PING_OK;
  t = millis();
  while (g.naik == 0) {  // ECHO biasanya naik ~0,5 ms setelah trigger
    if (sejak(t) > 10) {
      h = PING_DIAM;
      break;
    }
    vTaskDelay(1);
  }
  if (h == PING_OK) {
    t = millis();
    while (g.turun == 0) {  // 32 ms ~ 5,5 m: jauh melebihi dalamnya bak
      if (sejak(t) > 32) {
        h = PING_TANPA_GEMA;
        break;
      }
      vTaskDelay(1);
    }
  }
  g.aktif = false;
  if (h == PING_OK) *jarak = (uint32_t)(g.turun - g.naik) * 0.0343f / 2.0f;
  return h;
}

static void urutkan(float* a, int n) {
  for (int i = 1; i < n; i++) {
    float x = a[i];
    int j = i - 1;
    while (j >= 0 && a[j] > x) {
      a[j + 1] = a[j];
      j--;
    }
    a[j + 1] = x;
  }
}

// Satu siklus ukur untuk bak i. Hasil: jarak (cm), -1 kalau tidak terbaca, -2 kalau dibatalkan karena
// nampan mulai memilah.
static float ukurBak(int i) {
  float nilai[SENSOR_SAMPEL];
  uint8_t d[DIAG_N] = {0, 0, 0, 0};
  const float maks = JARAK_KOSONG[i] + SENSOR_TOLERANSI_CM;
  for (int k = 0; k < SENSOR_SAMPEL; k++) {
    if (k > 0) vTaskDelay(pdMS_TO_TICKS(SENSOR_JEDA_PING_MS));
    if (sedangMemilah()) return -2;
    float x = -1;
    HasilPing h = ping(i, &x);
    if (h == PING_OK && x >= SENSOR_JARAK_MIN_CM && x <= maks) {
      nilai[d[DIAG_OK]++] = x;
    } else if (h == PING_OK || h == PING_SIBUK) {
      d[DIAG_BUANG]++;
    } else if (h == PING_TANPA_GEMA) {
      d[DIAG_TANPA_GEMA]++;
    } else {
      d[DIAG_DIAM]++;
    }
  }
  memcpy(diagPing[i], d, sizeof(d));
  int n = d[DIAG_OK];
  urutkan(nilai, n);
  // Cukup 2 pantulan asalkan keduanya sepakat (beda <= 3 cm): kantong plastik lembek sering
  // hanya memantulkan sebagian ping.
  if (n >= 3) return nilai[(n - 1) / 2];
  if (n == 2 && nilai[1] - nilai[0] <= 3.0f) return (nilai[0] + nilai[1]) / 2.0f;
#if SENSOR_TANPA_GEMA_KOSONG
  // Sensor menjawab tapi pantulannya tidak kembali: tidak ada benda keras di bawah sensor
  // (dasar kantong lembek / bak kosong). Dianggap bak kosong, bukan "tidak terbaca".
  if (d[DIAG_TANPA_GEMA] * 2 > SENSOR_SAMPEL) return JARAK_KOSONG[i];
#endif
  return -1;
}

// Median 3 siklus terakhir yang terbaca. Kalau 3 siklus berturut-turut tidak terbaca: -1.
static float laporanJarak(int i, float baru) {
  if (baru >= 0) {
    siklusGagal[i] = 0;
    if (siklusJumlah[i] < 3) {
      siklusJarak[i][siklusJumlah[i]++] = baru;
    } else {
      siklusJarak[i][0] = siklusJarak[i][1];
      siklusJarak[i][1] = siklusJarak[i][2];
      siklusJarak[i][2] = baru;
    }
  } else if (++siklusGagal[i] >= 3) {
    siklusGagal[i] = 3;
    siklusJumlah[i] = 0;
  }
  int n = siklusJumlah[i];
  if (n == 0) return -1;
  float a[3];
  for (int k = 0; k < n; k++) a[k] = siklusJarak[i][k];
  urutkan(a, n);
  return (n == 2) ? (a[0] + a[1]) / 2.0f : a[n / 2];
}

static int hitungPersen(float jarak, float kosong, float penuh) {
  if (jarak < 0) return -1;
  float p = (kosong - jarak) / (kosong - penuh) * 100.0f;
  if (p < 0) p = 0;
  if (p > 100) p = 100;
  return (int)lroundf(p);
}

#if PAKAI_SENSOR_BATERAI && !(defined(BATERAI_V_MIN) && defined(BATERAI_V_MAX))
// Kurva tegangan -> persen untuk 1 sel Li-ion (18650), lebih akurat daripada garis lurus.
static int persenLiIon(float voltPerSel) {
  static const float V[] = {3.00f, 3.30f, 3.50f, 3.60f, 3.70f, 3.75f, 3.80f, 3.85f, 3.90f, 4.00f, 4.10f, 4.20f};
  static const float P[] = {0, 5, 10, 20, 35, 45, 55, 65, 75, 85, 95, 100};
  const int n = sizeof(V) / sizeof(V[0]);
  if (voltPerSel <= V[0]) return 0;
  if (voltPerSel >= V[n - 1]) return 100;
  for (int i = 1; i < n; i++) {
    if (voltPerSel <= V[i]) {
      float r = (voltPerSel - V[i - 1]) / (V[i] - V[i - 1]);
      return (int)lroundf(P[i - 1] + r * (P[i] - P[i - 1]));
    }
  }
  return 100;
}
#endif

static void ukurBaterai() {
#if PAKAI_SENSOR_BATERAI
  uint32_t total = 0;
  for (int i = 0; i < 16; i++) {
    total += analogReadMilliVolts(PIN_BATERAI);
    delay(2);
  }
  float v = (total / 16.0f) / 1000.0f * (BATERAI_R1_KOHM + BATERAI_R2_KOHM) / BATERAI_R2_KOHM * BATERAI_KOREKSI;
  // dihaluskan, karena tegangan turun sesaat setiap servo bergerak
  voltBaterai = (voltBaterai < 0) ? v : voltBaterai * 0.8f + v * 0.2f;
#if defined(BATERAI_V_MIN) && defined(BATERAI_V_MAX)
  float p = (voltBaterai - BATERAI_V_MIN) / (BATERAI_V_MAX - BATERAI_V_MIN) * 100.0f;
  persenBaterai = (int)lroundf(p < 0 ? 0 : (p > 100 ? 100 : p));
#else
  persenBaterai = persenLiIon(voltBaterai / BATERAI_JUMLAH_SEL);
#endif
#endif
}

// false kalau dibatalkan karena nampan mulai memilah (diulang setelah nampan diam).
static bool ukurSemua() {
  for (int i = 0; i < 2; i++) {
    if (i > 0) vTaskDelay(pdMS_TO_TICKS(SENSOR_JEDA_PING_MS));  // supaya gema sensor satu tidak terbaca sensor lainnya
    float baru = ukurBak(i);
    if (baru < -1.5f) return false;
    jarakCm[i] = laporanJarak(i, baru);
    persen[i] = hitungPersen(jarakCm[i], JARAK_KOSONG[i], JARAK_PENUH[i]);
  }
  ukurBaterai();
  return true;
}

// ============================================================ HTTP
static int kirimHttp(const char* metode, const String& url, const String& body, String* respon,
                     const char* tipe = "application/json") {
  WiFiClientSecure tls;
  tls.setInsecure();  // sertifikat server tidak dicek (cukup untuk prototipe)
  HTTPClient http;
  http.setConnectTimeout(8000);
  http.setTimeout(10000);
  if (!http.begin(tls, url)) return -100;
  if (tipe) http.addHeader("Content-Type", tipe);
  int kode = http.sendRequest(metode, body);
  if (respon) *respon = (kode > 0) ? http.getString() : String();
  http.end();
  return kode;
}

// Ambil nilai sederhana dari teks JSON, mis. ambilJson(r, "idToken").
static String ambilJson(const String& s, const char* kunci) {
  String pola = String("\"") + kunci + "\"";
  int i = s.indexOf(pola);
  if (i < 0) return "";
  i = s.indexOf(':', i + pola.length());
  if (i < 0) return "";
  i++;
  while (i < (int)s.length() && isspace((unsigned char)s[i])) i++;
  if (i < (int)s.length() && s[i] == '"') {
    int j = s.indexOf('"', i + 1);
    return j < 0 ? String() : s.substring(i + 1, j);
  }
  int j = i;
  while (j < (int)s.length() && s[j] != ',' && s[j] != '}' && !isspace((unsigned char)s[j])) j++;
  return s.substring(i, j);
}

#if INTERVAL_PERINTAH_MS > 0  // helper JSON di bawah hanya dipakai cekPerintah() (ganti ID dari website)
static void tambahUtf8(String& o, uint32_t u) {
  if (u < 0x80) {
    o += (char)u;
  } else if (u < 0x800) {
    o += (char)(0xC0 | (u >> 6));
    o += (char)(0x80 | (u & 0x3F));
  } else if (u < 0x10000) {
    o += (char)(0xE0 | (u >> 12));
    o += (char)(0x80 | ((u >> 6) & 0x3F));
    o += (char)(0x80 | (u & 0x3F));
  } else {
    o += (char)(0xF0 | (u >> 18));
    o += (char)(0x80 | ((u >> 12) & 0x3F));
    o += (char)(0x80 | ((u >> 6) & 0x3F));
    o += (char)(0x80 | (u & 0x3F));
  }
}

// Posisi awal nilai sebuah kunci di objek JSON datar (sesudah ':'), atau -1 kalau tidak ada.
// Hanya kunci sungguhan yang cocok: diawali '{' atau ',' dan diikuti ':', jadi teks yang kebetulan
// berisi "kunci" (tanda kutipnya ter-escape) dilewati.
static int posisiNilai(const String& s, const char* kunci) {
  String pola = String("\"") + kunci + "\"";
  int n = s.length();
  for (int i = s.indexOf(pola); i >= 0; i = s.indexOf(pola, i + 1)) {
    int k = i - 1;
    while (k >= 0 && isspace((unsigned char)s[k])) k--;
    if (k < 0 || (s[k] != '{' && s[k] != ',')) continue;
    int j = i + pola.length();
    while (j < n && isspace((unsigned char)s[j])) j++;
    if (j >= n || s[j] != ':') continue;
    j++;
    while (j < n && isspace((unsigned char)s[j])) j++;
    return j;
  }
  return -1;
}

// Ambil nilai teks lengkap dengan escape-nya (\" \\ \n \uXXXX), mis. {"nama":"Kantin \"A\""} -> Kantin "A".
// false kalau kuncinya tidak ada atau nilainya bukan teks.
static bool ambilTeksJson(const String& s, const char* kunci, String& hasil) {
  int n = s.length();
  int j = posisiNilai(s, kunci);
  if (j < 0 || j >= n || s[j] != '"') return false;
  String o;
  for (j++; j < n; j++) {
    char c = s[j];
    if (c == '"') {
      hasil = o;
      return true;
    }
    if (c != '\\') {
      o += c;
      continue;
    }
    if (++j >= n) return false;
    c = s[j];
    if (c != 'u') {
      o += c == 'n' ? '\n' : c == 't' ? '\t' : c == 'r' ? '\r' : c == 'b' ? '\b' : c == 'f' ? '\f' : c;  // \" \\ \/
      continue;
    }
    if (j + 4 >= n) return false;
    uint32_t u = strtoul(s.substring(j + 1, j + 5).c_str(), nullptr, 16);
    j += 4;
    if (u >= 0xD800 && u <= 0xDBFF && j + 6 < n && s[j + 1] == '\\' && s[j + 2] == 'u') {  // pasangan surrogate
      uint32_t lo = strtoul(s.substring(j + 3, j + 7).c_str(), nullptr, 16);
      if (lo >= 0xDC00 && lo <= 0xDFFF) {
        u = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00);
        j += 6;
      }
    }
    if (u == 0 || (u >= 0xD800 && u <= 0xDFFF)) continue;  // karakter tidak sah dilewati
    tambahUtf8(o, u);
  }
  return false;
}

// Angka bulat positif (mis. cap waktu) sebagai teks, "" kalau tidak ada.
static String ambilAngkaJson(const String& s, const char* kunci) {
  int j = posisiNilai(s, kunci);
  if (j < 0) return String();
  int k = j;
  while (k < (int)s.length() && isdigit((unsigned char)s[k])) k++;
  return s.substring(j, k);
}
#endif  // INTERVAL_PERINTAH_MS > 0

// Password akun masih contoh dari config.h (akun ESP32 belum dibuat)?
static bool akunBelumDiisi() { return strlen(PERANGKAT_PASSWORD) == 0 || strncmp(PERANGKAT_PASSWORD, "GANTI", 5) == 0; }

// Login akun ESP32 ke Firebase Authentication, menghasilkan idToken (berlaku 1 jam).
static bool login() {
  if (akunBelumDiisi()) {
    // Jangan mencoba login dengan password contoh: percobaan gagal berulang bisa membuat Firebase
    // memblokir sementara (TOO_MANY_ATTEMPTS_TRY_LATER), juga setelah akunnya dibuat.
    static bool sudahDikabari = false;
    if (!sudahDikabari) {
      sudahDikabari = true;
      Serial.println("[SmartBin] Akun ESP32 belum diisi (PERANGKAT_PASSWORD di config.h masih contoh), jadi data belum dikirim ke website. Pemilah tetap jalan.");
    }
    loginGagal = true;
    return false;
  }
  String url = String("https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=") + FIREBASE_API_KEY;
  String body = String("{\"email\":\"") + PERANGKAT_EMAIL + "\",\"password\":\"" + PERANGKAT_PASSWORD +
                "\",\"returnSecureToken\":true}";
  String respon;
  int kode = kirimHttp("POST", url, body, &respon);
  if (kode != 200) {
    loginGagal = true;
    Serial.printf("[SmartBin] Login Firebase gagal (HTTP %d) %s\n", kode, ambilJson(respon, "message").c_str());
    return false;
  }
  idToken = ambilJson(respon, "idToken");
  long umur = ambilJson(respon, "expiresIn").toInt();
  if (umur <= 600) umur = 3600;
  tokenUmur = (uint32_t)(umur - 300) * 1000UL;  // perbarui 5 menit sebelum habis
  tokenDiambil = millis();
  loginGagal = idToken.length() == 0;
  if (!loginGagal) Serial.println("[SmartBin] Login Firebase berhasil");
  return !loginGagal;
}

// Request ke Realtime Database REST API: <db>/<PATH_DATA>/<path>.json?auth=<idToken>
static int db(const char* metode, const String& path, const String& body, String* respon = nullptr) {
  if (idToken.length() == 0 || sejak(tokenDiambil) >= tokenUmur) {
    if (!login()) return -200;
  }
  String url = urlDb + "/" + PATH_DATA + "/" + path + ".json?auth=" + idToken;
  if (!respon) url += "&print=silent";
  int kode = kirimHttp(metode, url, body, respon);
  if (kode == 401) idToken = "";  // token ditolak: login ulang di percobaan berikutnya
  if (!ok(kode)) Serial.printf("[SmartBin] %s /%s gagal (HTTP %d)\n", metode, path.c_str(), kode);
  return kode;
}

static String angkaAtauNull(int v) { return v < 0 ? String("null") : String(v); }

// Waktu sampah dipilah. Biasanya cap waktu server; kalau pengiriman tertunda (WiFi putus),
// pakai jam NTP dikurangi lamanya tertunda supaya log tetap tepat waktunya.
static String nilaiWaktu(uint32_t msKejadian) {
  uint32_t lalu = sejak(msKejadian);
  if (lalu > 10000UL) {
    struct timeval tv;
    gettimeofday(&tv, nullptr);
    if (tv.tv_sec > 1700000000L) {
      uint64_t ms = (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)(tv.tv_usec / 1000) - lalu;
      char buf[24];
      snprintf(buf, sizeof(buf), "%lu%03u", (unsigned long)(ms / 1000ULL), (unsigned)(ms % 1000ULL));
      return String(buf);
    }
  }
  return String("{\".sv\":\"timestamp\"}");
}

// ============================================================ data ke Firebase
static bool muatHitung() {
  String r;
  int kode = db("GET", String("hitung/") + idAlat, "", &r);
  if (!ok(kode)) return false;
  r.trim();
  long b = 0, k = 0;
  if (r.length() > 0 && r != "null") {
    b = ambilJson(r, "basah").toInt();
    k = ambilJson(r, "kering").toInt();
  }
  hitung[0] += b;
  hitung[1] += k;
  hitungSiap = true;
  if (hitung[0] != b || hitung[1] != k) hitungPerluDikirim = true;
  Serial.printf("[SmartBin] Total tercatat: %ld basah, %ld kering\n", hitung[0], hitung[1]);
  return true;
}

// Ditulis dengan PUT ke kunci milik sampah itu sendiri (bukan POST). Kalau respons hilang lalu
// dikirim ulang, kuncinya sama sehingga data lama ditimpa, bukan tercatat dua kali.
static bool kirimSampah(const Kejadian& e) {
  char kunci[24];
  snprintf(kunci, sizeof(kunci), "e%lx-%lu", (unsigned long)tagBoot, (unsigned long)e.nomor);
  String path = String("sampah/") + idAlat + "/" + kunci;
  String body = String("{\"jenis\":\"") + NAMA[e.jenis] + "\",\"t\":" + nilaiWaktu(e.ms);
  if (e.lembap >= 0) body += String(",\"lembap\":") + (int)e.lembap;
  body += "}";
  if (!ok(db("PUT", path, body))) return false;
  hitung[e.jenis]++;  // baru dihitung setelah berhasil, jadi kiriman ulang tidak terhitung dua kali
  hitungPerluDikirim = true;
  Serial.printf("[SmartBin] Sampah %s tercatat di website\n", NAMA[e.jenis]);
  return true;
}

static bool kirimHitung() {
  String body = String("{\"basah\":") + hitung[0] + ",\"kering\":" + hitung[1] + "}";
  if (!ok(db("PUT", String("hitung/") + idAlat, body))) return false;
  hitungPerluDikirim = false;
  return true;
}

static bool kirimStatus() {
  String b;
  b.reserve(900);
  b = "{\"id\":\"";
  b += idAlat;
  b += "\",\"nama\":";
  b += teksJson(namaAlat.c_str());
  b += ",\"lokasi\":";
  b += teksJson(lokasiAlat.c_str());
  b += ",\"mac\":\"";
  b += macAlat;
  b += "\",\"pengaturan\":\"";
  b += identitasDariHp ? (identitasDariWeb ? "web" : "hp") : "config.h";
  b += "\",";
#if INTERVAL_PERINTAH_MS > 0
  b += "\"ganti_id\":true,";  // website: alat ini bisa diganti ID-nya dari website
#endif
  for (int i = 0; i < 2; i++) {
    b += "\"";
    b += NAMA[i];
    b += "\":{\"persen\":";
    b += angkaAtauNull(persen[i]);
    b += ",\"jarak_cm\":";
    b += (jarakCm[i] < 0) ? String("null") : String(jarakCm[i], 1);
    b += ",\"kosong_cm\":";
    b += String(JARAK_KOSONG[i], 1);
    b += ",\"penuh_cm\":";
    b += String(JARAK_PENUH[i], 1);
    // diagnosa siklus ukur terakhir: berapa ping memantul, tanpa pantulan, sensor diam, dibuang
    b += ",\"ping\":{\"ok\":";
    b += (int)diagPing[i][DIAG_OK];
    b += ",\"tanpa_gema\":";
    b += (int)diagPing[i][DIAG_TANPA_GEMA];
    b += ",\"diam\":";
    b += (int)diagPing[i][DIAG_DIAM];
    b += ",\"buang\":";
    b += (int)diagPing[i][DIAG_BUANG];
    b += "}},";
  }
#if PAKAI_SENSOR_BATERAI
  b += "\"baterai\":{\"dipakai\":true,\"persen\":";
  b += angkaAtauNull(persenBaterai);
  b += ",\"volt\":";
  b += (voltBaterai < 0) ? String("null") : String(voltBaterai, 2);
  b += "},";
#else
  b += "\"baterai\":{\"dipakai\":false},";
#endif
  b += "\"rssi\":";
  b += String((int)WiFi.RSSI());
  b += ",\"ip\":\"";
  b += WiFi.localIP().toString();
  b += "\",\"uptime_s\":";
  b += String((unsigned long)(millis() / 1000UL));
  b += ",\"batas_penuh\":";
  b += String((int)BATAS_PENUH_PERSEN);
  b += ",\"batas_baterai\":";
  b += String((int)BATAS_BATERAI_PERSEN);
  b += ",\"interval_s\":";
  b += String((unsigned long)(INTERVAL_HEARTBEAT_MS / 1000UL));
  b += ",\"versi\":\"" SMARTBIN_VERSI "\"";
  b += ",\"updated_at\":{\".sv\":\"timestamp\"}}";
  return ok(db("PUT", String("status/") + idAlat, b));
}

static bool kirimRiwayat() {
  String b = String("{\"t\":{\".sv\":\"timestamp\"},\"basah\":") + angkaAtauNull(persen[0]) +
             ",\"kering\":" + angkaAtauNull(persen[1]);
#if PAKAI_SENSOR_BATERAI
  b += ",\"baterai\":";
  b += angkaAtauNull(persenBaterai);
#endif
  b += "}";
  return ok(db("POST", String("riwayat/") + idAlat, b));
}

// ============================================================ notifikasi HP (ntfy)
// Alamat yang dibuka saat notifikasi ditekan: NTFY_KLIK_URL + ?alat=<id>, supaya website
// langsung membuka alat yang mengirim notifikasi.
static String urlKlik() {
  String u = NTFY_KLIK_URL;
  if (u.length() == 0 || u.indexOf("alat=") >= 0) return u;
  String pagar;
  int i = u.indexOf('#');
  if (i >= 0) {
    pagar = u.substring(i);
    u = u.substring(0, i);
  }
  u += (u.indexOf('?') >= 0) ? "&alat=" : "?alat=";
  return u + idAlat + pagar;
}

static bool kirimNtfy(const String& judul, const String& isi, const char* prioritas, const char* tag) {
  if (strlen(NTFY_TOPIK) == 0) return true;  // notifikasi HP dimatikan
  if (WiFi.status() != WL_CONNECTED) return false;
  WiFiClientSecure tls;
  tls.setInsecure();
  HTTPClient http;
  http.setConnectTimeout(8000);
  http.setTimeout(10000);
  if (!http.begin(tls, String(NTFY_SERVER) + "/" + NTFY_TOPIK)) return false;
  http.addHeader("Title", judul);
  http.addHeader("Priority", prioritas);
  http.addHeader("Tags", tag);
  String klik = urlKlik();
  if (klik.length() > 0) http.addHeader("Click", klik);
  int kode = http.POST(isi);
  http.end();
  Serial.printf("[SmartBin] Notifikasi HP \"%s\" -> HTTP %d\n", judul.c_str(), kode);
  return kode == 200;
}

static uint8_t tingkatBak[2] = {0, 0};  // 0 = aman, 1 = hampir penuh, 2 = penuh (sudah dikabari)
static uint8_t berturutPenuh[2] = {0, 0};  // jumlah bacaan berturut-turut >= BATAS_PENUH_PERSEN
static uint8_t berturut98[2] = {0, 0};     // jumlah bacaan berturut-turut >= 98% (PENUH)
#if PAKAI_SENSOR_BATERAI
static uint8_t tingkatBat = 0;
static uint8_t berturutLemah = 0;
#endif

static void cekNotifikasi() {
  for (int i = 0; i < 2; i++) {
    int p = persen[i];
    if (p < 0) continue;
    if (p >= BATAS_PENUH_PERSEN) {
      if (berturutPenuh[i] < 255) berturutPenuh[i]++;
    } else {
      berturutPenuh[i] = 0;
    }
    if (p >= 98) {
      if (berturut98[i] < 255) berturut98[i]++;
    } else {
      berturut98[i] = 0;
    }
    // Setiap tingkat (hampir penuh, lalu PENUH) baru dikabari setelah 2x berturut-turut, bukan tangan lewat.
    uint8_t target = (berturut98[i] >= 2) ? 2 : (berturutPenuh[i] >= 2) ? 1 : 0;
    if (target > tingkatBak[i]) {
      String judul = namaJudul() + ": bak " + NAMA[i] + (target == 2 ? " PENUH" : " hampir penuh");
      String isi = String("Bak ") + NAMA[i] + " (" + POSISI[i] + ") sudah terisi " + p + "%. Segera kosongkan." + infoAlat();
      if (kirimNtfy(judul, isi, target == 2 ? "urgent" : "high", "wastebasket,warning")) tingkatBak[i] = target;
    } else if (tingkatBak[i] > 0 && p < BATAS_PENUH_PERSEN - 15) {
      tingkatBak[i] = 0;  // bak sudah dikosongkan
    }
  }
#if PAKAI_SENSOR_BATERAI
  int b = persenBaterai;
  if (b >= 0) {
    if (b <= BATAS_BATERAI_PERSEN) {
      if (berturutLemah < 255) berturutLemah++;
    } else {
      berturutLemah = 0;
    }
    uint8_t target = (b <= 10) ? 2 : (b <= BATAS_BATERAI_PERSEN) ? 1 : 0;
    if (target > tingkatBat && berturutLemah >= 3) {
      String judul = namaJudul() + ((target == 2) ? ": baterai kritis" : ": baterai lemah");
      String isi = String("Sisa baterai ") + b + "% (" + String(voltBaterai, 2) + " V). Segera isi ulang." + infoAlat();
      if (kirimNtfy(judul, isi, target == 2 ? "urgent" : "high", "battery,warning")) tingkatBat = target;
    } else if (tingkatBat > 0 && b > BATAS_BATERAI_PERSEN + 10) {
      tingkatBat = 0;  // baterai sudah diisi ulang
    }
  }
#endif
}

// ============================================================ WiFi & task utama
// Alasan terakhir WiFi gagal / terputus (kode ESP-IDF), diisi oleh event WiFi. 0 = belum ada kabar.
static volatile uint8_t alasanWiFi = 0;

static const char* teksAlasanWiFi(uint8_t kode) {
  switch (kode) {
    case 0:
      return "masih mencoba menyambung";
    case WIFI_REASON_NO_AP_FOUND:
      return "jaringan tidak ditemukan (WiFi/hotspot mati, terlalu jauh, nama beda, atau hanya 5 GHz)";
    case WIFI_REASON_AUTH_EXPIRE:
    case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
    case WIFI_REASON_AUTH_FAIL:
    case WIFI_REASON_HANDSHAKE_TIMEOUT:
      return "ditolak, kemungkinan password WiFi salah";
    case WIFI_REASON_ASSOC_FAIL:
      return "ditolak router (jaringan penuh, atau keamanannya tidak didukung)";
    default:
      return nullptr;
  }
}

static void jagaWiFi() {
  static uint32_t terakhirCoba = 0;
  static bool tadiTerhubung = false;
  bool terhubung = WiFi.status() == WL_CONNECTED;
  if (terhubung != tadiTerhubung) {
    tadiTerhubung = terhubung;
    terakhirCoba = millis();
    if (terhubung) {
      alasanWiFi = 0;
      Serial.printf("[SmartBin] WiFi terhubung, IP %s, sinyal %d dBm\n", WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
    } else {
      Serial.println("[SmartBin] WiFi terputus, mencoba menyambung ulang...");
    }
  }
  if (!terhubung && sejak(terakhirCoba) > 20000UL) {
    const char* alasan = teksAlasanWiFi(alasanWiFi);
    if (alasan) {
      Serial.printf("[SmartBin] WiFi \"%s\" belum tersambung: %s. Mencoba lagi...\n", wifiSsid.c_str(), alasan);
    } else {
      Serial.printf("[SmartBin] WiFi \"%s\" belum tersambung (kode %u). Mencoba lagi...\n", wifiSsid.c_str(), (unsigned)alasanWiFi);
    }
    terakhirCoba = millis();
    WiFi.disconnect();
    WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  }
}

// ============================================================ pengaturan per unit (v1.5)
// Produksi massal: semua unit di-upload firmware yang sama. ID, nama, lokasi, dan WiFi tiap unit disimpan
// di flash (NVS) lewat mode setup di HP, jadi tidak perlu compile / upload ulang per unit.
// Urutan prioritas: pengaturan HP, kecuali config.h diubah SETELAH itu (mis. upload-esp32.bat --wifi):
// yang paling akhir diubah yang dipakai. Untuk itu, saat menyimpan dari HP dicatat sidik jari config.h.
static uint32_t sidikJari(const char* a, const char* b, const char* c = "") {
  uint32_t h = 2166136261UL;  // FNV-1a
  const char* teks[3] = {a, b, c};
  for (int k = 0; k < 3; k++) {
    for (const char* p = teks[k]; *p; p++) {
      h ^= (uint8_t)*p;
      h *= 16777619UL;
    }
    h ^= 0xFF;  // pemisah antar-teks
    h *= 16777619UL;
  }
  return h;
}
static uint32_t sidikIdentitasConfig() { return sidikJari(ID_ALAT, NAMA_ALAT, LOKASI_ALAT); }
static uint32_t sidikWifiConfig() { return sidikJari(WIFI_SSID, WIFI_PASSWORD); }

// ID "auto" = "tong-" + 6 digit terakhir nomor seri chip, jadi setiap unit baru langsung punya ID unik.
static String idDariTeks(String s) {
  s.trim();
  if (s.equalsIgnoreCase("auto")) {
    String m = macAlat;
    m.replace(":", "");
    m.toLowerCase();
    return String("tong-") + m.substring(6);
  }
  return bersihkanId(s.c_str());
}

// Teks bebas dari form: buang karakter kontrol & UTF-8 rusak, potong di batas huruf (bukan di tengah huruf).
static String teksBersih(const String& s, unsigned maks) {
  String o;
  size_t n = s.length();
  for (size_t k = 0; k < n;) {
    uint8_t c = (uint8_t)s[k];
    unsigned len = c < 0x80 ? 1 : (c >> 5) == 0x06 ? 2 : (c >> 4) == 0x0E ? 3 : (c >> 3) == 0x1E ? 4 : 0;
    bool sah = len > 0 && k + len <= n && !(len == 1 && (c < 0x20 || c == 0x7f));
    for (unsigned j = 1; sah && j < len; j++) sah = ((uint8_t)s[k + j] >> 6) == 0x02;
    if (!sah) {
      k++;
      continue;
    }
    if (o.length() + len > maks) break;
    for (unsigned j = 0; j < len; j++) o += s[k + j];
    k += len;
  }
  o.trim();
  return o;
}

static String htmlAman(const String& s) {
  String o;
  o.reserve(s.length() + 8);
  for (size_t k = 0; k < s.length(); k++) {
    char c = s[k];
    if (c == '&') o += "&amp;";
    else if (c == '<') o += "&lt;";
    else if (c == '>') o += "&gt;";
    else if (c == '"') o += "&quot;";
    else if (c == '\'') o += "&#39;";
    else o += c;
  }
  return o;
}

static void muatPengaturan() {
  uint64_t efuse = ESP.getEfuseMac();
  uint8_t b[6];
  for (int k = 0; k < 6; k++) b[k] = (uint8_t)(efuse >> (8 * k));
  char buf[18];
  snprintf(buf, sizeof(buf), "%02X:%02X:%02X:%02X:%02X:%02X", b[0], b[1], b[2], b[3], b[4], b[5]);
  macAlat = buf;
  seriAlat = macAlat;
  seriAlat.replace(":", "");
  seriAlat.toLowerCase();

  idAlat = idDariTeks(ID_ALAT);
  namaAlat = NAMA_ALAT;
  lokasiAlat = LOKASI_ALAT;
  wifiSsid = WIFI_SSID;
  wifiPass = WIFI_PASSWORD;

  Preferences p;
  if (!p.begin("smartbin", false)) return;
  if (p.isKey("id")) {
    if (p.getUInt("cfg_id", 0) == sidikIdentitasConfig()) {
      idAlat = idDariTeks(p.getString("id", ""));
      namaAlat = p.getString("nama", "");
      lokasiAlat = p.getString("lokasi", "");
      identitasDariHp = true;
      identitasDariWeb = p.getBool("web", false);
    } else {  // config.h diubah setelah pengaturan HP: config.h yang dipakai, pengaturan HP dibuang
      p.remove("id");
      p.remove("nama");
      p.remove("lokasi");
      p.remove("cfg_id");
      p.remove("web");
    }
  }
  tPerintahTerakhir = p.getString("web_t", "");
  if (p.isKey("ssid")) {
    if (p.getUInt("cfg_wifi", 0) == sidikWifiConfig()) {
      wifiSsid = p.getString("ssid", "");
      wifiPass = p.getString("pass", "");
      wifiDariHp = true;
    } else {
      p.remove("ssid");
      p.remove("pass");
      p.remove("cfg_wifi");
    }
  }
  p.end();
}

// ---- tombol BOOT: tahan 3 detik untuk masuk mode setup
static uint32_t tombolReg = 0, tombolMask = 0;
static volatile uint32_t tombolTurunUs = 0;  // waktu tombol mulai ditekan (mikrodetik), 0 = tidak ditekan
static volatile bool mintaSetup = false;

static void IRAM_ATTR isrTombol() {
  uint32_t t = (uint32_t)esp_timer_get_time();
  if (t == 0) t = 1;
  if ((*(volatile uint32_t*)tombolReg & tombolMask) == 0) {  // LOW = ditekan
    if (tombolTurunUs == 0) tombolTurunUs = t;
  } else {
    if (tombolTurunUs != 0 && t - tombolTurunUs >= 3000000UL) mintaSetup = true;
    tombolTurunUs = 0;
  }
}

static bool tombolSetupDitahan() {
  if (mintaSetup) return true;
  uint32_t t0 = tombolTurunUs;
  bool masihDitekan = (*(volatile uint32_t*)tombolReg & tombolMask) == 0;
  return t0 != 0 && masihDitekan && (uint32_t)esp_timer_get_time() - t0 >= 3000000UL;
}

// ---- halaman mode setup
static const char SETUP_CSS[] PROGMEM = R"CSS(
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html{background:#f3f6f2;color:#14201a;font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overscroll-behavior:none}
body{margin:0;padding:20px 16px 40px}
main{max-width:460px;margin:0 auto}
h1{font-size:1.45rem;margin:0 0 4px;color:#0f766e}
h2{font-size:.8rem;letter-spacing:.06em;text-transform:uppercase;color:#5a6960;margin:24px 0 10px}
.sub{color:#5a6960;margin:0 0 14px;font-size:.92rem}
.kartu{background:#fff;border:1px solid #e1e7e0;border-radius:16px;padding:16px;box-shadow:0 1px 2px rgba(20,32,26,.05)}
label{display:block;font-weight:600;font-size:.92rem;margin:14px 0 0}
input{display:block;width:100%;margin-top:6px;padding:12px 14px;font:inherit;color:inherit;background:#fbfcfb;
 border:1px solid #cbd5cc;border-radius:12px;outline:none;-webkit-appearance:none;appearance:none}
input:focus{border-color:#0f766e;box-shadow:0 0 0 3px #dcf2ee;background:#fff}
small{display:block;color:#8b988f;margin-top:6px;font-size:.8rem}
code{background:#dcf2ee;color:#0f766e;border-radius:6px;padding:1px 6px}
button{font:inherit;cursor:pointer;border:0;-webkit-appearance:none;appearance:none}
.pilih{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.pilih button,.chip{background:#fff;border:1px solid #cbd5cc;border-radius:12px;padding:10px 6px;color:#14201a;font-weight:600}
.pilih button.aktif,.chip.aktif{background:#0f766e;border-color:#0f766e;color:#fff}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{padding:8px 12px;font-weight:500}
.chip i{font-style:normal;opacity:.6;font-size:.8rem}
.utama{display:block;width:100%;margin-top:22px;padding:14px;border-radius:14px;background:#0f766e;color:#fff;font-weight:700}
.kedua{display:block;width:100%;margin-top:10px;padding:12px;border-radius:14px;background:transparent;color:#5a6960;border:1px solid #cbd5cc}
.pesan{border-radius:12px;padding:12px 14px;margin:0 0 14px;background:#dcf2ee;color:#0f766e}
.pesan.galat{background:#fdecec;color:#b42318}
.kecil{color:#8b988f;font-size:.8rem;text-align:center;margin-top:18px}
)CSS";

static const char SETUP_JS[] PROGMEM = R"JS(
document.querySelectorAll('.pilih button').forEach(function(b){b.onclick=function(){
 var n=b.dataset.n;document.getElementById('id').value='tong-'+(n<10?'0':'')+n;
 document.getElementById('nama').value='SmartBin '+n;
 document.querySelectorAll('.pilih button').forEach(function(x){x.classList.toggle('aktif',x===b)});}});
document.querySelectorAll('.chip').forEach(function(c){c.onclick=function(){
 document.getElementById('ssid').value=c.dataset.ssid;
 document.querySelectorAll('.chip').forEach(function(x){x.classList.toggle('aktif',x===c)});
 document.getElementById('pass').focus();}});
)JS";

static String halamanAwal(const char* judul) {
  String h;
  h.reserve(7000);
  h = F("<!doctype html><html lang=\"id\"><head><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>");
  h += judul;
  h += F("</title><style>");
  h += FPSTR(SETUP_CSS);
  h += F("</style></head><body><main>");
  return h;
}

static String halamanSetup(const String& id, const String& nama, const String& lokasi, const String& ssid,
                           const String& chipsWifi, const String& pesan, bool galat) {
  String h = halamanAwal("Atur SmartBin");
  h += F("<h1>Atur SmartBin</h1><p class=\"sub\">Unit ini sekarang <b>");
  h += htmlAman(idAlat);
  h += "</b>";
  if (namaAlat.length()) h += " &middot; " + htmlAman(namaAlat);
  h += F("<br>Nomor seri (MAC) ");
  h += macAlat;
  h += F(" &middot; firmware v" SMARTBIN_VERSI "</p>");
  if (pesan.length()) {
    h += galat ? F("<p class=\"pesan galat\">") : F("<p class=\"pesan\">");
    h += pesan;
    h += F("</p>");
  }
  h += F("<form method=\"post\" action=\"/simpan\" accept-charset=\"utf-8\" class=\"kartu\">"
         "<h2 style=\"margin-top:0\">Pilih unit</h2><div class=\"pilih\">");
  for (int n = 1; n <= JUMLAH_UNIT_CEPAT; n++) {
    char idN[12];
    snprintf(idN, sizeof(idN), "tong-%02d", n);
    h += "<button type=\"button\" data-n=\"" + String(n) + "\"" + (id == idN ? " class=\"aktif\"" : "") + ">Unit " +
         String(n) + "</button>";
  }
  h += F("</div><label>ID alat<input name=\"id\" id=\"id\" maxlength=\"32\" autocapitalize=\"none\" autocomplete=\"off\" "
         "spellcheck=\"false\" value=\"");
  h += htmlAman(id);
  h += F("\"></label><small>Huruf kecil, angka, dan tanda minus. Isi <code>auto</code> untuk ID dari nomor seri chip.</small>"
         "<label>Nama<input name=\"nama\" id=\"nama\" maxlength=\"40\" value=\"");
  h += htmlAman(nama);
  h += F("\"></label><label>Lokasi<input name=\"lokasi\" maxlength=\"60\" placeholder=\"mis. Lobi Gedung A\" value=\"");
  h += htmlAman(lokasi);
  h += F("\"></label><h2>WiFi (2,4 GHz)</h2>");
  if (chipsWifi.length()) {
    h += F("<div class=\"chips\">");
    h += chipsWifi;
    h += F("</div>");
  }
  h += F("<label>Nama WiFi<input name=\"ssid\" id=\"ssid\" maxlength=\"32\" autocapitalize=\"none\" autocomplete=\"off\" "
         "spellcheck=\"false\" value=\"");
  h += htmlAman(ssid);
  h += F("\"></label><label>Password WiFi<input name=\"pass\" id=\"pass\" type=\"password\" maxlength=\"63\" "
         "autocomplete=\"new-password\" placeholder=\"kosongkan kalau WiFi tidak diganti\"></label>"
         "<button class=\"utama\">Simpan &amp; mulai ulang</button></form>"
         "<form method=\"post\" action=\"/bawaan\"><button class=\"kedua\">Kembalikan ke pengaturan config.h</button></form>"
         "<p class=\"kecil\">Mode setup berhenti sendiri setelah ");
  h += String((int)SETUP_LAMA_MENIT);
  h += F(" menit. Selama mode setup, data tidak dikirim ke website.</p></main><script>");
  h += FPSTR(SETUP_JS);
  h += F("</script></body></html>");
  return h;
}

static String halamanSelesai(const String& isi) {
  String h = halamanAwal("SmartBin tersimpan");
  h += F("<h1>Tersimpan</h1><div class=\"kartu\">");
  h += isi;
  h += F("</div><p class=\"kecil\">Hotspot setup akan hilang. Sambungkan HP ke internet lagi, lalu buka website "
         "SmartBin: unit ini muncul di Daftar alat dalam &plusmn;30 detik.</p></main></body></html>");
  return h;
}

// Berjalan di task cloud (core 0) dan tidak kembali: selesai -> ESP32 mulai ulang.
// Pemilah di loop() (core 1) tetap bekerja selama mode setup.
static void modeSetup() {
  mintaSetup = false;
  Serial.println("[SmartBin] Mode setup: mencari WiFi di sekitar...");
  WiFi.setAutoReconnect(false);
  WiFi.disconnect();
  WiFi.mode(WIFI_AP_STA);
  String chips;
  int n = WiFi.scanNetworks();
  int tampil = 0;
  for (int k = 0; k < n && tampil < 12; k++) {
    String s = WiFi.SSID(k);
    if (s.length() == 0 || s.length() > 32 || s.startsWith("SmartBin-Setup")) continue;
    bool dobel = false;
    for (int j = 0; j < k && !dobel; j++) dobel = (WiFi.SSID(j) == s);
    if (dobel) continue;
    String aman = htmlAman(s);
    chips += "<button type=\"button\" class=\"chip" + String(s == wifiSsid ? " aktif" : "") + "\" data-ssid=\"" + aman +
             "\">" + aman + " <i>" + String((int)WiFi.RSSI(k)) + " dBm</i></button>";
    tampil++;
  }
  WiFi.scanDelete();

  String namaAp = "SmartBin-Setup-" + macAlat.substring(12, 14) + macAlat.substring(15, 17);
  WiFi.softAP(namaAp.c_str(), SETUP_AP_PASSWORD);
  vTaskDelay(pdMS_TO_TICKS(300));
  IPAddress ip = WiFi.softAPIP();
  DNSServer dns;
  dns.setErrorReplyCode(DNSReplyCode::NoError);
  dns.start(53, "*", ip);  // semua alamat diarahkan ke ESP32, supaya HP langsung membuka halaman setup
  WebServer server(80);
  bool selesai = false;
  const char* HTML = "text/html; charset=utf-8";

  server.on("/", HTTP_GET, [&]() { server.send(200, HTML, halamanSetup(idAlat, namaAlat, lokasiAlat, wifiSsid, chips, "", false)); });
  server.on("/simpan", HTTP_POST, [&]() {
    String idMentah = server.arg("id");
    idMentah.trim();
    String id = idDariTeks(idMentah);
    String nama = teksBersih(server.arg("nama"), 40);
    String lokasi = teksBersih(server.arg("lokasi"), 60);
    String ssid = teksBersih(server.arg("ssid"), 32);
    String pass = server.arg("pass");
    bool passAscii = true;
    for (size_t k = 0; k < pass.length(); k++) passAscii = passAscii && pass[k] >= 0x20 && pass[k] < 0x7f;
    const char* salah = nullptr;
    if (idMentah.length() == 0) salah = "ID alat belum diisi.";
    else if (ssid.length() == 0) salah = "Nama WiFi belum diisi.";
    else if (pass.length() > 0 && (pass.length() < 8 || pass.length() > 63 || !passAscii))
      salah = "Password WiFi harus 8 sampai 63 huruf/angka/simbol biasa.";
    if (salah) {
      server.send(200, HTML, halamanSetup(idMentah, nama, lokasi, ssid, chips, salah, true));
      return;
    }
    if (pass.length() == 0 && ssid == wifiSsid) pass = wifiPass;  // WiFi tidak diganti
    Preferences p;
    if (!p.begin("smartbin", false)) {
      server.send(500, HTML, halamanSetup(idMentah, nama, lokasi, ssid, chips, "Gagal menyimpan ke flash. Coba lagi.", true));
      return;
    }
    p.putString("id", id);
    p.putString("nama", nama);
    p.putString("lokasi", lokasi);
    p.putUInt("cfg_id", sidikIdentitasConfig());
    p.remove("web");  // identitas sekarang dari HP, bukan dari website
    p.putString("ssid", ssid);
    p.putString("pass", pass);
    p.putUInt("cfg_wifi", sidikWifiConfig());
    p.end();
    Serial.printf("[SmartBin] Pengaturan baru disimpan: ID \"%s\", WiFi \"%s\"\n", id.c_str(), ssid.c_str());
    String isi = "Unit ini mulai ulang sebagai <b>" + htmlAman(id) + "</b>";
    if (nama.length()) isi += " (" + htmlAman(nama) + ")";
    isi += " dan menyambung ke WiFi <b>" + htmlAman(ssid) + "</b>.";
    server.send(200, HTML, halamanSelesai(isi));
    selesai = true;
  });
  server.on("/bawaan", HTTP_POST, [&]() {
    Preferences p;
    if (p.begin("smartbin", false)) {
      p.clear();
      p.end();
    }
    Serial.println("[SmartBin] Pengaturan HP dihapus, kembali ke config.h");
    server.send(200, HTML, halamanSelesai(String("Pengaturan dari HP dihapus. Unit ini mulai ulang memakai ID <b>") +
                                          htmlAman(idDariTeks(ID_ALAT)) + "</b> dan WiFi dari config.h."));
    selesai = true;
  });
  server.onNotFound([&]() {
    server.sendHeader("Location", String("http://") + ip.toString() + "/", true);
    server.send(302, "text/plain", "");
  });
  server.begin();
  Serial.printf("[SmartBin] Mode setup aktif: sambungkan HP ke WiFi \"%s\" lalu buka http://%s\n", namaAp.c_str(),
                ip.toString().c_str());

  uint32_t mulai = millis(), kedip = 0;
  bool nyala = false;
  while (!selesai && sejak(mulai) < SETUP_LAMA_MENIT * 60000UL) {
    dns.processNextRequest();
    server.handleClient();
#if PIN_LED_SETUP >= 0
    if (sejak(kedip) >= 250) {
      kedip = millis();
      nyala = !nyala;
      digitalWrite(PIN_LED_SETUP, nyala ? HIGH : LOW);
    }
#endif
    vTaskDelay(pdMS_TO_TICKS(5));
  }
  (void)nyala;
  (void)kedip;
  uint32_t t = millis();
  while (sejak(t) < 1500) {  // beri waktu halaman "Tersimpan" terkirim ke HP
    server.handleClient();
    vTaskDelay(pdMS_TO_TICKS(10));
  }
  Serial.println("[SmartBin] Mode setup selesai, mulai ulang...");
  Serial.flush();
  ESP.restart();
}

// ============================================================ ganti ID dari website (v1.6)
// Akun admin menulis /<PATH_DATA>/perintah/<seri> = {"id","nama","lokasi","t"} lewat website (aturan database
// menolak tulisan dari akun lain). Alat mengambilnya, menyimpan identitas baru di flash (sama seperti mode setup
// HP, WiFi tidak diubah), menghapus perintahnya sebagai tanda diterima, lalu mulai ulang memakai ID baru.
#if INTERVAL_PERINTAH_MS > 0
static bool mulaiUlangTertunda = false;

// Mulai ulang hanya saat aman: nampan diam dan semua sampah serta hitungan sudah terkirim.
static bool amanMulaiUlang() {
  return uxQueueMessagesWaiting(antrian) == 0 && !hitungPerluDikirim && !sedangMemilah();
}

// false kalau Firebase gagal dihubungi (dicoba lagi nanti).
static bool cekPerintah() {
  if (seriAlat.length() != 12) return true;
  String jalur = String("perintah/") + seriAlat;
  String r;
  if (!ok(db("GET", jalur, "", &r))) return false;
  r.trim();
  if (r.length() == 0 || r == "null") return true;  // tidak ada perintah

  String mentah, nama, lokasi;
  bool adaId = ambilTeksJson(r, "id", mentah);
  ambilTeksJson(r, "nama", nama);  // tidak ada = dikosongkan
  ambilTeksJson(r, "lokasi", lokasi);
  String t = ambilAngkaJson(r, "t");
  mentah.trim();
  String id = adaId && mentah.length() > 0 ? idDariTeks(mentah) : String();
  if (id != mentah && !mentah.equalsIgnoreCase("auto")) id = "";  // hanya ID baku (website juga mengeceknya)
  nama = teksBersih(nama, 40);
  lokasi = teksBersih(lokasi, 60);

  // Tidak sah, atau sudah dijalankan (alat sudah memakai identitas ini): cukup dihapus.
  bool sudah = (id == idAlat && nama == namaAlat && lokasi == lokasiAlat) || (t.length() > 0 && t == tPerintahTerakhir);
  if (id.length() == 0 || sudah) {
    if (id.length() == 0) Serial.println("[SmartBin] Perintah dari website tidak sah, dihapus");
    db("DELETE", jalur, "");
    return true;
  }
  if (!amanMulaiUlang()) return true;  // nampan sedang memilah / data belum terkirim: dicek lagi nanti

  Preferences p;
  if (!p.begin("smartbin", false)) return true;
  p.putString("id", id);
  p.putString("nama", nama);
  p.putString("lokasi", lokasi);
  p.putUInt("cfg_id", sidikIdentitasConfig());
  p.putBool("web", true);
  p.putString("web_t", t);
  bool tersimpan = p.getString("id", "") == id && p.getString("web_t", "") == t;
  p.end();
  if (!tersimpan) {
    Serial.println("[SmartBin] Gagal menyimpan ID baru ke flash, perintah dicoba lagi nanti");
    return true;
  }
  if (id == idAlat) Serial.printf("[SmartBin] Perintah dari website: nama/lokasi \"%s\" diubah\n", id.c_str());
  else Serial.printf("[SmartBin] Perintah dari website: ganti ID \"%s\" menjadi \"%s\"\n", idAlat.c_str(), id.c_str());
  db("DELETE", jalur, "");  // tanda perintah diterima; kalau gagal, dihapus setelah mulai ulang (lihat "sudah")
  mulaiUlangTertunda = true;
  return true;
}

static void mulaiUlangIdBaru() {
  Serial.println("[SmartBin] Mulai ulang memakai ID baru...");
  Serial.flush();
  vTaskDelay(pdMS_TO_TICKS(200));
  ESP.restart();
}
#endif  // INTERVAL_PERINTAH_MS > 0

static void tugas(void*) {
  uint32_t tUkur = 0, tStatus = 0, tRiwayat = 0;
  // Penundaan disimpan sebagai mulai + lama (dicek dengan sejak), bukan tenggat millis() + x,
  // supaya tidak macet saat millis() berputar. Lama = 0 berarti tidak sedang menunda.
  uint32_t tundaUkurMulai = 0, tundaUkurLama = 0;  // tunda ukur setelah sampah masuk
  uint32_t jedaMulai = 0, jedaLama = 0;            // jeda kirim setelah ada yang gagal
  bool perluUkur = true, statusPernah = false, riwayatPernah = false;
#if INTERVAL_PERINTAH_MS > 0
  uint32_t tPerintah = 0;                          // pengecekan perintah ganti ID dari website
  bool perintahPernah = false;
#endif
  int statusTerkirim[3] = {-100, -100, -100};  // basah, kering, baterai saat status terakhir dikirim
  int riwayatTerkirim[2] = {-100, -100};

  for (;;) {
    if (tombolSetupDitahan()) modeSetup();  // tidak kembali: selesai -> mulai ulang
    jagaWiFi();

    // 1) baca sensor (tidak selama nampan memilah; siklus yang terpotong diulang setelah nampan diam)
    if ((perluUkur || sejak(tUkur) >= INTERVAL_UKUR_MS) && sejak(tundaUkurMulai) >= tundaUkurLama &&
        !sedangMemilah()) {
      if (ukurSemua()) {
        tUkur = millis();
        tundaUkurLama = 0;  // tunda sudah lewat
        perluUkur = false;
        cekNotifikasi();
      } else {
        perluUkur = true;
      }
    }

    if (WiFi.status() != WL_CONNECTED || sejak(jedaMulai) < jedaLama) {
      vTaskDelay(pdMS_TO_TICKS(250));
      continue;
    }

    bool gagal = false;

    // 2) ambil total hitungan dari Firebase sekali saat menyala
    if (!hitungSiap && !muatHitung()) gagal = true;

    // 3) kirim sampah yang baru dipilah (antrian tetap aman walau WiFi sempat putus)
    Kejadian e;
    if (!gagal && xQueuePeek(antrian, &e, 0) == pdTRUE) {
      if (kirimSampah(e)) {
        xQueueReceive(antrian, &e, 0);
        tundaUkurMulai = millis();  // ukur ulang setelah sampah jatuh dan diam (2,5 detik)
        tundaUkurLama = 2500;
        perluUkur = true;
      } else {
        gagal = true;
      }
    }
    if (!gagal && hitungPerluDikirim && !kirimHitung()) gagal = true;

    // 4) status (kalau berubah, atau tiap INTERVAL_HEARTBEAT_MS sebagai tanda masih online)
    int p0 = persen[0], p1 = persen[1], pb = persenBaterai;
    bool berubah = abs(p0 - statusTerkirim[0]) >= 2 || abs(p1 - statusTerkirim[1]) >= 2 || abs(pb - statusTerkirim[2]) >= 2;
    if (!gagal && tUkur != 0 && (!statusPernah || berubah || sejak(tStatus) >= INTERVAL_HEARTBEAT_MS)) {
      if (kirimStatus()) {
        tStatus = millis();
        statusPernah = true;
        statusTerkirim[0] = p0;
        statusTerkirim[1] = p1;
        statusTerkirim[2] = pb;
      } else {
        gagal = true;
      }
    }

    // 5) titik grafik riwayat
    bool berubahBesar = abs(p0 - riwayatTerkirim[0]) >= 5 || abs(p1 - riwayatTerkirim[1]) >= 5;
    if (!gagal && tUkur != 0 &&
        (!riwayatPernah || sejak(tRiwayat) >= INTERVAL_RIWAYAT_MS || (berubahBesar && sejak(tRiwayat) >= 60000UL))) {
      if (kirimRiwayat()) {
        tRiwayat = millis();
        riwayatPernah = true;
        riwayatTerkirim[0] = p0;
        riwayatTerkirim[1] = p1;
      } else {
        gagal = true;
      }
    }

#if INTERVAL_PERINTAH_MS > 0
    // 6) perintah ganti ID dari website; mulai ulang setelah sampah & hitungan terkirim dan nampan diam
    if (!gagal && !mulaiUlangTertunda && (!perintahPernah || sejak(tPerintah) >= (uint32_t)INTERVAL_PERINTAH_MS)) {
      if (cekPerintah()) {
        tPerintah = millis();
        perintahPernah = true;
      } else {
        gagal = true;
      }
    }
    if (mulaiUlangTertunda && amanMulaiUlang()) mulaiUlangIdBaru();
#endif

    if (gagal) {
      jedaMulai = millis();
      jedaLama = loginGagal ? 30000UL : 5000UL;
    } else {
      jedaLama = 0;  // jeda sudah lewat
    }
    vTaskDelay(pdMS_TO_TICKS(200));
  }
}

}  // namespace smartbin

// ============================================================ fungsi untuk sketch kalian

// Panggil sekali di setup(). Menyambung WiFi dan menjalankan task pengirim data.
inline void smartbinMulai() {
  using namespace smartbin;
  for (int i = 0; i < 2; i++) {
    pinMode(PIN_TRIG[i], OUTPUT);
    digitalWrite(PIN_TRIG[i], LOW);
    pinMode(PIN_ECHO[i], INPUT);
    gema[i].reg = (PIN_ECHO[i] < 32) ? GPIO_IN_REG : GPIO_IN1_REG;
    gema[i].mask = 1UL << (PIN_ECHO[i] & 31);
    gema[i].aktif = false;
    // Dipasang di sini (core 1, tempat setup() berjalan), jadi interrupt ECHO dilayani core 1
    // dan tidak antre di belakang interrupt WiFi di core 0.
    attachInterruptArg(PIN_ECHO[i], isrGema, &gema[i], CHANGE);
  }
  // tombol mode setup (BOOT) + LED penanda
  pinMode(PIN_TOMBOL_SETUP, INPUT_PULLUP);
  tombolReg = (PIN_TOMBOL_SETUP < 32) ? GPIO_IN_REG : GPIO_IN1_REG;
  tombolMask = 1UL << (PIN_TOMBOL_SETUP & 31);
  attachInterrupt(PIN_TOMBOL_SETUP, isrTombol, CHANGE);
#if PIN_LED_SETUP >= 0
  pinMode(PIN_LED_SETUP, OUTPUT);
  digitalWrite(PIN_LED_SETUP, LOW);
#endif
  urlDb = FIREBASE_DB_URL;
  while (urlDb.endsWith("/")) urlDb.remove(urlDb.length() - 1);
  muatPengaturan();  // ID, nama, lokasi, WiFi: dari pengaturan HP kalau ada, kalau tidak dari config.h
  if (!identitasDariHp && !String(ID_ALAT).equalsIgnoreCase("auto") && idAlat != ID_ALAT) {
    Serial.printf("[SmartBin] ID_ALAT \"%s\" diubah menjadi \"%s\" (hanya huruf kecil, angka, dan '-', maks. 32)\n",
                  ID_ALAT, idAlat.c_str());
  }
  antrian = xQueueCreate(20, sizeof(Kejadian));
  // Catat alasan setiap kali WiFi gagal / terputus, supaya Serial Monitor bisa menjelaskan penyebabnya.
  // ASSOC_LEAVE diabaikan: itu pemutusan oleh modul ini sendiri sebelum mencoba ulang.
  WiFi.onEvent(
      [](WiFiEvent_t, WiFiEventInfo_t info) {
        uint8_t kode = info.wifi_sta_disconnected.reason;
        if (kode != WIFI_REASON_ASSOC_LEAVE) smartbin::alasanWiFi = kode;
      },
      ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(wifiSsid.c_str(), wifiPass.c_str());
  tagBoot = esp_random();  // sekali per menyala; diambil setelah WiFi aktif supaya benar-benar acak
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  Serial.printf("[SmartBin] v%s mulai sebagai alat \"%s\"%s%s (nomor seri %s), menyambung ke WiFi \"%s\"...\n",
                SMARTBIN_VERSI, idAlat.c_str(), namaAlat.length() > 0 ? " - " : "", namaAlat.c_str(), macAlat.c_str(),
                wifiSsid.c_str());
  if (identitasDariWeb) Serial.println("[SmartBin] ID/nama/lokasi diatur dari website (akun admin)");
  if ((identitasDariHp && !identitasDariWeb) || wifiDariHp) {
    Serial.printf("[SmartBin] Memakai pengaturan dari HP (mode setup) untuk:%s%s\n",
                  identitasDariHp && !identitasDariWeb ? " ID/nama/lokasi" : "", wifiDariHp ? " WiFi" : "");
  }
  Serial.println("[SmartBin] Tahan tombol BOOT 3 detik untuk mode setup (ganti unit / WiFi lewat HP).");
  if (wifiSsid.length() == 0 || wifiSsid == "NAMA_WIFI") {
    Serial.println("[SmartBin] WiFi belum diisi (WIFI_SSID masih contoh). Pemilah tetap jalan tanpa internet.");
  }
  if (akunBelumDiisi()) {
    Serial.println("[SmartBin] Akun ESP32 belum dibuat (PERANGKAT_PASSWORD masih contoh): data belum bisa masuk website.");
  }
  xTaskCreatePinnedToCore(tugas, "smartbin", 16384, nullptr, 1, nullptr, 0);
}

// Panggil setiap kali satu sampah selesai dipilah. Tidak menunggu internet (langsung kembali).
// kelembapanPersen (opsional, 0-100) ikut disimpan di log sampah sebagai "lembap".
inline void smartbinLaporSampah(JenisSampah jenis, int kelembapanPersen = -1) {
  if (!smartbin::antrian) return;
  smartbin::Kejadian e;
  e.jenis = (jenis == SAMPAH_KERING) ? 1 : 0;
  e.lembap = (kelembapanPersen >= 0 && kelembapanPersen <= 100) ? (int8_t)kelembapanPersen : (int8_t)-1;
  e.ms = millis();
  e.nomor = ++smartbin::nomorSampah;  // nomor tetap ikut event ini, juga saat pengiriman diulang
  if (xQueueSend(smartbin::antrian, &e, 0) != pdTRUE) {
    Serial.println("[SmartBin] Antrian penuh (internet lama putus), data sampah ini tidak terkirim");
  }
}

// Panggil di awal memilah dan setelah servo kembali ke tengah. Selama itu (dan
// SENSOR_JEDA_SETELAH_MEMILAH_MS sesudahnya) isi bak tidak diukur, karena nampan yang miring
// masuk ke depan sensor ultrasonik dan terbaca seolah bak penuh.
inline void smartbinMulaiMemilah() { smartbin::memilah = true; }
inline void smartbinSelesaiMemilah() {
  smartbin::memilahSelesaiMs = millis();
  smartbin::memilah = false;
}

// Persen isi bak terakhir (-1 kalau sensor belum/tidak terbaca). Berguna untuk LCD / LED.
inline int smartbinPersen(JenisSampah jenis) { return smartbin::persen[jenis == SAMPAH_KERING ? 1 : 0]; }

// Persen baterai terakhir (-1 kalau belum terbaca / sensor baterai tidak dipakai).
inline int smartbinBaterai() { return smartbin::persenBaterai; }
