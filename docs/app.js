// app.js – the whole flow: pick a file → make the book → send it or download it.
// pdf.js is loaded in the background, so buttons work before it has arrived.
import { convertPdf, ConvertError } from "./converter.js?v=10";
import { buildEpub, previewHtml } from "./epub.js?v=10";
import { inspectEpub, EpubError } from "./epubin.js?v=10";
import { Reader } from "./reader.js?v=10";
import { drawCover, firstDesign, fontsReady, jpegBytes, DESIGN_COUNT } from "./cover.js?v=10";
import { pickTitle, pickAuthor } from "./title.js?v=10";
import { STORES, guessStore, prefsUrl, uploadUrl, labels } from "./amazon.js?v=10";

export const APP_VERSION = "10";
window.__appVersion = APP_VERSION;                       // index.html checks this (stale offline copy?)

const base = new URL(".", import.meta.url);
const url = (path) => new URL(path, base).href;
let pdfjs = null, tries = 0;
function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const again = tries++ ? `&try=${tries}` : "";          // browsers remember a failed import, so ask under a new address
  pdfjs = (async () => {
    await import(`./vendor/pdfjs/polyfills.mjs?v=10${again}`);   // must come before pdf.js (older Safari)
    const lib = await import(`./vendor/pdfjs/pdf.min.mjs${again.replace("&", "?")}`);
    lib.GlobalWorkerOptions.workerSrc = url(`vendor/pdfjs/pdf.worker.entry.mjs?v=10${again}`);
    return lib;
  })();
  pdfjs.catch(() => { pdfjs = null; });
  return pdfjs;
}
loadPdfjs().catch(() => { /* tried again when a PDF is picked */ });

const $ = (id) => document.getElementById(id);
const body = document.body;
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const UA = navigator.userAgent;
const IS_ANDROID = /Android/i.test(UA);
const IS_IOS = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
const IS_TOUCH = IS_ANDROID || IS_IOS;
// Android WebView (Telegram, Instagram and so on): no share menu, and a file made by the page is never saved
const IN_APP = IS_ANDROID && /\bChrome\//.test(UA) && !navigator.canShare && !/DuckDuckGo|MiuiBrowser|HuaweiBrowser|HeyTapBrowser|VivoBrowser|UCBrowser/i.test(UA);
const MAIL_LIMIT = 15 * 1024 * 1024;                     // a file grows by a third inside an email; above 20 MB mail apps send a link, which Amazon ignores
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (n) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}\u00a0KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)}\u00a0MB`;
const count = (n, one, many = one + "s") => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

const store = {
  get(k) { try { return localStorage.getItem(k) || ""; } catch { return ""; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ---------------------------------------------------------------- toast

let toastTimer;
function toast(text, ms = 4200) {
  const open = document.querySelector("dialog[open]");
  (open || body).append($("toast"));                     // an open dialog covers everything outside it
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), ms);
}

// ---------------------------------------------------------------- Kindle email and Amazon store (saved in this browser only)

const KINDLE = /[a-z0-9._%+-]+@(?:free\.)?kindle\.(?:com|cn)/i;
const address = () => store.get("kindleAddress") || store.get("kindleAdresse");
let amazon = STORES.includes(store.get("amazonStore")) ? store.get("amazonStore") : guessStore();

// Personal link: …/Pages/#kindle=name@kindle.com fills in the address once and saves it on this device.
// The part after "#" is never sent to the server and is removed from the address bar right away.
function readLink() {
  const a = new URLSearchParams(location.hash.slice(1)).get("kindle")?.trim() || "";
  if (a && KINDLE.exec(a)?.[0] === a) { store.set("kindleAddress", a); toast(`Saved: books go to ${a}`); }
  if (location.hash.includes("kindle=")) history.replaceState(null, "", location.pathname + location.search);
}
readLink();
addEventListener("hashchange", () => {                    // the page was open already
  readLink(); refreshAddress();
  if ($("kindle-dialog").open) { $("kindle").value = address(); $("kindle").dispatchEvent(new Event("input")); }
});
/** The way to this page for another browser, with the Kindle email if there is one. */
const tail = () => location.pathname + (address() ? `#kindle=${address()}` : "");

function refreshAddress() {
  const a = address();
  $("kindle-open").textContent = a || "Get my Kindle email";
  $("kindle-open").classList.toggle("set", !!a);
  $("kindle-open").setAttribute("aria-label", a ? `Your Kindle email: ${a}. Change it` : "Get my Kindle email");
  $("inapp-open").href = `intent://${location.host}${tail()}#Intent;scheme=https;end`;
  refreshHint();
}

function refreshStore() {
  const l = labels(amazon);
  document.querySelectorAll(".amazon-prefs").forEach((e) => { e.href = prefsUrl(amazon); });
  document.querySelectorAll(".amazon-upload").forEach((e) => { e.href = uploadUrl(amazon); });
  document.querySelectorAll(".lbl-section").forEach((e) => { e.textContent = l.section; });
  document.querySelectorAll(".lbl-approved").forEach((e) => { e.textContent = l.approved; });
  $("store").style.width = `${amazon.length + 2.5}ch`;
}
$("store").append(...STORES.map((s) => new Option(s, s, false, s === amazon)));
$("store").addEventListener("change", () => { amazon = $("store").value; store.set("amazonStore", amazon); refreshStore(); });

