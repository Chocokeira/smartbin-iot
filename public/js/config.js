// =====================================================================
//  KONFIGURASI WEBSITE SMART DUSTBIN
//  Isi bagian "firebase" dengan config dari Firebase Console:
//  Project settings > General > Your apps > (ikon </>) Web app > SDK setup and configuration > Config
//
//  Selama masih berisi "GANTI", website otomatis berjalan dalam MODE DEMO
//  (data simulasi). Mode demo juga bisa dipaksa dengan menambahkan ?demo=1 di URL.
// =====================================================================

export const CONFIG = {
  firebase: {
    apiKey: "AIzaSyColAuUlaSiEGclFKWz_UPzpEbrPPFJM4E",
    authDomain: "smartbin-86568.firebaseapp.com",
    databaseURL: "https://smartbin-86568-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "smartbin-86568",
    storageBucket: "smartbin-86568.firebasestorage.app",
    messagingSenderId: "229742253674",
    appId: "1:229742253674:web:9532b87e4f2d03c3665c13",
  },

  // Lokasi data di Realtime Database. HARUS sama dengan PATH_DATA di esp32/SmartBin_ESP32/config.h
  pathData: "smartbin",

  // Notifikasi HP lewat aplikasi ntfy (https://ntfy.sh). HARUS sama dengan NTFY_TOPIK di config.h.
  // Pakai nama yang sulit ditebak, karena siapa pun yang tahu nama topik bisa ikut membaca notifikasinya.
  ntfyServer: "https://ntfy.sh",
  ntfyTopik: "smartbin-i865v53d2z68mokf",

  // Nilai cadangan. Kalau ESP32 sudah mengirim data, website memakai batas dari config.h ESP32.
  batasPenuhDefault: 80,      // % isi bak dianggap hampir penuh
  batasBateraiDefault: 20,    // % baterai dianggap lemah
  batasOfflineDetik: 90,      // alat dianggap offline kalau tidak ada kabar selama ini
};
