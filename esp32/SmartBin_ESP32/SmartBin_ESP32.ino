/*
  SmartBin - Tong Sampah Pintar (sampah basah / kering) - ESP32

  Logika pemilah diambil dari kode tim (proyek Wokwi "simul_project_v8", sketch.ino).
  Bedanya dengan versi Wokwi:
    - Data dikirim ke website SmartBin (Firebase + notifikasi HP) lewat smartbin_cloud.h,
      menggantikan ThingSpeak. Pengiriman jalan sendiri di core 0, jadi pemilah tidak pernah menunggu WiFi.
    - Pengukuran isi bak (2x HC-SR04) juga dikerjakan smartbin_cloud.h. Pin dan ukuran bak diatur
      di config.h (PIN_TRIG_BASAH, BASAH_JARAK_KOSONG_CM, dst.).
    - Sampah yang masuk saat masih jeda antar-sortir tidak lagi terlewat: dipilah begitu jeda selesai.
    - v1.4: isi bak tidak diukur selama nampan memilah (smartbinMulaiMemilah / smartbinSelesaiMemilah),
      dan sensor IR harus kosong minimal IR_KOSONG_MIN_MS sebelum sampah baru dihitung, supaya kedipan
      saat nampan bergerak (atau sampah yang tersangkut di nampan) tidak memicu pemilahan berulang.
    - v1.5: satu firmware untuk semua unit; ID/nama/lokasi/WiFi diatur lewat HP (tahan BOOT 3 detik).
    - v1.6: ID/nama/lokasi juga bisa diganti dari website oleh akun admin (alat mengecek tiap 20 detik,
      lalu mulai ulang sendiri setelah nampan diam dan semua data terkirim).

  Pembagian tugas:
    - loop() (core 1)          : sensor IR -> ukur kelembapan -> putuskan basah/kering -> gerakkan servo.
                                 Ini TIDAK bergantung pada WiFi/cloud.
    - smartbin_cloud.h (core 0): ukur isi bak, kirim status/log/grafik ke Firebase, notifikasi HP (ntfy).
    - Website SmartBin         : tampilkan isi bak, tong penuh, grafik, hitungan sampah, notifikasi.

  Pin (ESP32 DevKit-C), sama dengan diagram Wokwi tim:
    HC-SR04 tong basah : TRIG=14  ECHO=35   (diatur di config.h)
    HC-SR04 tong kering: TRIG=4   ECHO=32   (diatur di config.h)
    Servo (pemilah)    : PWM=26
    Sensor kelembapan  : AO=34 (ADC1), VCC=22 (dinyalakan hanya saat mengukur)
    Sensor IR (deteksi sampah masuk): OUT=23, VCC=3V3, GND=GND
      Modul IR umum (tipe FC-51): OUT = HIGH saat kosong, LOW saat ada benda -> cocok dengan kode ini.

  CATATAN PERANGKAT NYATA:
    - ECHO HC-SR04 keluar 5 V, GPIO ESP32 hanya toleran 3,3 V.
      Pasang pembagi tegangan: ECHO -> 1 kOhm -> GPIO -> 2 kOhm -> GND.
      (2 kOhm = dua resistor 1 kOhm disambung seri; di diagram: r1-r3 tong basah, r4-r6 tong kering)
    - Servo sebaiknya diberi catu 5 V sendiri (GND disatukan dengan ESP32), plus kapasitor
      470-1000 uF (min. 10 V) di rel 5 V dekat servo. Kalau ESP32 restart setiap servo bergerak
      ("Brownout detector was triggered" di Serial Monitor), dayanya kurang.
    - Arus modul kelembapan (~15-20 mA) sudah di batas GPIO; kalau ragu, pakai transistor.

  Upload dari laptop ini: klik dua kali upload-esp32.bat di folder proyek.
  Dengan Arduino IDE: board "ESP32 Dev Module" (paket esp32 by Espressif), library ESP32Servo.
*/

