// Service worker Smart Dustbin: dipakai untuk menampilkan notifikasi (wajib di Android)
// dan agar website bisa dipasang ke layar utama HP. Tidak menyimpan cache halaman,
// jadi setiap perubahan website langsung terlihat setelah deploy.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const tujuan = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((daftar) => {
      for (const c of daftar) {
        if (c.url.startsWith(self.registration.scope) && "focus" in c) return c.focus();
      }
      return self.clients.openWindow(tujuan);
    }),
  );
});
