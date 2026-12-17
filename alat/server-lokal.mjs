// Menjalankan website di komputer sendiri (http://localhost:5500) tanpa install apa pun selain Node.js.
// Pakai: node alat/server-lokal.mjs   (atau klik dua kali jalankan-website.bat)
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { join, extname, normalize, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../public");
const port = Number(process.env.PORT || 5500);
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json",
};

createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = normalize(join(root, p));
    if (!file.startsWith(root)) throw new Error("di luar folder");
    if (!(await stat(file)).isFile()) throw new Error("bukan file");
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Tidak ditemukan");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`Website Smart Dustbin berjalan di  http://localhost:${port}`);
  console.log(`Mode demo paksa:                   http://localhost:${port}/?demo=1`);
  console.log("Tekan Ctrl+C untuk berhenti.");
});
