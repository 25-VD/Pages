// sw.js – Offline-Modus. Bei neuen Versionen CACHE hochzählen.
const CACHE = "pdf2kindle-v6";
const SHELL = [
  "./", "index.html", "styles.css", "app.js", "converter.js", "epub.js", "epubin.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/apple-touch-icon.png",
  "vendor/pdfjs/polyfills.mjs", "vendor/pdfjs/pdf.min.mjs",
  "vendor/pdfjs/pdf.worker.entry.mjs", "vendor/pdfjs/pdf.worker.min.mjs",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  // pdf.js (vendor/) ändert sich nie: sofort aus dem Cache
  if (url.pathname.includes("/vendor/")) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // Seite und App-Dateien: immer zuerst frisch aus dem Netz, damit Seite und Code
  // zusammenpassen. Nur ohne Netz aus dem Cache.
  e.respondWith(fetch(req, { cache: "no-cache" }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
    return res;
  }).catch(() => caches.match(req).then((r) => r || (req.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