let afterSave = null, wentToAmazon = false;
function openKindle(then = null) {
  afterSave = then;
  const a = address();
  $("kd-title").textContent = a ? "Your Kindle email" : "Get your Kindle email";
  $("kindle-form").classList.toggle("known", !!a);
  $("kindle").value = a;
  $("kindle-link").hidden = !a;
  $("kindle-err").textContent = "";
  weighKindleButtons();
  openDialog($("kindle-dialog"));
}
function weighKindleButtons() {                          // the next sensible step is the dark button
  const ready = KINDLE.test($("kindle").value);
  $("kindle-save").textContent = afterSave ? "Save and continue" : "Save";
  $("kindle-save").classList.toggle("primary", ready);
  $("amazon-go").classList.toggle("primary", !ready);
}
$("kindle-open").addEventListener("click", () => openKindle());
$("amazon-go").addEventListener("click", () => { wentToAmazon = true; });
document.addEventListener("visibilitychange", () => {    // back from Amazon: point at the next step
  if (document.visibilityState !== "visible" || !wentToAmazon || !$("kindle-dialog").open) return;
  wentToAmazon = false;
  if ($("kindle").value) return;
  const f = $("kindle").closest(".field");
  f.classList.remove("nudge"); void f.offsetWidth; f.classList.add("nudge");
  f.scrollIntoView({ block: "center", behavior: "smooth" });
  if (!IS_TOUCH) $("kindle").focus();
});
$("kindle").addEventListener("input", () => { $("kindle-err").textContent = ""; weighKindleButtons(); });
$("kindle").addEventListener("paste", (e) => {           // keep only the address from a longer copied text
  const m = KINDLE.exec(e.clipboardData?.getData("text") || "");
  if (m) { e.preventDefault(); $("kindle").value = m[0]; $("kindle").dispatchEvent(new Event("input")); }
});
$("paste").hidden = !navigator.clipboard?.readText;
$("paste").addEventListener("click", async () => {
  try {
    const text = await navigator.clipboard.readText(), m = KINDLE.exec(text);
    if (m) $("kindle").value = m[0];
    $("kindle").dispatchEvent(new Event("input"));
    if (!m) $("kindle-err").textContent = "There’s no Kindle address on your clipboard yet. It ends in @kindle.com.";
  } catch { $("kindle").focus(); }
});
$("kindle-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const typed = $("kindle").value.trim().replace(/^[<("'„“]+|[>)"'”“.,;:]+$/g, ""), m = KINDLE.exec(typed);
  if ((typed || !address()) && m?.[0] !== typed) {
    $("kindle-err").textContent = /\s/.test(typed) ? "There’s a space in it. A Kindle address has none, it looks like name_a1b2c3@kindle.com." : /@/.test(typed) ? "That’s not a Kindle address. It has to end in @kindle.com." : "Something is missing. A Kindle address looks like name_a1b2c3@kindle.com.";
    $("kindle").focus();
    return;
  }
  store.set("kindleAddress", typed);
  store.set("kindleAdresse", "");
  refreshAddress();
  $("kindle-dialog").close();
  const then = afterSave; afterSave = null;
  if (then && typed) then();                              // still inside the same tap, so the share sheet may open
  else if (typed) toast("Your Kindle email is saved.");
});
$("kindle-link").addEventListener("click", async () => {
  const link = location.origin + tail();
  toast(await copy(link) ? "Link copied. Open it once on your other device." : link, 6000);
});

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const t = document.createElement("textarea");
    t.value = text; t.className = "vh";
    (document.querySelector("dialog[open]") || body).append(t); t.select();
    const done = document.execCommand("copy"); t.remove();
    return done;
  }
}

/** Opens a dialog and starts at its heading, not at the close button. */
function openDialog(d) {
  d.showModal(); d.since = performance.now();
  d.scrollTop = 0;
  d.querySelector("h2").focus({ preventScroll: true });
}
document.querySelectorAll("dialog").forEach((d) => {
  let down = false;                                      // close only if the press began and ended on the dark area outside
  const outside = (e) => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  d.addEventListener("pointerdown", (e) => { down = outside(e) && e.timeStamp - d.since > 500; });   // 500 ms: the second half of a double click
  d.addEventListener("click", (e) => { if ((down && outside(e)) || e.target.closest("[data-close]")) d.close(); });
  d.addEventListener("click", (e) => { if (e.timeStamp - d.since < 400) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);     // the second of two quick taps wasn't meant for a button that has only just appeared (timeStamp: when it was tapped, however busy the page was)
  d.addEventListener("close", () => { if (d.contains($("toast"))) body.append($("toast")); });
});

// ---------------------------------------------------------------- stage

const reader = new Reader($("view"), () => refreshReader());
let job = null, queue = [], several = false, runs = 0;

let awake = null;
async function keepAwake(on) {                           // a phone that locks itself would stop the work
  awake?.release().catch(() => {}); awake = null;
  if (!on) return;
  try {
    const lock = await navigator.wakeLock?.request("screen");
    if (lock && body.dataset.state === "work" && !awake) awake = lock; else lock?.release();
  } catch { /* battery saver */ }
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && body.dataset.state === "work") keepAwake(true); });

function go(state) {
  body.dataset.state = state;
  if (state !== "idle") body.classList.add("used");       // the sheet is dealt once, not again after Cancel
  keepAwake(state === "work");
  document.title = state === "work" ? "Working… PDF to Kindle" : state === "done" ? `Ready: ${job.title}` : "PDF to Kindle";
  document.querySelectorAll(".pane").forEach((p) => { p.hidden = p.dataset.pane !== state; });
  $("tools").hidden = state !== "done" || !job?.hasText;
  $("tools").classList.toggle("off", !!job?.pictures);    // nothing to resize, but the cover button keeps its place
  $("swap").hidden = state !== "done" || job?.kind !== "pdf";
  $("book").hidden = state !== "done" || !job?.coverUrl;
  if (state !== "done") body.classList.remove("no-text");
  if (state === "idle" || state === "error") { setProgress(0); $("foot-l").textContent = "Page 1"; $("foot-r").textContent = "0%"; }
}

