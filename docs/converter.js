// converter.js – wandelt eine PDF im Browser in ein EPUB mit fließendem Text um.
// Gleiche Regeln wie pdf2epub.py (Mac-Version):
//   Kopf-/Fußzeilen und Seitenzahlen entfernen, Zeilen zu Absätzen zusammenfügen
//   (auch über Seitenwechsel), Silbentrennung auflösen, Überschriften/Kapitel erkennen,
//   fett/kursiv/hochgestellt übernehmen, Bilder + Titelseite als Cover.
// Keine festen Schriftgrößen/-arten: auf dem Kindle gelten die eigenen Einstellungen.

import { buildEpub } from "./epub.js";

const SENTENCE_END = /[.!?:…]["“”»«'’)\]]*$/;
const PAGE_NUMBER = /^[\s\-–—|•·]*(?:seite\s+|page\s+|s\.\s*)?(\d{1,4}|[ivxlcdm]{1,7})(?:\s*(?:\/|von|of)\s*\d{1,4})?[\s\-–—|•·]*$/i;
const BULLET = /^\s*(?:[•●▪■◦‣\-–—]\s|\(?\d{1,3}[.)]\s|\(?[a-z][.)]\s)/;
const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿�]/g;
const MARGIN = 0.085;

const LANG_WORDS = {
  de: "der die das und ist nicht mit sich auf für den dem ein eine auch als wird",
  en: "the and of to is that with for as was on are be this by have",
  fr: "le la les et des est une pour que dans qui pas sur sont avec",
  es: "el la los las que de y en por una con para es del se",
  it: "il di che la per una sono con non del gli della alla",
  nl: "de het een en van dat is niet met zijn voor ook op",
};

export class ConvertError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

// ---------------------------------------------------------------- Hilfen

const clean = (s) => s.replace(/ /g, " ").replace(INVALID_XML, "");
const normKey = (s) => s.trim().toLowerCase().replace(/\s+/g, " ").replace(/\d+/g, "#");
const normTitle = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const isLetter = (ch) => !!ch && /\p{L}/u.test(ch);
const isLower = (ch) => !!ch && ch !== ch.toUpperCase() && ch === ch.toLowerCase();
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round2 = (x) => Math.round(x * 2) / 2;
const sameStyle = (a, b) => a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

function mostCommon(counter, fallback) {
  let best = fallback, max = -1;
  for (const [k, v] of counter) if (v > max) { max = v; best = k; }
  return best;
}

function escapeXml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// ---------------------------------------------------------------- Absatz

class Para {
  constructor(kind = "p", level = 0, page = 0) {
    this.kind = kind;   // p | h | li
    this.level = level;
    this.page = page;
    this.runs = [];     // [text, style]
    this.firstY = null;
    this.lastY = null;
    this.indent = false;   // erste Zeile eingerückt?
  }
  get text() { return this.runs.map((r) => r[0]).join("").trim(); }

  addLine(line) {
    const runs = line.runs.map((r) => [r[0], r[1]]);
    while (runs.length && !runs[0][0].trim()) runs.shift();
    if (!runs.length) return;
    runs[0][0] = runs[0][0].replace(/^\s+/, "");
    if (this.runs.length) this.joinText(runs[0][0]);
    this.runs.push(...runs);
    if (this.firstY === null) this.firstY = line.y0;
    this.lastY = line.y0;
  }

  joinText(next) {
    const last = this.runs[this.runs.length - 1];
    last[0] = last[0].replace(/\s+$/, "");
    const t = last[0];
    const c1 = t.slice(-1), c2 = t.slice(-2, -1);
    if (c1 === "­") last[0] = t.slice(0, -1);                                   // weiches Trennzeichen
    else if (t.length >= 2 && (c1 === "-" || c1 === "‐") && isLetter(c2) && isLower(next[0])) last[0] = t.slice(0, -1); // Silbentrennung
    else if ("-‐/".includes(c1) && c1 && isLetter(c2)) { /* "Ost-West", URL: ohne Leerzeichen */ }
    else last[0] = t + " ";
  }

