// Sumber data DEMO: mensimulasikan beberapa ESP32 di dalam browser, dengan bentuk data yang
// sama persis seperti yang ditulis ESP32 ke Firebase (lihat sumber-firebase.js). Dipakai untuk
// presentasi dan pengujian tampilan sebelum alat selesai.
const MENIT = 60e3;
const JAM = 60 * MENIT;
const HARI = 24 * JAM;
const KOSONG_CM = 32; // jarak sensor ke dasar bak saat kosong
const PENUH_CM = 5;   // jarak sensor ke permukaan sampah saat dianggap penuh
const INTERVAL_S = 5; // heartbeat demo dibuat cepat supaya status offline cepat terlihat
const MAKS_ALAT = 12;
const JENIS = ["basah", "kering"];

// Alat contoh: satu alat utama yang ramai, satu bak hampir penuh, satu baterai lemah, satu offline.
// jeda = selang sampah otomatis (detik).
const ALAT_AWAL = [
  { id: "tong-01", nama: "SmartBin Lobi", lokasi: "Lobi Gedung A", ip: "192.168.1.37", rssi: -58, ramai: 1, jeda: [7, 14], uptimeJam: 5.2, hitung: [412, 365] },
  { id: "tong-02", nama: "SmartBin Kantin", lokasi: "Kantin lantai 1", ip: "192.168.1.41", rssi: -66, ramai: 1.6, jeda: [14, 30], isi: { basah: 57, kering: 84 } },
  { id: "tong-03", nama: "SmartBin Perpustakaan", lokasi: "Perpustakaan pusat", ip: "192.168.1.52", rssi: -72, ramai: 0.5, jeda: [35, 70], baterai: 17 },
  { id: "tong-04", nama: "SmartBin Parkiran", lokasi: "Parkiran motor", ip: "192.168.1.60", rssi: -79, ramai: 0.7, jeda: [25, 50], offlineMenit: 135 },
];

