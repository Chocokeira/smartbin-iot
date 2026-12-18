import { CONFIG } from "./config.js";

// ------------------------------------------------------------------ util
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const JENIS = ["basah", "kering"];
const POSISI = { basah: "kiri", kering: "kanan" };
const MENIT = 60e3;
const JAM = 60 * MENIT;
// ID alat: huruf kecil, angka, dan tanda minus, maksimal 32 karakter (sama dengan database.rules.json).
const POLA_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

const angka = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const teksPendek = (s, maks = 60) => (typeof s === "string" ? s.trim().slice(0, maks) : "");
const punya = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function muat(kunci, cadangan) {
  try {
    const v = localStorage.getItem(kunci);
    return v ? { ...cadangan, ...JSON.parse(v) } : { ...cadangan };
  } catch {
    return { ...cadangan };
  }
}
function muatNilai(kunci) {
  try {
    const v = localStorage.getItem(kunci);
    return v ? JSON.parse(v) : null;
  } catch {
    return null;
  }
}
function simpan(kunci, nilai) {
  try { localStorage.setItem(kunci, JSON.stringify(nilai)); } catch { /* mode privat */ }
}

const fJam = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" });
const fJamDetik = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const fTanggalJam = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const fHari = new Intl.DateTimeFormat("id-ID", { weekday: "short", day: "numeric" });
const fAngka = new Intl.NumberFormat("id-ID");
const f1 = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const urutId = new Intl.Collator("id", { numeric: true, sensitivity: "base" });

function awalHariIni() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

// ------------------------------------------------------------------ state
const params = new URLSearchParams(location.search);
const fb = CONFIG.firebase || {};
const configBelumDiisi = !fb.apiKey || /GANTI/i.test(fb.apiKey) || !fb.databaseURL || /GANTI/i.test(fb.databaseURL);
const MODE_DEMO = params.get("demo") === "1" || configBelumDiisi;
const MODE = MODE_DEMO ? "demo" : "live";

const S = {
  semua: {},             // { id: status } semua alat yang pernah mengirim status
  statusDatang: false,   // daftar status alat dari server sudah datang
  alat: null,            // ID alat yang sedang dibuka
  status: null,          // status alat yang sedang dibuka (= semua[alat])
  hitung: null,
  log: [],
  logDatang: false,
  hariIni: [],
  riwayat: [],
  koneksi: null,
  perintah: {},          // { seri: perintah ganti ID dari admin yang belum diambil unit } (firmware v1.6)
  tungguSejak: 0,        // > 0: sejak saat ini menunggu status segar (lihat mulaiTunggu)
  tungguSnapshot: false, // true: snapshot status berikutnya pasti dari server dan mengakhiri penantian
  galat: {},
  rentangMs: 6 * JAM,
  awalHari: awalHariIni(),
  dimulai: Date.now(),
};

// Alat yang dibuka: dari ?alat=<id> di URL, lalu pilihan terakhir di perangkat ini,
// lalu (kalau belum ada) alat pertama di daftar setelah data datang.
const KUNCI_ALAT = `sb-alat-${MODE}`;
let asalPilihan = "otomatis"; // url | simpanan | pengguna | otomatis
{
  const dariUrl = String(params.get("alat") || "").trim().toLowerCase();
  const tersimpan = muatNilai(KUNCI_ALAT);
  if (POLA_ID.test(dariUrl)) {
    S.alat = dariUrl;
    asalPilihan = "url";
  } else if (typeof tersimpan === "string" && POLA_ID.test(tersimpan)) {
    S.alat = tersimpan;
    asalPilihan = "simpanan";
  }
}

let sumber = null;
let alatSumber = null; // ID alat yang listener hitungan/log/riwayat-nya sedang aktif di sumber
let grafik = null;

const sekarang = () => (sumber ? sumber.sekarang() : Date.now());
const batasPenuh = (st = S.status) => angka(st?.batas_penuh) ?? CONFIG.batasPenuhDefault ?? 80;
const batasBaterai = (st = S.status) => angka(st?.batas_baterai) ?? CONFIG.batasBateraiDefault ?? 20;
function batasOfflineMs(st = S.status) {
  const iv = angka(st?.interval_s);
  return (iv ? iv * 2.5 + 10 : CONFIG.batasOfflineDetik ?? 90) * 1000;
}

function namaAlat(id, st = id ? S.semua[id] : null) {
  return teksPendek(st?.nama) || id || "SmartBin";
}

// Nomor seri unit (MAC chip) dari status firmware v1.5+; "" kalau tidak ada.
const POLA_MAC = /^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i;
function seriDari(st) {
  return typeof st?.mac === "string" && POLA_MAC.test(st.mac) ? st.mac.toUpperCase() : "";
}
// Alamat perintah ganti ID untuk satu board: nomor seri tanpa ":" dan huruf kecil (sama dengan firmware v1.6).
const kunciSeri = (st) => seriDari(st).replace(/:/g, "").toLowerCase();
// Perintah ganti ID yang masih menunggu untuk board ini, atau null.
const perintahUntuk = (st) => S.perintah[kunciSeri(st)] || null;

// Satu board bisa berganti ID lewat mode setup HP (mis. tong-01 -> tong-02, lalu kembali ke tong-01).
// Board yang sama tidak mungkin aktif di dua ID, jadi kalau ada ID lain dengan nomor seri sama yang
// kabarnya lebih baru, ID ini "dipindah" (tidak aktif), bukan rusak/offline. Hasil: ID baru itu, atau null.
function idPengganti(id, st = id ? S.semua[id] : null) {
  const seri = seriDari(st);
  let tBaru = angka(st?.updated_at);
  if (!id || !seri || !tBaru) return null;
  let baru = null;
  for (const [lain, s2] of Object.entries(S.semua)) {
    if (lain === id || seriDari(s2) !== seri) continue;
    const t2 = angka(s2.updated_at);
    if (t2 && t2 > tBaru) {
      baru = lain;
      tBaru = t2;
    }
  }
  return baru;
}

// Nama untuk ID pengganti; pakai ID-nya kalau namanya sama dengan nama ID lama.
function namaPengganti(id, baru) {
  const nb = namaAlat(baru);
  return nb === namaAlat(id) ? baru : nb;
}

// Setelah browser tersambung (lagi) ke Firebase atau laptop bangun dari sleep, status yang tersimpan
// belum tentu terbaru, jadi alat belum boleh dicap offline (paling lama satu batas offline).
// Setelah tersambung, snapshot status berikutnya pasti dari server, jadi itu mengakhiri penantian.
// Setelah sleep, pesan lama yang tertahan bisa datang beruntun, jadi penantian hanya selesai
// karena data menunjukkan online, karena tersambung ulang, atau karena waktunya habis.
function mulaiTunggu(snapshotCukup) {
  S.tungguSejak = Date.now();
  S.tungguSnapshot = snapshotCukup;
}

// Halaman sempat berhenti (laptop/HP sleep, tab dibekukan browser). Selama tab terlihat atau baru
// sebentar di latar, detik() jalan tiap 1 detik, jadi jeda > 5 detik sudah berarti berhenti.
// Tab yang lama di latar (> 4 menit) boleh diperlambat Chrome jadi 1x per menit, jadi batasnya 90 detik.
// Batas yang terlalu rendah hanya menunda keputusan "offline", tidak pernah memicu alarm palsu.
let hidupLalu = 0; // 0 = belum pernah dicek: lama memuat SDK Firebase bukan sleep
let latarSejak = document.hidden ? Date.now() : 0; // 0 = tab terlihat
let lambatLalu = false; // pada cek sebelumnya: timer boleh diperlambat (latar > 4 menit)
document.addEventListener("visibilitychange", () => {
  latarSejak = document.hidden ? Date.now() : 0;
});
function cekBangun() {
  const n = Date.now();
  if (hidupLalu && n - hidupLalu > (lambatLalu ? 90e3 : 5e3)) mulaiTunggu(false);
  hidupLalu = n;
  lambatLalu = latarSejak > 0 && n - latarSejak > 4 * MENIT;
}

// Keadaan satu alat dari statusnya:
// menunggu | galat (tidak bisa membaca) | kosong (belum pernah ada data) | dipindah (board-nya kini
// dipakai ID lain, lihat idPengganti) | online | offline
function keadaanDari(st, id) {
  if (!S.statusDatang) return S.galat.status || S.galat.muat ? "galat" : "menunggu";
  const t = angka(st?.updated_at);
  if (!t) return "kosong";
  if (id && idPengganti(id, st)) return "dipindah";
  if (sekarang() - t <= batasOfflineMs(st)) return "online";
  // Data sudah tua, tapi "offline" hanya diputuskan dari data segar: selama browser terputus atau
  // masih menunggu status baru, keadaannya "menunggu". Mode demo tetap seperti biasa.
  const menunggu = S.koneksi !== true || (S.tungguSejak > 0 && Date.now() - S.tungguSejak <= batasOfflineMs(st));
  return !MODE_DEMO && menunggu ? "menunggu" : "offline";
}
const keadaanAlat = () => keadaanDari(S.status, S.alat);

// Kapan kabar terakhir: "pukul 17.30" untuk hari ini, tanggal + jam untuk hari sebelumnya.
function kapanKabar(t) {
  return t >= S.awalHari ? `pukul ${fJam.format(t)}` : fTanggalJam.format(t);
}