let shown = 0;
function setProgress(p) {
  shown = p;
  $("scene").style.setProperty("--p", p.toFixed(3));
  $("bar").setAttribute("aria-valuenow", String(Math.round(p * 100)));
}

function refreshReader() {
  if (body.dataset.state !== "done" || !job?.hasText) return;
  $("foot-l").textContent = "Preview";
  $("foot-r").textContent = `Page ${reader.index + 1}`;
  $("smaller").disabled = !reader.canShrink;
  $("bigger").disabled = !reader.canGrow;
  $("prev").disabled = reader.index === 0;
  $("next").disabled = reader.index >= reader.pages - 1;
  $("scene").style.setProperty("--p", (reader.pages > 1 ? reader.index / (reader.pages - 1) : 1).toFixed(3));
}
$("prev").addEventListener("click", () => reader.turn(-1));
$("next").addEventListener("click", () => reader.turn(1));
let told = false;
const tell = () => { if (!told) toast("Only the preview changes. On your Kindle, tap Aa to set size and font.", 6000); told = true; };
$("smaller").addEventListener("click", () => { reader.grow(-1); tell(); });
$("bigger").addEventListener("click", () => { reader.grow(1); tell(); });
$("face").addEventListener("click", () => {
  reader.toggleFace(); tell();
  $("face").style.fontFamily = reader.face ? "var(--ui)" : "var(--book)";
  $("face").setAttribute("aria-label", `Font: ${reader.face ? "sans" : "serif"}. Change it`);
});
document.addEventListener("keydown", (e) => {
  if (body.dataset.state !== "done" || !job?.hasText || e.target.closest?.("input, textarea, select, dialog, summary")) return;
  if (e.key === "ArrowRight") reader.turn(1);
  if (e.key === "ArrowLeft") reader.turn(-1);
});
{                                                        // swipe pages, like on the device
  let x0 = null;
  $("screen").addEventListener("touchstart", (e) => { x0 = body.dataset.state === "done" ? e.touches[0].clientX : null; }, { passive: true });
  $("screen").addEventListener("touchend", (e) => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0; x0 = null;
    if (Math.abs(dx) > 36 && reader.turn(dx < 0 ? 1 : -1)) e.preventDefault();
  });
}

// ---------------------------------------------------------------- picking files

const isEpub = (f) => /\.epub$/i.test(f.name) || f.type === "application/epub+zip";
const isPdf = (f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";

$("file").addEventListener("change", () => { const f = [...$("file").files]; $("file").value = ""; if (f.length) take(f); });
document.addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.files || [])];
  if (!f.length || (e.target.closest?.("input, textarea") && !f.some((x) => isPdf(x) || isEpub(x)))) return;   // a picture on the clipboard is no book
  take(f);
});
{
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
  addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; body.classList.add("drag"); });
  addEventListener("dragover", (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; } });
  addEventListener("dragleave", (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; body.classList.remove("drag"); } });
  addEventListener("drop", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; body.classList.remove("drag");
    take([...e.dataTransfer.files]);
  });
}

function take(files) {
  const good = files.filter((f) => isPdf(f) || isEpub(f));
  if (!good.length && job && body.dataset.state !== "error") return toast("That’s not a PDF or EPUB. Your book is still here.");
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  if (!good.length) {
    clearJob();
    return fail(new ConvertError("type", files[0]?.name || ""));
  }
  queue = good.slice(1); several = good.length > 1;
  run(good[0]);
}

function clearJob() {
  job?.abort.abort();
  job?.urls.forEach((u) => URL.revokeObjectURL(u));
  job = null;
  reader.set([], "");
  $("riffle").textContent = "";
  $("still").hidden = true; $("still").removeAttribute("src");
  $("paper-img").hidden = true; $("paper-img").removeAttribute("src");
  $("cover").removeAttribute("src");
}

const blobUrl = (bytes, type) => { const u = URL.createObjectURL(new Blob([bytes], { type })); job.urls.push(u); return u; };

async function run(file, password = "") {
  clearJob();
  const me = ++runs;
  job = { file, kind: isEpub(file) ? "epub" : "pdf", abort: new AbortController(), urls: [], hasText: false, coverUrl: "", password };
  setProgress(0);
  $("work-text").textContent = file.name;
  $("foot-l").textContent = "Opening"; $("foot-r").textContent = "0%";
  go("work");
  scrollTo({ top: 0 });
  const moment = wait(calm.matches ? 0 : 1100);          // long enough to see the paper go in
  try {
    if (job.kind === "epub") await openEpub(file, me, moment);
    else await openPdf(file, me, moment);
  } catch (e) {
    if (e?.code === "network") pdfjs = null;               // next time a fresh copy under a new address
    if (me === runs && e?.code !== "cancelled") fail(e);
  }
}
$("cancel").addEventListener("click", () => { runs++; queue = []; clearJob(); go("idle"); });

/** A page while it is being read: full lines run on, short ones (headings, tables, ends of paragraphs) stay by themselves. */
function flowing(rows) {
  const full = 0.8 * Math.max(...rows.map((r) => r.length));
  return rows.map((r) => r + (r.length < full ? "\n" : " ")).join("").replace(/(\p{L})[-\u00ad] (?=\p{Ll})/gu, "$1");
}

