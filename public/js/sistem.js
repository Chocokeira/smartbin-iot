// Halaman Keamanan & Edge computing (sistem.html).
// - Bukti langsung: status alat + 5 sampah terakhir dari Firebase. Hanya MEMBACA, sama seperti dashboard.
// - Uji akses: membaca, lalu mencoba menulis ke status alat dan ke perintah ganti ID (firmware v1.6)
//   TANPA login lewat REST API, seperti orang luar. Tulisannya hanya menghapus anak yang memang tidak ada
//   ("cek-tulis": null), jadi kalaupun aturan database ternyata terbuka, tidak ada data yang berubah
//   (sama dengan `simulasi-esp32.mjs --cek`).
import { CONFIG } from "./config.js";

const $ = (sel, root = document) => root.querySelector(sel);
const angka = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const teksPendek = (s, maks = 60) => (typeof s === "string" ? s.trim().slice(0, maks) : "");
const fDes = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 1 });
const fBulat = new Intl.NumberFormat("id-ID", { maximumFractionDigits: 0 });
const fJam = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit" });
const fTanggalJam = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// Angka yang sama dengan firmware (SmartBin_ESP32.ino, smartbin_cloud.h, config.h).
const AMBANG_BASAH = 40;   // WET_THRESHOLD_PCT
const PING_PER_SIKLUS = 7; // SENSOR_SAMPEL
const DETIK_UKUR = 3;      // INTERVAL_UKUR_MS
const DETIK_RIWAYAT = 300; // INTERVAL_RIWAYAT_MS
const JENIS = ["basah", "kering"];

const params = new URLSearchParams(location.search);
const fb = CONFIG.firebase || {};
const configBelumDiisi = !fb.apiKey || /GANTI/i.test(fb.apiKey) || !fb.databaseURL || /GANTI/i.test(fb.databaseURL);
const MODE_DEMO = params.get("demo") === "1" || configBelumDiisi;
const akar = String(CONFIG.pathData || "smartbin").replace(/^\/+|\/+$/g, "");
const ID_SAH = /^[a-z0-9][a-z0-9-]{0,31}$/;
// nomor seri unit = MAC tanpa titik dua, huruf kecil (alamat perintah ganti ID, firmware v1.6)
const seriDari = (st) => {
  const s = typeof st?.mac === "string" ? st.mac.replace(/:/g, "").toLowerCase() : "";
  return /^[0-9a-f]{12}$/.test(s) ? s : null;
};

const idAwal = params.get("alat") || "";
const S = {
  semua: {},                              // status semua alat
  alat: ID_SAH.test(idAwal) ? idAwal : null,
  dipilih: ID_SAH.test(idAwal),           // true = alat dipilih pengunjung, tidak ikut pindah otomatis
  sampah: null,                           // 5 sampah terakhir alat ini; null = sedang dimuat
  siap: false,                            // status sudah pernah diterima
  galat: "",
  selisih: 0,                             // selisih jam browser dengan jam server Firebase
};
let FB = null;          // fungsi Firebase setelah dimuat
let lepasSampah = null; // pelepas listener sampah alat yang sedang dibuka

