#!/usr/bin/env node
// Upload firmware SmartBin ke ESP32 dari laptop ini, tanpa Arduino IDE.
// Biasanya dijalankan lewat upload-esp32.bat (klik dua kali) di folder proyek.
//
//   node alat/upload-esp32.mjs                  compile + upload + Serial Monitor
//   node alat/upload-esp32.mjs --wifi           ganti WiFi dulu, lalu compile + upload
//   node alat/upload-esp32.mjs --hanya-wifi     ganti WiFi saja (tanpa upload)
//   node alat/upload-esp32.mjs --cek            compile saja (ESP32 tidak perlu dicolok)
//   node alat/upload-esp32.mjs --port COM5      pilih port sendiri
//   node alat/upload-esp32.mjs --tanpa-monitor  tidak membuka Serial Monitor setelah upload
//
// Password WiFi diketik di jendela ini (tidak terlihat) dan langsung disimpan ke config.h.
// Butuh arduino-cli + paket esp32 2.0.17 + library ESP32Servo (README bagian 8).

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const AKAR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKETCH = path.join(AKAR, "esp32", "SmartBin_ESP32");
const CONFIG = path.join(SKETCH, "config.h");
// Board "ESP32 Dev Module", upload 230400 baud: di board tim (CP2102) kecepatan bawaan 921600 sempat macet.
const FQBN = "esp32:esp32:esp32:UploadSpeed=230400";
const BAUD = "115200";
// Chip USB-serial yang biasa dipakai board ESP32: CP210x, CH340/CH9102, FTDI, USB bawaan ESP32-S2/S3/C3
const VID_ESP32 = ["0x10c4", "0x1a86", "0x0403", "0x303a"];

function berhenti(pesan, kode = 1) {
  console.error(`\n${pesan}`);
  process.exit(kode);
}

function bantuan() {
  console.log(`Upload firmware SmartBin ke ESP32.

  upload-esp32.bat                  compile + upload + Serial Monitor
  upload-esp32.bat --wifi           ganti WiFi dulu (mis. pindah ke WiFi kampus / hotspot HP)
  upload-esp32.bat --hanya-wifi     ganti WiFi saja, tanpa upload
  upload-esp32.bat --cek            compile saja, untuk mengecek kode
  upload-esp32.bat --port COM5      pilih port sendiri
  upload-esp32.bat --tanpa-monitor  tidak membuka Serial Monitor`);
}

// ------------------------------------------------------------------ argumen
const opsi = { wifi: false, hanyaWifi: false, cek: false, monitor: true, port: null };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--wifi") opsi.wifi = true;
  else if (a === "--hanya-wifi") opsi.wifi = opsi.hanyaWifi = true;
  else if (a === "--cek") opsi.cek = true;
  else if (a === "--tanpa-monitor") opsi.monitor = false;
  else if (a === "--port") {
    opsi.port = argv[++i];
    if (!opsi.port || opsi.port.startsWith("--")) berhenti("--port butuh nama port, mis. --port COM5");
  } else if (a === "--help" || a === "-h" || a === "/?") {
    bantuan();
    process.exit(0);
  } else berhenti(`Pilihan tidak dikenal: ${a}\n(lihat: upload-esp32.bat --help)`);
}

// ------------------------------------------------------------------ config.h
// Pola satu baris #define berisi string C. Isi password tidak pernah dicetak.
const polaDefine = (nama) => new RegExp(`^([ \\t]*#define[ \\t]+${nama}[ \\t]+)"((?:[^"\\\\\\r\\n]|\\\\.)*)"(.*)$`, "m");
const bacaConfig = () => fs.readFileSync(CONFIG, "utf8");
const nilaiDefine = (teks, nama) => {
  const m = teks.match(polaDefine(nama));
  return m ? m[2] : null;
};
const dariC = (s) => s.replace(/\\(.)/g, "$1");
const keC = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

function wifiBelumDiisi(teks) {
  const ssid = nilaiDefine(teks, "WIFI_SSID");
  return ssid === null || ssid === "" || ssid === "NAMA_WIFI";
}
function akunBelumDiisi(teks) {
  const pw = nilaiDefine(teks, "PERANGKAT_PASSWORD");
  return pw === null || pw === "" || pw.startsWith("GANTI");
}

function tanya(label) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(label, (jawab) => {
      rl.close();
      resolve(jawab);
    });
  });
}

