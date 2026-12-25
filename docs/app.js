// app.js – the whole flow: pick a file → make the book → send it or download it.
// pdf.js is loaded in the background, so buttons work before it has arrived.
import { convertPdf, ConvertError } from "./converter.js?v=7";
import { buildEpub, previewHtml } from "./epub.js?v=7";
import { inspectEpub, EpubError } from "./epubin.js?v=7";
import { Reader } from "./reader.js?v=7";
import { drawCover, firstDesign, fontsReady, jpegBytes, DESIGN_COUNT } from "./cover.js?v=7";
import { pickTitle, pickAuthor } from "./title.js?v=7";
import { STORES, guessStore, prefsUrl, uploadUrl, labels } from "./amazon.js?v=7";

export const APP_VERSION = "7";
window.__appVersion = APP_VERSION;                       // index.html checks this (stale offline copy?)

const base = new URL(".", import.meta.url);
const url = (path) => new URL(path, base).href;
let pdfjs = null, tries = 0;
function loadPdfjs() {
  if (pdfjs) return pdfjs;
  const again = tries++ ? `&try=${tries}` : "";          // browsers remember a failed import, so ask under a new address
  pdfjs = (async () => {
    await import(`./vendor/pdfjs/polyfills.mjs?v=7${again}`);   // must come before pdf.js (older Safari)
    const lib = await import(`./vendor/pdfjs/pdf.min.mjs${again.replace("&", "?")}`);
    lib.GlobalWorkerOptions.workerSrc = url("vendor/pdfjs/pdf.worker.entry.mjs?v=7");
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
const MAIL_LIMIT = 20 * 1024 * 1024;                     // above this, mail apps send a link, which Amazon ignores
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (n) => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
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
{
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("kindle")?.trim() || "";
  if (KINDLE.exec(fromLink)?.[0] === fromLink && fromLink) { store.set("kindleAddress", fromLink); toast(`Saved: books go to ${fromLink}`); }
  if (location.hash.includes("kindle=")) history.replaceState(null, "", location.pathname + location.search);
}

function refreshAddress() {
  const a = address();
  $("kindle-open").textContent = a || "Get my Kindle email";
  $("kindle-open").classList.toggle("set", !!a);
  $("kindle-open").setAttribute("aria-label", a ? `Your Kindle email: ${a}. Change it` : "Get my Kindle email");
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
  $("kindle-save").textContent = afterSave ? "Save and send" : "Save";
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
  const typed = $("kindle").value.trim(), m = KINDLE.exec(typed);
  if (typed && m?.[0] !== typed) {
    $("kindle-err").textContent = /@/.test(typed) ? "That’s not a Kindle address. It has to end in @kindle.com." : "Something is missing. A Kindle address looks like name_a1b2c3@kindle.com.";
    $("kindle").focus();
    return;
  }
  store.set("kindleAddress", typed);
  store.set("kindleAdresse", "");
  refreshAddress();
  $("kindle-dialog").close();
  const then = afterSave; afterSave = null;
  if (then && typed) then();                              // still inside the same tap, so the share sheet may open
  else if (typed) toast("Saved in this browser.");
});
$("kindle-link").addEventListener("click", async () => {
  const link = `${location.origin}${location.pathname}#kindle=${address()}`;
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
  d.showModal();
  d.scrollTop = 0;
  d.querySelector("h2").focus({ preventScroll: true });
}
document.querySelectorAll("dialog").forEach((d) => {
  d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); });
  d.addEventListener("close", () => { if (d.contains($("toast"))) body.append($("toast")); });
});

// ---------------------------------------------------------------- stage

const reader = new Reader($("view"), () => refreshReader());
let job = null, queue = [], runs = 0;