const sekarang = () => Date.now() + S.selisih;
const namaAlat = (id) => teksPendek(S.semua[id]?.nama) || id || "SmartBin";
function batasOfflineMs(st) {
  const iv = angka(st?.interval_s);
  return (iv ? iv * 2.5 + 10 : CONFIG.batasOfflineDetik ?? 90) * 1000;
}
function waktuTeks(ms) {
  const d = new Date(ms);
  return d.toDateString() === new Date(sekarang()).toDateString() ? fJam.format(d) : fTanggalJam.format(d);
}
function lalu(ms) {
  const s = Math.max(0, Math.round((sekarang() - ms) / 1000));
  if (s < 60) return `${s} detik lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  return waktuTeks(ms);
}
function durasi(detik) {
  const d = Math.max(0, Math.round(detik));
  const hari = Math.floor(d / 86400);
  const jam = Math.floor((d % 86400) / 3600);
  const menit = Math.floor((d % 3600) / 60);
  if (hari) return `${hari} hari ${jam} jam`;
  if (jam) return `${jam} jam ${menit} menit`;
  if (menit) return `${menit} menit`;
  return `${d} detik`;
}

// ------------------------------------------------------------------ tema (sama dengan dashboard)
function warna(nama) {
  return getComputedStyle(document.documentElement).getPropertyValue(nama).trim();
}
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
  const w = warna("--bg");
  if (w) $('meta[name="theme-color"]').setAttribute("content", w);
}

// ------------------------------------------------------------------ pilih alat
// Alat yang paling baru mengirim kabar = board yang sedang aktif (ID lama setelah ganti ID kalah baru).
function pilihOtomatis() {
  let terbaik = null;
  let tTerbaik = -1;
  for (const [id, st] of Object.entries(S.semua)) {
    const t = angka(st?.updated_at) ?? 0;
    if (t > tTerbaik) { terbaik = id; tTerbaik = t; }
  }
  return terbaik;
}

function bukaAlat(id) {
  if (id === S.alat && (lepasSampah || !FB)) return;
  S.alat = id;
  if (lepasSampah) { lepasSampah(); lepasSampah = null; }
  S.sampah = null;
  const link = $("#link-dashboard");
  if (link) link.href = S.dipilih && id ? `./?alat=${encodeURIComponent(id)}` : "./";
  if (!id || !FB) return;
  const { db, ref, onValue, query, orderByChild, limitToLast } = FB;
  // 5 sampah terakhir menurut waktu t (diindeks di database.rules.json), terbaru di depan.
  lepasSampah = onValue(
    query(ref(db, `${akar}/sampah/${id}`), orderByChild("t"), limitToLast(5)),
    (s) => {
      const daftar = [];
      s.forEach((anak) => {
        const v = anak.val();
        if (v && typeof v === "object") daftar.push(v);
      });
      S.sampah = daftar.reverse();
      renderKeputusan();
    },
    () => { S.sampah = []; renderKeputusan(); },
  );
}

// ------------------------------------------------------------------ render
function renderPilihan() {
  const wadah = $("#pilih-alat");
  const ids = Object.keys(S.semua).sort();
  if (S.alat && !ids.includes(S.alat)) ids.push(S.alat);
  if (ids.length < 2) {
    wadah.hidden = true;
    wadah.replaceChildren();
    return;
  }
  wadah.hidden = false;
  wadah.innerHTML = ids
    .map((id) => `<button type="button" class="alat-chip" data-alat="${esc(id)}" aria-pressed="${id === S.alat}">${esc(namaAlat(id))}<small>${esc(id)}</small></button>`)
    .join("");
}

function renderInfo() {
  const el = $("#bukti-info");
  const teks = $("#bukti-info-teks");
  if (S.galat) {
    el.dataset.state = "galat";
    teks.textContent = S.galat;
    return;
  }
  const st = S.alat ? S.semua[S.alat] : null;
  if (!st) {
    el.dataset.state = "menunggu";
    teks.textContent = !S.siap ? "Memuat data dari Firebase…"
      : S.alat ? `Belum ada data dari ${S.alat}.` : "Belum ada data dari alat mana pun.";
    return;
  }
  const t = angka(st.updated_at);
  const online = t !== null && sekarang() - t <= batasOfflineMs(st);
  const versi = teksPendek(st.versi, 16);
  const teksVersi = !versi ? "" : versi === "simulator" ? " · simulator" : ` · firmware v${versi}`;
  el.dataset.state = online ? "online" : "offline";
  teks.textContent = online
    ? `${namaAlat(S.alat)} (${S.alat}) · Online · kabar terakhir ${lalu(t)}${teksVersi}`
    : `${namaAlat(S.alat)} (${S.alat}) · Offline${t ? ` sejak ${waktuTeks(t)}` : ""}${teksVersi} · angka di bawah adalah kiriman terakhir alat`;
}

function renderBak(jenis) {
  const box = $(`#bak-${jenis}`);
  const b = S.alat ? S.semua[S.alat]?.[jenis] : null;
  const p = b && typeof b.ping === "object" ? b.ping : null;
  const n = {
    ok: angka(p?.ok) ?? 0,
    buang: angka(p?.buang) ?? 0,
    tanpa_gema: angka(p?.tanpa_gema) ?? 0,
    diam: angka(p?.diam) ?? 0,
  };
  const total = n.ok + n.buang + n.tanpa_gema + n.diam;

  const titik = total
    ? Object.entries(n).flatMap(([k, jml]) => Array(Math.min(jml, 20)).fill(k))
    : Array(PING_PER_SIKLUS).fill("kosong");
  $(".ping-baris", box).innerHTML = titik.map((k) => `<i class="ping" data-k="${k}"></i>`).join("");

  let ket;
  if (!b) ket = "Belum ada data.";
  else if (!total) ket = "Diagnosa ping belum dikirim alat (firmware sebelum v1.4).";
  else {
    const bagian = [`${n.ok} memantul`];
    if (n.buang) bagian.push(`${n.buang} dibuang`);
    if (n.tanpa_gema) bagian.push(`${n.tanpa_gema} tanpa pantulan`);
    if (n.diam) bagian.push(`${n.diam} sensor diam`);
    ket = bagian.join(" · ");
    if (n.tanpa_gema * 2 > total) ket += ". Lebih dari separuh tanpa pantulan: dianggap bak kosong.";
  }
  $(".ping-ket", box).textContent = ket;

  const jarak = angka(b?.jarak_cm);
  const kosong = angka(b?.kosong_cm);
  const penuh = angka(b?.penuh_cm);
  const persen = angka(b?.persen);
  const baris = [["Ping dipakai", total ? `${n.ok} dari ${total}` : "—"]];
  baris.push(["Jarak (median 3 siklus)", jarak !== null ? `${fDes.format(jarak)} cm` : b ? "tidak terbaca" : "—"]);
  if (kosong !== null && penuh !== null) {
    baris.push(["Ukuran bak", `kosong ${fDes.format(kosong)} cm · penuh ${fDes.format(penuh)} cm`]);
    if (jarak !== null && kosong !== penuh) {
      const mentah = ((kosong - jarak) / (kosong - penuh)) * 100;
      const batas = mentah < 0 || mentah > 100 ? ", dibatasi 0–100" : "";
      baris.push(["Hitung isi", `(${fDes.format(kosong)} − ${fDes.format(jarak)}) ÷ (${fDes.format(kosong)} − ${fDes.format(penuh)}) × 100${batas}`]);
    }
  }
  $(".langkah", box).innerHTML = baris.map(([a, v]) => `<li><span>${esc(a)}</span><b>${esc(v)}</b></li>`).join("");
  $(".hasil-angka", box).textContent = persen !== null && persen >= 0 ? `${Math.round(persen)}%` : "—";
}