async function openPdf(file, me, moment) {
  const lib = await loadPdfjs().catch((e) => { throw new ConvertError(e instanceof SyntaxError ? "old" : "network", e?.message || ""); });
  const data = new Uint8Array(await file.arrayBuffer());
  let lastPaint = 0, target = 0, pages = 0;
  const glide = setInterval(() => {                      // progress never jumps, even for tiny files
    if (me !== runs) return clearInterval(glide);
    setProgress(shown + (target - shown) * (calm.matches ? 1 : 0.24));
    $("foot-r").textContent = `${Math.round(shown * 100)}%`;
  }, 60);
  try {
    const r = await convertPdf(lib, data, {
      standardFontDataUrl: url("vendor/pdfjs/standard_fonts/"), cMapUrl: url("vendor/pdfjs/cmaps/"), wasmUrl: url("vendor/pdfjs/wasm/"),
      signal: job.abort.signal, password: job.password,
      onFirstPage: (jpeg, n) => {
        if (me !== runs) return;
        pages = n;
        if (jpeg) { $("paper-img").src = blobUrl(jpeg, "image/jpeg"); $("paper-img").hidden = false; }
      },
      onProgress: (i, n, phase, page) => {
        if (me !== runs) return;
        target = phase === "lesen" ? (i / n) * 0.88 : 0.88 + (i / n) * 0.12;
        const now = performance.now();
        if (now - lastPaint < 90 && i < n) return;
        lastPaint = now;
        $("foot-l").textContent = phase === "lesen" ? (i ? `Page ${i} of ${n}` : "Opening") : "Chapters";
        $("work-text").textContent = phase === "lesen" ? (i ? `Reading page ${i.toLocaleString("en")} of ${n.toLocaleString("en")}` : file.name) : "Putting paragraphs and chapters together";
        if (page?.lines.length && !(calm.matches && $("riffle").textContent)) $("riffle").textContent = flowing(page.lines.slice(0, 40).map((l) => l.text));
      },
    });
    target = 1;
    await Promise.all([moment, fontsReady(file.name)]);
    if (me !== runs) return;
    job.result = r;
    job.title = pickTitle({ metaTitle: r.meta.title, fileName: file.name, guess: r.guess });
    job.author = pickAuthor(r.meta.author);
    job.pages = pages;
    const letters = r.items.reduce((n, i) => n + (i[0] === "para" ? i[1].text.length : i[0] === "table" ? i[1].flat(2).join("").length : 0), 0);
    job.pictures = r.stats.graphicPages > 0 && letters < 200 * r.stats.graphicPages;      // hardly any text that could reflow
    // Cover choices: a real cover page first; otherwise a drawn one, with the PDF's first page as the last option.
    const f = firstDesign(job.title), drawn = Array.from({ length: DESIGN_COUNT }, (_, i) => (f + i) % DESIGN_COUNT);
    job.covers = r.firstPage ? (r.coverLike ? ["page", ...drawn] : [...drawn, "page"]) : drawn;
    job.pick = 0;
    await fontsReady(job.title + job.author);
    if (me !== runs) return;
    dressBook();
    pack();
    const p = previewHtml(r.items, r.notes);
    clearInterval(glide);
    if (await allIn(me)) showBook(p.html, p.complete, r.lang);
  } finally { clearInterval(glide); }
}

async function openEpub(file, me, moment) {
  setProgress(0.4);
  const r = await inspectEpub(file);
  await moment;
  if (me !== runs) return;
  job.result = r;
  job.title = r.title; job.author = r.author; job.out = new File([r.file], fileName(r.title), { type: "application/epub+zip" });
  if (r.cover) job.coverUrl = blobUrl(r.cover.data, r.cover.type);
  $("cover").src = job.coverUrl || "";
  if (await allIn(me)) showBook(r.preview.html, r.preview.complete, r.lang);
}

/** The last bit of the sheet disappears first, then the book may come out. */
async function allIn(me) {
  setProgress(1); $("foot-r").textContent = "100%";
  await wait(calm.matches ? 0 : 300);
  return me === runs;
}

// ---------------------------------------------------------------- the finished book

function dressBook() {                                   // draws the chosen cover
  const pick = job.covers[job.pick];
  job.cover = pick === "page" ? job.result.firstPage : jpegBytes(drawCover(pick, job));
  if (job.coverUrl) { URL.revokeObjectURL(job.coverUrl); job.urls = job.urls.filter((u) => u !== job.coverUrl); }
  job.coverUrl = blobUrl(job.cover, "image/jpeg");
  $("cover").src = job.coverUrl;
}

function pack() {                                        // builds the EPUB for the current title, author and cover
  clearTimeout(job.timer); job.timer = 0;
  const r = job.result;
  // A drawn cover replaces the title page of the PDF, so keep that page as the first page inside the book.
  const keepFirst = r.skippedFirst && r.firstPage && job.covers[job.pick] !== "page";
  const front = keepFirst ? [["img", "titelseite.jpg"]] : [];
  const { epub } = buildEpub({
    title: job.title, author: job.author, lang: r.lang, cover: job.cover, notes: r.notes,
    items: [...front, ...r.items], images: keepFirst ? [{ name: "titelseite.jpg", data: r.firstPage }, ...r.images] : r.images,
  });
  job.out = new File([epub], fileName(job.title), { type: "application/epub+zip" });
}