function relatif(t) {
  const s = Math.max(0, Math.round((sekarang() - t) / 1000));
  if (s < 5) return "baru saja";
  if (s < 60) return `${s} detik lalu`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} menit lalu`;
  const j = Math.floor(m / 60);
  if (j < 24) return `${j} jam lalu`;
  return `${Math.floor(j / 24)} hari lalu`;
}

function durasi(detik) {
  const j = Math.floor(detik / 3600);
  const m = Math.floor((detik % 3600) / 60);
  if (j >= 24) return `${Math.floor(j / 24)} hari ${j % 24} jam`;
  if (j > 0) return `${j} jam ${m} mnt`;
  return `${m} mnt`;
}

function waktuSampah(t) {
  return t >= S.awalHari ? fJamDetik.format(t) : fTanggalJam.format(t);
}

function pesanGalat(err) {
  const teks = String(err?.message || err || "");
  if (/permission/i.test(teks)) {
    return "Akses ditolak oleh Firebase. Pastikan aturan di database.rules.json sudah di-deploy (bagian .read harus true).";
  }
  return teks || "Terjadi kesalahan tidak dikenal.";
}

// Daftar ID alat, urut alami (tong-2 sebelum tong-10).
function daftarAlat() {
  return Object.keys(S.semua).sort(urutId.compare);
}

// Hanya entri yang benar-benar status alat: ID sesuai pola dan punya cap waktu.
function saringAlat(v) {
  const hasil = {};
  if (v && typeof v === "object") {
    for (const [id, st] of Object.entries(v)) {
      if (POLA_ID.test(id) && st && typeof st === "object" && angka(st.updated_at)) hasil[id] = st;
    }
  }
  return hasil;
}

// Perintah ganti ID yang sah: { "<12 hex>": { id, t, nama?, lokasi? } }
function saringPerintah(v) {
  const hasil = {};
  if (v && typeof v === "object") {
    for (const [seri, p] of Object.entries(v)) {
      if (/^[0-9a-f]{12}$/.test(seri) && p && typeof p.id === "string" && POLA_ID.test(p.id) && angka(p.t)) hasil[seri] = p;
    }
  }
  return hasil;
}

function hrefAlat(id) {
  const p = new URLSearchParams(location.search);
  p.set("alat", id);
  return `?${p.toString()}`;
}
function urlAlat(id) {
  try {
    const u = new URL(location.href);
    if (id) u.searchParams.set("alat", id);
    return u.href;
  } catch {
    return location.href;
  }
}

// ------------------------------------------------------------------ render: bak
// Diagnosa ping dari firmware v1.4+ (status/<id>/<bak>/ping): kenapa bak tidak terbaca.
function teksDiagnosa(d) {
  const pg = d?.ping && typeof d.ping === "object" ? d.ping : null;
  if (!pg) return null;
  const ok = angka(pg.ok) ?? 0;
  const tanpaGema = angka(pg.tanpa_gema) ?? 0;
  const diam = angka(pg.diam) ?? 0;
  const buang = angka(pg.buang) ?? 0;
  const total = ok + tanpaGema + diam + buang;
  if (!total) return null;
  if (diam * 2 > total) return "Sensor tidak menjawab: cek kabel & daya";
  if (buang * 2 > total) return "Bacaan di luar ukuran bak: cek posisi sensor";
  if (tanpaGema * 2 > total) return "Pantulan lemah: cek posisi sensor";
  return null;
}

function renderBak(jenis) {
  const kartu = $(`#kartu-${jenis}`);
  const d = S.status?.[jenis] || null;
  const p = angka(d?.persen);
  const batas = batasPenuh();
  const k = keadaanAlat();

  let tingkat;
  let teks;
  if (p == null) {
    tingkat = "tidak-ada";
    teks = !S.statusDatang ? "Menunggu data" : S.status ? teksDiagnosa(d) ?? "Sensor tidak terbaca" : "Belum ada data";
  } else if (p >= 98) {
    tingkat = "penuh"; teks = "Penuh, segera kosongkan";
  } else if (p >= batas) {
    tingkat = "hampir"; teks = "Hampir penuh";
  } else if (p >= 50) {
    tingkat = "sedang"; teks = "Terisi sebagian";
  } else {
    tingkat = "aman"; teks = p <= 5 ? "Kosong" : "Masih lega";
  }

  kartu.dataset.tingkat = tingkat;
  // abu-abu = angka lama: alat offline / tidak aktif, atau data sudah tua dan masih menunggu status segar
  kartu.classList.toggle("basi", k === "offline" || k === "dipindah" || (k === "menunggu" && S.statusDatang));
  kartu.style.setProperty("--isi", `${p ?? 0}%`);
  kartu.style.setProperty("--batas", `${batas}%`);
  $(".bin", kartu).setAttribute("aria-valuenow", String(p ?? 0));
  $(".bin", kartu).setAttribute("aria-valuetext", p == null ? teks : `${p}% · ${teks}`);
  $('[data-f="persen"]', kartu).textContent = p ?? "—";
  $('[data-f="status"]', kartu).textContent = teks;
  $('[data-f="batas"]', kartu).textContent = `${batas}%`;

  const jarak = angka(d?.jarak_cm);
  const penuh = angka(d?.penuh_cm);
  $('[data-f="jarak"]', kartu).textContent = jarak != null ? `${f1.format(jarak)} cm` : "—";
  $('[data-f="sisa"]', kartu).textContent = jarak != null && penuh != null ? `± ${f1.format(Math.max(0, jarak - penuh))} cm` : "—";
  const n = S.hariIni.filter((x) => x.jenis === jenis).length;
  $('[data-f="hariini"]', kartu).textContent = `${fAngka.format(n)} sampah`;
}

// ------------------------------------------------------------------ render: perangkat
const LABEL_KEADAAN = { menunggu: "Menghubungkan…", galat: "Gagal membaca", kosong: "Belum ada data", dipindah: "Tidak aktif", online: "Online", offline: "Offline" };

function sinyal(rssi) {
  if (rssi == null) return { bar: 0, teks: "—" };
  if (rssi >= -55) return { bar: 4, teks: "Sangat kuat" };
  if (rssi >= -67) return { bar: 3, teks: "Kuat" };
  if (rssi >= -75) return { bar: 2, teks: "Cukup" };
  return { bar: 1, teks: "Lemah" };
}

// versi firmware "1.6" >= maj.min ? (dibandingkan per angka, jadi "1.10" > "1.6")
function versiMinimal(v, maj, min) {
  const m = /^(\d+)\.(\d+)/.exec(typeof v === "string" ? v : "");
  return !!m && (Number(m[1]) > maj || (Number(m[1]) === maj && Number(m[2]) >= min));
}

function teksVersi(v) {
  if (v === "demo") return "Demo (simulasi browser)";
  if (v === "simulator") return "Simulator (laptop)";
  return typeof v === "string" && v ? `SmartBin v${teksPendek(v, 16)}` : "—";
}

const LABEL_ATUR = { hp: "Lewat HP (mode setup)", web: "Dari website (admin)", "config.h": "Bawaan firmware (config.h)" };

function renderPerangkat() {
  const k = keadaanAlat();
  const st = S.status || {};
  const label = LABEL_KEADAAN[k];
  const nama = S.alat ? namaAlat(S.alat) : "";

  $("#pill-online").dataset.state = k;
  $("#pill-online-teks").textContent = label;
  $("#pill-online").dataset.tip = nama ? `${nama}: ${label}` : label;
  $("#kartu-alat").dataset.state = k;
  $("#alat-status").textContent = label;
  $("#alat-nama").textContent = nama || "Perangkat ESP32";
  $("#alat-id").textContent = S.alat || "—";
  const judul = nama ? `SmartBin · ${nama}` : "SmartBin";
  if (document.title !== judul) document.title = judul;

  const t = angka(st.updated_at);
  $("#alat-update").textContent = t ? `${relatif(t)} · ${fJamDetik.format(t)}` : "—";

  // baterai
  const bat = st.baterai && typeof st.baterai === "object" ? st.baterai : null;
  const bp = angka(bat?.persen);
  const bv = angka(bat?.volt);
  const lemah = bp != null && bp <= batasBaterai();
  const tingkatBat = bp == null ? "tidak-ada" : bp <= 10 ? "kritis" : lemah ? "lemah" : "baik";
  for (const el of [$("#pill-baterai"), $("#alat-baterai")]) {
    el.dataset.tingkat = tingkatBat;
    el.style.setProperty("--lvl", `${bp ?? 0}%`);
  }
  $("#pill-baterai-teks").textContent = bp != null ? `${bp}%` : "—";
  $("#pill-baterai").dataset.tip = bp != null ? `Baterai ${bp}%${bv != null ? ` · ${f2.format(bv)} V` : ""}` : "Data baterai belum ada";
  $("#alat-baterai-persen").textContent = bp != null ? `${bp}%` : "—";
  $("#alat-baterai-volt").textContent = bv != null ? `${f2.format(bv)} V` : "";
  $("#alat-baterai-ket").textContent =
    !S.statusDatang ? "Menunggu data" :
    !bat ? "Belum ada data" :
    bat.dipakai === false ? "Sensor baterai tidak dipakai" :
    bp == null ? "Belum terbaca" :
    bp <= 10 ? "Kritis, segera isi ulang" :
    lemah ? "Lemah, segera isi ulang" : "Aman";

  // sinyal & info lain
  const rssi = angka(st.rssi);
  const sg = sinyal(rssi);
  $("#alat-sinyal").dataset.bar = String(sg.bar);
  $("#alat-sinyal-teks").textContent = rssi != null ? `${sg.teks} (${rssi} dBm)` : "—";
  const lokasi = teksPendek(st.lokasi, 80);
  $("#baris-lokasi").hidden = !lokasi;
  $("#alat-lokasi").textContent = lokasi || "—";
  $("#alat-ip").textContent = teksPendek(st.ip, 40) || "—";
  $("#alat-uptime").textContent = angka(st.uptime_s) != null ? durasi(st.uptime_s) : "—";
  $("#alat-versi").textContent = teksVersi(st.versi);
  // nomor seri unit (MAC chip) dan asal pengaturan ID/WiFi, sejak firmware v1.5
  const seri = seriDari(st);
  $("#baris-seri").hidden = !seri;
  $("#alat-seri").textContent = seri || "—";
  const atur = typeof st.pengaturan === "string" && punya(LABEL_ATUR, st.pengaturan) ? LABEL_ATUR[st.pengaturan] : "";
  $("#baris-atur").hidden = !atur;
  $("#alat-atur").textContent = atur || "—";
  // perintah ganti ID dari admin yang belum diambil unit (firmware v1.6)
  const p = k !== "dipindah" ? perintahUntuk(st) : null;
  $("#baris-perintah").hidden = !p;
  // ID dibungkus supaya tidak terpotong di tanda minus ("tong-" / "07")
  // (satu <span> pembungkus: dd di daftar ini flex, jadi teks lepas akan jadi kolom terpisah)
  const htmlPerintah = !p ? "—" : p.id === S.alat ? "Ubah nama/lokasi · menunggu unit"
    : `<span>Ganti ke <span class="id-utuh">${esc(p.id)}</span> · menunggu unit</span>`;
  if ($("#alat-perintah").innerHTML !== htmlPerintah) $("#alat-perintah").innerHTML = htmlPerintah;
  $("#btn-ganti-id").disabled = !S.status;

  const server = $("#alat-server");
  if (MODE_DEMO) { server.textContent = "Mode demo (simulasi)"; server.dataset.ok = "demo"; }
  else if (S.koneksi === true) { server.textContent = "Terhubung ke Firebase"; server.dataset.ok = "ya"; }
  else if (S.koneksi === false) { server.textContent = "Terputus dari Firebase"; server.dataset.ok = "tidak"; }
  else { server.textContent = "Menghubungkan…"; server.dataset.ok = ""; }
}