  merge(other) {
    if (!other.runs.length) return;
    if (this.runs.length) {
      other.runs[0][0] = other.runs[0][0].replace(/^\s+/, "");
      this.joinText(other.runs[0][0]);
    }
    this.runs.push(...other.runs);
    this.page = other.page;
    this.lastY = other.lastY;
  }

  html() {
    const out = [];
    let curStyle = null, buf = [];
    const flush = () => {
      if (!buf.length) return;
      let text = escapeXml(buf.join(""));
      const [b, i, s] = curStyle;
      if (s) text = `<sup>${text}</sup>`;
      if (i) text = `<i>${text}</i>`;
      if (b && this.kind !== "h") text = `<b>${text}</b>`;
      out.push(text);
    };
    for (const [text, style] of this.runs) {
      if (!sameStyle(style, curStyle) && text.trim()) { flush(); buf = []; curStyle = style; }
      else if (curStyle === null) curStyle = style;
      buf.push(text);
    }
    flush();
    const s = out.join("").replace(/\s+/g, " ").trim();
    return s.replace(/\s+(<\/(?:b|i|sup)>)/g, "$1 ").trim();
  }
}

// ---------------------------------------------------------------- Seite einlesen

function fontStyle(page, tc, fontName, cache) {
  if (cache.has(fontName)) return cache.get(fontName);
  let name = "";
  try { name = page.commonObjs.get(fontName)?.name || ""; } catch { /* noch nicht geladen */ }
  const fam = tc.styles?.[fontName]?.fontFamily || "";
  const all = name + " " + fam;
  const st = { bold: /bold|black|heavy|semibold/i.test(all), italic: /italic|oblique/i.test(all) };
  cache.set(fontName, st);
  return st;
}

function buildLines(frags, pno) {
  const lines = [];
  let cur = null;
  const finish = () => {
    if (!cur) return;
    const weights = new Map();
    for (const f of cur.frags) {
      const n = f.str.trim().length;
      if (n) weights.set(round2(f.size), (weights.get(round2(f.size)) || 0) + n);
    }
    if (!weights.size) { cur = null; return; }
    const size = mostCommon(weights, 10);
    const main = cur.frags.filter((f) => round2(f.size) === size);
    const base = median(main.map((f) => f.base));
    const runs = [];
    let x1 = -Infinity;
    for (const f of cur.frags) {
      if (runs.length && f.x - x1 > 0.15 * f.size && !/\s$/.test(runs[runs.length - 1][0]) && !/^\s/.test(f.str)) {
        runs[runs.length - 1][0] += " ";
      }
      const sup = f.size < 0.85 * size && base - f.base > 0.2 * size && f.str.trim().length <= 4;
      runs.push([f.str, [f.bold, f.italic, sup]]);
      x1 = Math.max(x1, f.x + f.w);
    }
    const text = runs.map((r) => r[0]).join("").trim();
    if (text) {
      lines.push({
        runs, text, size, page: pno,
        x0: Math.min(...cur.frags.map((f) => f.x)), x1,
        y0: base - 0.8 * size, y1: base + 0.2 * size,
      });
    }
    cur = null;
  };
  for (const f of frags) {
    if (!f.str) { if (f.eol && cur) cur.eol = true; continue; }
    if (cur) {
      const d = Math.abs(f.base - cur.lastBase);
      const big = Math.max(f.size, cur.lastSize);
      if (cur.eol || d > 1.5 * big || (d > 0.6 * big && f.x < cur.lastX1 - 1)) finish();
    }
    if (!cur) cur = { frags: [], eol: false };
    cur.frags.push(f);
    // Grundlinie nur von normal großer Schrift übernehmen (hochgestellte Zeichen ignorieren)
    if (!cur.lastSize || f.size >= 0.85 * cur.lastSize || cur.frags.length === 1) { cur.lastBase = f.base; cur.lastSize = f.size; }
    cur.lastX1 = f.x + f.w;
    if (f.eol) cur.eol = true;
  }
  finish();
  return lines;
}

