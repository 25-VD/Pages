// app.js – Oberfläche: PDF wählen → im Browser umwandeln → per Teilen-Menü an den Kindle.
import * as pdfjs from "./vendor/pdfjs/pdf.min.mjs";
import { convertPdf, ConvertError } from "./converter.js";
import { buildEpub } from "./epub.js";

const base = new URL(".", import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.min.mjs", base).href;
const PDF_OPTS = {
  standardFontDataUrl: new URL("vendor/pdfjs/standard_fonts/", base).href,
  cMapUrl: new URL("vendor/pdfjs/cmaps/", base).href,
};

const $ = (id) => document.getElementById(id);
const steps = ["step-pick", "step-work", "step-done", "step-error"];
const show = (id) => steps.forEach((s) => { $(s).hidden = s !== id; });

let state = null;     // { file, result, epubFile, builtFor, urls: [] }

// ---------------------------------------------------------------- Kindle-Adresse (nur lokal)

const store = {
  get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* privates Fenster */ } },
};
function refreshAddress() {
  const a = $("kindle").value.trim();
  $("addr-row").hidden = !a;
  $("addr-show").textContent = a;
}
$("kindle").value = store.get("kindleAdresse");
refreshAddress();
$("kindle").addEventListener("input", () => { store.set("kindleAdresse", $("kindle").value.trim()); refreshAddress(); });

$("copy").addEventListener("click", async () => {
  const a = $("kindle").value.trim();
  try { await navigator.clipboard.writeText(a); }
  catch {
    const r = document.createRange(); r.selectNodeContents($("addr-show"));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand("copy");
  }
  $("copy").textContent = "Kopiert ✓";
  setTimeout(() => { $("copy").textContent = "Kopieren"; }, 1800);
});

// ---------------------------------------------------------------- Umwandeln

$("file").addEventListener("change", () => {
  const f = $("file").files?.[0];
  $("file").value = "";
  if (f) run(f);
});

async function run(file) {
  reset(false);
  state = { file, urls: [] };
  $("work-name").textContent = file.name;
  $("work-text").textContent = "Wird geöffnet …";
  setBar(0);
  show("step-work");
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const result = await convertPdf(pdfjs, data, {
      ...PDF_OPTS,
      fileName: file.name,
      onProgress: (i, n, phase) => {
        // Lesen = 0–70 %, Umwandeln = 70–100 %
        const p = phase === "lesen" ? (i / n) * 70 : 70 + (i / n) * 30;
        setBar(p);
        $("work-text").textContent = phase === "lesen" ? `Seite ${i} von ${n} wird gelesen …` : `Absätze und Kapitel werden aufgebaut …`;
      },
    });
    state.result = result;
    state.epubFile = makeFile(result.epub, result.title, result.author);
    state.builtFor = `${result.title}\u0000${result.author}`;
    showResult(result);
  } catch (e) {
    showError(e);
  }
}

function setBar(p) {
  $("bar-fill").style.width = `${Math.max(2, Math.min(100, p))}%`;
  $("bar").setAttribute("aria-valuenow", String(Math.round(p)));
}

function makeFile(bytes, title, author) {
  const name = `${title}${author ? " - " + author : ""}`
    .normalize("NFC").replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || "Buch";
  return new File([bytes], `${name}.epub`, { type: "application/epub+zip" });
}

function showResult(r) {
  const s = r.stats;
  const parts = [`${s.pages} Seiten`, `${s.chapters} ${s.chapters === 1 ? "Kapitel" : "Kapitel"}`];
  const imgs = s.images + s.graphicPages;
  if (imgs) parts.push(`${imgs} ${imgs === 1 ? "Bild" : "Bilder"}`);
  if (s.furnitureRemoved) parts.push(`${s.furnitureRemoved} Kopf-/Fußzeilen entfernt`);
  $("stats").textContent = parts.join(" · ");
  $("title").value = r.title;
  $("author").value = r.author;

  if (r.cover) {
    const url = URL.createObjectURL(new Blob([r.cover], { type: "image/jpeg" }));
    state.urls.push(url);
    $("cover").src = url;
    $("cover").hidden = false;
  } else $("cover").hidden = true;

  renderPreview(r.previewHtml);
  $("preview-wrap").hidden = true;
  $("toggle-preview").setAttribute("aria-expanded", "false");
  $("toggle-preview").textContent = "Vorschau";
  show("step-done");
}