// ------------------------------------------------------------------ render: daftar alat
// Kartu dibuat ulang hanya saat susunan alat berubah; isinya diganti hanya kalau teksnya berubah,
// supaya kartu yang sedang disorot mouse atau dipilih keyboard tidak ikut terganti tiap detik.
let susunanArmada = null;
const isiArmada = new Map();

function keteranganAlat(st, k, id) {
  const p = k !== "dipindah" ? perintahUntuk(st) : null;
  if (p) {
    const ke = p.id === id ? "ubah nama/lokasi" : `ganti ke ${p.id}`;
    return k === "online" ? { teks: `Menunggu: ${ke}`, tipe: "info" } : { teks: `${LABEL_KEADAAN[k]} · menunggu ${ke}`, tipe: "waspada" };
  }
  if (k === "dipindah") {
    const baru = idPengganti(id, st);
    return { teks: baru ? `Board dipakai sebagai ${namaPengganti(id, baru)}` : LABEL_KEADAAN[k], tipe: "info" };
  }
  if (k === "offline") {
    const t = angka(st?.updated_at);
    return { teks: `Offline sejak ${t >= S.awalHari ? fJam.format(t) : fTanggalJam.format(t)}`, tipe: "bahaya" };
  }
  if (k !== "online") return { teks: LABEL_KEADAAN[k], tipe: "" };
  const batas = batasPenuh(st);
  const penuh = JENIS.filter((j) => (angka(st?.[j]?.persen) ?? 0) >= 98);
  if (penuh.length) return { teks: `Bak ${penuh.join(" & ")} penuh`, tipe: "bahaya" };
  const hampir = JENIS.filter((j) => (angka(st?.[j]?.persen) ?? 0) >= batas);
  if (hampir.length) return { teks: `Bak ${hampir.join(" & ")} hampir penuh`, tipe: "waspada" };
  const bp = angka(st?.baterai?.persen);
  if (bp != null && bp <= batasBaterai(st)) return { teks: `Baterai ${bp <= 10 ? "kritis" : "lemah"}`, tipe: "waspada" };
  return { teks: "Online", tipe: "ok" };
}

function isiKartuAlat(id, st, k) {
  const batas = batasPenuh(st);
  const bak = JENIS.map((j) => {
    const p = angka(st?.[j]?.persen);
    const tingkat = p == null ? "tidak-ada" : p >= 98 ? "penuh" : p >= batas ? "hampir" : "aman";
    return `<span class="ab" data-jenis="${j}" data-tingkat="${tingkat}"><span class="ab-bar" aria-hidden="true"><i style="--isi:${p ?? 0}%"></i></span>`
      + `<span class="ab-teks"><small>${j === "basah" ? "Basah" : "Kering"}</small><b>${p == null ? "—" : `${p}%`}</b></span></span>`;
  }).join("");
  const bp = angka(st?.baterai?.persen);
  const tingkatBat = bp == null ? "tidak-ada" : bp <= 10 ? "kritis" : bp <= batasBaterai(st) ? "lemah" : "baik";
  const lokasi = teksPendek(st?.lokasi, 40);
  const ket = keteranganAlat(st, k, id);
  return `<span class="alat-kepala"><span class="alat-dot" aria-hidden="true"></span><span class="alat-nama">${esc(namaAlat(id, st))}</span>`
    + `<span class="alat-batt" data-tingkat="${tingkatBat}"><span class="batt" aria-hidden="true"><span class="batt-lvl" style="--lvl:${bp ?? 0}%"></span></span>${bp == null ? "—" : `${bp}%`}</span></span>`
    + `<span class="alat-sub">${esc(id)}${lokasi ? ` · ${esc(lokasi)}` : ""}</span>`
    + `<span class="alat-bak">${bak}</span>`
    + `<span class="alat-ket" data-tipe="${ket.tipe}">${esc(ket.teks)}</span>`;
}

function renderArmada() {
  const ids = daftarAlat();
  // Alat dari URL yang belum pernah mengirim data tetap ditampilkan (sebagai "Belum ada data").
  if (S.alat && S.statusDatang && !ids.includes(S.alat)) ids.push(S.alat);
  $("#armada").hidden = ids.length === 0;
  const wadah = $("#armada-daftar");
  const susunan = ids.join(",");
  if (susunan !== susunanArmada) {
    wadah.innerHTML = ids.map((id) => `<a class="alat" data-alat="${id}" href="${esc(hrefAlat(id))}"></a>`).join("");
    susunanArmada = susunan;
    isiArmada.clear();
  }
  let online = 0;
  let offline = 0;
  let tidakAktif = 0;
  let perhatian = 0;
  for (const id of ids) {
    const st = S.semua[id];
    const k = keadaanDari(st, id);
    const ket = keteranganAlat(st, k, id);
    if (k === "online") online += 1;
    if (k === "offline") offline += 1;
    if (k === "dipindah") tidakAktif += 1;
    if (k === "online" && ket.tipe !== "ok") perhatian += 1;
    const el = wadah.querySelector(`[data-alat="${id}"]`);
    if (!el) continue;
    el.dataset.state = k;
    el.dataset.tipe = ket.tipe;
    if (id === S.alat) el.setAttribute("aria-current", "true");
    else el.removeAttribute("aria-current");
    const html = isiKartuAlat(id, st, k);
    if (isiArmada.get(id) !== html) {
      el.innerHTML = html;
      isiArmada.set(id, html);
    }
  }
  const bagian = [`${fAngka.format(ids.length)} alat`, `${fAngka.format(online)} online`];
  if (offline) bagian.push(`${fAngka.format(offline)} offline`);
  if (tidakAktif) bagian.push(`${fAngka.format(tidakAktif)} tidak aktif`);
  if (perhatian) bagian.push(`${fAngka.format(perhatian)} perlu perhatian`);
  $("#armada-ringkas").textContent = bagian.join(" · ");
}

// ------------------------------------------------------------------ render: statistik & log
function renderStatistik() {
  const nb = S.hariIni.filter((x) => x.jenis === "basah").length;
  const nk = S.hariIni.filter((x) => x.jenis === "kering").length;
  const total = nb + nk;
  $("#stat-basah").textContent = fAngka.format(nb);
  $("#stat-kering").textContent = fAngka.format(nk);
  $("#stat-hari").textContent = fAngka.format(total);
  const pb = total ? Math.round((nb / total) * 100) : 0;
  $("#komp-basah").style.width = total ? `${pb}%` : "0%";
  $("#komp-kering").style.width = total ? `${100 - pb}%` : "0%";
  $("#komp-ket").textContent = total ? `${pb}% basah · ${100 - pb}% kering` : "Belum ada sampah hari ini";

  const h = S.hitung || {};
  const tb = angka(h.basah) ?? 0;
  const tk = angka(h.kering) ?? 0;
  $("#stat-total").textContent = fAngka.format(tb + tk);
  $("#stat-total-rinci").textContent = `${fAngka.format(tb)} basah · ${fAngka.format(tk)} kering`;

  const akhir = S.log[0];
  if (akhir && angka(akhir.t)) {
    $("#stat-terakhir").textContent = akhir.jenis === "basah" ? "Basah" : "Kering";
    $("#stat-terakhir").dataset.jenis = akhir.jenis;
    $("#stat-terakhir-waktu").textContent = `${relatif(akhir.t)} · ${waktuSampah(akhir.t)}`;
  } else {
    $("#stat-terakhir").textContent = "—";
    $("#stat-terakhir").dataset.jenis = "";
    $("#stat-terakhir-waktu").textContent = S.logDatang ? "Belum ada sampah tercatat" : "Menunggu data";
  }
}

// Daftar hanya diganti kalau isinya berubah (teks "x detik lalu" diisi terpisah oleh
// segarkanWaktuLog), supaya animasi baris teratas tidak berulang dan daftar tidak berkedip.
let htmlLog = null;
function renderLog() {
  const ol = $("#log");
  const item = S.log.filter((x) => angka(x.t) && (x.jenis === "basah" || x.jenis === "kering"));
  $("#log-kosong").hidden = item.length > 0;
  $("#log-kosong").textContent = S.logDatang || (S.statusDatang && !S.alat) ? "Belum ada sampah yang tercatat." : "Menunggu data…";
  const html = item.map((x) => {
    const lembap = angka(x.lembap);
    const ketLembap = lembap != null && lembap >= 0 && lembap <= 100 ? ` · kelembapan ${Math.round(lembap)}%` : "";
    return `
    <li data-jenis="${x.jenis}">
      <span class="log-ikon" aria-hidden="true"><svg class="i"><use href="#i-${x.jenis === "basah" ? "drop" : "box"}"/></svg></span>
      <span class="log-teks"><b>Sampah ${x.jenis}</b><small>masuk bak ${POSISI[x.jenis]}${ketLembap}</small></span>
      <span class="log-waktu"><time datetime="${new Date(x.t).toISOString()}">${esc(waktuSampah(x.t))}</time><small data-rel="${x.t}"></small></span>
    </li>`;
  }).join("");
  if (html !== htmlLog) {
    ol.innerHTML = html;
    htmlLog = html;
  }
  segarkanWaktuLog();
}

function segarkanWaktuLog() {
  for (const el of $$("#log [data-rel]")) el.textContent = relatif(Number(el.dataset.rel));
}

