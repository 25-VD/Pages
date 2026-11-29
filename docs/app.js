// app.js – UI: pick a PDF or EPUB → convert/check in the browser → send via the share sheet.
import "./vendor/pdfjs/polyfills.mjs";            // must come before pdf.js (older Safari)
import * as pdfjs from "./vendor/pdfjs/pdf.min.mjs";
import { convertPdf, ConvertError } from "./converter.js";
import { buildEpub } from "./epub.js";
import { inspectEpub, EpubError } from "./epubin.js";

export const APP_VERSION = "6";
window.__appVersion = APP_VERSION;       // index.html prüft das (veralteter Code im Offline-Speicher?)

const base = new URL(".", import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/pdf.worker.entry.mjs", base).href;
const PDF_OPTS = {
  standardFontDataUrl: new URL("vendor/pdfjs/standard_fonts/", base).href,
  cMapUrl: new URL("vendor/pdfjs/cmaps/", base).href,
};
const MAIL_LIMIT = 20 * 1024 * 1024;   // above this, iCloud Mail sends a "Mail Drop" link, which Amazon rejects

const $ = (id) => document.getElementById(id);

// Can this browser pass files to the system share sheet (iPhone/iPad, Android, Safari on Mac)?
// Chrome/Firefox on a computer usually can't – then we download and explain the next step.
const CAN_SHARE_FILES = (() => {
  try { return !!navigator.canShare?.({ files: [new File(["x"], "test.epub", { type: "application/epub+zip" })] }); }
  catch { return false; }
})();

function amazonSite() {
  const [lang, region = ""] = (navigator.language || "en-US").toLowerCase().split("-");
  const byRegion = { gb: "amazon.co.uk", de: "amazon.de", at: "amazon.de", ch: "amazon.de", fr: "amazon.fr", it: "amazon.it",
    es: "amazon.es", nl: "amazon.nl", jp: "amazon.co.jp", ca: "amazon.ca", au: "amazon.com.au", in: "amazon.in", br: "amazon.com.br", mx: "amazon.com.mx" };
  const byLang = { de: "amazon.de", fr: "amazon.fr", it: "amazon.it", es: "amazon.es", nl: "amazon.nl", ja: "amazon.co.jp" };
  return byRegion[region] || byLang[lang] || "amazon.com";
}

function useDesktopMode(on) {
  $("share-label").textContent = on ? "Download for Kindle" : "Send to Kindle";
  $("help-share").hidden = on;
  $("help-desktop").hidden = !on;
  $("download").hidden = on;                 // the main button already downloads
}
const steps = ["step-pick", "step-work", "step-done", "step-error"];
const show = (id) => steps.forEach((s) => { $(s).hidden = s !== id; });

let state = null;     // { file, kind, result, outFile, builtFor, urls: [] }

// ---------------------------------------------------------------- Kindle address (local only)

const store = {
  get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
function refreshAddress() {
  const a = $("kindle").value.trim();
  $("addr-row").hidden = !a;
  $("addr-show").textContent = a;
  const subject = state?.result?.title ? `?subject=${encodeURIComponent(state.result.title)}` : "";
  $("mail-link").href = `mailto:${a.replace(/[^\w.+@-]/g, "")}${subject}`;
  $("mail-link").textContent = a ? `write an email to ${a}` : "write an email to your Kindle address (enter it below)";
}
$("stk-link").href = `https://www.${amazonSite()}/sendtokindle`;
useDesktopMode(!CAN_SHARE_FILES);
// Personal link: …/Pages/#kindle=name@kindle.com fills in the address once and saves it on this device.
// The part after "#" is never sent to the server and is removed from the address bar right away.
{
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("kindle")?.trim();
  if (fromLink && /^[^@\s]+@(free\.)?kindle\.(com|cn)$/i.test(fromLink)) store.set("kindleAddress", fromLink);
  if (location.hash.includes("kindle=")) history.replaceState(null, "", location.pathname + location.search);
}
$("kindle").value = store.get("kindleAddress") || store.get("kindleAdresse");
refreshAddress();
$("kindle").addEventListener("input", () => { store.set("kindleAddress", $("kindle").value.trim()); refreshAddress(); });

$("copy").addEventListener("click", async () => {
  const a = $("kindle").value.trim();
  try { await navigator.clipboard.writeText(a); }
  catch {
    const r = document.createRange(); r.selectNodeContents($("addr-show"));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    document.execCommand("copy");
  }
  $("copy").textContent = "Copied ✓";
  setTimeout(() => { $("copy").textContent = "Copy"; }, 1800);
});

// ---------------------------------------------------------------- Pick a file

$("file").addEventListener("change", () => {
  const f = $("file").files?.[0];
  $("file").value = "";
  if (f) run(f);
});

const isEpub = (f) => /\.epub$/i.test(f.name) || f.type === "application/epub+zip";

async function run(file) {
  reset(false);
  state = { file, urls: [], kind: isEpub(file) ? "epub" : "pdf" };
  $("work-name").textContent = file.name;
  $("work-text").textContent = state.kind === "epub" ? "Checking EPUB …" : "Opening …";
  setBar(state.kind === "epub" ? 40 : 0);
  show("step-work");
  try {
    if (state.kind === "epub") await runEpub(file);
    else await runPdf(file);
  } catch (e) {
    showError(e);
  }
}

async function runPdf(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const result = await convertPdf(pdfjs, data, {
    ...PDF_OPTS,
    fileName: file.name,
    onProgress: (i, n, phase) => {
      // reading = 0–70 %, building = 70–100 %
      const p = phase === "lesen" ? (i / n) * 70 : 70 + (i / n) * 30;
      setBar(p);
      $("work-text").textContent = phase === "lesen" ? `Reading page ${i} of ${n} …` : "Building paragraphs and chapters …";
    },
  });
  state.result = result;
  state.outFile = makeFile(result.epub, result.title, result.author);
  state.builtFor = `${result.title}\u0000${result.author}`;
  showPdfResult(result);
}

async function runEpub(file) {
  const r = await inspectEpub(file);
  state.result = r;
  state.outFile = r.file;
  setBar(100);
  showEpubResult(r);
}

function setBar(p) {
  $("bar-fill").style.width = `${Math.max(2, Math.min(100, p))}%`;
  $("bar").setAttribute("aria-valuenow", String(Math.round(p)));
}

function makeFile(bytes, title, author) {
  const name = `${title}${author ? " - " + author : ""}`
    .normalize("NFC").replace(/[\/\\:*?"<>|\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 120) || "Book";
  return new File([bytes], `${name}.epub`, { type: "application/epub+zip" });
}

const mb = (n) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;

function setCover(bytes, type) {
  if (!bytes) { $("cover").hidden = true; return; }
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  state.urls.push(url);
  $("cover").src = url;
  $("cover").hidden = false;
}

function setNote(text) {
  $("note").textContent = text || "";
  $("note").hidden = !text;
}

function sizeWarning(size) {
  return size > MAIL_LIMIT
    ? `This file is ${mb(size)}. Mail may send it as a “Mail Drop” link, which Amazon doesn't accept. If it doesn't arrive, tap “Save file” and upload it at amazon.com/sendtokindle instead (up to 200 MB).`
    : "";
}

// ---------------------------------------------------------------- Results

function showPdfResult(r) {
  queueMicrotask(refreshAddress);
  const s = r.stats;
  const parts = [`${s.pages} ${s.pages === 1 ? "page" : "pages"}`, `${s.chapters} ${s.chapters === 1 ? "chapter" : "chapters"}`];
  const imgs = s.images + s.graphicPages;
  if (imgs) parts.push(`${imgs} ${imgs === 1 ? "image" : "images"}`);
  if (s.furnitureRemoved) parts.push(`${s.furnitureRemoved} headers/footers removed`);
  $("done-title").textContent = "✓ Converted";
  $("book-title").hidden = true;
  $("stats").textContent = parts.join(" · ");
  $("meta-fields").hidden = false;
  $("title").value = r.title;
  $("author").value = r.author;
  setCover(r.cover, "image/jpeg");
  setNote(sizeWarning(state.outFile.size));
  renderPreview(r.previewHtml, r.lang);
  $("toggle-preview").hidden = false;
  closePreview();
  show("step-done");
}

function showEpubResult(r) {
  queueMicrotask(refreshAddress);
  $("done-title").textContent = "✓ Ready to send";
  $("book-title").textContent = r.author ? `${r.title} — ${r.author}` : r.title;
  $("book-title").hidden = false;
  const parts = [`EPUB · ${mb(r.size)}`, "no copy protection"];
  if (r.repaired) parts.push("file structure fixed");
  $("stats").textContent = parts.join(" · ");
  $("meta-fields").hidden = true;
  setCover(r.cover?.data, r.cover?.type);
  const notes = [];
  if (r.fixedLayout) notes.push("This EPUB has a fixed page layout (e.g. a picture book or comic). It will arrive on the Kindle, but the font size can't be changed there.");
  const w = sizeWarning(r.size);
  if (w) notes.push(w);
  setNote(notes.join(" "));
  $("toggle-preview").hidden = true;
  closePreview();
  show("step-done");
}

function renderPreview(html, lang) {
  // The HTML comes from our own converter (all text is escaped there).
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
  $("preview").lang = lang || "";
  $("preview").replaceChildren(...doc.body.firstChild.childNodes);
}

function showError(e) {
  const code = (e instanceof ConvertError || e instanceof EpubError) ? e.code : "other";
  const texts = {
    scanned: ["This PDF contains no text", "It only consists of images (scanned pages), so it can't be turned into flowing text. You can still send it to your Kindle as a PDF – you can zoom there, but not change the font size."],
    password: ["This PDF is password-protected", "Protected PDFs can't be converted."],
    broken: ["This file can't be opened", e?.message || "It is damaged or not a PDF/EPUB."],
    "drm-apple": ["This book is copy-protected", "Books bought in the Apple Book Store are protected with Apple's DRM and can only be read in Apple Books. They can't be sent to a Kindle."],
    drm: ["This book is copy-protected", `${e?.message || ""} Copy-protected books can't be sent to a Kindle.`],
    old: ["Your browser is too old", "Please update iOS / your browser and try again."],
    other: ["Sorry, that didn't work", `Error: ${e?.message || e}`],
  };
  const [t, d] = texts[code] || texts.other;
  $("err-title").textContent = t;
  $("err-text").textContent = d;
  $("share-original").hidden = code !== "scanned";
  show("step-error");
}

function currentFile() {
  if (state.kind === "epub") return state.outFile;
  const t = $("title").value.trim() || state.result.title;
  const a = $("author").value.trim();
  const key = `${t}\u0000${a}`;
  if (key !== state.builtFor) {
    const r = state.result;
    const { epub } = buildEpub({ title: t, author: a, lang: r.lang, items: r.items, images: r.images, cover: r.cover });
    state.outFile = makeFile(epub, t, a);
    state.builtFor = key;
  }
  return state.outFile;
}

// ---------------------------------------------------------------- Send / save

async function shareFile(file) {
  if (CAN_SHARE_FILES && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return;
    } catch (e) {
      if (e?.name === "AbortError") return;        // cancelled = not an error
      useDesktopMode(true);                        // sharing failed: fall back to download
    }
  }
  download(file);
  const help = $("help-desktop");
  help.hidden = false;
  help.classList.remove("flash"); void help.offsetWidth; help.classList.add("flash");
  help.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

$("share").addEventListener("click", () => shareFile(currentFile()));
$("download").addEventListener("click", () => download(currentFile()));
$("share-original").addEventListener("click", () => state?.file && shareFile(state.file));

// ---------------------------------------------------------------- Preview

let previewSize = 17;
function closePreview() {
  $("preview-wrap").hidden = true;
  $("toggle-preview").setAttribute("aria-expanded", "false");
  $("toggle-preview").textContent = "Preview";
}
$("toggle-preview").addEventListener("click", () => {
  const open = $("preview-wrap").hidden;
  $("preview-wrap").hidden = !open;
  $("toggle-preview").setAttribute("aria-expanded", String(open));
  $("toggle-preview").textContent = open ? "Preview ▴" : "Preview";
});
const setSize = (d) => { previewSize = Math.max(12, Math.min(30, previewSize + d)); $("preview").style.setProperty("--size", `${previewSize}px`); };
$("smaller").addEventListener("click", () => setSize(-2));
$("bigger").addEventListener("click", () => setSize(2));

// ---------------------------------------------------------------- Reset

function reset(showPick = true) {
  if (state?.urls) state.urls.forEach((u) => URL.revokeObjectURL(u));
  state = null;
  $("preview").replaceChildren();
  $("cover").removeAttribute("src");
  if (showPick) show("step-pick");
}
$("again").addEventListener("click", () => reset());
$("again2").addEventListener("click", () => reset());

// ---------------------------------------------------------------- Offline / home screen

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* no offline mode */ });
}
