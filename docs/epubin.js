// epubin.js – checks an EPUB before it is sent to the Kindle:
//   * copy protection (Apple FairPlay, Adobe ADEPT, other encryption) → cannot be sent
//   * title, author, cover, fixed page layout
//   * repairs the container if needed ("mimetype" first and uncompressed, no Apple extras)
// The book content itself is copied byte for byte, never recompressed.

import { zipWrite, crc32 } from "./epub.js?v=7";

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

  // Container reparieren, falls nötig
  const first = entries[0];
  const mimeOk = first && first.name === "mimetype" && first.method === 0;
  const hasJunk = entries.some((e) => JUNK.test(e.name));
  let out = file, repaired = false;
  if (!mimeOk || hasJunk) {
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

  let preview = { html: "", complete: true };
  if (!fixedLayout) try { preview = await previewText(opf, opfDir, get); } catch { /* ohne Vorschau */ }

  return { file: out, title, author, cover, fixedLayout, repaired, preview, lang: text("language")[0] || "", size: out.size };
}