// ------------------------------------------------------------------ render: peringatan
let htmlPeringatan = "";
function renderPeringatan() {
  const daftar = [];
  for (const pesan of new Set(Object.values(S.galat))) daftar.push(["bahaya", "Gagal membaca data", pesan]);
  if (!MODE_DEMO && S.koneksi === false && Date.now() - S.dimulai > 6000) {
    daftar.push(["waspada", "Browser tidak terhubung ke server", "Cek koneksi internet perangkat ini. Data yang tampil mungkin bukan yang terbaru."]);
  }
  const k = keadaanAlat();
  if (k === "dipindah") {
    const baru = idPengganti(S.alat, S.status);
    const nb = namaPengganti(S.alat, baru);
    const stBaru = S.semua[baru] || {};
    const lewat = stBaru.pengaturan === "web" ? "dari website (admin)" : stBaru.pengaturan === "hp" ? "lewat mode setup HP" : "lewat mode setup HP atau website";
    const kembali = stBaru.ganti_id === true
      ? "pakai tombol Ganti ID unit (admin), atau tahan tombol BOOT 3 detik lalu pilih unit ini lagi di HP"
      : "tahan tombol BOOT 3 detik lalu pilih unit ini lagi di HP";
    daftar.push(["info", `${namaAlat(S.alat)} sedang tidak dipakai`,
      `Board-nya (nomor seri ${seriDari(S.status)}) sekarang dipakai sebagai ${nb} (${baru}), diganti ${lewat}. `
      + `Angka di bawah adalah data terakhir ${S.alat} (${kapanKabar(S.status.updated_at)}). `
      + `Untuk kembali, ${kembali}.`,
      { href: hrefAlat(baru), teks: `Buka ${nb}`, alat: baru }]);
  }
  if (k === "offline") {
    const kapan = kapanKabar(S.status.updated_at);
    if (S.status.versi === "simulator") {
      // data uji dari alat/simulasi-esp32.mjs (mis. sisa --cek), bukan dari ESP32
      daftar.push(["bahaya", "Alat offline", `Data terakhir berasal dari simulator (kabar terakhir ${kapan}), bukan dari ESP32. Angka di bawah adalah data uji. Hapus dengan perintah: node alat/simulasi-esp32.mjs --reset --id ${S.alat} --ya`]);
    } else {
      daftar.push(["bahaya", "Alat offline", `Tidak ada kabar dari ESP32 sejak ${kapan}. Cek baterai dan koneksi WiFi alat. Angka di bawah adalah data terakhir.`]);
    }
  }
  if (k === "kosong" && !MODE_DEMO) {
    if (S.alat && daftarAlat().length) {
      daftar.push(["info", `Belum ada data dari alat ${S.alat}`, `Kalau alat ini memang baru, isi ID_ALAT "${S.alat}" di config.h lalu nyalakan ESP32-nya. Alat lain bisa dipilih di daftar alat.`]);
    } else if (S.alat) {
      daftar.push(["info", `Belum ada data dari alat ${S.alat}`, `Nyalakan ESP32 dengan ID_ALAT "${S.alat}" di config.h. Data akan muncul otomatis tanpa perlu memuat ulang halaman.`,
        { href: "?demo=1", teks: "Lihat contoh tampilan (mode demo)" }]);
    } else {
      daftar.push(["info", "Belum ada data dari alat", "Nyalakan ESP32 dan pastikan config.h sudah diisi. Data akan muncul otomatis tanpa perlu memuat ulang halaman.",
        { href: "?demo=1", teks: "Lihat contoh tampilan (mode demo)" }]);
    }
  }
  const batas = batasPenuh();
  // Unit tidak aktif: bak & baterai dari data lama tidak diperingatkan (board-nya kini dipantau di ID baru).
  for (const j of k === "dipindah" ? [] : JENIS) {
    const p = angka(S.status?.[j]?.persen);
    if (p == null) continue;
    if (p >= 98) daftar.push(["bahaya", `Bak sampah ${j} penuh`, `Bak ${POSISI[j]} sudah ${p}%. Segera kosongkan.`]);
    else if (p >= batas) daftar.push(["waspada", `Bak sampah ${j} hampir penuh`, `Bak ${POSISI[j]} sudah ${p}% (batas peringatan ${batas}%).`]);
  }
  const bp = angka(S.status?.baterai?.persen);
  if (k !== "dipindah" && bp != null && bp <= batasBaterai()) {
    daftar.push([bp <= 10 ? "bahaya" : "waspada", "Baterai lemah", `Sisa baterai ${bp}%. Segera isi ulang atau ganti baterai.`]);
  }

  const ikon = { bahaya: "alert", waspada: "alert", info: "info" };
  // tautan.alat: buka alat itu langsung di halaman ini (lihat pasangDaftarAlat), tanpa memuat ulang
  const html = daftar.map(([tipe, judul, isi, tautan]) => `
    <div class="alert" data-tipe="${tipe}">
      <svg class="i" aria-hidden="true"><use href="#i-${ikon[tipe]}"/></svg>
      <div><b>${esc(judul)}</b><span>${esc(isi)}${tautan ? ` <a href="${esc(tautan.href)}"${tautan.alat ? ` data-alat="${esc(tautan.alat)}"` : ""}>${esc(tautan.teks)}</a>` : ""}</span></div>
    </div>`).join("");
  if (html !== htmlPeringatan) {
    $("#peringatan").innerHTML = html;
    htmlPeringatan = html;
  }
}

// ------------------------------------------------------------------ grafik
const RENTANG = { "6j": 6 * JAM, "24j": 24 * JAM, "7h": 7 * 24 * JAM };

function warna(nama) {
  return getComputedStyle(document.documentElement).getPropertyValue(nama).trim();
}

// Titik label sumbu waktu di jam bulat: tiap 1 jam (6 jam), 4 jam (24 jam), atau tengah malam (7 hari).
function tickWaktu(min, max) {
  const langkahJam = max - min <= 6 * JAM ? 1 : max - min <= 24 * JAM ? 4 : 24;
  const d = new Date(min);
  if (langkahJam === 24) d.setHours(0, 0, 0, 0);
  else d.setMinutes(0, 0, 0);
  while (d.getTime() < min || d.getHours() % langkahJam !== 0) d.setHours(d.getHours() + 1);
  const hasil = [];
  while (d.getTime() <= max && hasil.length < 50) {
    hasil.push(d.getTime());
    d.setHours(d.getHours() + langkahJam);
  }
  return hasil;
}

function buatGrafik() {
  const Chart = window.Chart;
  if (!Chart) {
    $("#grafik-kosong").textContent = "Grafik tidak bisa dimuat (Chart.js gagal diunduh, cek internet).";
    $("#grafik-kosong").hidden = false;
    return;
  }
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  grafik = new Chart($("#grafik"), {
    type: "line",
    data: {
      datasets: [
        { label: "Basah", data: [], borderWidth: 2.25, pointRadius: 0, pointHoverRadius: 4, tension: 0.25 },
        { label: "Kering", data: [], borderWidth: 2.25, pointRadius: 0, pointHoverRadius: 4, tension: 0.25 },
        { label: "Baterai", data: [], borderWidth: 1.5, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 3, tension: 0.25 },
      ],
    },
    options: {
      parsing: false,
      normalized: true,
      animation: false,
      maintainAspectRatio: false,
      spanGaps: false,
      interaction: { mode: "nearest", axis: "x", intersect: false },
      scales: {
        x: {
          type: "linear",
          grid: { display: false },
          border: { display: false },
          afterBuildTicks: (sumbu) => {
            sumbu.ticks = tickWaktu(sumbu.min, sumbu.max).map((value) => ({ value }));
          },
          ticks: {
            maxRotation: 0,
            callback: (v) => (S.rentangMs > 24 * JAM ? fHari.format(v) : fJam.format(v)),
          },
        },
        y: {
          min: 0,
          max: 100,
          border: { display: false },
          ticks: { stepSize: 25, callback: (v) => `${v}%` },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          padding: { x: 12, y: 10 },
          cornerRadius: 12,
          caretSize: 6,
          boxWidth: 8,
          boxHeight: 8,
          boxPadding: 5,
          usePointStyle: true,
          titleFont: { weight: "700", size: 12.5 },
          bodyFont: { weight: "600", size: 12.5 },
          titleMarginBottom: 6,
          callbacks: {
            title: (it) => (it.length ? fTanggalJam.format(it[0].parsed.x) : ""),
            label: (it) => ` ${it.dataset.label}: ${Math.round(it.parsed.y)}%`,
          },
        },
      },
    },
  });
  warnaiGrafik();
}

function warnaiGrafik() {
  if (!grafik) return;
  const [b, k, bat] = grafik.data.datasets;
  b.borderColor = warna("--basah");
  b.backgroundColor = warna("--basah");
  k.borderColor = warna("--kering-garis");
  k.backgroundColor = warna("--kering-garis");
  bat.borderColor = warna("--muted");
  bat.backgroundColor = warna("--muted");
  const sumbu = warna("--muted");
  grafik.options.scales.x.ticks.color = sumbu;
  grafik.options.scales.y.ticks.color = sumbu;
  grafik.options.scales.y.grid = { color: warna("--grid") };
  // Tooltip grafik mengikuti tema (bukan kotak hitam bawaan Chart.js).
  const tip = grafik.options.plugins.tooltip;
  tip.backgroundColor = warna("--surface");
  tip.titleColor = warna("--text");
  tip.bodyColor = warna("--muted");
  tip.borderColor = warna("--line-strong");
  tip.borderWidth = 1;
  grafik.update("none");
}

// Rata-rata per ember waktu (untuk rentang panjang) + putus garis saat alat lama offline.
function olahTitik(titik, emberMs) {
  let baris = titik;
  if (emberMs > 0) {
    const ember = new Map();
    for (const p of titik) {
      const kunci = Math.floor(p.t / emberMs);
      const e = ember.get(kunci) || { t: 0, n: 0, basah: [0, 0], kering: [0, 0], baterai: [0, 0] };
      e.t += p.t; e.n += 1;
      for (const s of ["basah", "kering", "baterai"]) {
        const v = angka(p[s]);
        if (v != null) { e[s][0] += v; e[s][1] += 1; }
      }
      ember.set(kunci, e);
    }
    baris = [...ember.values()].map((e) => ({
      t: Math.round(e.t / e.n),
      basah: e.basah[1] ? e.basah[0] / e.basah[1] : null,
      kering: e.kering[1] ? e.kering[0] / e.kering[1] : null,
      baterai: e.baterai[1] ? e.baterai[0] / e.baterai[1] : null,
    }));
  }
  const celah = Math.max(20 * MENIT, emberMs * 3);
  const hasil = { basah: [], kering: [], baterai: [] };
  let sebelum = null;
  for (const p of baris) {
    if (sebelum != null && p.t - sebelum > celah) {
      for (const s of Object.keys(hasil)) hasil[s].push({ x: sebelum + 1, y: null });
    }
    for (const s of Object.keys(hasil)) hasil[s].push({ x: p.t, y: angka(p[s]) });
    sebelum = p.t;
  }
  return hasil;
}