// Input tersembunyi: setiap huruf ditampilkan sebagai *, Backspace menghapus, Ctrl+C membatalkan.
function tanyaRahasia(label) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    process.stdout.write(label);
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.resume();
    let isi = "";
    const selesai = (hasil, galat) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write("\n");
      if (galat) reject(galat);
      else resolve(hasil);
    };
    const onData = (potongan) => {
      if (potongan.startsWith("\u001b")) return; // tombol panah dsb.
      for (const ch of potongan) {
        if (ch === "\r" || ch === "\n") return selesai(isi);
        if (ch === "\u0003") return selesai(null, new Error("Dibatalkan."));
        if (ch === "\b" || ch === "\u007f") {
          if (isi.length > 0) {
            isi = [...isi].slice(0, -1).join("");
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (ch < " ") continue;
        isi += ch;
        process.stdout.write("*");
      }
    };
    stdin.on("data", onData);
  });
}

async function aturWifi() {
  if (!process.stdin.isTTY) berhenti("Mengisi WiFi harus lewat jendela upload-esp32.bat (klik dua kali).");
  console.log("\nAtur WiFi ESP32 (hanya WiFi 2,4 GHz; hotspot HP juga bisa).");
  let ssid = "";
  for (;;) {
    ssid = (await tanya("  Nama WiFi (SSID): ")).trim();
    const panjang = Buffer.byteLength(ssid, "utf8");
    if (panjang < 1 || panjang > 32) console.log("  Nama WiFi harus 1-32 karakter.");
    else if (/[\u0000-\u001f\u007f]/.test(ssid)) console.log("  Nama WiFi berisi karakter yang tidak didukung.");
    else break;
  }
  let pw = "";
  for (;;) {
    pw = await tanyaRahasia("  Password WiFi (tidak terlihat, kosongkan untuk WiFi tanpa password): ");
    if (/[\u0000-\u001f\u007f]/.test(pw)) console.log("  Password berisi karakter yang tidak didukung.");
    else if (pw.length > 0 && (pw.length < 8 || pw.length > 64)) console.log("  Password WiFi biasanya 8-63 karakter. Coba lagi.");
    else break;
  }

  // Dibaca ulang tepat sebelum menulis, lalu ditulis lewat file sementara + rename (atomik),
  // supaya baris lain (mis. PERANGKAT_PASSWORD yang diisi skrip pembuat akun) tidak tertimpa.
  const lama = bacaConfig();
  if (!polaDefine("WIFI_SSID").test(lama) || !polaDefine("WIFI_PASSWORD").test(lama)) {
    berhenti("Baris WIFI_SSID / WIFI_PASSWORD tidak ditemukan di config.h. Isi manual dengan Notepad.");
  }
  const baru = lama
    .replace(polaDefine("WIFI_SSID"), (_, depan, __, belakang) => `${depan}"${keC(ssid)}"${belakang}`)
    .replace(polaDefine("WIFI_PASSWORD"), (_, depan, __, belakang) => `${depan}"${keC(pw)}"${belakang}`);
  const barisAkun = (t) => t.split(/\r?\n/).filter((l) => /^\s*#define\s+PERANGKAT_(EMAIL|PASSWORD)\b/.test(l)).join("\n");
  if (barisAkun(baru) !== barisAkun(lama)) berhenti("Baris akun ESP32 ikut berubah, dibatalkan (config.h tidak diubah).");
  const sementara = `${CONFIG}.tmp-${process.pid}`;
  fs.writeFileSync(sementara, baru, "utf8");
  fs.renameSync(sementara, CONFIG);

  const cek = bacaConfig();
  if (dariC(nilaiDefine(cek, "WIFI_SSID") ?? "") !== ssid || dariC(nilaiDefine(cek, "WIFI_PASSWORD") ?? "\u0000") !== pw) {
    berhenti("Gagal menyimpan WiFi ke config.h.");
  }
  console.log(`  WiFi "${ssid}" tersimpan di config.h${pw ? " (password ikut tersimpan)" : " (tanpa password)"}.`);
}

// ------------------------------------------------------------------ arduino-cli
function cariArduinoCli() {
  const calon = [
    process.env.ARDUINO_CLI,
    path.join(process.env.LOCALAPPDATA || "", "Programs", "arduino-cli", "arduino-cli.exe"),
  ].filter(Boolean);
  for (const c of calon) if (fs.existsSync(c)) return c;
  const r = spawnSync("arduino-cli", ["version"], { encoding: "utf8" });
  return r.status === 0 ? "arduino-cli" : null;
}

function jalankan(cli, argumen) {
  return new Promise((resolve) => {
    const p = spawn(cli, argumen, { stdio: "inherit" });
    p.on("close", (kode) => resolve(kode ?? 1));
    p.on("error", (e) => {
      console.error(e.message);
      resolve(1);
    });
  });
}

function cariPort(cli) {
  const r = spawnSync(cli, ["board", "list", "--format", "json"], { encoding: "utf8" });
  if (r.status !== 0) berhenti(`Gagal membaca daftar port:\n${r.stderr || r.stdout}`);
  let data;
  try {
    data = JSON.parse(r.stdout || "{}");
  } catch {
    berhenti(`Daftar port tidak bisa dibaca:\n${r.stdout}`);
  }
  const semua = (Array.isArray(data) ? data : data.detected_ports || [])
    .map((d) => d.port)
    .filter((p) => p && p.protocol === "serial");
  const esp = semua.filter((p) => VID_ESP32.includes(String(p.properties?.vid || "").toLowerCase()));
  if (esp.length === 1) return esp[0].address;
  if (esp.length > 1) {
    berhenti(`Ada ${esp.length} board terdeteksi: ${esp.map((p) => p.address).join(", ")}.\n` +
      `Pilih salah satu, mis.: upload-esp32.bat --port ${esp[0].address}`);
  }
  const lain = semua.map((p) => `${p.address} (${p.protocol_label || "serial"})`).join(", ");
  berhenti("ESP32 tidak terdeteksi.\n" +
    "  - Pastikan kabel USB-nya kabel data (bukan kabel cas saja) dan ESP32 tercolok.\n" +
    "  - Board dengan chip CP2102 butuh driver Silicon Labs CP210x (Windows Update > Optional updates).\n" +
    "  - Board dengan chip CH340 butuh driver CH340.\n" +
    (lain ? `  Port lain yang ada (bukan ESP32): ${lain}\n` : "") +
    "  Kalau yakin port-nya benar, pilih sendiri: upload-esp32.bat --port COM5");
}

// ------------------------------------------------------------------ utama
const cli = cariArduinoCli();
if (!cli) {
  berhenti("arduino-cli belum terpasang di laptop ini.\n" +
    "Pakai Arduino IDE (README bagian 8), atau pasang arduino-cli ke %LOCALAPPDATA%\\Programs\\arduino-cli.");
}
if (!fs.existsSync(CONFIG)) berhenti(`config.h tidak ditemukan: ${CONFIG}`);

if (opsi.wifi || (wifiBelumDiisi(bacaConfig()) && process.stdin.isTTY && !opsi.cek)) {
  try {
    await aturWifi();
  } catch (e) {
    berhenti(e.message);
  }
  if (opsi.hanyaWifi) {
    console.log("\nUpload ulang ke ESP32 supaya WiFi baru dipakai (upload-esp32.bat).");
    process.exit(0);
  }
}

const teks = bacaConfig();
const id = nilaiDefine(teks, "ID_ALAT") ?? "?";
const nama = dariC(nilaiDefine(teks, "NAMA_ALAT") ?? "");
console.log(`\nAlat: ${id}${nama ? ` (${nama})` : ""}  |  WiFi: ${wifiBelumDiisi(teks) ? "BELUM DIISI" : `"${dariC(nilaiDefine(teks, "WIFI_SSID"))}"`}  (dari config.h)`);
console.log("  Unit yang pernah diatur lewat HP (tahan BOOT 3 detik) tetap memakai ID/WiFi dari HP setelah upload ini.");
if (wifiBelumDiisi(teks)) console.log("  ! WiFi belum diisi: pemilah tetap jalan, tapi data tidak sampai ke website.");
if (akunBelumDiisi(teks)) console.log("  ! Akun ESP32 belum dibuat (PERANGKAT_PASSWORD masih contoh): data belum bisa masuk website (README bagian 2).");

const port = opsi.cek ? null : opsi.port || cariPort(cli);
if (port) console.log(`ESP32 di port ${port}`);

console.log("\n[1/2] Compile...");
if ((await jalankan(cli, ["compile", "--fqbn", FQBN, SKETCH])) !== 0) berhenti("Compile gagal. Baca pesan error di atas.");
if (opsi.cek) {
  console.log("\nCompile berhasil (tidak di-upload karena --cek).");
  process.exit(0);
}

console.log(`\n[2/2] Upload ke ${port}...`);
if ((await jalankan(cli, ["upload", "-p", port, "--fqbn", FQBN, SKETCH])) !== 0) {
  berhenti("Upload gagal.\n" +
    "  - Tutup Serial Monitor / Arduino IDE lain yang sedang memakai port ini.\n" +
    "  - Kalau berhenti di \"Connecting....\", tekan dan tahan tombol BOOT di ESP32 sampai upload mulai.\n" +
    "  - Coba kabel atau port USB lain.");
}
console.log("\nUpload selesai.");

if (opsi.monitor) {
  console.log(`\nSerial Monitor ${port} (${BAUD}). Tekan Ctrl+C untuk menutup.`);
  console.log("Tutup kalau sudah selesai melihat: driver CP210x 11.2 pernah membuat laptop blue screen saat Serial terbuka lama (README bagian 12).\n");
  process.on("SIGINT", () => {}); // Ctrl+C cukup menutup monitor; skrip ini selesai setelahnya
  await jalankan(cli, ["monitor", "-p", port, "--config", `baudrate=${BAUD}`]);
}
