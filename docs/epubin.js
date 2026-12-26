// epubin.js – checks an EPUB before it is sent to the Kindle:
//   * copy protection (Apple FairPlay, Adobe ADEPT, other encryption) → cannot be sent
//   * title, author, cover, fixed page layout
//   * repairs the container if needed ("mimetype" first and uncompressed, no Apple extras)
//   * small repairs in the text files that Send to Kindle is known to stumble over, see repair()
// Everything else in the book is copied byte for byte, never recompressed.

import { zipWrite, crc32 } from "./epub.js?v=12";
import { detectLanguage } from "./layout.js?v=12";

const enc = new TextEncoder();
const FONT_OBFUSCATION = new Set(["http://www.idpf.org/2008/embedding", "http://ns.adobe.com/pdf/enc#RC"]);
const JUNK = /(^|\/)(iTunesMetadata(-original)?\.plist|iTunesArtwork|\.DS_Store)$|^__MACOSX\/|(^|\/)\._/;
const DC = "http://purl.org/dc/elements/1.1/";

export class EpubError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ---------------------------------------------------------------- ZIP lesen

function readZip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new EpubError("broken", "Not a valid EPUB (ZIP) file.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  if (p === 0xffffffff) throw new EpubError("broken", "This EPUB is too large (ZIP64 is not supported).");
  const entries = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new EpubError("broken", "The EPUB file is damaged.");
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const usize = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    const lstart = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    entries.push({ name, method, crc, csize, usize, raw: u8.subarray(lstart, lstart + csize) });
    p += 46 + nlen + xlen + clen;
  }
  return entries;
}