function renderGrafik() {
  const akhir = sekarang();
  const awal = akhir - S.rentangMs;
  const titik = S.riwayat.filter((p) => angka(p.t) && p.t >= awal).sort((a, b) => a.t - b.t);
  if (!grafik) return; // pesan "Chart.js gagal diunduh" dibiarkan tampil
  const kosong = titik.length < 2;
  const ket = $("#grafik-kosong");
  ket.hidden = !kosong;
  if (kosong) ket.textContent = "Belum ada data riwayat pada rentang ini.";
  const data = olahTitik(titik, S.rentangMs > 24 * JAM ? 20 * MENIT : 0);
  grafik.data.datasets[0].data = data.basah;
  grafik.data.datasets[1].data = data.kering;
  grafik.data.datasets[2].data = data.baterai;
  grafik.options.scales.x.min = awal;
  grafik.options.scales.x.max = akhir;
  grafik.update("none");
}

function terimaRiwayat(arr) {
  S.riwayat = Array.isArray(arr) ? arr : [];
  delete S.galat.riwayat;
  renderGrafik();
}

function tandaiRentang(kunci) {
  for (const b of $$("[data-rentang]")) b.setAttribute("aria-pressed", String(b.dataset.rentang === kunci));
}

function gantiRentang(kunci) {
  S.rentangMs = RENTANG[kunci] || RENTANG["6j"];
  tandaiRentang(kunci);
  simpan("sb-tampilan", { rentang: kunci });
  if (sumber && alatSumber) sumber.setRentang(S.rentangMs, terimaRiwayat);
}

// ------------------------------------------------------------------ notifikasi browser
// Notifikasi berlaku untuk SEMUA alat, bukan hanya yang sedang dibuka.
const PREF_DEFAULT = { penuh: true, baterai: true, offline: true, sampah: false };
let pref = muat("sb-notif-pref", PREF_DEFAULT);
const KUNCI_NOTIF = `sb-notif-alat-${MODE}`;
const STATE_KOSONG = () => ({ basah: 0, kering: 0, baterai: 0, offline: false });
// notifState[id]: level terakhir yang sudah dikabari per alat (supaya tidak diulang setelah reload).
const notifState = (() => {
  const v = muatNilai(KUNCI_NOTIF);
  const hasil = {};
  if (v && typeof v === "object" && !Array.isArray(v)) {
    for (const [id, s] of Object.entries(v)) {
      if (POLA_ID.test(id) && s && typeof s === "object") hasil[id] = { ...STATE_KOSONG(), ...s };
    }
  }
  return hasil;
})();
// notifState dari kunjungan sebelumnya bisa basi (bak dikosongkan, baterai diisi, alat online lagi
// selama halaman tertutup). Tiap nilai dicocokkan sekali dengan bacaan pertama setelah halaman dibuka:
// level hanya diturunkan, tidak pernah dinaikkan, dan tanpa notifikasi.
const sudahDicocokkan = new Set();
function pertamaKali(id, kunci) {
  const k = `${id}|${kunci}`;
  if (sudahDicocokkan.has(k)) return false;
  sudahDicocokkan.add(k);
  return true;
}
let swReg = null;
const notifDidukung = "Notification" in window;

async function daftarServiceWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
  try {
    swReg = await navigator.serviceWorker.register("sw.js");
  } catch (e) {
    console.warn("[SmartBin] Service worker gagal didaftarkan:", e);
  }
}

async function tampilNotif(judul, isi, tag, id = S.alat) {
  if (!notifDidukung || Notification.permission !== "granted") return false;
  const opsi = {
    body: isi,
    icon: "icons/icon-192.png",
    badge: "icons/badge-72.png",
    tag: `smartbin-${tag}`,
    renotify: true,
    data: { url: urlAlat(id) },
  };
  try {
    const reg = swReg || (await navigator.serviceWorker?.getRegistration());
    if (reg) { await reg.showNotification(judul, opsi); return true; }
  } catch (e) {
    console.warn("[SmartBin] showNotification gagal:", e);
  }
  try { new Notification(judul, opsi); return true; } catch { return false; }
}

function evaluasiNotifAlat(id, st) {
  const ada = punya(notifState, id);
  const ns = ada ? notifState[id] : STATE_KOSONG();
  let berubah = false;
  const nama = namaAlat(id, st);
  const batas = batasPenuh(st);

  for (const j of JENIS) {
    const p = angka(st?.[j]?.persen);
    if (p == null) continue;
    const target = p >= 98 ? 2 : p >= batas ? 1 : 0;
    if (pertamaKali(id, j) && (ns[j] || 0) > target) {
      ns[j] = target; // dicocokkan dengan bacaan sekarang
      berubah = true;
    }
    const lama = ns[j] || 0;
    if (target > lama) {
      ns[j] = target;
      berubah = true;
      if (pref.penuh) {
        tampilNotif(
          target === 2 ? `${nama}: bak ${j} PENUH` : `${nama}: bak ${j} hampir penuh`,
          `Bak ${j} (${POSISI[j]}) sudah terisi ${p}%. Segera kosongkan.`,
          `${id}-penuh-${j}`,
          id,
        );
      }
    } else if (lama > 0 && p < batas - 15) {
      ns[j] = 0; // sudah dikosongkan
      berubah = true;
    }
  }

  const bp = angka(st?.baterai?.persen);
  if (bp != null) {
    const bb = batasBaterai(st);
    const target = bp <= 10 ? 2 : bp <= bb ? 1 : 0;
    if (pertamaKali(id, "baterai") && (ns.baterai || 0) > target) {
      ns.baterai = target; // dicocokkan dengan bacaan sekarang
      berubah = true;
    }
    const lama = ns.baterai || 0;
    if (target > lama) {
      ns.baterai = target;
      berubah = true;
      if (pref.baterai) tampilNotif(`${nama}: baterai ${target === 2 ? "kritis" : "lemah"}`, `Sisa baterai ${bp}%. Segera isi ulang.`, `${id}-baterai`, id);
    } else if (lama > 0 && bp > bb + 10) {
      ns.baterai = 0;
      berubah = true;
    }
  }

  const k = keadaanDari(st, id); // "dipindah" (board kini dipakai ID lain) tidak memicu notifikasi offline
  // Dicocokkan pada keadaan pasti pertama (online/offline), yang bisa datang setelah snapshot pertama
  // karena keadaan "menunggu". Alat sudah online lagi selama halaman tertutup: tanpa "online lagi".
  if ((k === "online" || k === "offline") && pertamaKali(id, "offline")) {
    if (k === "online" && ns.offline) {
      ns.offline = false;
      berubah = true;
    }
  }
  if (k === "offline" && !ns.offline) {
    ns.offline = true;
    berubah = true;
    if (pref.offline) tampilNotif(`${nama} offline`, `Tidak ada kabar dari alat sejak ${kapanKabar(st.updated_at)}. Cek baterai dan WiFi.`, `${id}-offline`, id);
  } else if (k === "online" && ns.offline) {
    ns.offline = false;
    berubah = true;
    if (pref.offline) tampilNotif(`${nama} online lagi`, "Alat kembali mengirim data.", `${id}-offline`, id);
  }

  if (berubah && !ada) notifState[id] = ns;
  return berubah;
}

function evaluasiNotif() {
  if (!S.statusDatang) return;
  let berubah = false;
  for (const id of daftarAlat()) {
    if (evaluasiNotifAlat(id, S.semua[id])) berubah = true;
  }
  // Alat yang sudah dihapus dari database tidak perlu diingat lagi.
  for (const id of Object.keys(notifState)) {
    if (!punya(S.semua, id)) {
      delete notifState[id];
      berubah = true;
    }
  }
  if (berubah) simpan(KUNCI_NOTIF, notifState);
}

function renderIzin() {
  const el = $("#izin-status");
  const btn = $("#btn-izin");
  if (!notifDidukung) {
    el.textContent = "Browser ini tidak mendukung notifikasi. Di iPhone, pasang dulu website ke layar utama (Share > Add to Home Screen).";
    el.dataset.ok = "tidak";
    btn.hidden = true;
    return;
  }
  const izin = Notification.permission;
  el.dataset.ok = izin === "granted" ? "ya" : izin === "denied" ? "tidak" : "";
  el.textContent =
    izin === "granted" ? "Notifikasi browser aktif di perangkat ini." :
    izin === "denied" ? "Notifikasi diblokir. Buka pengaturan situs di browser (ikon gembok di address bar) lalu izinkan Notifikasi." :
    "Notifikasi belum diizinkan di perangkat ini.";
  btn.hidden = izin !== "default";
}

// ------------------------------------------------------------------ toast
let timerToast = 0;
function toast(pesan) {
  const el = $("#toast");
  el.textContent = pesan;
  el.classList.add("tampil");
  clearTimeout(timerToast);
  timerToast = setTimeout(() => el.classList.remove("tampil"), 3200);
}

// ------------------------------------------------------------------ tema
function temaEfektif() {
  const t = document.documentElement.dataset.theme;
  if (t === "light" || t === "dark") return t;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function renderTombolTema() {
  const gelap = temaEfektif() === "dark";
  $("#btn-tema use").setAttribute("href", gelap ? "#i-sun" : "#i-moon");
  $("#btn-tema").setAttribute("aria-label", gelap ? "Pakai tema terang" : "Pakai tema gelap");
  $("#btn-tema").dataset.tip = gelap ? "Tema terang" : "Tema gelap";
  // Warna bilah judul (jendela aplikasi Windows / browser HP) mengikuti latar halaman.
  const w = warna("--bg");
  if (w) $('meta[name="theme-color"]').setAttribute("content", w);
}

// ------------------------------------------------------------------ dialog notifikasi
function pasangDialog() {
  const dlg = $("#dlg-notif");
  $("#btn-notif").addEventListener("click", () => {
    renderIzin();
    $("#batas-info").textContent = `${batasPenuh()}%`;
    $("#batas-baterai-info").textContent = `${batasBaterai()}%`;
    dlg.showModal();
  });
  $("#btn-tutup-dlg").addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });

  for (const input of $$("#dlg-notif input[type=checkbox][name]")) {
    input.checked = !!pref[input.name];
    input.addEventListener("change", () => {
      pref = { ...pref, [input.name]: input.checked };
      simpan("sb-notif-pref", pref);
    });
  }

  $("#btn-izin").addEventListener("click", async () => {
    if (!notifDidukung) return;
    const hasil = await Notification.requestPermission();
    if (hasil === "granted" && !swReg) await daftarServiceWorker();
    renderIzin();
    if (hasil === "granted") tampilNotif("Notifikasi aktif", "Kamu akan diberi tahu saat bak hampir penuh, baterai lemah, atau alat offline.", "tes");
  });

  $("#btn-tes-browser").addEventListener("click", async () => {
    const ok = await tampilNotif("Tes notifikasi", "Notifikasi browser SmartBin berjalan.", "tes");
    toast(ok ? "Notifikasi tes dikirim." : "Belum bisa: izinkan notifikasi dulu.");
  });

  // ntfy (notifikasi HP walau browser ditutup)
  const topik = String(CONFIG.ntfyTopik || "").trim();
  const server = String(CONFIG.ntfyServer || "https://ntfy.sh").replace(/\/+$/, "");
  const topikSiap = topik && !/GANTI/i.test(topik);
  $("#ntfy-topik").textContent = topikSiap ? topik : "belum diatur di js/config.js";
  $("#ntfy-link").href = topikSiap ? `${server}/${encodeURIComponent(topik)}` : "https://ntfy.sh";
  $("#btn-salin-topik").disabled = !topikSiap;
  $("#btn-tes-hp").disabled = !topikSiap;
  $("#btn-salin-topik").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(topik); toast("Nama topik disalin."); } catch { toast(`Topik: ${topik}`); }
  });
  $("#btn-tes-hp").addEventListener("click", async () => {
    try {
      const r = await fetch(`${server}/${encodeURIComponent(topik)}`, {
        method: "POST",
        body: "Tes dari dashboard. Kalau pesan ini muncul di HP, notifikasi sudah siap.",
        headers: { Title: "Tes notifikasi SmartBin", Tags: "wastebasket" },
      });
      toast(r.ok ? "Terkirim. Cek aplikasi ntfy di HP." : `Gagal mengirim (HTTP ${r.status}).`);
    } catch {
      toast("Gagal menghubungi ntfy. Cek koneksi internet.");
    }
  });
}