#include <ESP32Servo.h>
#include "config.h"           // WiFi, akun Firebase, ID alat, pin HC-SR04, ukuran bak
#include "smartbin_cloud.h"   // penghubung ke website SmartBin

// ================= Pin pemilah =================
const int PIN_SERVO    = 26;
const int PIN_SOIL_AO  = 34;   // harus ADC1 (GPIO32-39); ADC2 tidak bisa dipakai saat WiFi aktif
const int PIN_SOIL_PWR = 22;
const int PIN_ITEM     = 23;   // sensor IR: LOW = ada sampah masuk (daya dari 3V3, bukan 5V)

// ================= Kalibrasi pemilah (WAJIB diukur ulang di sensor asli) =================
const int SOIL_DRY_RAW = 3900;     // pembacaan ADC saat sensor kering (di udara)
const int SOIL_WET_RAW = 900;      // pembacaan ADC saat sensor basah (di air)
const int WET_THRESHOLD_PCT = 40;  // >= ini dianggap sampah basah

const int SERVO_CENTER = 120;      // posisi tertutup
const int SERVO_WET    = 20;       // arahkan ke tong basah
const int SERVO_DRY    = 360;      // arahkan ke tong kering (ESP32Servo membatasi sudut 0-180, jadi sama dengan 180)
const unsigned long SORT_COOLDOWN_MS = 3000UL;
const unsigned long ITEM_SETTLE_MS   = 800UL;    // jeda setelah terdeteksi: tunggu sampah diam & menempel di probe
const unsigned long IR_KOSONG_MIN_MS = 300UL;    // IR harus kosong selama ini dulu sebelum sampah baru dihitung
const unsigned long INFO_PERIOD_MS   = 10000UL;  // ringkasan di Serial Monitor

// ================= State =================
Servo sorter;
unsigned long countWet = 0;        // jumlah sampah sejak menyala (total keseluruhan ada di website)
unsigned long countDry = 0;
unsigned long lastSortMs = 0;
unsigned long lastInfoMs = 0;
bool lastItemPressed = false;
unsigned long irBerubahMs = 0;     // millis() saat keadaan IR (kosong / ada benda) terakhir berubah
bool itemWaiting = false;          // sampah terdeteksi saat masih jeda antar-sortir

// ================= Sensor kelembapan (resistif, AO makin RENDAH saat makin basah) =================
int readSoilRaw() {
  digitalWrite(PIN_SOIL_PWR, HIGH);  // nyalakan hanya saat mengukur -> probe tidak cepat berkarat
  delay(150);                        // beri waktu sensor stabil
  long sum = 0;
  for (int i = 0; i < 8; i++) {
    sum += analogRead(PIN_SOIL_AO);
    delay(5);
  }
  digitalWrite(PIN_SOIL_PWR, LOW);
  return (int)(sum / 8);
}

int soilWetPercent(int raw) {
  float pct = (float)(SOIL_DRY_RAW - raw) * 100.0f / (float)(SOIL_DRY_RAW - SOIL_WET_RAW);
  if (pct < 0) pct = 0;
  if (pct > 100) pct = 100;
  return (int)(pct + 0.5f);
}