function makeBlocks(lines) {
  const blocks = [];
  let cur = [];
  for (const ln of lines) {
    const p = cur[cur.length - 1];
    if (p) {
      const up = ln.y0 < p.y0 - 2;
      const gap = ln.y0 - p.y1;
      const overlap = Math.min(ln.x1, p.x1) - Math.max(ln.x0, p.x0);
      const sizeJump = Math.abs(ln.size - p.size) > 1.5;
      if (up || gap > 1.8 * Math.max(ln.size, p.size) || overlap < -2 || sizeJump) {
        blocks.push(cur);
        cur = [];
      }
    }
    cur.push(ln);
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}

function scanOps(pdfjs, ops, vp) {
  const O = pdfjs.OPS, U = pdfjs.Util;
  let ctm = [1, 0, 0, 1, 0, 0];
  const stack = [], images = [];
  let paths = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    switch (fn) {
      case O.save: stack.push(ctm.slice()); break;
      case O.restore: ctm = stack.pop() || ctm; break;
      case O.transform: ctm = U.transform(ctm, args); break;
      case O.paintFormXObjectBegin:
        stack.push(ctm.slice());
        if (Array.isArray(args?.[0]) && args[0].length === 6) ctm = U.transform(ctm, args[0]);
        break;
      case O.paintFormXObjectEnd: ctm = stack.pop() || ctm; break;
      case O.paintImageXObject:
      case O.paintInlineImageXObject: {
        const pw = fn === O.paintImageXObject ? args[1] : args?.[0]?.width;
        const ph = fn === O.paintImageXObject ? args[2] : args?.[0]?.height;
        const m = U.transform(vp.transform, ctm);
        const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
        const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
        images.push({ bbox: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], pw: pw || 0, ph: ph || 0 });
        break;
      }
      case O.constructPath: paths++; break;
      default: break;
    }
  }
  return { images, paths };
}

async function extractPage(pdfjs, doc, pno) {
  const page = await doc.getPage(pno + 1);
  const vp = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const tc = await page.getTextContent();
  const cache = new Map();
  const frags = [];
  for (const it of tc.items) {
    if (typeof it.str !== "string") continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    const size = Math.hypot(t[2], t[3]) || 1;
    const st = fontStyle(page, tc, it.fontName, cache);
    frags.push({ str: clean(it.str), x: t[4], base: t[5], size, w: it.width || 0, eol: !!it.hasEOL, bold: st.bold, italic: st.italic });
  }
  const lines = buildLines(frags, pno);
  const { images, paths } = scanOps(pdfjs, ops, vp);
  const chars = lines.reduce((n, l) => n + l.text.length, 0);
  page.cleanup();
  return { lines, images, paths, chars, w: vp.width || 1, h: vp.height || 1 };
}

// ---------------------------------------------------------------- Rendern (Bilder, Cover)

async function canvasToJpeg(canvas, quality = 0.85) {
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", quality));
  if (!blob) throw new Error("Bild konnte nicht erzeugt werden");
  return new Uint8Array(await blob.arrayBuffer());
}

async function renderPage(doc, pno, scale) {
  const page = await doc.getPage(pno + 1);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
  page.cleanup();
  return canvas;
}

function releaseCanvas(c) { c.width = 0; c.height = 0; }

// ---------------------------------------------------------------- Konverter