// ------------------------------------------------------------------ panel demo
let segarTombolDemo = () => {};
function pasangDemo() {
  $("#demo-bar").hidden = false;
  if (!configBelumDiisi) {
    // config sudah diisi, demo dipaksa lewat ?demo=1: tawarkan jalan kembali ke data asli
    $("#demo-teks-config").hidden = true;
    $("#demo-teks-paksa").hidden = false;
  }
  $("#demo-panel").hidden = false;
  const aksi = sumber.aksi;
  segarTombolDemo = () => {
    const k = aksi.keadaan();
    $('[data-aksi="offline"]').setAttribute("aria-pressed", String(k.offline));
    $('[data-aksi="baterai"]').setAttribute("aria-pressed", String(k.bateraiLemah));
    $('[data-aksi="auto"]').setAttribute("aria-pressed", String(k.auto));
    $("#demo-alat").textContent = S.alat ? `${namaAlat(S.alat)} (${S.alat})` : "—";
  };
  $("#demo-panel").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-aksi]");
    if (!b) return;
    const k = aksi.keadaan();
    switch (b.dataset.aksi) {
      case "tambah-basah":
      case "tambah-kering":
        if (!aksi.tambah(b.dataset.aksi.slice(7))) toast("Alat sedang offline (simulasi), sampah tidak terkirim.");
        break;
      case "kosongkan":
        if (!aksi.kosongkan()) toast("Alat sedang offline (simulasi).");
        break;
      case "offline": aksi.setOffline(!k.offline); break;
      case "baterai": aksi.setBateraiLemah(!k.bateraiLemah); break;
      case "auto": aksi.setAuto(!k.auto); break;
      case "tambah-alat": {
        const id = aksi.tambahAlat();
        toast(id ? `Alat baru dengan ID ${id} muncul di daftar alat.` : "Mode demo dibatasi 12 alat.");
        break;
      }
      default: break;
    }
    segarTombolDemo();
    renderSemua();
    renderArmada();
  });
  segarTombolDemo();
}

// ------------------------------------------------------------------ ganti ID unit (admin, firmware v1.6)
// Admin menulis perintah ke /<akar>/perintah/<seri> (admin.js, lewat REST). Unit mengeceknya tiap 20 detik,
// menyimpan identitas baru di flash, menghapus perintahnya, lalu mulai ulang. Website hanya mengikuti
// tanda-tandanya dari data publik: perintah hilang = diterima unit; status ID baru dengan nomor seri sama
// dan uptime yang dimulai setelah perintah dikirim = selesai.
let adminApi = null;
const G = { id: null, seri: "", tahap: "", proses: null };
const BATAS_TUNGGU_MS = 2 * MENIT;
const fokusOtomatis = matchMedia("(pointer: fine)").matches; // di HP: jangan langsung membuka keyboard

async function ambilAdmin() {
  if (!adminApi) adminApi = MODE_DEMO ? sumber.admin : (await import("./admin.js")).buatAdminFirebase(CONFIG);
  return adminApi;
}

function tampilPesan(el, tipe, html) {
  el.dataset.tipe = tipe;
  el.innerHTML = html;
  el.hidden = false;
}

function tampilTahap(nama) {
  G.tahap = nama;
  for (const el of $$("#dlg-ganti .ganti-tahap")) el.hidden = el.id !== `ganti-${nama}`;
}

const lamaTunggu = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function renderUnitGanti() {
  const st = G.id ? S.semua[G.id] : null;
  const el = $("#ganti-unit");
  el.hidden = !st;
  if (!st) return;
  const seri = seriDari(st);
  const k = keadaanDari(st, G.id);
  const html = `<b>${esc(namaAlat(G.id, st))}</b><small>ID sekarang ${esc(G.id)}${seri ? ` · nomor seri ${esc(seri)}` : ""} · ${esc(LABEL_KEADAAN[k])}</small>`;
  if (el.innerHTML !== html) el.innerHTML = html;
}

function bukaGanti() {
  const dlg = $("#dlg-ganti");
  // perintah berlaku untuk board-nya, jadi yang dipakai adalah ID tempat board itu aktif sekarang
  G.id = S.alat ? idPengganti(S.alat) || S.alat : null;
  const st = G.id ? S.semua[G.id] : null;
  G.seri = kunciSeri(st);
  renderUnitGanti();
  const alasan = (teks) => {
    $("#ganti-alasan").textContent = teks;
    tampilTahap("tidak-bisa");
  };
  if (G.proses && G.proses.seri === G.seri) {
    tampilTahap("proses");
    renderProses();
  } else if (!st) {
    alasan("Pilih unit yang sudah pernah mengirim data.");
  } else if (!G.seri) {
    alasan(`Nomor seri unit ${G.id} tidak diketahui (firmware sebelum v1.5 atau data simulator), jadi perintah tidak bisa dialamatkan ke unit ini. ID-nya hanya bisa diganti lewat config.h.`);
  } else if (st.ganti_id !== true && versiMinimal(st.versi, 1, 6)) {
    alasan(`Fitur ganti ID dari website dimatikan di firmware unit ${G.id} (INTERVAL_PERINTAH_MS 0 di config.h). Hapus baris itu lalu upload ulang, atau ganti ID lewat mode setup HP (tahan tombol BOOT 3 detik).`);
  } else if (st.ganti_id !== true) {
    alasan(`Unit ${G.id} masih memakai ${teksVersi(st.versi)} yang belum bisa menerima perintah dari website. Upload firmware v1.6 sekali lewat USB; setelah unit online lagi, tombol ini bisa dipakai. Sementara itu, ID bisa diganti lewat mode setup HP (tahan tombol BOOT 3 detik).`);
  } else if (!adminApi?.email) {
    tampilTahap("masuk");
    siapkanMasuk();
  } else {
    tampilTahap("isi");
    siapkanIsi();
  }
  if (!dlg.open) dlg.showModal();
  if (fokusOtomatis) {
    if (G.tahap === "masuk") ($("#admin-email").value ? $("#admin-sandi") : $("#admin-email")).focus();
    else if (G.tahap === "isi") $("#ganti-id").focus();
  }
}

function siapkanMasuk() {
  $("#masuk-pesan").hidden = true;
  if (MODE_DEMO) $("#masuk-ket").textContent = "Mode demo: email dan password apa saja diterima. Di website asli hanya akun admin yang dibuat pemilik proyek di Firebase Console.";
}

async function kirimMasuk(e) {
  e.preventDefault();
  const email = $("#admin-email").value.trim();
  const sandi = $("#admin-sandi").value;
  const el = $("#masuk-pesan");
  $("#admin-email").setAttribute("aria-invalid", String(!email));
  $("#admin-sandi").setAttribute("aria-invalid", String(!sandi));
  if (!email || !sandi) {
    tampilPesan(el, "galat", "Isi email dan password akun admin.");
    return;
  }
  const b = $("#btn-masuk");
  b.disabled = true;
  b.textContent = "Memeriksa…";
  try {
    const api = await ambilAdmin();
    await api.masuk(email, sandi);
    $("#admin-sandi").value = "";
    el.hidden = true;
    toast("Masuk sebagai admin.");
    tampilTahap("isi");
    siapkanIsi();
    if (fokusOtomatis) $("#ganti-id").focus();
  } catch (err) {
    let html = `<p>${esc(err?.message || err)}</p>`;
    if (err?.uid) {
      html += `<p>UID akun ini: <code>${esc(err.uid)}</code><button type="button" class="mini" data-salin="${esc(err.uid)}" aria-label="Salin UID" data-tip="Salin"><svg class="i" aria-hidden="true"><use href="#i-copy"/></svg></button></p>`
        + `<p>Pemilik proyek perlu menambahkan <code>admin/${esc(err.uid)}</code> bernilai <code>true</code> di Firebase Console → Realtime Database → Data, lalu masuk lagi.</p>`;
    }
    tampilPesan(el, "galat", html);
  } finally {
    b.disabled = false;
    b.textContent = "Masuk";
  }
}

function siapkanIsi() {
  $("#admin-nama").textContent = adminApi?.email || "—";
  const st = S.semua[G.id] || {};
  // isi awal = identitas sekarang; admin tinggal mengubah yang perlu
  $("#ganti-id").value = G.id || "";
  $("#ganti-nama").value = teksPendek(st.nama, 40);
  $("#ganti-lokasi").value = teksPendek(st.lokasi, 60);
  segarPilihanUnit();
  cekIsian(false);
}

function segarPilihanUnit() {
  const id = $("#ganti-id").value.trim();
  for (const b of $$("#ganti-isi [data-unit]")) {
    b.setAttribute("aria-pressed", String(id === `tong-${b.dataset.unit.padStart(2, "0")}`));
  }
}