async function inflate(entry) {
  if (entry.method === 0) return entry.raw;
  if (entry.method !== 8) throw new EpubError("broken", "Unsupported compression in EPUB.");
  if (typeof DecompressionStream === "undefined") throw new EpubError("old", "This browser is too old to read EPUB details.");
  const stream = new Blob([entry.raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function deflate(data) {
  try {
    const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    return { method: 8, raw: new Uint8Array(await new Response(stream).arrayBuffer()) };
  } catch { return { method: 0, raw: data }; }            // stored without compression is fine, too
}

const parseXml = (bytes) => {
  const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "application/xml");
  if (doc.getElementsByTagName("parsererror").length) return null;
  return doc;
};

const resolve = (base, href) => {
  const parts = (base ? base.split("/") : []).concat(decodeURIComponent(href.split("#")[0]).split("/"));
  const out = [];
  for (const x of parts) { if (x === "..") out.pop(); else if (x && x !== ".") out.push(x); }
  return out.join("/");
};

// ---------------------------------------------------------------- Vorschau

const escText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const INLINE = { EM: "i", I: "i", CITE: "i", STRONG: "b", B: "b", SUP: "sup" };
const BLOCKS = "h1,h2,h3,h4,h5,h6,p,li,blockquote,dt,dd";

/** Text of an element with only <i>, <b>, <sup> kept. No attributes, no links, no scripts. */
function inline(node) {
  let out = "";
  for (const n of node.childNodes) {
    if (n.nodeType === 3) out += escText(n.nodeValue);
    else if (n.nodeType === 1 && !/^(SCRIPT|STYLE|SVG|MATH|IMG|OBJECT|IFRAME)$/i.test(n.tagName)) {
      if (n.tagName === "BR") { out += " "; continue; }
      const t = INLINE[n.tagName.toUpperCase()], inner = inline(n);
      out += t && inner.trim() ? `<${t}>${inner}</${t}>` : inner;
    }
  }
  return out;
}

/** The first pages of the book as simple, safe HTML – or "" if there is hardly any text. */
async function previewText(opf, opfDir, get) {
  const byId = new Map([...opf.getElementsByTagNameNS("*", "item")].map((i) => [i.getAttribute("id"), i]));
  const html = [];
  let size = 0, complete = true;
  for (const ref of opf.getElementsByTagNameNS("*", "itemref")) {
    const item = byId.get(ref.getAttribute("idref"));
    if (!item || item.getAttribute("properties")?.includes("nav")) continue;
    if (size > 16000) { complete = false; break; }
    const bytes = await get(resolve(opfDir, item.getAttribute("href") || ""));
    if (!bytes) continue;
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(bytes), "text/html");
    for (const el of doc.querySelectorAll(BLOCKS)) {
      if (el.querySelector(BLOCKS)) continue;                 // take the innermost block only
      const text = inline(el).replace(/\s+/g, " ").trim();
      if (!text) continue;
      const h = /^H([1-6])$/.exec(el.tagName);
      html.push(h ? `<h${Math.min(3, +h[1])}>${text}</h${Math.min(3, +h[1])}>` : el.tagName === "LI" ? `<p class="li">• ${text}</p>` : `<p>${text}</p>`);
      size += text.length;
      if (size > 16000) { complete = false; break; }
    }
    if (!complete) break;
  }
  return size < 200 ? { html: "", complete: true } : { html: html.join("\n"), complete };
}

// ---------------------------------------------------------------- Reparieren

const ATTRS = `(?:[^<>"']|"[^"<]*"|'[^'<]*')*`;
const IMG = new RegExp(`<img\\b(${ATTRS})>(?:\\s*</img\\s*>)?`, "gi"), BODY = new RegExp(`<body\\b(${ATTRS})>`, "i");
const LINK = /(\s(?:xlink:)?(?:href|src)\s*=\s*)(["'])([^"'#]*)#([^"']+)\2/gi;
const NOT_MARKUP = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const LANGUAGE = /^(?!und\b|mul\b|zxx\b)[a-z]{2,3}(-[a-z0-9]{1,8})*$/i;

/** Replaces in the markup only: comments, CDATA, scripts and styles stay as they are. */
function replaceOutside(t, what, by) {
  let out = "", at = 0;
  for (const m of t.matchAll(NOT_MARKUP)) { out += t.slice(at, m.index).replace(what, by) + m[0]; at = m.index + m[0].length; }
  return out + t.slice(at).replace(what, by);
}

/** All letters of a page, and whether it is well-formed. Both have to be the same after a repair. */
function letters(t) {
  const xml = new DOMParser().parseFromString(t, "application/xhtml+xml"), bad = xml.getElementsByTagName("parsererror").length > 0;
  return bad + (bad ? new DOMParser().parseFromString(t, "text/html").body : xml.documentElement).textContent.replace(/\s+/g, "");
}

/** What Send to Kindle is known to stumble over (the list is that of github.com/innocenat/kindle-epub-fix):
 *  a page that doesn't state its character set is read as Latin-1, so "Käthe" arrives as "KÃ¤the"; and a book is refused
 *  if it names no language, if a link points to the id of a <body>, or if a picture has no source.
 *  Changes only the text files concerned and returns how many that were. */
async function repair(byName, opf, opfPath, opfDir) {
  const items = [...opf.getElementsByTagNameNS("*", "item")];
  const paths = (type) => items.filter((i) => type.test(i.getAttribute("media-type") || "")).map((i) => { try { return resolve(opfDir, i.getAttribute("href") || ""); } catch { return ""; } });
  const pages = new Set(paths(/^(application\/xhtml\+xml|text\/html|text\/x-oeb1-document)$/)), texts = new Map(), bodies = new Map();
  for (const name of new Set([opfPath, ...pages, ...paths(/^application\/x-dtbncx\+xml$/)])) {
    if (!byName.has(name)) continue;
    try { texts.set(name, new TextDecoder("utf-8", { fatal: true }).decode(await inflate(byName.get(name)))); } catch { /* another character set: hands off */ }
  }
  for (const name of pages) {
    const id = /(?:^|\s)id\s*=\s*(["'])([^"']+)\1/i.exec(BODY.exec((texts.get(name) || "").replace(NOT_MARKUP, ""))?.[1] || "");
    if (id) bodies.set(name, id[2]);
  }
  let changed = 0;
  for (const [name, old] of texts) {
    let t = old.trimStart();
    if (name === opfPath) t = nameLanguage(t, opf, () => sampleOf(texts, pages));
    if (pages.has(name)) t = replaceOutside(t, IMG, (all, attrs) => {
      if (/(?:^|\s)src\s*=\s*(?:"\s*[^"\s]|'\s*[^'\s]|[^"'\s])/i.test(attrs)) return all;
      const id = /(?:^|\s)id\s*=\s*("[^"]*"|'[^']*')/i.exec(attrs)?.[1];
      return id ? `<span id=${id}></span>` : "";             // something may link to it
    });
    if (bodies.size) t = replaceOutside(t, LINK, (all, attr, q, path, id) => {
      const here = encodeURIComponent(name.split("/").pop()).replace(/'/g, "%27");
      try { return bodies.get(path ? resolve(name.includes("/") ? name.slice(0, name.lastIndexOf("/")) : "", path) : name) === id ? `${attr}${q}${path || here}${q}` : all; } catch { return all; }
    });
    if (name !== opfPath && t !== old.trimStart() && letters(t) !== letters(old.trimStart())) t = old.trimStart();     // not at the price of a single letter
    const head = /^<\?xml\s[^?]*\?>/i.exec(t)?.[0];
    if (!head) t = `<?xml version="1.0" encoding="utf-8"?>\n${t}`;
    else if (!/\sencoding\s*=/i.test(head)) t = head.replace(/(\sversion\s*=\s*(["'])[^"']*\2)|\s*\?>$/, (m, v) => (v ? `${v} encoding="utf-8"` : ' version="1.0" encoding="utf-8"?>')) + t.slice(head.length);
    if (t === old) continue;
    const data = enc.encode(t), e = byName.get(name);
    Object.assign(e, await deflate(data), { crc: crc32(data), usize: data.length });
    changed++;
  }
  return changed;
}

/** Enough of the book's text to tell its language. (Not the preview: that has only the headings if the text isn't in paragraphs.) */
function sampleOf(texts, pages) {
  let s = "";
  for (const n of pages) if ((s += (texts.get(n) || "").replace(NOT_MARKUP, " ").replace(/<head\b[\s\S]*?<\/head\s*>|<[^>]+>/gi, " ")).length > 60000) break;
  return s;
}

function nameLanguage(t, opf, sample) {
  const el = [...opf.getElementsByTagNameNS(DC, "language")], now = el[0]?.textContent.trim() || "";
  if (LANGUAGE.test(now)) return t;
  const lang = LANGUAGE.test(now.replace(/_/g, "-")) ? now.replace(/_/g, "-") : detectLanguage([["para", { text: sample() }]]);
  const out = t.replace(/<((?:[\w-]+:)?language)\b([^>]*?)(?:\/>|>[^<]*<\/\1\s*>)/, `<$1$2>${lang}</$1>`);
  return el.length ? out : t.replace(/<\/((?:[\w-]+:)?)metadata\s*>/, `<dc:language xmlns:dc="${DC}">${lang}</dc:language></$1metadata>`);
}

// ---------------------------------------------------------------- Prüfen

export async function inspectEpub(file) {
  const entries = readZip(await file.arrayBuffer());
  const byName = new Map(entries.map((e) => [e.name, e]));
  const get = async (name) => (byName.has(name) ? inflate(byName.get(name)) : null);

  // Kopierschutz
  if (byName.has("META-INF/sinf.xml")) {
    throw new EpubError("drm-apple", "This book was bought in the Apple Book Store and is protected with Apple's DRM.");
  }
  if (byName.has("META-INF/rights.xml")) {
    throw new EpubError("drm", "This book is protected with Adobe DRM.");
  }
  if (byName.has("META-INF/encryption.xml")) {
    const doc = parseXml(await get("META-INF/encryption.xml"));
    if (!doc) throw new EpubError("drm", "This book contains unknown encryption.");
    const algs = [...doc.getElementsByTagNameNS("*", "EncryptionMethod")].map((el) => el.getAttribute("Algorithm"));
    if (algs.some((a) => !FONT_OBFUSCATION.has(a))) throw new EpubError("drm", "This book is encrypted (DRM).");
  }

  // Metadaten
  const container = parseXml((await get("META-INF/container.xml")) || new Uint8Array());
  const opfPath = container?.getElementsByTagNameNS("*", "rootfile")[0]?.getAttribute("full-path");
  if (!opfPath || !byName.has(opfPath)) throw new EpubError("broken", "This EPUB is missing its content list (OPF).");
  const opf = parseXml(await get(opfPath));
  if (!opf) throw new EpubError("broken", "The EPUB's OPF file is damaged.");
  const opfDir = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "";
  const text = (tag) => [...opf.getElementsByTagNameNS(DC, tag)].map((e) => e.textContent.trim()).filter(Boolean);
  const title = text("title")[0] || file.name.replace(/\.epub$/i, "");
  const author = text("creator").slice(0, 3).join(", ");
  const metas = [...opf.getElementsByTagNameNS("*", "meta")];
  const fixedLayout = metas.some((m) => m.getAttribute("property") === "rendition:layout" && m.textContent.trim() === "pre-paginated");

  // Cover
  let cover = null;
  try {
    const items = [...opf.getElementsByTagNameNS("*", "item")];
    let item = items.find((i) => (i.getAttribute("properties") || "").split(/\s+/).includes("cover-image"));
    if (!item) {
      const id = metas.find((m) => m.getAttribute("name") === "cover")?.getAttribute("content");
      item = items.find((i) => i.getAttribute("id") === id);
    }
    const type = item?.getAttribute("media-type") || "";
    if (item && type.startsWith("image/")) {
      const data = await get(resolve(opfDir, item.getAttribute("href")));
      if (data) cover = { data, type };
    }
  } catch { /* ohne Cover */ }

  let preview = { html: "", complete: true };
  if (!fixedLayout) try { preview = await previewText(opf, opfDir, get); } catch { /* ohne Vorschau */ }

  // Inhalt und Container reparieren, falls nötig
  let mended = 0;
  try { mended = await repair(byName, opf, opfPath, opfDir); } catch (e) { console.warn("EPUB left as it is:", e); }
  const first = entries[0];
  const mimeOk = first && first.name === "mimetype" && first.method === 0;
  const hasJunk = entries.some((e) => JUNK.test(e.name));
  let out = file, repaired = false;
  if (!mimeOk || hasJunk || mended) {
    const mime = enc.encode("application/epub+zip");
    const list = [{ name: "mimetype", data: mime, method: 0, crc: crc32(mime), usize: mime.length }];
    for (const e of entries) {
      if (e.name === "mimetype" || e.name.endsWith("/") || JUNK.test(e.name)) continue;
      list.push({ name: e.name, data: e.raw, method: e.method, crc: e.crc, usize: e.usize });
    }
    out = new File([zipWrite(list)], file.name, { type: "application/epub+zip" });
    repaired = true;
  } else if (file.type !== "application/epub+zip") {
    out = new File([file], file.name, { type: "application/epub+zip" });
  }

  return { file: out, title, author, cover, fixedLayout, repaired, preview, lang: text("language")[0] || "", size: out.size };
}
