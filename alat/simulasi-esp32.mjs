#!/usr/bin/env node
// =====================================================================
//  Simulator ESP32 SmartBin
//  Mengirim data ke Firebase dengan cara yang SAMA PERSIS seperti
//  esp32/SmartBin_ESP32/smartbin_cloud.h (v1.2), memakai setelan dari config.h.
//  Gunanya: mengetes Firebase + website sebelum alat selesai dirakit, dan menambah
//  alat simulasi supaya website bisa menampilkan banyak tong sampah sekaligus.
//
//  Butuh Node.js 18 atau lebih baru. Jalankan dari folder "Smart Dustbin IoT":
//    node alat/simulasi-esp32.mjs --cek                 tes sekali (login, tulis, baca), lalu keluar
//    node alat/simulasi-esp32.mjs                       simulasi 1 alat (ID sim-01), Ctrl+C untuk berhenti
//    node alat/simulasi-esp32.mjs --banyak 3            simulasi 3 alat sekaligus: sim-01, sim-02, sim-03
//    node alat/simulasi-esp32.mjs --id tong-02 --nama "SmartBin Kantin" --lokasi "Kantin lantai 1"
//    node alat/simulasi-esp32.mjs --isi 85              mulai dengan bak 85% (langsung "hampir penuh")
//    node alat/simulasi-esp32.mjs --ntfy                plus kirim notifikasi HP saat bak hampir penuh
//    node alat/simulasi-esp32.mjs --reset --id sim-01 --ya    hapus data satu alat
//    node alat/simulasi-esp32.mjs --reset --semua --ya        hapus data SEMUA alat (mis. sebelum presentasi)
//  ID alat: huruf kecil, angka, dan tanda minus, maks. 32 karakter (aturan yang sama dengan ID_ALAT).
// =====================================================================
import { readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const argv = process.argv.slice(2);
const ada = (f) => argv.includes(f);
const CONTOH = {
  "--id": "--id tong-02", "--nama": '--nama "SmartBin Kantin"', "--lokasi": '--lokasi "Kantin lantai 1"',
  "--banyak": "--banyak 3", "--isi": "--isi 85", "--config": "--config esp32/SmartBin_ESP32/config.h",
};
function berhenti(pesan) {
  console.error(`\n${pesan}\n`);
  process.exit(1);
}
const nilaiArg = (f) => {
  const i = argv.indexOf(f);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  if (v === undefined || v.startsWith("--")) berhenti(`Tulis nilainya setelah ${f}, mis. ${CONTOH[f] || f}`);
  return v;
};
const folderAlat = dirname(fileURLToPath(import.meta.url));
const fileConfig = resolve(nilaiArg("--config") || resolve(folderAlat, "../esp32/SmartBin_ESP32/config.h"));
const fileRules = resolve(folderAlat, "../database.rules.json");
const tambahanConfig = ada("--config") ? ` --config "${fileConfig}"` : "";
const AUTH_URL = process.env.SIMULASI_AUTH_URL || "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword";
const POLA_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const JENIS_DATA = ["status", "hitung", "sampah", "riwayat"];
const urutId = new Intl.Collator("id", { numeric: true }).compare;

const jeda = (ms) => new Promise((r) => setTimeout(r, ms));
const acak = (a, b) => a + Math.random() * (b - a);
const jam = () => new Date().toLocaleTimeString("id-ID");
const log = (...x) => console.log(`[${jam()}]`, ...x);
let lebarId = 6;
const logAlat = (a, ...x) => log(a.id.padEnd(lebarId), ...x);

// ------------------------------------------------------------------ baca config.h
function bacaConfig(path) {
  if (!existsSync(path)) throw new Error(`File config tidak ditemukan: ${path}`);
  const cfg = {};
  for (const baris of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = baris.match(/^\s*#define\s+(\w+)\s+(.+)$/);
    if (!m) continue;
    const isi = m[2].trim();
    if (isi.startsWith('"')) {
      cfg[m[1]] = isi.slice(1, isi.indexOf('"', 1));
    } else {
      const token = isi.split(/\s|\/\//)[0];
      const n = parseFloat(token);
      cfg[m[1]] = Number.isFinite(n) ? n : token;
    }
  }
  return cfg;
}

let cfg;
try {
  cfg = bacaConfig(fileConfig);
} catch (e) {
  berhenti(e.message);
}
const PATH_DATA = String(cfg.PATH_DATA || "smartbin").replace(/^\/+|\/+$/g, "");
const URL_DB = String(cfg.FIREBASE_DB_URL || "").replace(/\/+$/, "");
const BATAS_PENUH = Number(cfg.BATAS_PENUH_PERSEN ?? 80);
const BATAS_BATERAI = Number(cfg.BATAS_BATERAI_PERSEN ?? 20);
const PAKAI_BATERAI = Number(cfg.PAKAI_SENSOR_BATERAI ?? 1) !== 0;
const KOSONG = { basah: Number(cfg.BASAH_JARAK_KOSONG_CM ?? 30), kering: Number(cfg.KERING_JARAK_KOSONG_CM ?? 30) };
const PENUH = { basah: Number(cfg.BASAH_JARAK_PENUH_CM ?? 5), kering: Number(cfg.KERING_JARAK_PENUH_CM ?? 5) };
const POSISI = { basah: "kiri", kering: "kanan" };
const HEARTBEAT_S = 10; // simulator lebih sering dari ESP32 asli supaya status cepat terlihat

function cekConfig() {
  const salah = ["FIREBASE_API_KEY", "FIREBASE_DB_URL", "PERANGKAT_EMAIL", "PERANGKAT_PASSWORD"]
    .filter((k) => !cfg[k] || /GANTI/i.test(String(cfg[k])));
  if (salah.length) berhenti(`Isi dulu ${salah.join(", ")} di:\n  ${fileConfig}`);
}

// Sama seperti bersihkanId() di smartbin_cloud.h: "Tong 01" -> "tong-01".
function bersihkanId(mentah) {
  let s = "";
  for (let c of String(mentah)) {
    if (s.length >= 32) break;
    c = c.toLowerCase();
    if (c === " " || c === "_" || c === ".") c = "-";
    if (!/^[a-z0-9-]$/.test(c) || (c === "-" && !s)) continue;
    s += c;
  }
  return s || "tong-01";
}
const ID_ESP32 = bersihkanId(cfg.ID_ALAT ?? "tong-01");

// ------------------------------------------------------------------ daftar alat dari argumen
// --id tong-02 --banyak 3 -> tong-02, tong-03, tong-04. ID tanpa nomor di akhir: kantin -> kantin-01, kantin-02, ...
function daftarAlat() {
  const idAwal = String(nilaiArg("--id") ?? "sim-01").trim().toLowerCase();
  const banyak = ada("--banyak") ? Number(nilaiArg("--banyak")) : 1;
  if (!Number.isInteger(banyak) || banyak < 1 || banyak > 20) berhenti("--banyak harus angka 1 sampai 20, mis. --banyak 3");
  const nama = nilaiArg("--nama");
  const lokasi = String(nilaiArg("--lokasi") ?? "").trim();
  const m = idAwal.match(/^(.*?)-(\d+)$/);
  const dasar = m ? m[1] : idAwal;
  const mulai = m ? Number(m[2]) : 1;
  const lebar = m ? m[2].length : 2;
  const hasil = [];
  for (let i = 0; i < banyak; i++) {
    const id = banyak === 1 ? idAwal : `${dasar}-${String(mulai + i).padStart(lebar, "0")}`;
    if (!POLA_ID.test(id)) {
      berhenti(`ID alat "${id}" tidak bisa dipakai. Pakai huruf kecil, angka, dan tanda minus saja (maks. 32 karakter), mis. --id tong-02`);
    }
    const nomor = (id.match(/-(\d+)$/) || [])[1];
    const label = nomor ? String(Number(nomor)) : id;
    hasil.push({ id, nama: nama === undefined ? `Simulator ${label}` : banyak === 1 ? nama.trim() : `${nama.trim()} ${label}`, lokasi });
  }
  lebarId = Math.max(...hasil.map((a) => a.id.length));
  return hasil;
}

function peringatanIdAsli(daftar) {
  if (daftar.some((a) => a.id === ID_ESP32)) {
    console.log(`Perhatian: ${ID_ESP32} adalah ID_ALAT ESP32 asli di config.h. Data simulator akan bercampur dengan data alat itu.\n`);
  }
}

// ------------------------------------------------------------------ Firebase REST
let token = "";
let uid = "";
let tokenSampai = 0;

function petunjukLogin(pesan = "") {
  if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL/.test(pesan)) {
    return "\n  -> Email/password akun ESP32 salah. Cek PERANGKAT_EMAIL & PERANGKAT_PASSWORD, dan pastikan user-nya sudah dibuat di Authentication > Users.";
  }
  if (/API key not valid|API_KEY_INVALID/i.test(pesan)) return "\n  -> FIREBASE_API_KEY salah. Salin ulang dari Project settings > General > Web API Key.";
  if (/OPERATION_NOT_ALLOWED|PASSWORD_LOGIN_DISABLED/.test(pesan)) {
    return "\n  -> Aktifkan metode Email/Password di Authentication > Sign-in method.";
  }
  if (/TOO_MANY_ATTEMPTS/.test(pesan)) return "\n  -> Terlalu banyak percobaan login. Tunggu beberapa menit.";
  return "";
}

async function login() {
  const r = await fetch(`${AUTH_URL}?key=${encodeURIComponent(cfg.FIREBASE_API_KEY)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: cfg.PERANGKAT_EMAIL, password: cfg.PERANGKAT_PASSWORD, returnSecureToken: true }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.idToken) {
    const pesan = j.error?.message || "";
    throw new Error(`Login Firebase gagal (HTTP ${r.status}) ${pesan}${petunjukLogin(pesan)}`);
  }
  token = j.idToken;
  uid = j.localId || "";
  tokenSampai = Date.now() + (Number(j.expiresIn || 3600) - 300) * 1000;
}

function urlData(path, pakaiToken = true, query = {}) {
  const bagian = [URL_DB, PATH_DATA, path].filter(Boolean).join("/");
  const q = new URLSearchParams(query);
  if (pakaiToken) q.set("auth", token);
  const s = q.toString();
  return `${bagian}.json${s ? `?${s}` : ""}`;
}

async function db(metode, path, body, query) {
  if (!token || Date.now() > tokenSampai) await login();
  const r = await fetch(urlData(path, true, query), {
    method: metode,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const teks = await r.text();
  if (!r.ok) {
    if (r.status === 401) token = "";
    let saran = "";
    if (r.status === 401) {
      saran = "\n  -> Ditolak aturan database. UID di database.rules.json harus sama dengan UID akun ESP32 (lalu deploy ulang rules).";
    }
    if (r.status === 404) saran = "\n  -> Alamat database salah. Salin ulang FIREBASE_DB_URL dari halaman Realtime Database.";
    throw new Error(`${metode} /${PATH_DATA}/${path} gagal (HTTP ${r.status}): ${teks.slice(0, 160)}${saran}`);
  }
  return teks ? JSON.parse(teks) : null;
}

const WAKTU_SERVER = { ".sv": "timestamp" };

// ------------------------------------------------------------------ keadaan alat simulasi
function bacaIsiAwal() {
  if (!ada("--isi")) return null;
  const n = Number(nilaiArg("--isi"));
  if (!Number.isFinite(n) || n < 0 || n > 100) berhenti("--isi harus angka 0 sampai 100, mis. --isi 85");
  return n;
}
const ISI_AWAL = bacaIsiAwal();

function buatAlat(def, i, isiAwal = null) {
  const sekarang = Date.now();
  return {
    ...def,
    persen: isiAwal === null ? { basah: Math.round(acak(10, 40)), kering: Math.round(acak(20, 50)) } : { basah: isiAwal, kering: isiAwal },
    baterai: Math.max(25, 90 - i * 15 + Math.round(acak(-3, 3))),
    rssi: acak(-70, -55),
    ip: `192.168.1.${Math.min(254, 201 + i)}`,
    mulai: sekarang,
    hitung: { basah: 0, kering: 0 },
    hitungSiap: false,
    hitungPerluDikirim: false,
    tingkat: { basah: 0, kering: 0, baterai: 0 }, // 0 aman, 1 hampir penuh / lemah, 2 penuh / kritis (sudah dikabari)
    penuhSejak: { basah: 0, kering: 0 },
    // Kunci log sampah dibuat sendiri, sama seperti ESP32: "e" + tag boot + "-" + nomor urut (mis. e3fa91c0d-17).
    // Tag boot = angka acak 32-bit dalam hex huruf kecil (seperti "%lx" di ESP32), dipilih sekali per alat.
    // Sampah yang gagal terkirim dikirim ulang dengan kunci yang SAMA (PUT menimpa), jadi tidak tercatat ganda.
    tagBoot: randomBytes(4).readUInt32BE(0).toString(16),
    nomorSampah: 0,
    tertunda: null, // seperti antrian ESP32: sampah yang belum berhasil terkirim
    naik: null, // { jenis, pada }: isi bak bertambah 2,5 detik setelah sampah masuk (ESP32 mengukur ulang)
    tStatus: 0,
    tRiwayat: 0,
    tSampah: sekarang + acak(3000, 6000) + i * 1500,
    riwayatTerakhir: { basah: -100, kering: -100 },
    jedaSampai: 0,
  };
}

const satuDesimal = (x) => Math.round(x * 10) / 10;
const jarak = (a, j) => satuDesimal(KOSONG[j] - (a.persen[j] / 100) * (KOSONG[j] - PENUH[j]));
const volt = (a) => Math.round((6.4 + (a.baterai / 100) * 2.0) * 100) / 100;

function dataStatus(a) {
  const bak = (j) => ({ persen: Math.round(a.persen[j]), jarak_cm: jarak(a, j), kosong_cm: KOSONG[j], penuh_cm: PENUH[j] });
  return {
    id: a.id,
    nama: a.nama,
    lokasi: a.lokasi,
    basah: bak("basah"),
    kering: bak("kering"),
    baterai: PAKAI_BATERAI ? { dipakai: true, persen: Math.round(a.baterai), volt: volt(a) } : { dipakai: false },
    rssi: Math.round(a.rssi),
    ip: a.ip,
    uptime_s: Math.floor((Date.now() - a.mulai) / 1000),
    batas_penuh: BATAS_PENUH,
    batas_baterai: BATAS_BATERAI,
    interval_s: HEARTBEAT_S,
    versi: "simulator",
    updated_at: WAKTU_SERVER,
  };
}

function dataRiwayat(a) {
  const d = { t: WAKTU_SERVER, basah: Math.round(a.persen.basah), kering: Math.round(a.persen.kering) };
  if (PAKAI_BATERAI) d.baterai = Math.round(a.baterai);
  return d;
}

// ------------------------------------------------------------------ notifikasi HP (ntfy), sama seperti ESP32
// Header HTTP hanya aman untuk huruf ASCII; tanpa nama, dipakai ID alat.
const namaJudul = (a) => a.nama.replace(/[^\x20-\x7e]/g, "").slice(0, 40).trim() || a.id;
const infoAlat = (a) => `\nAlat: ${a.nama ? `${a.nama} (${a.id})` : a.id}${a.lokasi ? `, ${a.lokasi}` : ""}`;
// Alamat website + ?alat=<id>, supaya notifikasi / tautan langsung membuka alat itu.
function urlAlat(a) {
  let u = String(cfg.NTFY_KLIK_URL || "");
  if (!u || u.includes("alat=")) return u;
  let pagar = "";
  const i = u.indexOf("#");
  if (i >= 0) {
    pagar = u.slice(i);
    u = u.slice(0, i);
  }
  return `${u}${u.includes("?") ? "&" : "?"}alat=${a.id}${pagar}`;
}

async function kirimNtfy(a, judul, isi, prioritas, tag) {
  if (!ada("--ntfy") || !cfg.NTFY_TOPIK || /GANTI/i.test(cfg.NTFY_TOPIK)) return true; // notifikasi HP tidak dipakai
  const server = String(cfg.NTFY_SERVER || "https://ntfy.sh").replace(/\/+$/, "");
  const headers = { Title: judul, Priority: prioritas, Tags: tag };
  const klik = urlAlat(a);
  if (klik) headers.Click = klik;
  const r = await fetch(`${server}/${encodeURIComponent(cfg.NTFY_TOPIK)}`, { method: "POST", headers, body: isi });
  logAlat(a, `Notifikasi HP "${judul}" -> HTTP ${r.status}`);
  return r.status === 200;
}

async function cekNotifikasi(a) {
  for (const j of ["basah", "kering"]) {
    const p = Math.round(a.persen[j]);
    const target = p >= 98 ? 2 : p >= BATAS_PENUH ? 1 : 0;
    if (target > a.tingkat[j]) {
      const terkirim = await kirimNtfy(
        a,
        `${namaJudul(a)}: bak ${j}${target === 2 ? " PENUH" : " hampir penuh"}`,
        `Bak ${j} (${POSISI[j]}) sudah terisi ${p}%. Segera kosongkan.${infoAlat(a)}`,
        target === 2 ? "urgent" : "high",
        "wastebasket,warning",
      );
      if (terkirim) a.tingkat[j] = target;
    } else if (a.tingkat[j] > 0 && p < BATAS_PENUH - 15) {
      a.tingkat[j] = 0; // bak sudah dikosongkan
    }
  }
  if (PAKAI_BATERAI) {
    const b = Math.round(a.baterai);
    const target = b <= 10 ? 2 : b <= BATAS_BATERAI ? 1 : 0;
    if (target > a.tingkat.baterai) {
      const terkirim = await kirimNtfy(
        a,
        `${namaJudul(a)}: baterai ${target === 2 ? "kritis" : "lemah"}`,
        `Sisa baterai ${b}% (${volt(a)} V). Segera isi ulang.${infoAlat(a)}`,
        target === 2 ? "urgent" : "high",
        "battery,warning",
      );
      if (terkirim) a.tingkat.baterai = target;
    } else if (a.tingkat.baterai > 0 && b > BATAS_BATERAI + 10) {
      a.tingkat.baterai = 0; // baterai sudah diisi ulang
    }
  }
}

// ------------------------------------------------------------------ kirim data (urutan sama dengan task ESP32)
async function muatHitung(a) {
  const h = await db("GET", `hitung/${a.id}`);
  a.hitung.basah = Number(h?.basah) || 0;
  a.hitung.kering = Number(h?.kering) || 0;
  a.hitungSiap = true;
}

// jenisBaru hanya dipakai kalau tidak ada sampah tertunda; kalau ada, sampah itu yang dikirim ulang dulu.
async function kirimSampah(a, jenisBaru) {
  if (!a.tertunda) {
    a.nomorSampah += 1;
    a.tertunda = { kunci: `e${a.tagBoot}-${a.nomorSampah}`, jenis: jenisBaru, waktu: Date.now() };
  }
  const { kunci, jenis, waktu } = a.tertunda;
  // seperti nilaiWaktu() di ESP32: cap waktu server, kecuali pengiriman sudah tertunda > 10 detik
  const t = Date.now() - waktu > 10000 ? waktu : WAKTU_SERVER;
  await db("PUT", `sampah/${a.id}/${kunci}`, { jenis, t });
  a.tertunda = null;
  a.hitung[jenis] += 1; // baru dihitung setelah berhasil, jadi kiriman ulang tidak terhitung dua kali
  a.hitungPerluDikirim = true;
  a.naik = { jenis, pada: Date.now() + 2500 };
  logAlat(a, `Sampah ${jenis} masuk (total ${a.hitung.basah} basah, ${a.hitung.kering} kering)`);
}

async function langkah(a) {
  if (Date.now() < a.jedaSampai) return;
  try {
    if (!a.hitungSiap) await muatHitung(a); // sekali, seperti ESP32 saat menyala
    if (a.tertunda || Date.now() >= a.tSampah) {
      await kirimSampah(a, Math.random() < 0.55 ? "basah" : "kering");
      a.tSampah = Date.now() + acak(6000, 15000);
    }
    if (a.hitungPerluDikirim) {
      await db("PUT", `hitung/${a.id}`, { basah: a.hitung.basah, kering: a.hitung.kering });
      a.hitungPerluDikirim = false;
    }
    const t = Date.now();
    if (a.naik && t >= a.naik.pada) {
      a.persen[a.naik.jenis] = Math.min(100, a.persen[a.naik.jenis] + acak(4, 9));
      a.naik = null;
      a.tStatus = 0; // kirim status baru segera
    }
    for (const j of ["basah", "kering"]) {
      if (a.persen[j] >= 100) {
        if (!a.penuhSejak[j]) a.penuhSejak[j] = t;
        else if (t - a.penuhSejak[j] > 30000) {
          a.persen[j] = acak(1, 4);
          a.penuhSejak[j] = 0;
          logAlat(a, `Bak ${j} dikosongkan (simulasi petugas)`);
        }
      }
    }
    a.baterai = Math.max(1, a.baterai - 0.004);
    a.rssi = Math.max(-80, Math.min(-50, a.rssi + acak(-1.5, 1.5)));

    if (t - a.tStatus >= HEARTBEAT_S * 1000) {
      await db("PUT", `status/${a.id}`, dataStatus(a));
      a.tStatus = Date.now();
      logAlat(a, `Status: basah ${Math.round(a.persen.basah)}%, kering ${Math.round(a.persen.kering)}%, baterai ${Math.round(a.baterai)}%`);
      await cekNotifikasi(a);
    }
    const berubahBesar = ["basah", "kering"].some((j) => Math.abs(a.persen[j] - a.riwayatTerakhir[j]) >= 5);
    if (Date.now() - a.tRiwayat >= 60000 || (berubahBesar && Date.now() - a.tRiwayat >= 15000)) {
      await db("POST", `riwayat/${a.id}`, dataRiwayat(a));
      a.tRiwayat = Date.now();
      a.riwayatTerakhir = { basah: a.persen.basah, kering: a.persen.kering };
    }
  } catch (e) {
    logAlat(a, `GAGAL: ${e.message}`);
    a.jedaSampai = Date.now() + 5000; // alat lain tetap jalan
  }
}

// ------------------------------------------------------------------ mode --cek
async function modeCek() {
  cekConfig();
  const daftar = daftarAlat();
  const a = buatAlat(daftar[0], 0);
  peringatanIdAsli([a]);
  console.log(`Config  : ${fileConfig}`);
  console.log(`Database: ${URL_DB}/${PATH_DATA}`);
  console.log(`Alat    : ${a.id} (${a.nama})${daftar.length > 1 ? "   (--cek hanya mengetes alat pertama)" : ""}\n`);

  process.stdout.write("1. Login akun ESP32 ........................ ");
  await login();
  console.log(`OK (UID ${uid})`);
  if (existsSync(fileRules)) {
    const rules = readFileSync(fileRules, "utf8");
    if (!rules.includes(uid)) {
      console.log(`   ! UID ini belum ada di database.rules.json. Ganti GANTI_DENGAN_UID_AKUN_ESP32 dengan ${uid} lalu deploy rules.`);
    }
  }

  process.stdout.write(`2. Baca /hitung/${a.id} `.padEnd(44, ".") + " ");
  await muatHitung(a);
  console.log(`OK (${a.hitung.basah} basah, ${a.hitung.kering} kering)`);

  process.stdout.write(`3. Tulis /status/${a.id} `.padEnd(44, ".") + " ");
  await db("PUT", `status/${a.id}`, dataStatus(a));
  console.log("OK");

  process.stdout.write(`4. Tulis /riwayat/${a.id} `.padEnd(44, ".") + " ");
  await db("POST", `riwayat/${a.id}`, dataRiwayat(a));
  console.log("OK");

  process.stdout.write("5. Baca tanpa login (seperti website) ...... ");
  const r = await fetch(urlData(`status/${a.id}`, false));
  const status = await r.json().catch(() => null);
  if (!r.ok) {
    console.log(`GAGAL (HTTP ${r.status})\n   -> Website tidak bisa membaca data. Pastikan ".read": true sudah di-deploy.`);
    process.exit(1);
  }
  const selisih = Math.abs(Date.now() - Number(status?.updated_at));
  console.log(`OK (cap waktu server, selisih jam ${Math.round(selisih / 1000)} detik)`);

  // Menghapus anak yang memang tidak ada: kalau ternyata diizinkan pun, tidak ada data yang berubah.
  process.stdout.write("6. Tulis tanpa login harus ditolak ......... ");
  const w = await fetch(urlData(`status/${a.id}`, false), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ "cek-tulis": null }),
  });
  if (w.status === 401 || w.status === 403) {
    console.log("OK (aturan database aktif)");
  } else {
    console.log(`PERHATIAN (HTTP ${w.status})\n   -> Siapa pun bisa menulis ke database. Deploy database.rules.json (lihat README).`);
  }

  console.log(`\nSemua langkah berhasil. Buka website: alat ${a.id} harus Online selama ~35 detik ke depan.`);
  if (cfg.NTFY_KLIK_URL) console.log(`  ${urlAlat(a)}`);
  // Data uji sengaja tidak dihapus di sini (dipakai untuk melihat status Online), jadi beri tahu cara menghapusnya.
  console.log("\nCatatan: data uji tadi TETAP tersimpan di database asli (status + 1 titik riwayat dari simulator).");
  console.log(`Setelah ~35 detik alat ${a.id} tampil Offline di daftar alat. Setelah selesai mengecek, hapus dengan:`);
  console.log(`  node alat/simulasi-esp32.mjs --reset --id ${a.id} --ya${tambahanConfig}`);
}

// ------------------------------------------------------------------ mode --reset
async function modeReset() {
  cekConfig();
  const semua = ada("--semua");
  if (!semua && !ada("--id") && !ada("--banyak")) {
    console.log("Pilih data yang dihapus:");
    console.log(`  node alat/simulasi-esp32.mjs --reset --id sim-01 --ya${tambahanConfig}    satu alat`);
    console.log(`  node alat/simulasi-esp32.mjs --reset --semua --ya${tambahanConfig}        semua alat`);
    process.exit(1);
  }
  let target; // [{ id, path: [...] }]
  const lain = []; // data yang bukan milik alat mana pun (tidak boleh dihapus akun ESP32)
  if (semua) {
    const perAlat = new Map();
    for (const jenis of JENIS_DATA) {
      const isi = await db("GET", jenis, undefined, { shallow: "true" }); // hanya daftar kunci, tanpa isinya
      if (isi === null) continue;
      if (typeof isi !== "object") {
        lain.push(jenis);
        continue;
      }
      for (const id of Object.keys(isi)) {
        if (!POLA_ID.test(id)) {
          lain.push(`${jenis}/${id}`);
          continue;
        }
        if (!perAlat.has(id)) perAlat.set(id, []);
        perAlat.get(id).push(`${jenis}/${id}`);
      }
    }
    target = [...perAlat].map(([id, path]) => ({ id, path })).sort((x, y) => urutId(x.id, y.id));
  } else {
    target = daftarAlat().map(({ id }) => ({ id, path: JENIS_DATA.map((j) => `${j}/${id}`) }));
  }
  const daftarId = target.map((t) => t.id).join(", ");
  const catatanLain = () => {
    if (!lain.length) return;
    console.log(`\nData lain di /${PATH_DATA} yang bukan milik alat mana pun (hapus lewat Firebase Console > Realtime Database):`);
    console.log(`  ${lain.slice(0, 10).join(", ")}${lain.length > 10 ? `, dan ${lain.length - 10} lagi` : ""}`);
  };

  if (!ada("--ya")) {
    if (!target.length) console.log(`Tidak ada data alat di ${URL_DB}/${PATH_DATA}.`);
    else console.log(`Ini akan MENGHAPUS data ${target.length} alat (status, hitungan, log sampah, riwayat): ${daftarId}`);
    if (target.some((t) => t.id === ID_ESP32)) console.log(`Termasuk ${ID_ESP32}, ID ESP32 asli di config.h.`);
    catatanLain();
    if (target.length) console.log("\nJalankan lagi dengan tambahan --ya kalau yakin.");
    return;
  }
  for (const t of target) {
    for (const p of t.path) await db("DELETE", p);
    console.log(`Data alat ${t.id} dihapus.`);
  }
  if (!target.length) console.log(`Tidak ada data alat di ${URL_DB}/${PATH_DATA}.`);
  if (target.some((t) => t.id === ID_ESP32)) {
    console.log(`Kalau ESP32 ${ID_ESP32} sedang menyala, restart supaya hitungannya mulai dari 0.`);
  }
  catatanLain();
}

// ------------------------------------------------------------------ mode simulasi terus
async function modeSimulasi() {
  cekConfig();
  const alat = daftarAlat().map((d, i) => buatAlat(d, i, ISI_AWAL));
  peringatanIdAsli(alat);
  await login();
  log(`Login OK (UID ${uid}). Mensimulasikan ${alat.length} alat: ${alat.map((a) => `${a.id} (${a.nama})`).join(", ")}.`);
  if (ada("--ntfy")) log("Notifikasi HP aktif.");
  if (cfg.NTFY_KLIK_URL) log(`Lihat di website: ${urlAlat(alat[0])}`);
  log("Tekan Ctrl+C untuk berhenti.");
  for (;;) {
    for (const a of alat) await langkah(a);
    await jeda(500);
  }
}

function bantuan() {
  const teks = readFileSync(fileURLToPath(import.meta.url), "utf8").split(/\r?\n/);
  console.log(teks.filter((b) => /^\/\/ {4}node |^\/\/ {2}ID alat/.test(b)).map((b) => b.slice(3)).join("\n"));
  console.log("\n  --config <file>   pakai config.h lain (bawaan: esp32/SmartBin_ESP32/config.h)");
}

// ------------------------------------------------------------------ main
process.on("SIGINT", () => {
  console.log("\nSimulasi dihentikan. Website akan menampilkan alat Offline setelah ~35 detik.");
  process.exit(0);
});

try {
  if (ada("--help") || ada("-h")) bantuan();
  else if (ada("--cek")) await modeCek();
  else if (ada("--reset")) await modeReset();
  else await modeSimulasi();
} catch (e) {
  console.error(`\nGAGAL: ${e.message}`);
  process.exit(1);
}