// Periksa isian. akhir = saat tombol kirim ditekan (pesan "belum diisi/belum diubah" baru muncul di sini).
function cekIsian(akhir) {
  const inId = $("#ganti-id");
  const id = inId.value.trim();
  const nama = teksPendek($("#ganti-nama").value, 40);
  const lokasi = teksPendek($("#ganti-lokasi").value, 60);
  const el = $("#isi-pesan");
  const stNow = S.semua[G.id] || {};
  const salah = (teks) => {
    inId.setAttribute("aria-invalid", "true");
    tampilPesan(el, "galat", esc(teks));
    return { ok: false };
  };
  inId.removeAttribute("aria-invalid");
  if (!id) {
    if (akhir) return salah("Isi ID unit baru, atau pilih Unit 1–4.");
    el.hidden = true;
    return { ok: false };
  }
  if (!POLA_ID.test(id)) return salah("ID hanya boleh huruf kecil, angka, dan tanda minus (maks. 32 karakter), dan tidak diawali tanda minus.");
  if (id === "auto") return salah("ID auto hanya bisa dipakai lewat config.h. Isi ID lengkap, mis. tong-05.");
  const lain = S.semua[id];
  const seriLain = kunciSeri(lain);
  if (lain && seriLain && seriLain !== G.seri && keadaanDari(lain, id) === "online") {
    return salah(`ID ${id} sedang dipakai unit lain yang online (nomor seri ${seriDari(lain)}). Pilih ID lain.`);
  }
  const sama = id === G.id && nama === teksPendek(stNow.nama, 40) && lokasi === teksPendek(stNow.lokasi, 60);
  if (sama && akhir) {
    tampilPesan(el, "galat", "Belum ada yang diubah.");
    return { ok: false };
  }
  // keterangan (tidak menghalangi)
  const ket = [];
  if (id === G.id) ket.push(`ID tetap ${esc(id)}; hanya nama/lokasi yang diubah. Unit tetap mulai ulang sebentar.`);
  else if (lain && seriLain === G.seri) ket.push(`Kembali ke ID lama: hitungan dan riwayat ${esc(id)} dilanjutkan.`);
  else if (lain && seriLain) ket.push(`ID ${esc(id)} pernah dipakai unit lain (nomor seri ${esc(seriDari(lain))}, kabar terakhir ${esc(kapanKabar(lain.updated_at))}). Hitungan dan riwayatnya akan dilanjutkan unit ini.`);
  else if (lain) ket.push(`ID ${esc(id)} sudah punya data (hitungan dan riwayatnya akan dilanjutkan unit ini).`);
  else ket.push(`ID baru: hitungan ${esc(id)} mulai dari 0. Data ${esc(G.id)} tetap tersimpan.`);
  if (keadaanDari(stNow, G.id) !== "online") ket.push("Unit sedang tidak online: perintah menunggu sampai unit online lagi.");
  const tunggu = S.perintah[G.seri];
  if (tunggu) ket.push(`Perintah sebelumnya (${tunggu.id === G.id ? "ubah nama/lokasi" : `ganti ke ${esc(tunggu.id)}`}) belum diambil unit dan akan ditimpa.`);
  tampilPesan(el, "info", ket.map((x) => `<p>${x}</p>`).join(""));
  return { ok: !sama, id, nama, lokasi };
}

async function kirimGanti(e) {
  e.preventDefault();
  const h = cekIsian(true);
  if (!h.ok) return;
  const b = $("#btn-kirim-ganti");
  b.disabled = true;
  b.textContent = "Mengirim…";
  try {
    const api = await ambilAdmin();
    const { t } = await api.kirim(G.seri, { id: h.id, nama: h.nama, lokasi: h.lokasi });
    const st = S.semua[G.id];
    G.proses = {
      seri: G.seri, dari: G.id, id: h.id, t: t || sekarang(), mulai: Date.now(),
      online: keadaanDari(st, G.id) === "online", dilihat: false, diambil: false, selesai: false, diganti: false,
    };
    tampilTahap("proses");
    cekProses();
    renderProses();
    renderArmada();
  } catch (err) {
    if (err?.kode === "sesi") {
      tampilTahap("masuk");
      siapkanMasuk();
      tampilPesan($("#masuk-pesan"), "galat", esc(err.message));
    } else {
      tampilPesan($("#isi-pesan"), "galat", esc(err?.message || err));
    }
  } finally {
    b.disabled = false;
    b.textContent = "Kirim ke unit";
  }
}

// Ikuti perintah yang sedang berjalan dari data terbaru (dipanggil saat data datang dan tiap detik).
function cekProses() {
  const p = G.proses;
  if (!p || p.selesai) return;
  const cmd = S.perintah[p.seri];
  if (cmd && cmd.id === p.id && Math.abs(cmd.t - p.t) < 2 * MENIT && !p.dilihat) {
    p.dilihat = true;
    p.t = cmd.t; // cap waktu server yang tepat
  } else if (cmd && p.dilihat && cmd.t !== p.t) {
    p.diganti = true; // ditimpa perintah lain
  } else if (!cmd && p.dilihat) {
    p.diambil = true;
  }
  const st = S.semua[p.id];
  const u = angka(st?.updated_at);
  const up = angka(st?.uptime_s);
  // board yang sama, mulai menyala setelah perintah dikirim (toleransi 5 detik)
  if (st && kunciSeri(st) === p.seri && u && u > p.t && up != null && u - up * 1000 >= p.t - 5000) {
    p.diambil = true;
    p.selesai = true;
    p.waktuSelesai = Date.now();
    if (G.seri === p.seri) {
      G.id = p.id; // judul dialog menampilkan unit di ID barunya
      if ($("#dlg-ganti").open) renderUnitGanti();
    }
    toast(`${namaAlat(p.id, st)} (${p.id}) sudah aktif.`);
    // dashboard ikut pindah ke ID baru kalau sedang membuka unit ini
    if (S.alat === p.dari && p.id !== p.dari) bukaAlat(p.id, { olehPengguna: true });
  }
}

function renderProses() {
  const p = G.proses;
  if (!p) return;
  const lewat = Date.now() - p.mulai;
  const habis = !p.selesai && lewat > BATAS_TUNGGU_MS;
  const langkah = (nama, s) => { $(`#ganti-proses [data-langkah="${nama}"]`).dataset.s = s; };
  langkah("kirim", "ok");
  langkah("ambil", p.diambil ? "ok" : p.diganti ? "gagal" : habis ? "gagal" : "jalan");
  langkah("nyala", p.selesai ? "ok" : !p.diambil ? "" : habis ? "gagal" : "jalan");
  $("#proses-nyala").textContent = p.id === p.dari ? "Unit menyala lagi dengan nama/lokasi baru" : `Unit menyala lagi sebagai ${p.id}`;
  $("#proses-waktu").textContent = p.selesai ? `Selesai dalam ${lamaTunggu(p.waktuSelesai - p.mulai)}` : `Menunggu ${lamaTunggu(lewat)}`;
  const el = $("#proses-pesan");
  if (p.selesai) {
    tampilPesan(el, "ok", `${esc(namaAlat(p.id))} sekarang aktif sebagai <b>${esc(p.id)}</b>.`);
  } else if (p.diganti) {
    tampilPesan(el, "waspada", "Perintah ini sudah ditimpa perintah lain dari admin.");
  } else if (habis && !p.diambil) {
    tampilPesan(el, "waspada", "<p>Unit belum mengambil perintah setelah 2 menit.</p><p>Pastikan unit menyala, tersambung WiFi, dan sudah memakai firmware v1.6. Perintah tetap menunggu dan dijalankan begitu unit online, atau batalkan di bawah.</p>");
  } else if (habis) {
    tampilPesan(el, "waspada", `Unit sudah menerima perintah dan mulai ulang, tapi belum mengirim kabar sebagai ${esc(p.id)}. Cek WiFi unit.`);
  } else if (!p.online) {
    tampilPesan(el, "info", "Unit sedang tidak online. Perintah dijalankan begitu unit online lagi; dialog ini boleh ditutup.");
  } else {
    el.hidden = true;
  }
  $("#btn-batal-perintah").hidden = p.selesai || p.diambil || p.diganti;
  $("#btn-selesai-ganti").hidden = !p.selesai;
  $("#btn-tutup-proses").hidden = p.selesai;
}

async function batalGanti() {
  const p = G.proses;
  if (!p) return;
  const b = $("#btn-batal-perintah");
  b.disabled = true;
  try {
    const api = await ambilAdmin();
    await api.batal(p.seri);
    G.proses = null;
    toast("Perintah dibatalkan.");
    renderArmada();
    renderPerangkat();
    if (api.email) {
      tampilTahap("isi");
      siapkanIsi();
    } else {
      tampilTahap("masuk");
      siapkanMasuk();
    }
  } catch (err) {
    tampilPesan($("#proses-pesan"), "galat", esc(err?.message || err));
  } finally {
    b.disabled = false;
  }
}

function pasangGanti() {
  const dlg = $("#dlg-ganti");
  $("#btn-ganti-id").addEventListener("click", bukaGanti);
  const tutup = () => dlg.close();
  $("#btn-tutup-ganti").addEventListener("click", tutup);
  for (const b of $$("#dlg-ganti [data-tutup-ganti]")) b.addEventListener("click", tutup);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => {
    if (G.proses?.selesai) G.proses = null; // dibuka lagi = mulai dari formulir
  });
  dlg.addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-salin]");
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.salin); toast("UID disalin."); } catch { toast(`UID: ${b.dataset.salin}`); }
  });
  $("#ganti-masuk").addEventListener("submit", kirimMasuk);
  $("#ganti-isi").addEventListener("submit", kirimGanti);
  $("#btn-lihat-sandi").addEventListener("click", () => {
    const inp = $("#admin-sandi");
    const lihat = inp.type === "password";
    inp.type = lihat ? "text" : "password";
    $("#btn-lihat-sandi").setAttribute("aria-pressed", String(lihat));
    $("#btn-lihat-sandi").setAttribute("aria-label", lihat ? "Sembunyikan password" : "Tampilkan password");
  });
  for (const inp of [$("#admin-email"), $("#admin-sandi")]) inp.addEventListener("input", () => inp.removeAttribute("aria-invalid"));
  $("#btn-keluar-admin").addEventListener("click", async () => {
    (await ambilAdmin()).keluar();
    toast("Keluar dari akun admin.");
    tampilTahap("masuk");
    siapkanMasuk();
  });
  $("#btn-batal-perintah").addEventListener("click", batalGanti);
  // ID: huruf besar jadi kecil, spasi/titik/garis bawah jadi "-" (sama seperti firmware), posisi kursor tetap
  $("#ganti-id").addEventListener("input", () => {
    const inp = $("#ganti-id");
    const v = inp.value;
    const n = v.toLowerCase().replace(/[ _.]/g, "-");
    if (n !== v) {
      const pos = inp.selectionStart;
      inp.value = n;
      inp.setSelectionRange(pos, pos);
    }
    segarPilihanUnit();
    cekIsian(false);
  });
  for (const id of ["#ganti-nama", "#ganti-lokasi"]) $(id).addEventListener("input", () => cekIsian(false));
  for (const b of $$("#ganti-isi [data-unit]")) {
    b.addEventListener("click", () => {
      const n = Number(b.dataset.unit);
      const id = `tong-${String(n).padStart(2, "0")}`;
      const lain = S.semua[id];
      $("#ganti-id").value = id;
      // ID yang sudah pernah ada: pakai nama/lokasi terakhirnya (mis. kembali ke tong-01)
      $("#ganti-nama").value = teksPendek(lain?.nama, 40) || `SmartBin ${n}`;
      if (lain) $("#ganti-lokasi").value = teksPendek(lain.lokasi, 60);
      segarPilihanUnit();
      cekIsian(false);
    });
  }
}

