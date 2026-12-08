// AiraPay Employee PWA Service Worker
// Network-first for all navigation and API requests so live QR tokens, GPS checks, and auth never serve stale cache.
const CACHE_NAME = "airapay-pwa-v1";
const STATIC_ASSETS = ["/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API responses or dynamic QR/auth endpoints
  if (url.pathname.startsWith("/api/")) return;

  if (STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req))
    );
    return;
  }

  // Network-first with clean offline fallback for page navigations
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(
        () =>
          new Response(
            '<!doctype html><html lang="id"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>AiraPay Offline</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#0b0f19;color:#f5f5f7;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{max-width:340px;background:#161619;border:1px solid rgba(255,255,255,.1);border-radius:18px;padding:24px}h1{font-size:18px;margin:0 0 8px}p{font-size:13px;color:#a1a1a6;line-height:1.5;margin:0 0 18px}button{background:#0071e3;color:#fff;border:none;border-radius:10px;padding:10px 18px;font-size:13px;font-weight:600;cursor:pointer}</style></head><body><div class="card"><h1>Koneksi Terputus</h1><p>AiraPay membutuhkan koneksi internet untuk verifikasi presensi QR secara real-time.</p><button onclick="location.reload()">Coba Lagi</button></div></body></html>',
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
          )
      )
    );
  }
});