function renderKeputusan() {
  const ul = $("#keputusan");
  if (!S.siap && !MODE_DEMO) return;
  if (S.galat) {
    ul.innerHTML = '<li class="kosong">Data tidak bisa dibaca.</li>';
    return;
  }
  if (S.sampah === null) {
    ul.innerHTML = `<li class="kosong">${S.alat ? "Memuat…" : "Belum ada alat."}</li>`;
    return;
  }
  if (!S.sampah.length) {
    ul.innerHTML = '<li class="kosong">Belum ada sampah yang tercatat untuk alat ini.</li>';
    return;
  }
  ul.innerHTML = S.sampah
    .map((e) => {
      const jenis = JENIS.includes(e.jenis) ? e.jenis : "";
      const l = angka(e.lembap);
      const t = angka(e.t);
      const chip = `<span class="jenis-chip" data-jenis="${jenis || "lain"}">${jenis === "basah" ? "Basah" : jenis === "kering" ? "Kering" : "?"}</span>`;
      const bar = l !== null
        ? `<span class="lembap" data-jenis="${jenis}" style="--w:${Math.max(0, Math.min(100, l))}%"><span></span></span>`
        : '<span class="lembap"></span>';
      const alasan = l !== null ? `${Math.round(l)}% ${l >= AMBANG_BASAH ? "≥" : "<"} ${AMBANG_BASAH}%` : "kelembapan tidak tercatat";
      return `<li>${chip}${bar}<span class="alasan">${esc(alasan)}</span><small>${t ? esc(waktuTeks(t)) : ""}</small></li>`;
    })
    .join("");
}

function renderHemat() {
  const el = $("#hemat-uptime");
  const st = S.alat ? S.semua[S.alat] : null;
  const up = angka(st?.uptime_s);
  if (!up) {
    el.textContent = "";
    return;
  }
  const t = angka(st.updated_at);
  const online = t !== null && sekarang() - t <= batasOfflineMs(st);
  const ping = Math.floor(up / DETIK_UKUR) * PING_PER_SIKLUS * 2;
  const pesan = Math.floor(up / (angka(st.interval_s) || 30)) + Math.floor(up / DETIK_RIWAYAT) + 1;
  // firmware v1.6 juga mengecek perintah ganti ID tiap 20 detik (hanya membaca)
  const cek = st.ganti_id === true ? Math.floor(up / 20) : 0;
  el.innerHTML = `Sejak ${esc(namaAlat(S.alat))} menyala (${esc(durasi(up))}${online ? "" : ", sampai kiriman terakhir"}):
    ±<b>${fBulat.format(ping)}</b> ping diolah di alat, ±<b>${fBulat.format(pesan)}</b> pesan status dan riwayat dikirim${cek
      ? `, ±<b>${fBulat.format(cek)}</b> cek perintah ganti ID (hanya membaca)` : ""}.
    Perkiraan dari <code>uptime_s</code> yang dilaporkan alat.`;
}