/** Amazon takes the title in the Kindle library from the file name. So the file is called like the book, without the author. */
function fileName(title) {
  const name = title.normalize("NFC").replace(/\s*:\s+/g, " - ").replace(/[\/\\:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ").replace(/^[ .]+/, "").slice(0, 120).replace(/[\ud800-\udbff]$/, "").trim();
  return `${name || "Book"}.epub`;
}

function showBook(html, complete, lang) {
  const nodes = html ? previewNodes(html, complete) : [];
  job.hasText = nodes.length > 0;
  body.classList.toggle("no-text", !job.hasText);
  const things = document.querySelector(".things"), dev = things.querySelector(".device"), a = dev.getBoundingClientRect();
  things.style.transition = "none";                      // or b would still contain the shift of the work state
  go("done");
  const b = dev.getBoundingClientRect();
  things.style.transition = "";
  if (!calm.matches && a.width) things.animate([         // the reader glides to its new place, sheet and book travel with it
    { transformOrigin: "0 0", transform: `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${a.width / b.width})` },
    { transformOrigin: "0 0", transform: "none" }], { duration: 560, easing: "cubic-bezier(.22,.8,.24,1)" });
  $("title").value = job.title; $("author").value = job.author;
  const fixed = job.kind === "epub";
  $("title").readOnly = $("author").readOnly = fixed;
  $("author").hidden = fixed && !job.author;
  $("cover-next").disabled = fixed; $("edit").hidden = fixed;
  labelCover();
  growTitle();
  const [main, more] = facts(), extra = document.createElement("span");
  extra.className = "more"; extra.textContent = more;
  $("facts").replaceChildren((job.kind === "epub" ? "" : "Ready. ") + main + " ", extra);
  $("again").textContent = nextLabel() || "Make another book";
  refreshHint();
  if (job.hasText) { reader.set(nodes, lang); reader.blink(); }
  else if (job.coverUrl) { $("still").src = job.coverUrl; $("still").hidden = false; $("foot-l").textContent = $("foot-r").textContent = ""; }
  else { setProgress(0); $("foot-l").textContent = "No preview for this book"; $("foot-r").textContent = ""; }
  $("toast").classList.remove("on");
}

const short = (n) => n.length > 30 ? `${n.slice(0, 16)}…${n.slice(-11)}` : n;
const nextLabel = () => queue.length ? `Next: ${short(queue[0].name)}${queue.length > 1 ? ` (${queue.length} waiting)` : ""}` : "";

function facts() {
  const r = job.result;
  if (job.kind === "epub") return [`This is an EPUB already, so it goes out ${r.repaired ? "with a few small repairs" : "as it is"}.`, `${mb(r.size)}, no copy protection.`];
  const s = r.stats, heads = (level) => r.items.filter((i) => i[0] === "para" && i[1].kind === "h" && i[1].level === level && !i[1].title).length;
  const chapters = heads(1) || heads(2), extra = [];
  if (s.furnitureRemoved > 1) extra.push(`${s.furnitureRemoved.toLocaleString("en")} headers and page numbers cleaned out`);
  if (s.notes > 1) extra.push(`${s.notes.toLocaleString("en")} footnotes linked`);
  if (job.pictures) return [`${count(s.pages, "page")} went in as ${s.pages === 1 ? "a picture" : "pictures"}.`, ""];
  if (s.graphicPages) extra.push(`${count(s.graphicPages, "page")} kept as ${s.graphicPages === 1 ? "a picture" : "pictures"}`);
  const more = extra.join(", ");
  return [`${count(s.pages, "page")} became ${chapters > 1 ? count(chapters, "chapter") : "one flowing text"}.`, more ? `${more[0].toUpperCase()}${more.slice(1)}.` : ""];
}

function previewNodes(html, complete) {                  // our own markup (all text is escaped), images swapped for the real ones
  const urls = new Map((job.result.images || []).map((im) => [im.name, im]));
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  doc.querySelectorAll("script, style, iframe, object, link, meta, .noten").forEach((el) => el.remove());
  doc.querySelectorAll("a").forEach((a) => a.replaceWith(...a.childNodes));             // nothing to follow in a preview
  doc.querySelectorAll("img").forEach((img) => {
    const im = urls.get((img.getAttribute("src") || "").split("/").pop());
    if (im) img.src = blobUrl(im.data, "image/jpeg"); else img.remove();
  });
  const nodes = [...doc.body.firstChild.children];
  if (!complete && nodes.length) {
    const end = document.createElement("p");
    end.className = "end"; end.textContent = "The preview ends here. The book goes on.";
    nodes.push(end);
  }
  return nodes;
}

function growTitle() {
  const t = $("title");
  t.classList.toggle("long", t.value.length > 46);
  if (CSS.supports?.("field-sizing", "content")) return;  // other browsers need a hand with the height
  t.style.height = "auto"; t.style.height = t.scrollHeight + "px";
}
addEventListener("resize", () => { if (body.dataset.state === "done") growTitle(); });

function edited() {
  if (!job || job.kind !== "pdf") return;
  job.title = $("title").value.replace(/\s+/g, " ").trim() || pickTitle({ metaTitle: job.result.meta.title, fileName: job.file.name, guess: job.result.guess });
  job.author = $("author").value.trim();
  growTitle();
  clearTimeout(job.timer);
  job.timer = setTimeout(async () => {
    const mine = job;
    await fontsReady(job.title + job.author);
    if (job === mine && job.timer) { dressBook(); pack(); refreshHint(); }
  }, 260);
}
$("edit").addEventListener("click", () => { $("title").focus(); $("title").select(); });
$("title").addEventListener("input", edited);
$("author").addEventListener("input", edited);
$("title").addEventListener("blur", () => setTimeout(() => {   // an emptied field shows the book's title again: after the click that left the field, or its button would move away
  if (job?.title && document.activeElement !== $("title") && !$("title").value.trim()) { $("title").value = job.title; growTitle(); }
}, 250));
for (const id of ["title", "author"]) $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });

function labelCover() {
  $("cover-next").setAttribute("aria-label", job.kind === "pdf" ? `Change the cover (${job.pick + 1} of ${job.covers.length})` : "Cover");
}
function nextCover() {
  if (job?.kind !== "pdf") return;
  job.pick = (job.pick + 1) % job.covers.length;
  dressBook(); pack(); labelCover();
}
$("cover-next").addEventListener("click", nextCover);
$("cover-btn").addEventListener("click", nextCover);

function currentFile() {
  if (job.timer) { dressBook(); pack(); }                // an edit that hasn't been built yet
  return job.out;
}

$("err-next").addEventListener("click", () => run(queue.shift()));
$("again").addEventListener("click", () => {
  if (queue.length) return run(queue.shift());
  $("file").click();                                     // the finished book stays until a new file is really chosen
});

// ---------------------------------------------------------------- sending

// Browsers built on Chromium only pass a fixed list of file types to the share sheet. PDF is on it, EPUB is not,
// and canShare() still says yes. So ask the engine, not the API.
const CHROMIUM = /\bChrom(?:e|ium)\//.test(UA);
function canShare(file) {
  try { return !(CHROMIUM && !/\.pdf$/i.test(file.name)) && !!navigator.canShare?.({ files: [file] }); }
  catch { return false; }
}

function refreshHint() {
  if (!job?.out || body.dataset.state !== "done") return;
  const a = address(), hint = $("send-hint"), size = job.out.size, big = size > MAIL_LIMIT, direct = canShare(job.out) && !(big && !IS_TOUCH);
  const get = () => { const b = document.createElement("button"); b.type = "button"; b.className = "link"; b.textContent = "Get my Kindle email"; b.addEventListener("click", () => openKindle(() => send(currentFile()))); return b; };
  const strong = (t) => { const b = document.createElement("b"); b.textContent = t; return b; };
  if (direct && big) hint.replaceChildren("Next, choose ", strong("Kindle"), " in the menu.");
  else if (direct && a) hint.replaceChildren("Next, choose ", ...(IS_TOUCH ? [strong("Kindle"), " or "] : []), strong("Mail"), IS_TOUCH ? ". For Mail, your Kindle email is copied, just paste it." : " and paste. Your Kindle email is copied for you.");
  else if (direct && IS_TOUCH && store.get("way")) hint.replaceChildren("Next, choose ", strong("Kindle"), " in the menu. No Kindle app? ", get());
  else if (direct) hint.replaceChildren("First time here? ", get());
  else if (IN_APP) hint.textContent = "This only works in your browser. Tap “Open in my browser” above.";
  else hint.textContent = "Saves the book and shows you the last step.";
  const lost = job.result.stats?.lost || 0, notes = [];
  if (lost) notes.push(`${lost === 1 ? "One picture" : `${lost} pictures`} couldn’t be read and ${lost === 1 ? "is" : "are"} missing in the book.`);
  if (job.result.stats?.damaged) notes.push("This PDF is damaged. At least one page is missing in the book, so check the end before you rely on it.");
  if (job.result.rtl) notes.push("This book runs from right to left, which doesn’t work well here yet. Look through the preview before you send it.");
  if (job.result.fixedLayout) notes.push("This EPUB has fixed pages, like a picture book. It will arrive, but the type size can’t be changed on the Kindle.");
  if (job.pictures) notes.push("Pictures, tables and forms can’t reflow, so the type size of these pages can’t be changed on the Kindle.");
  if (big) notes.push(`This book is ${mb(size)}. Mail apps may turn it into a download link, which Amazon ignores. ${IS_TOUCH ? "Send it with the Kindle app, or" : "Better"} download it and upload it at Amazon (up to 200 MB).`);
  $("note").textContent = notes.join(" ");
  if (job.pictures && !job.password) { const b = document.createElement("button"); b.type = "button"; b.className = "link"; b.textContent = "Send the PDF as it is"; b.addEventListener("click", () => send(job.file)); $("note").append(" ", b); }
  if (big) { const l = document.createElement("a"); l.href = uploadUrl(amazon); l.target = "_blank"; l.rel = "noopener"; l.className = "amazon-upload"; l.textContent = "Open Send to Kindle"; $("note").append(" ", l); }
  $("note").hidden = !notes.length;
}

let menuAt = -Infinity;                                    // when the share menu was last asked for
async function share(file) {
  const a = file.size > MAIL_LIMIT ? "" : address(), twice = performance.now() - menuAt < 8000;
  if (!twice) menuAt = performance.now();
  if (a && !twice) { copy(a); toast("Kindle email copied. Paste it into “To”.", 7000); }   // not awaited: the tap has to reach share()
  try {
    await navigator.share({ files: [file] });            // no title: Safari would add it as a second item next to the file
    menuAt = -Infinity;
    if (!a) store.set("way", "app");                     // it worked without an address, so don't ask again
    $("toast").classList.remove("on");
    sentHint(!!a);
  } catch (e) {
    if (twice && e?.name === "InvalidStateError") return; // tapped twice: the menu is already on its way
    menuAt = -Infinity;
    $("toast").classList.remove("on");
    if (e?.name !== "AbortError") openSend(file);        // closing the menu is not an error
  }
}