function go(state) {
  body.dataset.state = state;
  document.querySelectorAll(".pane").forEach((p) => { p.hidden = p.dataset.pane !== state; });
  $("tools").hidden = state !== "done" || !job?.hasText;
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
$("smaller").addEventListener("click", () => reader.grow(-1));
$("bigger").addEventListener("click", () => reader.grow(1));
$("face").addEventListener("click", () => {
  reader.toggleFace();
  $("face").textContent = reader.face ? "Sans" : "Serif";
  $("face").setAttribute("aria-label", `${$("face").textContent} typeface. Change it`);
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
document.addEventListener("paste", (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) take(f); });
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
  document.querySelectorAll("dialog[open]").forEach((d) => d.close());
  const good = files.filter((f) => isPdf(f) || isEpub(f));
  if (!good.length) {
    clearJob();
    return fail(new ConvertError("type", files[0]?.name || ""));
  }
  queue = good.slice(1);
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

async function run(file) {
  clearJob();
  const me = ++runs;
  job = { file, kind: isEpub(file) ? "epub" : "pdf", abort: new AbortController(), urls: [], hasText: false, coverUrl: "" };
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
    if (me === runs && e?.code !== "cancelled") fail(e);
  }
}
$("cancel").addEventListener("click", () => { runs++; queue = []; clearJob(); go("idle"); });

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
      signal: job.abort.signal,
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
        if (page?.lines.length && !(calm.matches && $("riffle").textContent)) $("riffle").textContent = page.lines.slice(0, 40).map((l) => l.text).join("\n");
      },
    });
    target = 1;
    await Promise.all([moment, fontsReady(file.name)]);
    if (me !== runs) return;
    job.result = r;
    job.title = pickTitle({ metaTitle: r.meta.title, fileName: file.name, guess: r.guess });
    job.author = pickAuthor(r.meta.author);
    job.pages = pages;
    // Cover choices: a real cover page first; otherwise a drawn one, with the PDF's first page as the last option.
    const f = firstDesign(job.title), drawn = Array.from({ length: DESIGN_COUNT }, (_, i) => (f + i) % DESIGN_COUNT);
    job.covers = r.firstPage ? (r.coverLike ? ["page", ...drawn] : [...drawn, "page"]) : drawn;
    job.pick = 0;
    await fontsReady(job.title + job.author);
    if (me !== runs) return;
    dressBook();
    pack();
    const p = previewHtml(r.items, r.notes);
    showBook(p.html, p.complete, r.lang);
  } finally { clearInterval(glide); }
}