export function buatSumberDemo() {
  const now = () => Date.now();
  const acak = (a, b) => a + Math.random() * (b - a);
  const batasi = (x, a, b) => Math.min(Math.max(x, a), b);
  // kelembapan sampah saat dipilah, seperti sensor kelembapan ESP32 (basah >= 40%)
  const lembapDemo = (jenis) => Math.round(jenis === "basah" ? acak(55, 95) : acak(0, 25));
  const salin = (o) => ({ ...o });
  const jeda = (ms) => new Promise((r) => setTimeout(r, ms));

  const alat = new Map(); // id -> keadaan alat palsu
  // Perintah ganti ID dari "admin" (seperti /perintah/<seri> di Firebase): seri -> { id, nama, lokasi, t, ambilPada }
  const perintah = new Map();
  const mulaiUlang = []; // unit yang sedang "mulai ulang" setelah menerima perintah
  let adminEmail = "";
  let nMac = 0;
  // Nomor seri palsu (MAC lokal 02:5B:...), satu per board demo
  const macDemo = () => `02:5B:00:00:00:${(++nMac).toString(16).toUpperCase().padStart(2, "0")}`;
  const kunciSeri = (mac) => mac.replace(/:/g, "").toLowerCase();

  let pilihan = null;     // ID alat yang sedang dibuka di website
  let h = null;
  let cbHariIni = null;
  let awalHari = 0;
  let cbRiwayat = null;
  let rentangMs = 6 * JAM;

  const terpilih = () => alat.get(pilihan) || null;
  const idBaru = (a) => `${a.id}-${String(++a.urut).padStart(6, "0")}`;
  const jarak = (p) => Math.round((KOSONG_CM - (p / 100) * (KOSONG_CM - PENUH_CM)) * 10) / 10;
  const volt = (p) => Math.round((6.4 + (p / 100) * 2.0) * 100) / 100; // 2 sel Li-ion: 6,4–8,4 V

  function buatAlat(def) {
    const t = now();
    const a = {
      id: def.id, nama: def.nama, lokasi: def.lokasi, ip: def.ip, rssi: def.rssi,
      mac: def.mac || macDemo(), pengaturan: "config.h", berhenti: false,
      jeda: def.jeda || [25, 50],
      basah: 3, kering: 3, baterai: 100,
      offline: !!def.offlineMenit,
      auto: !def.offlineMenit,
      mulai: t - (def.baru ? 0 : (def.uptimeJam ?? acak(2, 30)) * JAM),
      terakhirKabar: def.offlineMenit ? t - def.offlineMenit * MENIT : t,
      tHeartbeat: t,
      tRiwayat: t,
      tSampahBerikut: t + acak(4000, 9000),
      penuhSejak: { basah: 0, kering: 0 },
      riwayat: [],
      sampah: [],
      hitung: { basah: def.hitung?.[0] ?? (def.baru ? 0 : Math.round(acak(120, 380))), kering: def.hitung?.[1] ?? (def.baru ? 0 : Math.round(acak(100, 340))) },
      urut: 0,
    };
    if (def.baru) {
      a.basah = acak(2, 5);
      a.kering = acak(2, 5);
      catatRiwayat(a);
    } else {
      isiRiwayatAwal(a, def);
    }
    return a;
  }

  // Riwayat 7 hari terakhir: bak terisi di jam sibuk, dikosongkan petugas jam 07.00 & 15.00,
  // baterai turun pelan dan diisi ulang tiap malam. Alat yang offline berhenti di kabar terakhirnya.
  function isiRiwayatAwal(a, def) {
    let b = acak(3, 9);
    let k = acak(3, 9);
    let bat = acak(88, 99);
    const langkah = 5 * MENIT;
    const akhir = a.offline ? a.terakhirKabar : now() - langkah;
    for (let t = now() - 7 * HARI; t < akhir; t += langkah) {
      const d = new Date(t);
      const jam = d.getHours();
      const mnt = d.getMinutes();
      if (jam >= 7 && jam <= 21 && Math.random() < 0.3 * (def.ramai ?? 1)) {
        const jenis = Math.random() < 0.55 ? "basah" : "kering";
        if (jenis === "basah") b += acak(2, 6); else k += acak(2, 6);
        a.sampah.push({ id: idBaru(a), t: Math.min(t + Math.floor(acak(0, langkah - 1000)), akhir - 1000), jenis, lembap: lembapDemo(jenis) });
        a.hitung[jenis] += 1;
      }
      if ((jam === 7 || jam === 15) && mnt < 5) { b = acak(2, 5); k = acak(2, 5); }
      if (b > 97) b = acak(2, 5);
      if (k > 97) k = acak(2, 5);
      bat -= acak(0.05, 0.08);
      if ((jam === 22 && mnt < 5) || bat < 12) bat = 100;
      a.riwayat.push({ id: idBaru(a), t, basah: Math.round(b), kering: Math.round(k), baterai: Math.round(bat) });
    }
    // Mulai demo dari keadaan yang enak dilihat (tidak terlalu kosong, belum penuh).
    a.basah = def.isi?.basah ?? batasi(b, 30, 62);
    a.kering = def.isi?.kering ?? batasi(k, 45, 72);
    a.baterai = def.baterai ?? batasi(bat, 55, 92);
    if (a.offline) {
      a.riwayat.push({ id: idBaru(a), t: a.terakhirKabar, basah: Math.round(a.basah), kering: Math.round(a.kering), baterai: Math.round(a.baterai) });
    } else {
      catatRiwayat(a);
    }
  }

  function buatStatus(a) {
    return {
      id: a.id,
      nama: a.nama,
      lokasi: a.lokasi,
      basah: { persen: Math.round(a.basah), jarak_cm: jarak(a.basah), kosong_cm: KOSONG_CM, penuh_cm: PENUH_CM },
      kering: { persen: Math.round(a.kering), jarak_cm: jarak(a.kering), kosong_cm: KOSONG_CM, penuh_cm: PENUH_CM },
      baterai: { dipakai: true, persen: Math.round(a.baterai), volt: volt(a.baterai) },
      rssi: Math.round(a.rssi),
      ip: a.ip,
      uptime_s: Math.max(0, Math.floor((a.terakhirKabar - a.mulai) / 1000)),
      batas_penuh: 80,
      batas_baterai: 20,
      interval_s: INTERVAL_S,
      versi: "demo",
      mac: a.mac,
      pengaturan: a.pengaturan,
      ganti_id: true,
      updated_at: a.terakhirKabar,
    };
  }

  const kirimSemua = () => h && h.semua(Object.fromEntries([...alat.values()].map((a) => [a.id, buatStatus(a)])));
  const kirimPerintah = () => h && h.perintah && h.perintah(Object.fromEntries([...perintah].map(([seri, p]) => {
    const { ambilPada, ...isi } = p;
    return [seri, isi];
  })));
  const kirimHitung = () => { const a = terpilih(); if (h) h.hitung(a ? salin(a.hitung) : null); };
  const kirimLog = () => { const a = terpilih(); if (h) h.log(a ? a.sampah.slice(-30).reverse().map(salin) : []); };
  const kirimHariIni = () => {
    const a = terpilih();
    if (cbHariIni) cbHariIni(a ? a.sampah.filter((x) => x.t >= awalHari).map(salin) : []);
  };
  const kirimRiwayat = () => {
    const a = terpilih();
    if (cbRiwayat) cbRiwayat(a ? a.riwayat.filter((p) => p.t >= now() - rentangMs).map(salin) : []);
  };

  function catatRiwayat(a) {
    a.riwayat.push({
      id: idBaru(a), t: now(),
      basah: Math.round(a.basah), kering: Math.round(a.kering), baterai: Math.round(a.baterai),
    });
    a.tRiwayat = now();
    if (a.id === pilihan) kirimRiwayat();
  }

  function kabar(a) {
    a.terakhirKabar = now();
    a.tHeartbeat = now();
  }

  function tambah(a, jenis) {
    if (!a || a.offline || a.berhenti) return false;
    a.sampah.push({ id: idBaru(a), t: now(), jenis, lembap: lembapDemo(jenis) });
    a.hitung[jenis] += 1;
    if (a.id === pilihan) {
      kirimLog();
      kirimHitung();
      kirimHariIni();
    }
    // Seperti ESP32: isi bak diukur ulang beberapa detik setelah sampah jatuh.
    setTimeout(() => {
      if (a.offline || a.berhenti || alat.get(a.id) !== a) return;
      a[jenis] = Math.min(100, a[jenis] + acak(4, 9));
      kabar(a);
      kirimSemua();
      catatRiwayat(a);
    }, 1500);
    return true;
  }

  function kosongkan(a, jenis) {
    if (!a || a.offline || a.berhenti) return false;
    for (const j of jenis ? [jenis] : JENIS) {
      a[j] = acak(1, 4);
      a.penuhSejak[j] = 0;
    }
    kabar(a);
    kirimSemua();
    catatRiwayat(a);
    return true;
  }

  function setOffline(a, aktif) {
    if (!a) return;
    a.offline = aktif;
    if (aktif) a.terakhirKabar = now() - 2 * MENIT; // seolah kabar terakhir 2 menit lalu
    else if (!a.berhenti) kabar(a); // board yang sudah pindah ID tidak mengirim kabar dari ID lama
    kirimSemua();
  }

  function setBateraiLemah(a, aktif) {
    if (!a) return;
    a.baterai = aktif ? 14 : 76;
    if (!a.offline && !a.berhenti) {
      kabar(a);
      kirimSemua();
    }
    catatRiwayat(a);
  }

  function tambahAlat() {
    if (alat.size >= MAKS_ALAT) return null;
    let n = alat.size + 1;
    const idKe = (x) => `tong-${String(x).padStart(2, "0")}`;
    while (alat.has(idKe(n))) n += 1;
    const a = buatAlat({
      id: idKe(n), nama: `SmartBin ${n}`, lokasi: "Baru dipasang", ip: `192.168.1.${60 + n}`,
      rssi: Math.round(acak(-70, -55)), jeda: [25, 50], baru: true,
    });
    alat.set(a.id, a);
    kirimSemua();
    return a.id;
  }

  // Board yang menerima perintah menyala lagi dengan identitas baru. ID yang sudah pernah ada
  // (mis. kembali ke tong-01) dipakai lagi beserta datanya, seperti di Firebase.
  function nyalakanSebagai(dari, id, nama, lokasi) {
    let a = alat.get(id);
    if (a && a !== dari) {
      Object.assign(a, { mac: dari.mac, ip: dari.ip, rssi: dari.rssi, jeda: dari.jeda, auto: dari.auto, offline: false });
    } else if (!a) {
      a = buatAlat({ id, nama, lokasi, ip: dari.ip, rssi: dari.rssi, jeda: dari.jeda, baru: true, mac: dari.mac });
      a.auto = dari.auto;
      a.baterai = dari.baterai;
      alat.set(id, a);
    }
    Object.assign(a, { nama, lokasi, pengaturan: "web", berhenti: false, mulai: now(), tSampahBerikut: now() + acak(5000, 10000) });
    kabar(a);
    kirimSemua();
  }

  function jalankanPerintah(t) {
    for (const [seri, p] of perintah) {
      if (t < p.ambilPada) continue;
      // hanya board yang menyala & online yang mengambil perintah (tiap 20 detik di ESP32; dipercepat di demo)
      const a = [...alat.values()].find((x) => kunciSeri(x.mac) === seri && !x.offline && !x.berhenti);
      if (!a) continue;
      perintah.delete(seri);
      kirimPerintah();
      a.berhenti = true; // mulai ulang: berhenti mengirim kabar sebentar
      mulaiUlang.push({ dari: a, id: p.id, nama: p.nama || "", lokasi: p.lokasi || "", pada: t + acak(5000, 8000) });
    }
    for (let i = mulaiUlang.length - 1; i >= 0; i--) {
      const m = mulaiUlang[i];
      if (t < m.pada) continue;
      mulaiUlang.splice(i, 1);
      nyalakanSebagai(m.dari, m.id, m.nama, m.lokasi);
    }
  }


  function detik() {
    const t = now();
    let berubah = false;
    jalankanPerintah(t);
    for (const a of alat.values()) {
      if (a.offline || a.berhenti) continue;
      if (a.auto && t >= a.tSampahBerikut) {
        tambah(a, Math.random() < 0.55 ? "basah" : "kering");
        a.tSampahBerikut = t + acak(a.jeda[0], a.jeda[1]) * 1000;
      }
      if (a.auto) {
        for (const j of JENIS) {
          if (a[j] >= 100) {
            if (!a.penuhSejak[j]) a.penuhSejak[j] = t;
            else if (t - a.penuhSejak[j] > 25000) kosongkan(a, j); // petugas datang mengosongkan
          }
        }
      }
      if (t - a.tHeartbeat >= INTERVAL_S * 1000) {
        a.rssi = Math.max(-82, Math.min(-50, a.rssi + acak(-2, 2)));
        a.baterai = Math.max(1, a.baterai - 0.01);
        kabar(a);
        berubah = true;
      }
      if (t - a.tRiwayat >= 30000) catatRiwayat(a);
    }
    if (berubah) kirimSemua();
  }

  return {
    nama: "demo",
    sekarang: now,

    mulai(handler) {
      h = handler;
      for (const def of ALAT_AWAL) alat.set(def.id, buatAlat(def));
      h.koneksi(true);
      kirimSemua();
      kirimPerintah();
      setInterval(detik, 1000);
    },

    pilih(id) {
      pilihan = id || null;
      cbHariIni = null;
      cbRiwayat = null;
      kirimHitung();
      kirimLog();
    },

    mulaiHariIni(awalMs, cb) {
      awalHari = awalMs;
      cbHariIni = cb;
      kirimHariIni();
    },

    setRentang(ms, cb) {
      rentangMs = ms;
      cbRiwayat = cb;
      kirimRiwayat();
    },

    // Tombol-tombol panel demo. Semua berlaku untuk alat yang sedang dibuka.
    aksi: {
      tambah: (jenis) => tambah(terpilih(), jenis),
      kosongkan: () => kosongkan(terpilih()),
      setOffline: (aktif) => setOffline(terpilih(), aktif),
      setBateraiLemah: (aktif) => setBateraiLemah(terpilih(), aktif),
      setAuto: (aktif) => { const a = terpilih(); if (a) a.auto = aktif; },
      keadaan: () => {
        const a = terpilih();
        return a ? { offline: a.offline, auto: a.auto, bateraiLemah: a.baterai <= 20 } : { offline: false, auto: false, bateraiLemah: false };
      },
      tambahAlat,
    },

    // Admin tiruan untuk dialog "Ganti ID unit": email & password apa saja diterima.
    admin: {
      get email() { return adminEmail; },
      async masuk(email, sandi) {
        await jeda(600);
        if (!email || !sandi) throw Object.assign(new Error("Isi email dan password."), { kode: "kosong" });
        adminEmail = email;
        return { email };
      },
      keluar() { adminEmail = ""; },
      async kirim(seri, { id, nama, lokasi }) {
        await jeda(350);
        if (!adminEmail) throw Object.assign(new Error("Sesi admin sudah berakhir. Masuk lagi."), { kode: "sesi" });
        const t = now();
        perintah.set(seri, { id, ...(nama ? { nama } : {}), ...(lokasi ? { lokasi } : {}), t, ambilPada: t + acak(4000, 9000) });
        kirimPerintah();
        return { t };
      },
      async batal(seri) {
        await jeda(250);
        perintah.delete(seri);
        kirimPerintah();
      },
    },
  };
}
