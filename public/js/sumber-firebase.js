// Sumber data asli: Firebase Realtime Database (diisi oleh ESP32).
// Website hanya MEMBACA data; yang boleh menulis hanya akun ESP32 (lihat database.rules.json).
// Satu-satunya tulisan dari website adalah perintah ganti ID oleh akun admin (admin.js, lewat REST).
//
// Satu database bisa berisi banyak alat. Data dikelompokkan per jenis, lalu per ID alat:
//   /<akar>/status/<id>            status terakhir tiap alat (dibaca semua sekaligus untuk daftar alat)
//   /<akar>/hitung/<id>            total sampah sejak awal
//   /<akar>/sampah/<id>/<kunci>    log sampah
//   /<akar>/riwayat/<id>/<kunci>   titik grafik
//   /<akar>/perintah/<seri>        perintah ganti ID dari admin yang belum diambil unit (firmware v1.6)
// Hitungan, log, dan riwayat hanya dibaca untuk alat yang sedang dibuka.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getDatabase, ref, onValue, query, orderByChild, startAt, limitToLast,
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js";

export function buatSumberFirebase(CONFIG) {
  const app = initializeApp(CONFIG.firebase);
  const db = getDatabase(app);
  const akar = String(CONFIG.pathData || "smartbin").replace(/^\/+|\/+$/g, "");
  let selisihWaktu = 0; // selisih jam browser dengan jam server Firebase
  let h = null;
  let alat = null; // ID alat yang sedang dibuka
  const berhenti = {}; // fungsi pelepas listener per bagian

  const lepas = (bagian) => {
    if (berhenti[bagian]) {
      berhenti[bagian]();
      delete berhenti[bagian];
    }
  };

  // Ubah snapshot berisi banyak anak menjadi array. Callback forEach TIDAK boleh
  // mengembalikan nilai truthy (itu menghentikan perulangan), jadi pakai blok { }.
  const keArray = (snap) => {
    const hasil = [];
    snap.forEach((anak) => {
      const v = anak.val();
      if (v && typeof v === "object") hasil.push({ id: anak.key, ...v });
    });
    return hasil;
  };
  const gagal = (bagian) => (err) => h && h.galat(bagian, err);

  return {
    nama: "firebase",
    sekarang: () => Date.now() + selisihWaktu,

    mulai(handler) {
      h = handler;
      onValue(ref(db, ".info/serverTimeOffset"), (s) => { selisihWaktu = Number(s.val()) || 0; });
      onValue(ref(db, ".info/connected"), (s) => h.koneksi(s.val() === true));
      // Status SEMUA alat (kecil: satu objek per alat). Alat baru otomatis ikut muncul.
      onValue(ref(db, `${akar}/status`), (s) => h.semua(s.val()), gagal("status"));
      // Perintah ganti ID yang masih menunggu (kecil, biasanya kosong). Gagal membaca tidak mengganggu dashboard.
      onValue(ref(db, `${akar}/perintah`), (s) => h.perintah && h.perintah(s.val()), (err) => console.warn("[SmartBin] Gagal membaca perintah:", err));
    },

    // Buka satu alat: total hitungan dan 30 sampah terakhirnya. Listener alat sebelumnya dilepas.
    pilih(id) {
      alat = id || null;
      for (const bagian of ["hitung", "log", "hariIni", "riwayat"]) lepas(bagian);
      if (!alat) return;
      berhenti.hitung = onValue(ref(db, `${akar}/hitung/${alat}`), (s) => h.hitung(s.val()), gagal("hitung"));
      // 30 sampah terakhir menurut waktu t, bukan urutan key: key dibuat ESP32/simulator
      // (e<tag boot>-<nomor>) supaya kiriman ulang menimpa, bukan menggandakan.
      // Dibalik supaya yang terbaru di depan.
      berhenti.log = onValue(
        query(ref(db, `${akar}/sampah/${alat}`), orderByChild("t"), limitToLast(30)),
        (s) => h.log(keArray(s).reverse()),
        gagal("sampah"),
      );
    },

    // Semua sampah alat ini sejak awalMs (dipakai untuk hitungan "hari ini").
    mulaiHariIni(awalMs, cb) {
      lepas("hariIni");
      if (!alat) return;
      berhenti.hariIni = onValue(
        query(ref(db, `${akar}/sampah/${alat}`), orderByChild("t"), startAt(awalMs)),
        (s) => cb(keArray(s)),
        gagal("sampah"),
      );
    },

    // Titik riwayat isi bak alat ini untuk grafik, mulai (sekarang - rentangMs).
    setRentang(rentangMs, cb) {
      lepas("riwayat");
      if (!alat) return;
      berhenti.riwayat = onValue(
        query(ref(db, `${akar}/riwayat/${alat}`), orderByChild("t"), startAt(Date.now() + selisihWaktu - rentangMs)),
        (s) => cb(keArray(s)),
        gagal("riwayat"),
      );
    },
  };
}