/** The browser only learns that something was done with the file, not what. So no promise, and the help stays in reach. */
function sentHint(byMail) {
  const text = `Sent it? It usually shows up within a few minutes.${byMail ? " Amazon may email you first, to confirm." : ""}`;
  if (body.dataset.state !== "done") return toast(text, 8000);
  const b = document.createElement("button"); b.type = "button"; b.className = "link"; b.textContent = "See why";
  b.addEventListener("click", () => { $("missing").open = true; $("missing").scrollIntoView({ block: "start" }); });
  $("send-hint").replaceChildren(`${text} Nothing there? `, b);
  $("send-hint").scrollIntoView({ block: "nearest" });
}

function send(file) {
  const big = file.size > MAIL_LIMIT;
  if (!canShare(file) || (big && !IS_TOUCH)) return openSend(file);   // on a Mac the only way from the menu is Mail
  if (!address() && !IS_TOUCH) return openKindle(() => send(file));
  if (!address() && !store.get("way") && !big) return askWay(file);
  share(file);
}

/** First time on a phone: the menu alone doesn't say that there are two ways. */
function askWay(file) {
  $("sd-title").textContent = "How should it get there?";
  $("sd-saved").hidden = true;
  showWays([
    ["With the Kindle app", "Is it on this device? Then choose Kindle in the next menu.", [["Open the menu", () => { $("send-dialog").close(); share(file); }, true]]],
    ["By email", "Works without the app. You need the address of your Kindle.", [["Get my Kindle email", () => { $("send-dialog").close(); openKindle(() => share(file)); }]]],
  ]);
}
$("send").addEventListener("click", () => send(currentFile()));
$("send-original").addEventListener("click", () => send(job.file));
$("download").addEventListener("click", () => { const f = currentFile(); if (download(f)) toast(`Saved to your downloads: ${f.name}`); });

function download(file) {
  const a = document.createElement("a"), u = URL.createObjectURL(file);
  a.href = u; a.download = file.name;
  body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
  if (IN_APP) {                                          // most likely nothing was saved: claim nothing, point at the way out
    scrollTo({ top: 0 });
    $("inapp").querySelector("p").textContent = "Your book can’t be saved from here. Open this page in your browser and choose the file again there.";
    $("inapp").classList.remove("nudge"); void $("inapp").offsetWidth; $("inapp").classList.add("nudge");
    return false;
  }
  if (job) job.saved = file;
  return true;
}

/** For browsers that can't hand the file over: it's downloaded, and these are the ways from there. */
function openSend(file, saved = false) {
  const a = address(), subject = encodeURIComponent(job?.title || file.name), own = file === job?.file, big = file.size > MAIL_LIMIT;
  if (IS_IOS && !navigator.canShare) return toast("This in-app browser can’t send files. Open the page in Safari.", 8000);
  if (!saved && !own && job?.saved !== file && !download(file)) return;      // the same book is saved once, not with every tap
  $("sd-title").textContent = "One last step";
  $("sd-saved").hidden = false;
  $("sd-saved").firstChild.data = own ? "Take the file you already have: " : "Your book is in your downloads: ";
  $("sd-file").textContent = file.name;
  const ways = [], tooBig = big ? ` At ${mb(file.size)} it’s too big for email.` : "";
  if (IS_ANDROID) ways.push(["Share it to the Kindle app", (own ? "Find it in your Files app, hold your finger on it, then tap Share and Kindle." : "Don’t open it. In your browser’s menu tap Downloads, then the three dots next to the book (or hold your finger on it), Share, and Kindle.") + tooBig, []]);
  else ways.push(["Drop it on Amazon’s page", `Sign in, drop the file there, done. It shows up on all your Kindles.${tooBig}`, [["Open Send to Kindle", uploadUrl(amazon), true]]]);       // dropping files is for computers
  if (!big) ways.push(a
    ? ["Email it to your Kindle", "Attach the file and send it to this address.",
      [["Mail app", `mailto:${a}?subject=${subject}`], ["Gmail", `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(a)}&su=${subject}`]], a]
    : ["Email it to your Kindle", "For this you need the address of your Kindle.", [["Get my Kindle email", () => { $("send-dialog").close(); openKindle(() => openSend(file, true)); }]]]);
  showWays(ways);
  const mine = job;                                      // not if another file was dropped meanwhile
  $("send-dialog").addEventListener("close", () => { if (job === mine && !$("kindle-dialog").open) sentHint(!!a && !big); }, { once: true });
}

function addressField(a) {                               // for GMX, Outlook and everyone else
  const box = document.createElement("span"), i = document.createElement("input"), b = document.createElement("button");
  box.className = "field"; i.readOnly = true; i.value = a; i.setAttribute("aria-label", "Your Kindle email");
  b.type = "button"; b.textContent = "Copy"; b.setAttribute("aria-live", "polite");
  i.addEventListener("focus", () => i.select());
  b.addEventListener("click", async () => {
    if (!(await copy(a))) return i.focus();
    b.textContent = "Copied"; setTimeout(() => { b.textContent = "Copy"; }, 2500);
  });
  box.append(i, b);
  return box;
}