// ------------------------------------------------------------------ pilih alat
// Buka satu alat: angka, log, dan grafik di halaman berganti ke alat itu.
function bukaAlat(id, { olehPengguna = false } = {}) {
  S.alat = id || null;
  S.status = S.alat && punya(S.semua, S.alat) ? S.semua[S.alat] : null;
  if (olehPengguna) {
    asalPilihan = "pengguna";
    simpan(KUNCI_ALAT, S.alat);
    try {
      const u = new URL(location.href);
      u.searchParams.set("alat", S.alat);
      history.replaceState(history.state, "", u);
    } catch { /* abaikan: URL hanya kenyamanan */ }
  }
  if (sumber && alatSumber !== S.alat) {
    alatSumber = S.alat;
    S.hitung = null;
    S.log = [];
    S.logDatang = false;
    S.hariIni = [];
    S.riwayat = [];
    for (const bagian of ["hitung", "sampah", "riwayat"]) delete S.galat[bagian];
    sumber.pilih(S.alat);
    sumber.mulaiHariIni(S.awalHari, terimaHariIni);
    sumber.setRentang(S.rentangMs, terimaRiwayat);
  }
  segarTombolDemo();
  renderSemua();
  renderLog();
  renderGrafik();
  renderArmada();
}

function pasangDaftarAlat() {
  const klik = (e) => {
    const a = e.target.closest?.("a[data-alat]");
    // Ctrl/Shift/klik tengah: biarkan browser membuka alat di tab baru.
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || (e.button ?? 0) !== 0) return;
    e.preventDefault();
    if (a.dataset.alat !== S.alat || asalPilihan !== "pengguna") bukaAlat(a.dataset.alat, { olehPengguna: true });
  };
  $("#armada-daftar").addEventListener("click", klik);
  $("#peringatan").addEventListener("click", klik); // tombol "Buka <unit baru>" pada unit yang tidak aktif
}

// ------------------------------------------------------------------ siklus
function renderSemua() {
  for (const j of JENIS) renderBak(j);
  renderPerangkat();
  renderStatistik();
  renderPeringatan();
}

let detikKe = 0;
function detik() {
  cekBangun();
  detikKe += 1;
  const awal = awalHariIni();
  if (awal !== S.awalHari) {
    // ganti hari: hitungan "hari ini" mulai dari nol lagi
    S.awalHari = awal;
    S.hariIni = [];
    if (alatSumber) sumber.mulaiHariIni(awal, terimaHariIni);
  }
  renderSemua();
  renderArmada();
  segarkanWaktuLog();
  evaluasiNotif();
  if (detikKe % 30 === 0) renderGrafik();
  if (G.proses) {
    cekProses();
    if (G.tahap === "proses" && $("#dlg-ganti").open) renderProses();
  }
}

function terimaHariIni(arr) {
  S.hariIni = (Array.isArray(arr) ? arr : []).filter((x) => angka(x.t) && x.t >= S.awalHari);
  for (const j of JENIS) renderBak(j);
  renderStatistik();
}

function notifSampahBaru(x) {
  // Hanya sampah yang benar-benar baru masuk (bukan data lama yang baru terbaca).
  if (!pref.sampah || !x || !angka(x.t) || sekarang() - x.t > 2 * MENIT) return;
  tampilNotif(`${namaAlat(S.alat)}: sampah ${x.jenis} masuk`, `Masuk ke bak ${POSISI[x.jenis]} pukul ${fJam.format(x.t)}.`, `${S.alat}-sampah`);
}

const handler = {
  // Status semua alat sekaligus: { "tong-01": {...}, "tong-02": {...} }
  semua(v) {
    cekBangun(); // pesan yang tertahan selama sleep bisa datang sebelum tick pertama
    S.semua = saringAlat(v);
    S.statusDatang = true;
    if (S.tungguSnapshot) S.tungguSejak = 0; // status segar dari server setelah tersambung
    delete S.galat.status;
    // Belum ada alat yang dibuka, atau alat pilihan otomatis/tersimpan sudah tidak ada:
    // buka alat pertama (atau tidak ada, kalau database masih kosong).
    // Alat dari URL dibiarkan (mungkin memang belum pernah menyala).
    const hilang = S.alat && !punya(S.semua, S.alat) && asalPilihan !== "url";
    if (!S.alat || hilang) {
      // utamakan alat yang board-nya masih aktif di ID itu (bukan yang sudah dipindah ke ID lain)
      const ids = daftarAlat();
      const pertama = ids.find((id) => !idPengganti(id)) || ids[0] || null;
      if (pertama || hilang) {
        asalPilihan = "otomatis";
        bukaAlat(pertama);
      }
    } else if (asalPilihan === "otomatis") {
      // Pilihan otomatis ikut board-nya: board yang diganti ID lewat HP (mis. tong-01 -> tong-02)
      // langsung tampil dengan ID barunya. Pilihan pengguna, URL, atau yang tersimpan tidak diubah;
      // di sana muncul info "sedang tidak dipakai" dengan tombol untuk membuka ID baru.
      const baru = idPengganti(S.alat);
      if (baru) bukaAlat(baru);
    }
    S.status = S.alat && punya(S.semua, S.alat) ? S.semua[S.alat] : null;
    renderSemua();
    renderLog(); // teks "belum ada sampah" saat belum ada alat sama sekali
    renderArmada();
    segarTombolDemo();
    evaluasiNotif();
    if (G.proses) cekProses();
    if ($("#dlg-ganti").open) {
      renderUnitGanti();
      if (G.tahap === "proses") renderProses();
    }
  },
  // Perintah ganti ID yang belum diambil unit: { "<seri>": { id, nama, lokasi, t } }
  perintah(v) {
    S.perintah = saringPerintah(v);
    cekProses();
    renderPerangkat();
    renderArmada();
    if (G.tahap === "proses" && $("#dlg-ganti").open) renderProses();
  },
  hitung(v) {
    S.hitung = v && typeof v === "object" ? v : null;
    delete S.galat.hitung;
    renderStatistik();
  },
  log(arr) {
    const sebelum = S.log[0]?.id;
    S.log = Array.isArray(arr) ? arr : [];
    if (S.logDatang && S.log[0] && S.log[0].id !== sebelum) notifSampahBaru(S.log[0]);
    S.logDatang = true;
    delete S.galat.sampah;
    renderLog();
    renderStatistik();
  },
  koneksi(ok) {
    cekBangun();
    if (ok && S.koneksi !== true) mulaiTunggu(true); // tersambung (lagi): tunggu status dari server
    S.koneksi = ok;
    renderPerangkat();
    renderPeringatan();
    renderArmada();
  },
  galat(bagian, err) {
    console.error(`[SmartBin] Gagal membaca ${bagian}:`, err);
    S.galat[bagian] = pesanGalat(err);
    renderPerangkat();
    renderPeringatan();
    renderArmada();
  },
};

async function mulai() {
  renderTombolTema();
  $("#btn-tema").addEventListener("click", () => {
    const baru = temaEfektif() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = baru;
    try { localStorage.setItem("sb-tema", baru); } catch { /* abaikan */ }
    renderTombolTema();
    warnaiGrafik();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { renderTombolTema(); warnaiGrafik(); });

  for (const b of $$("[data-rentang]")) {
    b.addEventListener("click", () => gantiRentang(b.dataset.rentang));
  }
  for (const b of $$("[data-seri]")) {
    b.addEventListener("click", () => {
      if (!grafik) return;
      const i = Number(b.dataset.seri);
      const tampil = !grafik.isDatasetVisible(i);
      grafik.setDatasetVisibility(i, tampil);
      b.setAttribute("aria-pressed", String(tampil));
      grafik.update("none");
    });
  }
  const tampilan = muat("sb-tampilan", { rentang: "6j" });
  const rentangAwal = RENTANG[tampilan.rentang] ? tampilan.rentang : "6j";
  S.rentangMs = RENTANG[rentangAwal];
  tandaiRentang(rentangAwal);
  pasangDaftarAlat();

  try {
    if (MODE_DEMO) {
      const { buatSumberDemo } = await import("./sumber-demo.js");
      sumber = buatSumberDemo(CONFIG);
    } else {
      const { buatSumberFirebase } = await import("./sumber-firebase.js");
      sumber = buatSumberFirebase(CONFIG);
    }
  } catch (e) {
    console.error(e);
    S.galat.muat = `Gagal memuat penghubung Firebase (${e.message}). Cek koneksi internet lalu muat ulang halaman.`;
    renderSemua();
    return;
  }

  $("#sumber-info").textContent = MODE_DEMO
    ? "Mode demo · data simulasi di browser"
    : `Data langsung dari Firebase Realtime Database · /${CONFIG.pathData || "smartbin"}`;

  pasangDialog();
  pasangGanti();
  if (MODE_DEMO) pasangDemo();
  buatGrafik();

  sumber.mulai(handler);
  // Alat dari URL atau pilihan terakhir langsung dibuka tanpa menunggu daftar alat.
  if (S.alat && alatSumber !== S.alat) bukaAlat(S.alat);

  renderSemua();
  renderArmada();
  setInterval(detik, 1000);
  daftarServiceWorker();
}

mulai();