export async function convertPdf(pdfjs, data, opts = {}) {
  const progress = opts.onProgress || (() => {});
  let doc, task;
  try {
    task = pdfjs.getDocument({
      data,
      standardFontDataUrl: opts.standardFontDataUrl,
      cMapUrl: opts.cMapUrl,
      cMapPacked: true,
      fontExtraProperties: true,
      isEvalSupported: false,
    });
    doc = await task.promise;
  } catch (e) {
    task?.destroy();
    if (e?.name === "PasswordException") throw new ConvertError("password", "Die PDF ist passwortgeschützt.");
    throw new ConvertError("broken", "Die Datei ist beschädigt oder keine gültige PDF.");
  }

  try {
    const meta = (await doc.getMetadata().catch(() => null))?.info || {};
    const title = (opts.title || meta.Title || "").trim() || (opts.fileName || "Buch").replace(/\.pdf$/i, "");
    const author = (opts.author || meta.Author || "").trim();
    const n = doc.numPages;
    const stats = { pages: n, chapters: 0, images: 0, graphicPages: 0, furnitureRemoved: 0, coverSkipped: 0, language: "de" };

    // 1) alle Seiten lesen
    const pages = [];
    for (let i = 0; i < n; i++) {
      pages.push(await extractPage(pdfjs, doc, i));
      progress(i + 1, n, "lesen");
    }

    const totalChars = pages.reduce((s, p) => s + p.chars, 0);
    if (totalChars < 20 * n && totalChars < 2000) {
      throw new ConvertError("scanned", "Die PDF enthält keinen Text (vermutlich eingescannt).");
    }

    // 2) Kopf-/Fußzeilen, Grundschriftgröße
    const allSizes = new Map();
    for (const p of pages) for (const l of p.lines) allSizes.set(l.size, (allSizes.get(l.size) || 0) + l.text.length);
    const approxBody = mostCommon(allSizes, 10);
    const counts = new Map(), small = new Map();
    for (const p of pages) {
      const seen = new Set();
      for (const l of p.lines) {
        if (l.y1 < MARGIN * p.h || l.y0 > (1 - MARGIN) * p.h) {
          const k = normKey(l.text);
          seen.add(k);
          small.set(k, (small.has(k) ? small.get(k) : true) && l.size < approxBody * 0.92);
        }
      }
      for (const k of seen) counts.set(k, (counts.get(k) || 0) + 1);
    }
    const threshold = Math.max(3, Math.floor(0.25 * n));
    const repeated = new Set();
    for (const [k, c] of counts) if ((n >= 4 && c >= threshold) || (c >= 2 && small.get(k))) repeated.add(k);
    const isFurniture = (l, p) => {
      const inMargin = l.y1 < MARGIN * p.h || l.y0 > (1 - MARGIN) * p.h;
      return inMargin && (PAGE_NUMBER.test(l.text) || repeated.has(normKey(l.text)));
    };
    const sizes = new Map();
    for (const p of pages) for (const l of p.lines) if (!isFurniture(l, p)) sizes.set(l.size, (sizes.get(l.size) || 0) + l.text.length);
    const body = mostCommon(sizes, 10);

    // 3) Inhaltsverzeichnis der PDF (Lesezeichen)
    const outline = new Map();
    try {
      const walk = async (items, level) => {
        for (const it of items || []) {
          let dest = it.dest;
          if (typeof dest === "string") dest = await doc.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            const idx = typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0]);
            const key = normTitle(it.title || "");
            if (key) { if (!outline.has(idx)) outline.set(idx, []); outline.get(idx).push([key, Math.min(level, 3)]); }
          }
          if (it.items?.length) await walk(it.items, level + 1);
        }
      };
      await walk(await doc.getOutline(), 1);
    } catch { /* kein Inhaltsverzeichnis */ }

    // 4) wiederkehrende Bilder (Logos)
    const sigCount = new Map();
    const sig = (im) => `${im.pw}x${im.ph}@${Math.round(im.bbox[0])},${Math.round(im.bbox[1])}`;
    for (const p of pages) for (const s of new Set(p.images.map(sig))) sigCount.set(s, (sigCount.get(s) || 0) + 1);

    // 5) Seiten zu Absätzen und Bildern
    const imageFiles = [];                         // {name, data}
    const addImage = (data) => { const name = `img${String(imageFiles.length + 1).padStart(4, "0")}.jpg`; imageFiles.push({ name, data }); return name; };
    let items = [];
    for (let pno = 0; pno < n; pno++) {
      const p = pages[pno];
      progress(pno + 1, n, "umwandeln");
      if (pno === 0 && p.chars < 200) { stats.coverSkipped++; continue; }
      const bigImage = p.images.some((im) => (im.bbox[2] - im.bbox[0]) * (im.bbox[3] - im.bbox[1]) > 0.3 * p.w * p.h);
      if (p.chars < 250 && (p.paths > 40 || (bigImage && p.lines.length))) {
        const c = await renderPage(doc, pno, Math.min(2, 1400 / Math.max(p.w, p.h) * 1.4));
        items.push(["img", addImage(await canvasToJpeg(c, 0.82))]);
        releaseCanvas(c);
        stats.graphicPages++;
        continue;
      }
      // Bilder dieser Seite, die übernommen werden
      const keep = p.images.filter((im) => {
        const [x0, y0, x1, y1] = im.bbox;
        if (im.pw < 80 || im.ph < 80) return false;
        if ((x1 - x0) * (y1 - y0) < 0.015 * p.w * p.h) return false;
        if (n >= 4 && sigCount.get(sig(im)) >= Math.max(3, 0.25 * n)) return false;
        return true;
      }).sort((a, b) => a.bbox[1] - b.bbox[1]);
      const pageImgs = [];
      if (keep.length) {
        const maxScale = Math.min(2.5, Math.max(1, ...keep.map((im) => im.pw / Math.max(1, im.bbox[2] - im.bbox[0]))));
        const c = await renderPage(doc, pno, maxScale);
        for (const im of keep) {
          const [x0, y0, x1, y1] = im.bbox.map((v) => v * maxScale);
          const w = Math.max(1, Math.round(x1 - x0)), h = Math.max(1, Math.round(y1 - y0));
          const crop = document.createElement("canvas");
          crop.width = w; crop.height = h;
          crop.getContext("2d").drawImage(c, Math.round(x0), Math.round(y0), w, h, 0, 0, w, h);
          pageImgs.push({ y: im.bbox[1], name: addImage(await canvasToJpeg(crop)) });
          releaseCanvas(crop);
          stats.images++;
        }
        releaseCanvas(c);
      }
      const lines = p.lines.filter((l) => { const f = isFurniture(l, p); if (f) stats.furnitureRemoved++; return !f; });
      for (const blk of makeBlocks(lines)) {
        while (pageImgs.length && pageImgs[0].y < blk[0].y0) items.push(["img", pageImgs.shift().name]);
        items.push(...paragraphs(blk, body, outline.get(pno) || []));
      }
      while (pageImgs.length) items.push(["img", pageImgs.shift().name]);
    }
    items = mergeAcross(items);

    // 6) Cover
    let cover = null;
    try {
      const p0 = pages[0];
      const c = await renderPage(doc, 0, Math.min(2.5, 1600 / p0.h));
      cover = await canvasToJpeg(c, 0.85);
      releaseCanvas(c);
    } catch { /* ohne Cover */ }

    stats.language = detectLanguage(items);
    const { epub, chapters, previewHtml } = buildEpub({ title, author, lang: stats.language, items, images: imageFiles, cover });
    stats.chapters = chapters;
    // items/images/cover/lang zurückgeben, damit die App bei geändertem Titel neu packen kann
    return { epub, stats, title, author, previewHtml, items, images: imageFiles, cover, lang: stats.language };
  } finally {
    task.destroy();
  }
}