async function openEpub(file, me, moment) {
  setProgress(0.4);
  const r = await inspectEpub(file);
  await moment;
  if (me !== runs) return;
  job.result = r;
  job.title = r.title; job.author = r.author; job.out = r.file;
  if (r.cover) job.coverUrl = blobUrl(r.cover.data, r.cover.type);
  setProgress(1);
  $("cover").src = job.coverUrl || "";
  showBook(r.preview.html, r.preview.complete, r.lang);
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
  const name = `${job.title}${job.author ? " - " + job.author : ""}`
    .normalize("NFC").replace(/[\/\\:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Book";
  job.out = new File([epub], `${name}.epub`, { type: "application/epub+zip" });
}

function showBook(html, complete, lang) {
  const nodes = html ? previewNodes(html, complete) : [];
  job.hasText = nodes.length > 0;
  body.classList.toggle("no-text", !job.hasText);
  go("done");
  $("title").value = job.title; $("author").value = job.author;
  const fixed = job.kind === "epub";
  $("title").readOnly = $("author").readOnly = fixed;
  $("author").hidden = fixed && !job.author;
  $("cover-next").disabled = fixed; $("edit").hidden = fixed;
  labelCover();
  growTitle();
  const [main, more] = facts(), extra = document.createElement("span");
  extra.className = "more"; extra.textContent = more;
  $("facts").replaceChildren(main + " ", extra);
  $("again").textContent = queue.length ? `Next: ${queue[0].name}${queue.length > 1 ? ` (${queue.length} waiting)` : ""}` : "Make another book";
  refreshHint();
  if (job.hasText) { reader.set(nodes, lang); reader.blink(); }
  else if (job.coverUrl) { $("still").src = job.coverUrl; $("still").hidden = false; $("foot-l").textContent = $("foot-r").textContent = ""; }
  $("toast").classList.remove("on");
}

function facts() {
  const r = job.result;
  if (job.kind === "epub") return [`This is an EPUB already, so it goes out ${r.repaired ? "with its file structure tidied up" : "as it is"}.`, `${mb(r.size)}, no copy protection.`];
  const s = r.stats, heads = (level) => r.items.filter((i) => i[0] === "para" && i[1].kind === "h" && i[1].level === level && !i[1].title).length;
  const chapters = heads(1) || heads(2), extra = [];
  if (s.furnitureRemoved > 1) extra.push(`${s.furnitureRemoved.toLocaleString("en")} headers and page numbers cleaned out`);
  if (s.notes > 1) extra.push(`${s.notes.toLocaleString("en")} footnotes linked`);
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

$("again").addEventListener("click", () => {
  if (queue.length) return run(queue.shift());
  runs++; clearJob(); go("idle"); scrollTo({ top: 0 });
  $("file").click();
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
  const a = address(), hint = $("send-hint"), direct = canShare(job.out);
  const get = () => { const b = document.createElement("button"); b.type = "button"; b.className = "link"; b.textContent = "Get my Kindle email"; b.addEventListener("click", () => openKindle()); return b; };
  const strong = (t) => { const b = document.createElement("b"); b.textContent = t; return b; };
  if (direct && a) hint.replaceChildren("Choose ", strong("Mail"), " and paste, your Kindle email is copied for you.", ...(IS_TOUCH ? [" Got the Kindle app? Choose ", strong("Kindle"), "."] : []));
  else if (direct && IS_TOUCH) hint.replaceChildren("Got the Kindle app? Choose ", strong("Kindle"), " in the menu. For ", strong("Mail"), " you need your Kindle email. ", get());
  else if (a) hint.replaceChildren("Goes to ", strong(a));
  else hint.replaceChildren("First time here? ", get());
  const size = job.out.size, lost = job.result.stats?.lost || 0, notes = [];
  if (lost) notes.push(`${lost === 1 ? "One picture" : `${lost} pictures`} couldn’t be read and ${lost === 1 ? "is" : "are"} missing in the book.`);
  if (job.result.fixedLayout) notes.push("This EPUB has fixed pages, like a picture book. It will arrive, but the type size can’t be changed on the Kindle.");
  if (size > MAIL_LIMIT) notes.push(`This book is ${mb(size)}. Mail apps may turn it into a download link, which Amazon ignores. Better download it and drop it on Amazon’s Send to Kindle page (up to 200 MB).`);
  $("note").textContent = notes.join(" ");
  $("note").hidden = !notes.length;
}

async function share(file) {
  const a = address();
  if (a) { copy(a); toast("Kindle email copied. Paste it into “To”.", 7000); }   // not awaited: the tap has to reach share()
  try {
    await navigator.share({ files: [file] });            // no title: Safari would add it as a second item next to the file
    toast("On its way. It usually shows up within a few minutes.", 7000);
  } catch (e) {
    $("toast").classList.remove("on");
    if (e?.name !== "AbortError") openSend(file);        // closing the menu is not an error
  }
}

function send(file) {
  if (!canShare(file)) return openSend(file);
  if (!address() && !IS_TOUCH) return openKindle(() => send(file));   // on a Mac the only way from the menu is Mail
  share(file);
}
$("send").addEventListener("click", () => send(currentFile()));
$("send-original").addEventListener("click", () => send(job.file));
$("download").addEventListener("click", () => { const f = currentFile(); download(f); toast(`Saved to your downloads: ${f.name}`); });

function download(file) {
  const a = document.createElement("a"), u = URL.createObjectURL(file);
  a.href = u; a.download = file.name;
  body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}

/** For browsers that can't hand the file over: it's downloaded, and these are the ways from there. */
function openSend(file, saved = false) {
  const a = address(), subject = encodeURIComponent(job?.title || file.name);
  if (IS_IOS && !navigator.canShare) return toast("This in-app browser can’t send files. Open the page in Safari.", 8000);
  if (!saved) download(file);
  $("sd-file").textContent = file.name;
  const ways = [];
  if (IS_ANDROID) ways.push(["Share it to the Kindle app", "Open the file from your downloads, tap Share and choose Kindle.", []]);
  ways.push(["Drop it on Amazon’s page", "Sign in, drop the file there, done. It shows up on all your Kindles.", [["Open Send to Kindle", uploadUrl(amazon), true]]]);
  ways.push(a
    ? ["Email it to your Kindle", `The email is addressed to ${a}. You only attach the file.`,
      [["Mail app", `mailto:${a}?subject=${subject}`], ["Gmail", `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(a)}&su=${subject}`]]]
    : ["Email it to your Kindle", "For this you need the address of your Kindle.", [["Get my Kindle email", null]]]);
  if (IS_ANDROID) ways.splice(1, 1);                     // dropping files is for computers
  $("ways").replaceChildren(...ways.map(([h, p, links]) => {
    const s = document.createElement("section"), h3 = document.createElement("h3"), t = document.createElement("p"), row = document.createElement("div");
    h3.textContent = h; t.textContent = p;
    for (const [label, href, main] of links) {
      const b = document.createElement(href ? "a" : "button");
      b.className = "btn" + (main ? " primary" : ""); b.textContent = label;
      if (href) { b.href = href; if (!href.startsWith("mailto:")) { b.target = "_blank"; b.rel = "noopener"; } }
      else { b.type = "button"; b.addEventListener("click", () => { $("send-dialog").close(); openKindle(() => openSend(file, true)); }); }
      row.append(b);
    }
    s.append(h3, t, row);
    return s;
  }));
  openDialog($("send-dialog"));
}

// ---------------------------------------------------------------- when something is wrong with the file

function fail(e) {
  const code = e instanceof ConvertError || e instanceof EpubError ? e.code : "other";
  const texts = {
    type: ["That’s not a PDF or EPUB", "Word, Pages and web pages can be saved as PDF first. Then drop the PDF here."],
    scanned: ["This PDF is a scan", "Its pages are photos, so there is no text to reflow. You can still send it as it is: on the Kindle you can zoom, but not change the type size."],
    garbled: ["The letters in this PDF are scrambled", "It looks fine on screen, but its fonts don’t say which letter is which, so there is nothing to reflow. You can still send it as it is."],
    password: ["This PDF is locked", "It needs a password to open. Save a copy without the password, then try that one."],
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
  $("err-text").textContent = d;
  $("send-original").hidden = code !== "scanned" && code !== "garbled";
  $("err-title").focus({ preventScroll: true });
}

// ---------------------------------------------------------------- start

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

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* no offline mode */ });
}