function renderPreview(html) {
  // Das HTML stammt aus unserem eigenen Konverter (alle Texte sind dort maskiert).
  const imgUrls = new Map();
  for (const im of state.result.images) {
    const url = URL.createObjectURL(new Blob([im.data], { type: "image/jpeg" }));
    state.urls.push(url);
    imgUrls.set(im.name, url);
  }
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  doc.querySelectorAll("img").forEach((img) => {
    const name = (img.getAttribute("src") || "").split("/").pop();
    if (imgUrls.has(name)) img.src = imgUrls.get(name); else img.remove();
  });
  doc.querySelectorAll("script, style, iframe, object").forEach((el) => el.remove());
  const target = $("preview");
  target.replaceChildren(...doc.body.firstChild.childNodes);
}

function showError(e) {
  const code = e instanceof ConvertError ? e.code : "other";
  const texts = {
    scanned: ["Diese PDF enthält keinen Text", "Sie besteht nur aus Bildern (eingescannt). Daraus lässt sich kein fließender Text machen. Du kannst sie aber als PDF an den Kindle schicken – dort kannst du dann zoomen, aber nicht die Schrift ändern."],
    password: ["Die PDF ist passwortgeschützt", "Geschützte PDFs lassen sich nicht umwandeln."],
    broken: ["Die Datei lässt sich nicht öffnen", "Sie ist beschädigt oder keine PDF."],
    other: ["Das hat leider nicht geklappt", `Fehler: ${e?.message || e}`],
  };
  const [t, d] = texts[code] || texts.other;
  $("err-title").textContent = t;
  $("err-text").textContent = d;
  $("share-original").hidden = code !== "scanned";
  show("step-error");
}

function currentEpub() {
  const t = $("title").value.trim() || state.result.title;
  const a = $("author").value.trim();
  const key = `${t}\u0000${a}`;
  if (key !== state.builtFor) {
    const r = state.result;
    const { epub } = buildEpub({ title: t, author: a, lang: r.lang, items: r.items, images: r.images, cover: r.cover });
    state.epubFile = makeFile(epub, t, a);
    state.builtFor = key;
  }
  return state.epubFile;
}

// ---------------------------------------------------------------- Senden / Sichern

async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
    } catch (e) {
      if (e?.name !== "AbortError") download(file);   // abgebrochen = kein Fehler
    }
  } else {
    download(file);
    alert("Teilen wird von diesem Browser nicht unterstützt – die Datei wurde gespeichert. Schicke sie per Mail an deine Kindle-Adresse.");
  }
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$("share").addEventListener("click", () => shareFile(currentEpub()));
$("download").addEventListener("click", () => download(currentEpub()));
$("share-original").addEventListener("click", () => state?.file && shareFile(state.file));

// ---------------------------------------------------------------- Vorschau

let previewSize = 17;
$("toggle-preview").addEventListener("click", () => {
  const open = $("preview-wrap").hidden;
  $("preview-wrap").hidden = !open;
  $("toggle-preview").setAttribute("aria-expanded", String(open));
  $("toggle-preview").textContent = open ? "Vorschau ▴" : "Vorschau";
});
const setSize = (d) => { previewSize = Math.max(12, Math.min(30, previewSize + d)); $("preview").style.setProperty("--size", `${previewSize}px`); };
$("smaller").addEventListener("click", () => setSize(-2));
$("bigger").addEventListener("click", () => setSize(2));

// ---------------------------------------------------------------- Zurücksetzen

function reset(showPick = true) {
  if (state?.urls) state.urls.forEach((u) => URL.revokeObjectURL(u));
  state = null;
  $("preview").replaceChildren();
  $("cover").removeAttribute("src");
  if (showPick) show("step-pick");
}
$("again").addEventListener("click", () => reset());
$("again2").addEventListener("click", () => reset());

// ---------------------------------------------------------------- Offline / Home-Bildschirm

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* ohne Offline-Modus */ });
}