// ---------------------------------------------------------------- Struktur

function headingLevel(text, size, body, allBold, outline) {
  const key = normTitle(text);
  if (key) {
    for (const [okey, level] of outline) {
      if (key === okey || (key.length > 6 && okey.startsWith(key)) || (okey.length > 6 && key.startsWith(okey))) return level;
    }
  }
  if (text.length > 160) return 0;
  if (size >= body * 1.6) return 1;
  if (size >= body * 1.18) return 2;
  if (allBold && text.length < 90 && !SENTENCE_END.test(text) && text.split(/\s+/).length <= 12) return 3;
  return 0;
}

function paragraphs(lines, body, outline) {
  const out = [];
  const left = Math.min(...lines.map((l) => l.x0));
  const right = Math.max(...lines.map((l) => l.x1));
  const width = Math.max(right - left, 1);
  const gaps = [];
  for (let i = 1; i < lines.length; i++) { const g = lines[i].y0 - lines[i - 1].y0; if (g > 0 && g < 4 * body) gaps.push(g); }
  const typicalGap = gaps.length ? median(gaps) : body * 1.3;

  let cur = null, prev = null;
  for (const ln of lines) {
    const allBold = ln.runs.filter((r) => r[0].trim()).every((r) => r[1][0]);
    let level = (ln.size >= body * 1.18 || allBold || outline.length) ? headingLevel(ln.text, ln.size, body, allBold, outline) : 0;
    if (level && lines.length > 3 && ln.size < body * 1.18 && !outline.length) level = 0;
    if (level) {
      if (cur && cur.kind === "h" && cur.level === level && prev && ln.y0 - prev.y1 < ln.size) cur.addLine(ln);
      else { cur = new Para("h", level, ln.page); cur.addLine(ln); out.push(["para", cur]); }
      prev = ln;
      continue;
    }
    let newPara = !cur || cur.kind === "h";
    if (!newPara && prev) {
      const gap = ln.y0 - prev.y0;
      const indent = ln.x0 - left > 0.8 * body && prev.x0 - left < 0.5 * body && cur.kind !== "li";
      const shortPrev = prev.x1 < right - 0.12 * width && SENTENCE_END.test(prev.text);
      const bigGap = gap > 1.45 * typicalGap;
      const sizeChange = Math.abs(ln.size - prev.size) > 1.5;
      newPara = bigGap || indent || shortPrev || sizeChange || BULLET.test(ln.text);
    }
    if (newPara) {
      cur = new Para(BULLET.test(ln.text) ? "li" : "p", 0, ln.page);
      cur.indent = ln.x0 - left > 0.8 * body;
      out.push(["para", cur]);
    }
    cur.addLine(ln);
    prev = ln;
  }
  return out;
}