function showWays(ways) {                                // [heading, text, [[label, address or action, main button?]], Kindle email to copy]
  $("sd-fine").hidden = !ways.some((w) => w[3]);
  $("send-dialog").classList.toggle("one", ways.length === 1);
  $("ways").replaceChildren(...ways.map(([h, p, links, a]) => {
    const s = document.createElement("section"), h3 = document.createElement("h3"), t = document.createElement("p"), row = document.createElement("div");
    h3.textContent = h; t.textContent = p;
    for (const [label, to, main] of links) {
      const act = typeof to === "function", b = document.createElement(act ? "button" : "a");
      b.className = "btn" + (main ? " primary" : ""); b.textContent = label;
      if (act) { b.type = "button"; b.addEventListener("click", to); }
      else { b.href = to; if (!to.startsWith("mailto:")) { b.target = "_blank"; b.rel = "noopener"; } }
      row.append(b);
    }
    s.append(h3, t, ...(a ? [addressField(a)] : []), ...(links.length ? [row] : []));
    return s;
  }));
  openDialog($("send-dialog"));
}

// ---------------------------------------------------------------- when something is wrong with the file

function fail(e) {
  const code = e instanceof ConvertError || e instanceof EpubError ? e.code : "other";
  const texts = {
    type: ["That’s not a PDF or EPUB", `Word, Pages and web pages can be saved as PDF first. Then ${IS_TOUCH ? "choose" : "drop"} the PDF here.`],
    scanned: ["This PDF is a scan", "Its pages are photos, not text, so the type size can’t change. You can still send it as it is and zoom in on the Kindle."],
    garbled: ["The letters in this PDF are scrambled", "It looks fine on screen, but inside the letters are mixed up. You can still send it as it is and zoom in on the Kindle."],
    password: ["This PDF is locked", job?.password ? "That password didn’t open it. Try again." : "Type its password to open it. The book you get has no password."],
    broken: ["This file won’t open", "It’s damaged, or not really a PDF or EPUB. Try downloading it again."],
    "drm-apple": ["This book is copy-protected", "Books from the Apple Book Store only open in Apple Books. They can’t go to a Kindle."],
    drm: ["This book is copy-protected", "The shop that sold it locked it to its own app. It can’t go to a Kindle."],
    old: ["Your browser is too old for this", "Update it, or on an iPhone update iOS, then try again."],
    network: ["The converter didn’t load", "Check your internet connection, then try again. After the first visit it works offline, too."],
    other: ["That didn’t work", `Something went wrong while reading this file (${e?.message || e}).`],
  };
  const [t, d] = texts[code] || texts.other;
  if (code === "other") console.error(e);
  go("error");
  $("err-title").textContent = t;
  const still = code === "scanned" || code === "garbled", asIs = still && !job.password, big = asIs && job.file.size > MAIL_LIMIT;
  $("err-text").textContent = (several && job && code !== "network" && code !== "old" ? `“${job.file.name}”: ` : "") + (still && !asIs ? d.replace(/You can still.*/, "The PDF itself is still locked. Save a copy without the password, then you can send that one as it is.") : d);
  if (big) $("err-text").textContent += ` It’s ${mb(job.file.size)}, too big for email, so ${IS_TOUCH ? "choose Kindle in the menu, or do this on a computer" : "upload it at Amazon"}.`;
  $("send-original").hidden = !asIs;
  $("err-again").hidden = code !== "network";
  $("err-next").textContent = nextLabel();               // one bad file doesn't stop the others
  $("err-next").hidden = code === "network" || !queue.length;
  $("err-choose").hidden = !$("err-next").hidden;
  $("err-choose").classList.toggle("primary", code !== "network" && code !== "password");
  $("unlock").hidden = code !== "password"; $("pdf-pass").value = "";
  $("err-title").focus({ preventScroll: true });
}
$("err-again").addEventListener("click", () => run(job.file));
$("unlock").addEventListener("submit", (e) => { e.preventDefault(); if ($("pdf-pass").value) run(job.file, $("pdf-pass").value); });

// ---------------------------------------------------------------- start

document.querySelector(".mark").addEventListener("click", (e) => {     // a tap on the name must not throw the book away
  if (!(queue.length || ["work", "done"].includes(body.dataset.state)) || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault(); scrollTo({ top: 0, behavior: calm.matches ? "auto" : "smooth" });
});

if (IN_APP) {
  $("inapp").hidden = false;
  $("inapp-copy").addEventListener("click", async () => { const link = location.origin + tail(); toast(await copy(link) ? `Link copied${address() ? ", with your Kindle email in it" : ""}. Paste it into Chrome.` : link, 6000); });
}

{                                                        // the sheet: the reader's story again, in PDF-sized print
  const story = $("intro").querySelector(".tx").textContent;
  const more = ["Page two looked just like page one, only further away.", "He held it closer. He turned it sideways. The columns did not care.",
    "Every line ended somewhere past the edge of the screen, and every next line began somewhere before it.", "She tried the big phone, then the small tablet, then her glasses.",
    "The footnotes were said to exist, though nobody had seen them.", "At the bottom of each page stood a number, proud and of no use to anyone."];
  const print = $("print"), h = document.createElement("b");
  h.textContent = "Chapter one"; print.append(h);
  for (let i = 0; i < 26; i++) {
    const p = document.createElement("p");
    p.textContent = [story, ...more.slice(i % 5), ...more.slice(0, (i * 2) % 5)].slice(i ? 1 : 0, 5 + (i * 3) % 4).join(" ");
    print.append(p);
  }
}

refreshStore();
refreshAddress();
go("idle");
if ($("file").files.length) $("file").dispatchEvent(new Event("change"));   // picked while this was still loading

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* no offline mode */ });
}