function renderSemua() {
  renderPilihan();
  renderInfo();
  for (const j of JENIS) renderBak(j);
  renderKeputusan();
  renderHemat();
}

// ------------------------------------------------------------------ uji akses tanpa login
function setHasil(sel, s, teks) {
  const el = $(sel);
  el.dataset.s = s;
  el.textContent = teks;
}

async function jalankanUji() {
  const btn = $("#btn-uji");
  btn.disabled = true;
  const base = String(fb.databaseURL).replace(/\/+$/, "");
  const id = S.alat && ID_SAH.test(S.alat) ? S.alat : Object.keys(S.semua)[0] || "tong-01";
  setHasil("#uji-baca", "jalan", "Menghubungi server…");
  setHasil("#uji-tulis", "belum", "Menunggu…");
  setHasil("#uji-perintah", "belum", "Menunggu…");

  try {
    const t0 = performance.now();
    const r = await fetch(`${base}/${akar}/status.json?shallow=true`, { cache: "no-store" });
    const ms = Math.round(performance.now() - t0);
    if (r.ok) setHasil("#uji-baca", "publik", `Diizinkan · HTTP ${r.status} · ${ms} ms. Sesuai aturan: data memang boleh dibaca siapa saja.`);
    else setHasil("#uji-baca", "galat", `HTTP ${r.status} · ${ms} ms. Website pun tidak bisa membaca data: cek aturan database.`);
  } catch {
    setHasil("#uji-baca", "galat", "Gagal menghubungi server. Cek koneksi internet.");
  }

  setHasil("#uji-tulis", "jalan", "Menghubungi server…");
  try {
    const t0 = performance.now();
    const r = await fetch(`${base}/${akar}/status/${encodeURIComponent(id)}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ "cek-tulis": null }),
      cache: "no-store",
    });
    const ms = Math.round(performance.now() - t0);
    let pesan = "";
    try { pesan = teksPendek((await r.json())?.error, 80); } catch { /* bukan JSON */ }
    if (r.status === 401 || r.status === 403) {
      setHasil("#uji-tulis", "aman", `Ditolak · HTTP ${r.status}${pesan ? ` "${pesan}"` : ""} · ${ms} ms. Aman: orang luar tidak bisa mengubah data ${id}.`);
    } else if (r.ok) {
      setHasil("#uji-tulis", "bahaya", `BAHAYA · HTTP ${r.status}: server menerima tulisan tanpa login (data tidak berubah karena uji ini hanya menghapus bagian yang tidak ada). Deploy ulang database.rules.json.`);
    } else {
      setHasil("#uji-tulis", "galat", `HTTP ${r.status}${pesan ? ` "${pesan}"` : ""} · ${ms} ms.`);
    }
  } catch {
    setHasil("#uji-tulis", "galat", "Gagal menghubungi server. Cek koneksi internet.");
  }

  // perintah ganti ID ke unit ini (atau alamat contoh kalau nomor serinya belum diketahui)
  setHasil("#uji-perintah", "jalan", "Menghubungi server…");
  const seri = seriDari(S.semua[id]) || "000000000000";
  try {
    const t0 = performance.now();
    const r = await fetch(`${base}/${akar}/perintah/${seri}.json`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ "cek-tulis": null }),
      cache: "no-store",
    });
    const ms = Math.round(performance.now() - t0);
    let pesan = "";
    try { pesan = teksPendek((await r.json())?.error, 80); } catch { /* bukan JSON */ }
    if (r.status === 401 || r.status === 403) {
      setHasil("#uji-perintah", "aman", `Ditolak · HTTP ${r.status}${pesan ? ` "${pesan}"` : ""} · ${ms} ms. Aman: tanpa akun admin, ID unit tidak bisa diganti dari luar.`);
    } else if (r.ok) {
      setHasil("#uji-perintah", "bahaya", `BAHAYA · HTTP ${r.status}: server menerima perintah tanpa login (data tidak berubah karena uji ini hanya menghapus bagian yang tidak ada). Deploy ulang database.rules.json.`);
    } else {
      setHasil("#uji-perintah", "galat", `HTTP ${r.status}${pesan ? ` "${pesan}"` : ""} · ${ms} ms.`);
    }
  } catch {
    setHasil("#uji-perintah", "galat", "Gagal menghubungi server. Cek koneksi internet.");
  }
  setTimeout(() => { btn.disabled = false; }, 1500);
}

// ------------------------------------------------------------------ sumber data
function isiDemo() {
  const t = Date.now() - 8000;
  S.semua = {
    "tong-01": {
      nama: "SmartBin 1", versi: "1.6", ganti_id: true, mac: "02:5B:00:00:00:01", interval_s: 30, uptime_s: 8040, updated_at: t,
      basah: { persen: 46, jarak_cm: 18.8, kosong_cm: 28, penuh_cm: 8, ping: { ok: 6, tanpa_gema: 0, diam: 0, buang: 1 } },
      kering: { persen: 21, jarak_cm: 23.8, kosong_cm: 28, penuh_cm: 8, ping: { ok: 7, tanpa_gema: 0, diam: 0, buang: 0 } },
    },
  };
  S.alat = "tong-01";
  S.siap = true;
  S.sampah = [
    { jenis: "basah", lembap: 79, t: t - 60000 },
    { jenis: "kering", lembap: 12, t: t - 240000 },
    { jenis: "kering", lembap: 9, t: t - 600000 },
    { jenis: "basah", lembap: 85, t: t - 900000 },
    { jenis: "kering", lembap: 15, t: t - 1500000 },
  ];
}

async function mulaiFirebase() {
  const SDK = "https://www.gstatic.com/firebasejs/10.14.1/";
  try {
    const [{ initializeApp }, rtdb] = await Promise.all([import(`${SDK}firebase-app.js`), import(`${SDK}firebase-database.js`)]);
    const db = rtdb.getDatabase(initializeApp(CONFIG.firebase));
    FB = { db, ...rtdb };
  } catch {
    S.galat = "Gagal memuat Firebase. Cek koneksi internet, lalu muat ulang halaman.";
    renderSemua();
    return;
  }
  const { db, ref, onValue } = FB;
  onValue(ref(db, ".info/serverTimeOffset"), (s) => { S.selisih = Number(s.val()) || 0; });
  onValue(
    ref(db, `${akar}/status`),
    (s) => {
      const v = s.val();
      S.semua = v && typeof v === "object" ? v : {};
      S.siap = true;
      S.galat = "";
      // Tanpa pilihan pengunjung, ikuti board yang aktif (ikut pindah kalau ID-nya diganti lewat HP).
      const tujuan = S.dipilih ? S.alat : pilihOtomatis();
      if (tujuan !== S.alat || !lepasSampah) bukaAlat(tujuan);
      renderSemua();
    },
    (e) => {
      S.galat = `Gagal membaca data dari Firebase (${e?.code || e?.message || "galat"}).`;
      renderSemua();
    },
  );
}

// Di layar HP tabel ditumpuk per baris (sistem.css), jadi tiap sel diberi label kolomnya.
// Sel yang hanya berisi "–" disembunyikan di tampilan itu.
function siapkanTabel() {
  for (const tabel of document.querySelectorAll(".tabel")) {
    const judul = [...tabel.querySelectorAll("thead th")].map((th) => th.textContent.trim());
    for (const tr of tabel.querySelectorAll("tbody tr")) {
      [...tr.children].forEach((sel, i) => {
        if (sel.tagName !== "TD") return;
        sel.dataset.label = judul[i] || "";
        if (sel.textContent.trim() === "–") sel.classList.add("strip");
      });
    }
  }
}

// ------------------------------------------------------------------ mulai
function mulai() {
  siapkanTabel();
  renderTombolTema();
  $("#btn-tema").addEventListener("click", () => {
    const baru = temaEfektif() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = baru;
    try { localStorage.setItem("sb-tema", baru); } catch { /* abaikan */ }
    renderTombolTema();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", renderTombolTema);

  $("#pilih-alat").addEventListener("click", (e) => {
    const b = e.target.closest("[data-alat]");
    if (!b || b.dataset.alat === S.alat) return;
    S.dipilih = true;
    bukaAlat(b.dataset.alat);
    const url = new URL(location.href);
    url.searchParams.set("alat", b.dataset.alat);
    history.replaceState(null, "", url);
    renderSemua();
  });

  if (MODE_DEMO) {
    $("#demo-bar").hidden = false;
    isiDemo();
    renderSemua();
    $("#btn-uji").disabled = true;
    setHasil("#uji-baca", "belum", "Tidak tersedia di mode demo (config Firebase belum diisi).");
    setHasil("#uji-tulis", "belum", "Tidak tersedia di mode demo (config Firebase belum diisi).");
    setHasil("#uji-perintah", "belum", "Tidak tersedia di mode demo (config Firebase belum diisi).");
    return;
  }
  $("#btn-uji").addEventListener("click", jalankanUji);
  renderSemua();
  mulaiFirebase();
  setInterval(() => { renderInfo(); renderHemat(); }, 5000);
}

mulai();
