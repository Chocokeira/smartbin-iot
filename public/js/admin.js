// Login admin dan perintah "ganti ID unit" (firmware v1.6+), untuk mode live.
// Memakai REST API Firebase seperti ESP32, tanpa SDK tambahan; modul ini baru dimuat saat tombol
// "Ganti ID" dibuka. Sesi hanya disimpan di memori tab ini: muat ulang / tutup halaman = keluar.
//
// Alur: admin menulis /<akar>/perintah/<seri> = { id, nama, lokasi, t } (seri = MAC tanpa ":", huruf kecil).
// database.rules.json hanya mengizinkan akun dengan /admin/<uid> = true menulisnya (diisi pemilik proyek
// lewat Firebase Console), dan akun ESP32 hanya boleh menghapusnya sebagai tanda perintah sudah diterima.

const PESAN_LOGIN = {
  INVALID_LOGIN_CREDENTIALS: "Email atau password salah.",
  INVALID_PASSWORD: "Email atau password salah.",
  EMAIL_NOT_FOUND: "Email atau password salah.",
  INVALID_EMAIL: "Format email tidak sah.",
  MISSING_PASSWORD: "Password belum diisi.",
  MISSING_EMAIL: "Email belum diisi.",
  USER_DISABLED: "Akun ini dinonaktifkan di Firebase.",
  TOO_MANY_ATTEMPTS_TRY_LATER: "Terlalu banyak percobaan masuk. Tunggu beberapa menit lalu coba lagi.",
  OPERATION_NOT_ALLOWED: "Login email/password belum diaktifkan di Firebase Authentication.",
};

export class GalatAdmin extends Error {
  constructor(pesan, kode, uid = "") {
    super(pesan);
    this.kode = kode;
    this.uid = uid; // diisi kalau login berhasil tapi akunnya bukan admin (untuk didaftarkan pemilik)
  }
}

export function buatAdminFirebase(CONFIG) {
  const fb = CONFIG.firebase || {};
  const akar = String(CONFIG.pathData || "smartbin").replace(/^\/+|\/+$/g, "");
  const dbUrl = String(fb.databaseURL || "").replace(/\/+$/, "");
  const kunci = encodeURIComponent(fb.apiKey || "");
  let sesi = null; // { uid, email, idToken, refreshToken, habis }

  async function minta(url, opsi = {}) {
    try {
      return await fetch(url, { cache: "no-store", ...opsi });
    } catch {
      throw new GalatAdmin("Tidak bisa menghubungi Firebase. Cek koneksi internet.", "jaringan");
    }
  }
  async function bacaJson(r) {
    try {
      return await r.json();
    } catch {
      return null;
    }
  }

  function simpanSesi(j, email) {
    sesi = {
      uid: j.localId || j.user_id,
      email: j.email || email || sesi?.email || "",
      idToken: j.idToken || j.id_token,
      refreshToken: j.refreshToken || j.refresh_token,
      // diperbarui 1 menit sebelum habis (token Firebase berlaku 1 jam)
      habis: Date.now() + (Number(j.expiresIn || j.expires_in) || 3600) * 1000 - 60e3,
    };
  }

  async function token() {
    if (!sesi) throw new GalatAdmin("Sesi admin sudah berakhir. Masuk lagi.", "sesi");
    if (Date.now() < sesi.habis) return sesi.idToken;
    const r = await minta(`https://securetoken.googleapis.com/v1/token?key=${kunci}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: sesi.refreshToken }).toString(),
    });
    const j = await bacaJson(r);
    if (!r.ok || !j?.id_token) {
      sesi = null;
      throw new GalatAdmin("Sesi admin sudah berakhir. Masuk lagi.", "sesi");
    }
    simpanSesi(j);
    return sesi.idToken;
  }

  const urlDb = async (jalur) => `${dbUrl}/${jalur}.json?auth=${encodeURIComponent(await token())}`;

  return {
    get email() { return sesi ? sesi.email : ""; },

    async masuk(email, password) {
      sesi = null;
      const r = await minta(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${kunci}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      });
      const j = await bacaJson(r);
      if (!r.ok || !j?.idToken) {
        const mentah = String(j?.error?.message || `HTTP ${r.status}`);
        const kode = mentah.split(/[\s:]/)[0];
        throw new GalatAdmin(PESAN_LOGIN[kode] || `Gagal masuk: ${mentah.slice(0, 120)}`, kode);
      }
      simpanSesi(j, email);
      // Akun ini admin? /admin/<uid> hanya bisa dibaca oleh pemilik akunnya sendiri.
      const r2 = await minta(await urlDb(`admin/${sesi.uid}`));
      const v = await bacaJson(r2);
      if (r2.ok && v === true) return { email: sesi.email };
      const uid = sesi.uid;
      sesi = null;
      if (r2.status === 401 || r2.status === 403) {
        throw new GalatAdmin("Aturan database di Firebase belum versi terbaru (belum ada bagian admin). Deploy ulang database.rules.json.", "aturan", uid);
      }
      if (!r2.ok) throw new GalatAdmin(`Gagal memeriksa status admin (HTTP ${r2.status}).`, "cek");
      if (v !== null && v !== undefined) {
        // salah ketik yang sering terjadi di Console: "true" (teks) atau 1, padahal aturan database meminta boolean true
        throw new GalatAdmin(`Akun ini ada di daftar admin, tapi nilainya ${JSON.stringify(v).slice(0, 24)}, bukan true. Di Firebase Console ubah nilainya menjadi true (boolean, tanpa tanda kutip).`, "bukan-admin", uid);
      }
      throw new GalatAdmin("Login berhasil, tapi akun ini belum terdaftar sebagai admin.", "bukan-admin", uid);
    },

    keluar() {
      sesi = null;
    },

    // Hasil: { t } = cap waktu server saat perintah tersimpan.
    async kirim(seri, { id, nama, lokasi }) {
      const isi = { id, t: { ".sv": "timestamp" } };
      if (nama) isi.nama = nama;
      if (lokasi) isi.lokasi = lokasi;
      const r = await minta(await urlDb(`${akar}/perintah/${seri}`), { method: "PUT", body: JSON.stringify(isi) });
      const j = await bacaJson(r);
      if (r.ok) return { t: Number(j?.t) || 0 };
      if (r.status === 401 || r.status === 403) {
        throw new GalatAdmin("Ditolak Firebase: akun ini bukan admin, isiannya tidak sesuai aturan, atau aturan database belum di-deploy.", "ditolak");
      }
      throw new GalatAdmin(`Gagal mengirim perintah (HTTP ${r.status}).`, "kirim");
    },

    async batal(seri) {
      const r = await minta(await urlDb(`${akar}/perintah/${seri}`), { method: "DELETE" });
      if (!r.ok) throw new GalatAdmin(`Gagal membatalkan perintah (HTTP ${r.status}).`, "batal");
    },
  };
}