// ================= Pemilah =================
void sortItem() {
  smartbinMulaiMemilah();            // jangan ukur isi bak: nampan akan masuk ke depan sensor ultrasonik
  delay(ITEM_SETTLE_MS);             // sampah yang baru jatuh perlu waktu untuk diam di atas probe
  int raw = readSoilRaw();
  int pct = soilWetPercent(raw);
  bool wet = pct >= WET_THRESHOLD_PCT;

  if (wet) countWet++; else countDry++;

  Serial.printf("[Sortir] raw=%d kelembapan=%d%% -> %s\n", raw, pct, wet ? "BASAH" : "KERING");

  sorter.write(wet ? SERVO_WET : SERVO_DRY);
  delay(1500);                       // beri waktu sampah meluncur
  sorter.write(SERVO_CENTER);

  // Lapor ke website. Langsung kembali: pengiriman dikerjakan smartbin_cloud.h di core 0,
  // dan kalau WiFi putus, datanya disimpan di antrian lalu dikirim saat tersambung lagi.
  smartbinLaporSampah(wet ? SAMPAH_BASAH : SAMPAH_KERING, pct);

  delay(500);
  smartbinSelesaiMemilah();          // nampan sudah di tengah, isi bak boleh diukur lagi (setelah jeda singkat)
  lastSortMs = millis();
  // Mulai lagi dari keadaan IR sekarang. Kalau sampah tersangkut di nampan, IR tetap "ada benda"
  // dan tidak dihitung sebagai sampah baru (dulu bisa memilah terus tiap ~6 detik).
  lastItemPressed = (digitalRead(PIN_ITEM) == LOW);
  irBerubahMs = millis();
}

// Sensor IR: true hanya saat sampah BARU terdeteksi (kosong -> ada benda), bukan selama terus terdeteksi.
// Sampah baru hanya dihitung kalau IR sebelumnya kosong minimal IR_KOSONG_MIN_MS, jadi kedipan sesaat
// (nampan bergetar, sampah bergeser) tidak dianggap sampah baru.
bool itemJustDetected() {
  bool detected = (digitalRead(PIN_ITEM) == LOW);
  if (detected == lastItemPressed) return false;
  unsigned long lamaSebelumnya = millis() - irBerubahMs;  // berapa lama keadaan sebelumnya bertahan
  lastItemPressed = detected;
  irBerubahMs = millis();
  if (!detected) return false;                       // ada benda -> kosong: bukan sampah baru
  if (lamaSebelumnya < IR_KOSONG_MIN_MS) return false;  // kosongnya terlalu singkat: kedipan
  delay(50);                                         // konfirmasi: abaikan kedipan sesaat dari sensor
  return digitalRead(PIN_ITEM) == LOW;               // kalau sudah kosong lagi, panggilan berikut mencatatnya
}

// ================= Arduino =================
void setup() {
  Serial.begin(115200);
  pinMode(PIN_SOIL_PWR, OUTPUT);
  digitalWrite(PIN_SOIL_PWR, LOW);
  pinMode(PIN_ITEM, INPUT_PULLUP);
  analogReadResolution(12);

  sorter.setPeriodHertz(50);
  sorter.attach(PIN_SERVO, 500, 2400);
  sorter.write(SERVO_CENTER);

  Serial.println("Tong Sampah Pintar siap.");
  smartbinMulai();  // WiFi + ukur isi bak + kirim data ke website, jalan sendiri di core 0
}

void loop() {
  // 1) Sampah masuk -> sortir lokal (tidak menunggu WiFi)
  if (itemJustDetected()) itemWaiting = true;
  if (itemWaiting && (lastSortMs == 0 || millis() - lastSortMs > SORT_COOLDOWN_MS)) {
    itemWaiting = false;
    if (digitalRead(PIN_ITEM) == LOW) sortItem();  // terdeteksi saat jeda: dipilah kalau sampahnya masih ada
  }

  // 2) Ringkasan berkala (isi bak diukur & dikirim oleh smartbin_cloud.h)
  if (millis() - lastInfoMs >= INFO_PERIOD_MS) {
    lastInfoMs = millis();
    Serial.printf("[Kepenuhan] basah=%d%% kering=%d%% (-1 = sensor error) | IR: %s | dipilah sejak menyala: %lu basah, %lu kering\n",
                  smartbinPersen(SAMPAH_BASAH), smartbinPersen(SAMPAH_KERING),
                  digitalRead(PIN_ITEM) == LOW ? "ada benda" : "kosong", countWet, countDry);
  }

  delay(20);
}
