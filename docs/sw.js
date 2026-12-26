// sw.js – Offline-Modus. Die Versionsnummer setzt ../web-version.sh.
const VERSION = "12";
const CACHE = "pdf2kindle-v" + VERSION;
const APP = ["styles.css", "app.js", "converter.js", "layout.js", "epub.js", "epubin.js", "reader.js", "cover.js", "title.js", "amazon.js",
  "vendor/pdfjs/polyfills.mjs", "vendor/pdfjs/pdf.worker.entry.mjs"].map((f) => `${f}?v=${VERSION}`);
const REST = ["./", "index.html", "manifest.webmanifest", "fonts/literata-latin.woff2",
  "icons/favicon-48.png", "icons/icon-192.png", "icons/apple-touch-icon.png",
  "vendor/pdfjs/pdf.min.mjs", "vendor/pdfjs/pdf.worker.min.mjs",
  "vendor/pdfjs/wasm/jbig2.wasm", "vendor/pdfjs/wasm/openjpeg.wasm", "vendor/pdfjs/wasm/qcms_bg.wasm"];

self.addEventListener("install", (e) => {
  // "no-cache": Im Zwischenspeicher des Browsers können noch alte Dateien liegen, also bei jeder beim Server nachfragen. Was die Seite eben erst geladen hat, kommt nicht noch einmal (beim ersten Besuch 370 KB)
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...APP, ...REST].map((u) => new Request(u, { cache: "no-cache" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

/** Alles mit ?v=…, pdf.js, Schriften und Symbole gehört fest zu einer Version: sofort aus dem Speicher. */
async function stored(req) {
  const cache = await caches.open(CACHE), hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

/** Die Seite selbst: frisch aus dem Netz. Kommt 2 s lang nichts, aus dem Speicher. Eine neue index.html nie in den alten
    Speicher legen: Sie passt nur zu ihren eigenen Teilen, und die holt der neue Service Worker beim Einrichten. */
async function fresh(req) {
  const cache = await caches.open(CACHE), net = fetch(req, { cache: "no-cache" });
  net.catch(() => {});
  const old = async () => (await cache.match(req)) || (req.mode === "navigate" ? cache.match("index.html") : undefined);
  try {
    return (await Promise.race([net, new Promise((r) => setTimeout(r, 2000))])) || (await old()) || (await net);
  } catch { return (await old()) || Response.error(); }
}

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(url.searchParams.has("v") || /\/(vendor|fonts|icons)\//.test(url.pathname) ? stored(req) : fresh(req));
});