function mergeAcross(items) {
  // Nutzt das Buch Einzüge für neue Absätze? Dann ist ein Absatz ohne Einzug
  // oben auf einer neuen Seite die Fortsetzung des vorherigen.
  const normal = [];
  let lastKind = "h";
  for (const [t, v] of items) {
    if (t !== "para") continue;
    if (v.kind === "p" && lastKind !== "h") normal.push(["para", v]);   // nicht direkt nach Überschrift
    lastKind = v.kind;
  }
  const usesIndent = normal.length >= 5 && normal.filter((i) => i[1].indent).length >= 0.6 * normal.length;
  const out = [];
  for (const it of items) {
    if (it[0] === "para") {
      const para = it[1];
      if (!para.runs.length || !para.text) continue;
      let pi = -1;
      for (let i = out.length - 1; i >= 0; i--) if (out[i][0] === "para") { pi = i; break; }
      const prev = pi >= 0 ? out[pi][1] : null;
      if (prev && para.kind === "p" && prev.kind === "p" && usesIndent && !para.indent
          && para.page !== prev.page && SENTENCE_END.test(prev.text) && out[out.length - 1][0] === "para") {
        prev.merge(para);
        continue;
      }
      if (prev && para.kind === "p" && (prev.kind === "p" || prev.kind === "li") && !SENTENCE_END.test(prev.text)) {
        const jumped = para.page !== prev.page || (para.firstY !== null && prev.lastY !== null && para.firstY < prev.lastY - 5);
        const lower = isLower(para.text[0]);
        const midSentence = prev.kind === "p" && /[\p{L}\p{N},;\-–]$/u.test(prev.text);
        if (lower || (jumped && midSentence)) {
          const imgs = out.splice(pi + 1);
          prev.merge(para);
          out.push(...imgs);
          continue;
        }
      }
    }
    out.push(it);
  }
  return out;
}

function detectLanguage(items) {
  const sample = items.slice(0, 400).filter((i) => i[0] === "para").map((i) => i[1].text).join(" ").toLowerCase();
  const words = new Map();
  for (const w of sample.match(/\p{L}+/gu) || []) words.set(w, (words.get(w) || 0) + 1);
  let best = "de", bestScore = 0;
  for (const [lang, ws] of Object.entries(LANG_WORDS)) {
    const score = ws.split(" ").reduce((s, w) => s + (words.get(w) || 0), 0);
    if (score > bestScore) { best = lang; bestScore = score; }
  }
  return bestScore > 5 ? best : "de";
}
