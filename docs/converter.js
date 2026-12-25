// converter.js – liest eine PDF im Browser und liefert die Bausteine für ein EPUB mit fließendem Text.
// Hier: pdf.js bedienen, Zeilen bilden, Bilder ausschneiden. Die Buchstruktur (Absätze, Kapitel, Fußnoten)
// entsteht in layout.js.
// Keine festen Schriftgrößen/-arten: Auf dem Kindle gelten die eigenen Einstellungen.

import { structure, detectLanguage, noteText, normTitle, Para } from "./layout.js?v=7";

const INVALID_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff\ufffd]/g;

export class ConvertError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const clean = (s) => s.replace(/\u00a0/g, " ").replace(INVALID_XML, "");
const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round2 = (x) => Math.round(x * 2) / 2;

// ---------------------------------------------------------------- Zeilen

// Fett und kursiv stehen nur im Schriftnamen – bei LaTeX-Schriften abgekürzt (CMBX10, NimbusRomNo9L-Medi, SFTI1000).
const BOLD = /bold|black|heavy|semibold|demi|(?:^|\+)(?:cmb|cmbx|cmssbx|cmcsc.*bx|sfbx|sfsx|lmbx|ecbx|eccc.*b|tcbx)[a-z]*\d*|-medi(?!um)|-bd\b|bdmt|(?:^|[-,])b(?:d|i|dit)?$/i;
const ITALIC = /italic|oblique|slanted|kursiv|(?:^|\+)(?:cmti|cmsl|cmbxti|cmmi|sfti|sfsl|lmti|lmsl|ecti|ecsl|tcti)[a-z]*\d*|ital\b|-(?:it|i|bi|bdit)$/i;

function fontStyle(page, tc, fontName, cache) {
  if (cache.has(fontName)) return cache.get(fontName);
  let name = "";
  try { name = page.commonObjs.get(fontName)?.name || ""; } catch { /* noch nicht geladen */ }
  const family = tc.styles?.[fontName]?.fontFamily || "";
  const st = { bold: BOLD.test(name) || BOLD.test(family), italic: ITALIC.test(name) || ITALIC.test(family) };
  cache.set(fontName, st);
  return st;
}

const isCap = (a, b) => /^\s*[„“"«»‚'‹›]?\p{L}['’]?\s*$/u.test(a.str) && a.size >= 1.7 * b.size && b.str.trim();   // Initiale vor normalem Text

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
    let size = 10, most = -1;
    for (const [k, v] of weights) if (v > most) { most = v; size = k; }
    const base = median(cur.frags.filter((f) => round2(f.size) === size).map((f) => f.base));
    const runs = [];
    let x1 = -Infinity;
    for (const f of cur.frags) {
      if (runs.length && f.x - x1 > 0.15 * f.size && !/\s$/.test(runs[runs.length - 1][0]) && !/^\s/.test(f.str)) runs[runs.length - 1][0] += " ";
      const small = f.size < 0.85 * size && f.str.trim().length <= 5, lift = base - f.base;
      const style = [f.bold, f.italic, small && lift > 0.2 * size ? 1 : small && lift < -0.08 * size ? 2 : 0], last = runs[runs.length - 1];
      if (last && last[1].every((v, i) => v === style[i])) last[0] += f.str;             // ein Trennstrich kommt oft als eigenes Stück
      else runs.push([f.str, style]);
      x1 = Math.max(x1, f.x + f.w);
    }
    const text = runs.map((r) => r[0]).join("").trim();
    if (text) lines.push({ runs, text, size, page: pno, x0: Math.min(...cur.frags.filter((f) => f.str.trim()).map((f) => f.x)), x1, base });
    cur = null;
  };
  for (const f of frags) {
    if (!f.str) { if (f.eol && cur) cur.eol = true; continue; }
    if (cur) {
      const d = Math.abs(f.base - cur.lastBase), big = Math.max(f.size, cur.lastSize);
      if (cur.eol || d > 1.5 * big || (d > 0.6 * big && f.x < cur.lastX1 - 1) || (cur.frags.length <= 2 && isCap(cur.frags.find((g) => g.str.trim()) || cur.frags[0], f))) finish();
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

// ---------------------------------------------------------------- Seite einlesen

function scanOps(pdfjs, ops, vp) {
  const O = pdfjs.OPS, U = pdfjs.Util;
  const painted = new Set([O.stroke, O.closeStroke, O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke]);
  const isWhite = (c) => /^#f[a-f\d]f[a-f\d]f[a-f\d]$/i.test(String(c));
  const box = (m, x0, y0, x1, y1) => {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  let ctm = [1, 0, 0, 1, 0, 0], white = false;
  const stack = [], images = [], boxes = [];
  let paths = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    switch (fn) {
      case O.save: stack.push([ctm.slice(), white]); break;
      case O.restore: [ctm, white] = stack.pop() || [ctm, white]; break;
      case O.transform: ctm = U.transform(ctm, args); break;
      case O.paintFormXObjectBegin:
        stack.push([ctm.slice(), white]);
        if (args?.[0]?.length === 6) ctm = U.transform(ctm, args[0]);
        break;
      case O.paintFormXObjectEnd: [ctm, white] = stack.pop() || [ctm, white]; break;
      case O.setFillRGBColor: white = isWhite(args?.[0]); break;
      case O.paintImageXObject:
      case O.paintInlineImageXObject: {
        const pw = fn === O.paintImageXObject ? args[1] : args?.[0]?.width;
        const ph = fn === O.paintImageXObject ? args[2] : args?.[0]?.height;
        images.push({ bbox: box(U.transform(vp.transform, ctm), 0, 0, 1, 1), pw: pw || 0, ph: ph || 0 });
        break;
      }
      case O.constructPath: {
        paths++;
        const [op, , mm] = args || [];
        if (!mm || !painted.has(op) || boxes.length > 20000 || (white && (op === O.fill || op === O.eoFill))) break;
        const b = box(U.transform(vp.transform, ctm), mm[0], mm[1], mm[2], mm[3]);
        if (b.every(Number.isFinite)) boxes.push(b);
        break;
      }
      default: break;
    }
  }
  return { images, paths, boxes };
}

export async function extractPage(pdfjs, doc, pno) {
  const page = await doc.getPage(pno + 1);
  const vp = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const tc = await page.getTextContent();
  const cache = new Map(), frags = [];
  let turned = 0, upright = 0, bad = 0;
  for (const it of tc.items) {
    if (typeof it.str !== "string") continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    if (Math.abs(t[1]) > 2 * Math.abs(t[0])) { turned += it.str.trim().length; continue; }   // senkrecht laufender Text (Randstempel)
    upright += it.str.trim().length;
    bad += (it.str.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\ue000-\uefff\uf100-\uf8ff]/g) || []).length;          // Zeichen ohne Bedeutung
    const size = Math.hypot(t[2], t[3]) || 1, st = fontStyle(page, tc, it.fontName, cache);
    frags.push({ str: clean(it.str), x: t[4], base: t[5], size, w: it.width || 0, eol: !!it.hasEOL, bold: st.bold, italic: st.italic });
  }
  const lines = buildLines(frags, pno);
  const { images, paths, boxes } = scanOps(pdfjs, ops, vp);
  page.cleanup();
  return { lines, images, paths, boxes, bad, chars: lines.reduce((n, l) => n + l.text.length, 0), turned: turned > upright, w: vp.width || 1, h: vp.height || 1 };
}

/** Anteil echter Buchstaben und Ziffern – bei PDFs mit kaputten Schriften kommt nur Zeichensalat heraus. */
function readable(page) {
  let good = 0, all = page.bad;
  for (const l of page.lines) for (const ch of l.text) {
    if (/[\s.·…_\-–—]/.test(ch)) continue;
    all++;
    if (/[\p{L}\p{N}]/u.test(ch)) good++;
  }
  return { share: all ? good / all : 1, all };
}

// ---------------------------------------------------------------- Gezeichnete Abbildungen und Tabellen

const inside = (l, b) => { const x = (l.x0 + l.x1) / 2, y = l.base - 0.3 * l.size; return x > b[0] && x < b[2] && y > b[1] && y < b[3]; };
const isProse = (l, b, body) => l.text.length >= 38 && l.size > 0.8 * body && l.x1 - l.x0 > 0.55 * (b[2] - b[0]) && (l.text.match(/\p{Ll}/gu) || []).length > 0.6 * l.text.length;

/** Zahl der Spaltenkanten einer Tabelle: senkrechte Linien oder Zellen, die auf mehreren Zeilen an derselben Stelle beginnen. */
function columnRules(boxes, r, body) {
  const at = new Map();
  for (const b of boxes) {
    const h = b[3] - b[1];
    if (h < 0.8 * body || b[0] < r[0] - 2 || b[2] > r[2] + 2 || b[1] < r[1] - 2 || b[3] > r[3] + 2) continue;
    const k = Math.round(b[0] / 3), e = at.get(k) || at.get(k - 1) || { h: 0 };
    e.h += Math.min(h, r[3] - r[1]);
    at.set(k, e);
  }
  return new Set([...at.values()].filter((e) => e.h > 0.5 * (r[3] - r[1]))).size;
}

/** Diagramme, Zeichnungen und Tabellen mit Linien bleiben als Bild erhalten – als Text wären sie nur Wortschnipsel. */
export function figureRegions(p, body) {
  const thin = 1.6, found = [];
  const boxes = p.boxes.map((b) => [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(p.w, b[2]), Math.min(p.h, b[3])])
    .filter((b) => b[2] >= b[0] && b[3] >= b[1] && (b[2] - b[0] > 0.5 || b[3] - b[1] > 0.5) && (b[2] - b[0]) * (b[3] - b[1]) < 0.8 * p.w * p.h)
    .filter((b) => !(b[2] - b[0] > 0.4 * p.w && b[3] - b[1] > body && b[3] - b[1] < 4 * body && p.lines.some((l) => l.size >= 1.15 * body && inside(l, b))));     // Balken hinter Überschriften
  const running = (y0, y1, b) => p.lines.filter((l) => l.base > y0 && l.base < y1 && l.x1 > b[0] && l.x0 < b[2] && l.text.length >= 30 && l.size > 0.8 * body && (l.text.match(/\p{Ll}/gu) || []).length > 0.6 * l.text.length).length;

  // 1) Zusammenhängende Striche und Flächen: auf ein grobes Raster malen und Inseln suchen
  const C = 6, W = Math.ceil(p.w / C) + 1, H = Math.ceil(p.h / C) + 1;
  if (boxes.length >= 5) {
    const grid = new Int32Array(W * H), cells = boxes.map((b) => [Math.floor(b[0] / C), Math.floor(b[1] / C), Math.floor(b[2] / C), Math.floor(b[3] / C)]);
    for (const [x0, y0, x1, y1] of cells) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid[y * W + x] = -1;
    let label = 0;
    for (let start = 0; start < grid.length; start++) {
      if (grid[start] !== -1) continue;
      const todo = [start]; grid[start] = ++label;
      while (todo.length) {
        const c = todo.pop(), cx = c % W, cy = (c - cx) / W;
        for (let y = Math.max(0, cy - 1); y <= Math.min(H - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(W - 1, cx + 1); x++) {
          if (grid[y * W + x] === -1) { grid[y * W + x] = label; todo.push(y * W + x); }
        }
      }
    }
    const isles = new Map();
    boxes.forEach((b, i) => {
      const k = grid[cells[i][1] * W + cells[i][0]], e = isles.get(k) || { b: [Infinity, Infinity, -Infinity, -Infinity], n: 0, flat: 0 };
      e.b = [Math.min(e.b[0], b[0]), Math.min(e.b[1], b[1]), Math.max(e.b[2], b[2]), Math.max(e.b[3], b[3])];
      e.n++; if (b[3] - b[1] > thin && b[2] - b[0] > 0.8 * p.w * 0.3 && b[3] - b[1] < 2.2 * body) e.flat++;
      isles.set(k, e);
    });
    for (const e of isles.values()) if (e.n >= 5 && e.b[2] - e.b[0] >= 50 && (e.b[3] - e.b[1] >= 36 || (e.b[3] - e.b[1] >= 18 && columnRules(boxes, e.b, body) >= 3))) found.push({ b: e.b, stripes: e.flat >= 0.8 * e.n });
  }

  // 2) Tabellen mit waagerechten Linien (oben, unter dem Kopf, unten)
  const rules = boxes.filter((b) => b[3] - b[1] <= thin && b[2] - b[0] > 60).sort((a, b) => a[1] - b[1]);
  while (rules.length >= 3) {
    const r = rules.shift(), same = rules.filter((q) => Math.abs(q[0] - r[0]) < 3 && Math.abs(q[2] - r[2]) < 3);
    same.forEach((q) => rules.splice(rules.indexOf(q), 1));
    let part = [r];                                                       // dazwischen Fließtext? Dann sind es zwei verschiedene Dinge
    for (const q of [...same, null]) {
      const last = part[part.length - 1];
      if (q && running(last[1], q[1], r) < 6) { part.push(q); continue; }
      if (part.length >= 3) found.push({ b: [r[0], part[0][1], r[2], last[3]], table: true });
      part = q ? [q] : [];
    }
  }

  const out = [];
  for (const { b, stripes, table } of found.sort((x, y) => (y.b[2] - y.b[0]) * (y.b[3] - y.b[1]) - (x.b[2] - x.b[0]) * (x.b[3] - x.b[1]))) {
    if (out.some((o) => b[0] >= o[0] - 4 && b[1] >= o[1] - 4 && b[2] <= o[2] + 4 && b[3] <= o[3] + 4)) continue;
    const L = p.lines.filter((l) => inside(l, b)), prose = L.filter((l) => isProse(l, b, body)).length, cols = columnRules(boxes, b, body);
    if (cols < 4 && (prose >= 4 || prose > 0.4 * Math.max(4, L.length))) continue;       // ein Kasten mit normalem Text bleibt Text
    if (stripes || table) {                                               // Zeilen mit mehreren Zellen? Sonst ist es z. B. ein Listing
      const rows = new Map();
      for (const l of L) { const k = Math.round(l.base / 3); rows.set(k, (rows.get(k) || 0) + (l.text.match(/\S\s{3,}\S/g) || []).length + 1); }
      if ([...rows.values()].filter((v) => v >= 2).length < 2) continue;
    }
    // Achsen- und Randbeschriftungen gehören dazu
    let r = b.slice();
    for (let round = 0; round < 2; round++) {
      const near = [r[0] - 1.6 * body, r[1] - 1.4 * body, r[2] + 1.6 * body, r[3] + 1.4 * body];
      for (const l of p.lines) {
        const own = inside(l, r) && !isProse(l, r, body);                 // ragt über den Rand hinaus
        if (!own && (l.text.length > 46 || l.size > 1.02 * body || !inside(l, near) || /^(?:fig|abb|tab|figur|chart|grafik|diagram)/i.test(l.text) || (l.size > 0.95 * body && l.text.length > 12))) continue;
        r = [Math.min(r[0], l.x0 - 2), Math.min(r[1], l.base - l.size), Math.max(r[2], l.x1 + 2), Math.max(r[3], l.base + 0.3 * l.size)];
      }
    }
    out.push([Math.max(0, r[0] - 3), Math.max(0, r[1] - 3), Math.min(p.w, r[2] + 3), Math.min(p.h, r[3] + 3)]);
  }
  // sich überlappende Bereiche zusammenfassen
  for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j > i; j--) {
    const a = out[i], b = out[j];
    if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) { out[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]; out.splice(j, 1); j = out.length; }
  }
  return out;
}

/** Teile einer Abbildung, die nebeneinander stehen (a, b, c), bleiben ein Bild. */
function joinNeighbours(list, p) {
  const text = p.lines.filter((l) => l.text.length >= 38).map((l) => l.x1 - l.x0), limit = text.length >= 4 ? 1.12 * Math.max(...text) : p.w;
  const out = list.map((k) => ({ ...k, bbox: k.bbox.slice() }));
  for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j > i; j--) {
    const a = out[i].bbox, b = out[j].bbox;
    const high = Math.min(a[3], b[3]) - Math.max(a[1], b[1]), gap = Math.max(a[0], b[0]) - Math.min(a[2], b[2]), width = Math.max(a[2], b[2]) - Math.min(a[0], b[0]);
    if (high < 0.6 * Math.min(a[3] - a[1], b[3] - b[1]) || gap > 0.1 * p.w || width > limit) continue;
    const scale = Math.max(out[i].pw / Math.max(1, a[2] - a[0]), out[j].pw / Math.max(1, b[2] - b[0]));
    const bbox = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
    out[i] = { bbox, pw: scale * width, ph: scale * (bbox[3] - bbox[1]) };
    out.splice(j, 1); j = out.length;
  }
  return out;
}

/** Entscheidet pro Seite: Text, ganze Seite als Bild, welche Bilder bleiben. */
export function sortPages(pages) {
  const n = pages.length;
  const total = pages.reduce((s, p) => s + p.chars, 0);
  if (total < 20 * n && total < 2000) throw new ConvertError("scanned", "This PDF contains no text (probably scanned).");
  const texts = pages.map(readable), counted = texts.filter((t) => t.all >= 80), broken = counted.filter((t) => t.share < 0.55);
  if (counted.length && broken.length >= 0.3 * counted.length) throw new ConvertError("garbled", "The fonts of this PDF don't say which letters they show.");

  const area = (im, p) => Math.max(0, Math.min(im.bbox[2], p.w) - Math.max(im.bbox[0], 0)) * Math.max(0, Math.min(im.bbox[3], p.h) - Math.max(im.bbox[1], 0));
  const sig = (im) => `${im.pw}x${im.ph}@${Math.round(im.bbox[0])},${Math.round(im.bbox[1])}`, sigs = new Map();
  for (const p of pages) for (const s of new Set(p.images.map(sig))) sigs.set(s, (sigs.get(s) || 0) + 1);
  pages.forEach((p, i) => {
    const big = p.images.some((im) => area(im, p) > 0.3 * p.w * p.h);
    p.coverLike = p.images.some((im) => area(im, p) > 0.35 * p.w * p.h) && p.chars < 600 || (p.chars < 400 && p.paths > 40);
    p.picture = (p.chars < 250 && (p.paths > 40 || (big && p.lines.length > 0))) || p.turned || (texts[i].all >= 80 && texts[i].share < 0.55) || (i === 0 && n > 1 && p.coverLike);
    p.keep = p.images.filter((im) => im.pw >= 80 && im.ph >= 80 && area(im, p) >= 0.015 * p.w * p.h
      && !(n >= 4 && sigs.get(sig(im)) >= Math.max(3, 0.25 * n)));        // Logos auf jeder Seite weglassen
  });

  // Gezeichnete Abbildungen; was auf vielen Seiten gleich wiederkehrt, ist Seitenschmuck
  const sizes = new Map();
  for (const p of pages) for (const l of p.lines) sizes.set(l.size, (sizes.get(l.size) || 0) + l.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10, place = (b) => b.map((v) => Math.round(v / 6)).join(), places = new Map();
  for (const p of pages) if (!p.picture) { p.figures = figureRegions(p, body); for (const b of p.figures) places.set(place(b), (places.get(place(b)) || 0) + 1); }
  for (const p of pages) {
    if (p.picture) continue;
    const regions = p.figures.filter((b) => !(n >= 4 && places.get(place(b)) >= Math.max(3, 0.25 * n) && p.lines.filter((l) => inside(l, b)).length < 4));
    if (regions.some((b) => (b[2] - b[0]) * (b[3] - b[1]) > 0.62 * p.w * p.h)) { p.picture = true; continue; }          // Formular, Karte, Infografik
    p.keep = p.keep.filter((im) => !regions.some((b) => { const x = (im.bbox[0] + im.bbox[2]) / 2, y = (im.bbox[1] + im.bbox[3]) / 2; return x > b[0] && x < b[2] && y > b[1] && y < b[3]; }))
      .concat(regions.map((bbox) => ({ bbox, pw: 2.5 * (bbox[2] - bbox[0]), ph: 2.5 * (bbox[3] - bbox[1]) })));
    p.keep = joinNeighbours(p.keep, p);
    for (const { bbox } of p.keep) {                                       // Beschriftung im Bild nicht noch einmal als Text
      const L = p.lines.filter((l) => inside(l, bbox));
      if (L.filter((l) => isProse(l, bbox, body)).length < 4) p.lines = p.lines.filter((l) => !L.includes(l));
    }
  }
}

export async function readBookmarks(doc) {
  const marks = new Map();
  try {
    const walk = async (items, level) => {
      for (const it of items || []) {
        let dest = it.dest;
        if (typeof dest === "string") dest = await doc.getDestination(dest);
        if (Array.isArray(dest) && dest[0]) {
          const no = typeof dest[0] === "number" ? dest[0] : await doc.getPageIndex(dest[0]), key = normTitle(it.title || "");
          if (key) { if (!marks.has(no)) marks.set(no, []); marks.get(no).push([key, Math.min(level, 3)]); }
        }
        if (it.items?.length) await walk(it.items, level + 1);
      }
    };
    await walk(await doc.getOutline(), 1);
  } catch { /* kein Inhaltsverzeichnis */ }
  return marks;
}

/** Hat die PDF überhaupt Text? Liest nur Text (keine Bilder), damit große Scans das Handy nicht überlasten. */
async function isScan(doc) {
  const n = doc.numPages;
  const chars = async (i) => {
    const page = await doc.getPage(i + 1), tc = await page.getTextContent();
    page.cleanup();
    return tc.items.reduce((s, it) => s + (typeof it.str === "string" ? it.str.trim().length : 0), 0);
  };
  const m = Math.min(n, 6), picks = new Set(Array.from({ length: m }, (_, i) => Math.round((i * (n - 1)) / Math.max(1, m - 1))));
  let withText = 0;
  for (const i of picks) if (await chars(i) >= 40) withText++;
  if (withText >= 2 || (n <= 2 && withText)) return false;
  let total = 0;                                                          // Stichprobe (fast) leer: alle Seiten zählen
  for (let i = 0; i < n; i++) { total += await chars(i); if (total >= Math.max(2000, 20 * n)) return false; }
  return total < 20 * n && total < 2000;
}

/** Größter Text auf Seite 1 – Titelvorschlag, wenn Metadaten und Dateiname nichts taugen. */
function guessTitle(p0, body) {
  const upper = p0.lines.filter((l) => l.base < p0.h * 0.75 && /\p{L}{2}/u.test(l.text)), big = Math.max(0, ...upper.map((l) => l.size));
  if (big < body * 1.2) return "";
  const para = new Para("h", 0);
  let prev = null;
  for (const l of upper) {
    if (l.size < big * 0.92) { if (prev) break; continue; }
    if (prev && l.base - prev.base > 2.2 * l.size) break;
    para.addLine(l); prev = l;
  }
  return para.text.length >= 3 && para.text.length <= 160 ? para.text : "";
}

// ---------------------------------------------------------------- Rendern (Bilder, Titelseite)

async function canvasToJpeg(canvas, quality = 0.85) {
  const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", quality));
  if (!blob) throw new Error("Could not create image");
  return new Uint8Array(await blob.arrayBuffer());
}

let patience = 25000;                                     // ms pro Seite; hängt eine Seite, warten wir bei den nächsten kürzer
async function renderPage(doc, pno, scale) {
  const page = await doc.getPage(pno + 1), vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const drawing = page.render({ canvasContext: ctx, viewport: vp, canvas });
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => { patience = 5000; drawing.cancel(); no(new Error("Page takes too long to draw")); }, patience); });
  try { await Promise.race([drawing.promise, late]); } finally { clearTimeout(timer); page.cleanup(); }
  return canvas;
}

const release = (c) => { c.width = 0; c.height = 0; };

// ---------------------------------------------------------------- Konverter

export async function convertPdf(pdfjs, data, opts = {}) {
  const report = opts.onProgress || (() => {});
  const progress = (...a) => {
    if (opts.signal?.aborted) throw new ConvertError("cancelled", "Cancelled.");
    report(...a);
  };
  let doc, task;
  patience = 25000;
  try {
    task = pdfjs.getDocument({
      data, standardFontDataUrl: opts.standardFontDataUrl, cMapUrl: opts.cMapUrl, cMapPacked: true, wasmUrl: opts.wasmUrl,
      fontExtraProperties: true, isEvalSupported: false,
    });
    doc = await task.promise;
  } catch (e) {
    task?.destroy();
    if (e?.name === "PasswordException") throw new ConvertError("password", "This PDF is password-protected.");
    throw new ConvertError("broken", "The file is damaged or not a valid PDF.");
  }

  try {
    const meta = (await doc.getMetadata().catch(() => null))?.info || {}, n = doc.numPages;

    // 0) Titelseite sofort als Bild melden, damit man sieht, dass es die eigene Datei ist
    let firstPage = null;
    try {
      const h = (await doc.getPage(1)).getViewport({ scale: 1 }).height || 800;
      const c = await renderPage(doc, 0, Math.min(2.5, 1600 / h));
      firstPage = await canvasToJpeg(c, 0.85);
      release(c);
    } catch { /* ohne Titelseite */ }
    opts.onFirstPage?.(firstPage, n);
    progress(0, n, "lesen");
    if (await isScan(doc)) throw new ConvertError("scanned", "This PDF contains no text (probably scanned).");

    // 1) alle Seiten lesen
    const pages = [];
    for (let i = 0; i < n; i++) {
      pages.push(await extractPage(pdfjs, doc, i));
      progress(i + 1, n, "lesen", pages[i]);
    }
    sortPages(pages);

    // 2) Struktur: Absätze, Kapitel, Fußnoten
    const book = structure(pages, await readBookmarks(doc));

    // 3) Bilder ausschneiden
    const images = [], items = [];
    const addImage = (jpeg) => { const name = `img${String(images.length + 1).padStart(4, "0")}.jpg`; images.push({ name, data: jpeg }); return name; };
    const stats = { pages: n, images: 0, graphicPages: 0, furnitureRemoved: book.stats.furniture, contentsRemoved: book.stats.toc, notes: book.stats.notes, lost: 0 };
    let sheet = null, sheetNo = -1, sheetScale = 1, done = 0, skippedFirst = false;
    for (const it of book.items) {
      progress(Math.min(n, Math.round((++done / book.items.length) * n)), n, "umwandeln");
      if (it[0] === "page") {
        if (it[1] === 0 && pages[0].coverLike) { skippedFirst = true; continue; }          // die Titelseite wird zum Cover
        const p = pages[it[1]], c = await renderPage(doc, it[1], Math.min(2.4, 1900 / Math.max(p.w, p.h))).catch(() => null);
        if (!c) { stats.lost++; continue; }
        items.push(["img", addImage(await canvasToJpeg(c, 0.82))]);
        release(c); stats.graphicPages++;
      } else if (it[0] === "pic") {
        const im = it[1], no = pages.findIndex((p) => p.keep.includes(im));
        if (no !== sheetNo) {                                             // jede Seite nur einmal zeichnen
          if (sheet) release(sheet);
          sheet = null; sheetNo = no;
          sheetScale = Math.min(2.5, Math.max(1, ...pages[no].keep.map((k) => k.pw / Math.max(1, k.bbox[2] - k.bbox[0]))));
          sheet = await renderPage(doc, no, sheetScale).catch(() => null);
        }
        if (!sheet) { stats.lost++; continue; }
        const [x0, y0, x1, y1] = im.bbox.map((v) => Math.round(v * sheetScale)), w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
        const crop = document.createElement("canvas");
        crop.width = w; crop.height = h;
        crop.getContext("2d").drawImage(sheet, x0, y0, w, h, 0, 0, w, h);
        items.push(["img", addImage(await canvasToJpeg(crop))]);
        release(crop); stats.images++;
      } else items.push(it);
    }
    if (sheet) release(sheet);
    if (!items.some((i) => i[0] === "para") && !images.length) throw new ConvertError("scanned", "This PDF contains no text.");

    // Bausteine zurückgeben: Die App packt daraus das EPUB (Titel, Autor und Cover sind dort änderbar)
    const notes = new Map([...book.notes].map(([id, x]) => [id, { mark: x.mark, para: noteText(x) }]));
    stats.language = detectLanguage(items);
    return {
      stats, items, images, notes, lang: stats.language,
      meta: { title: String(meta.Title || ""), author: String(meta.Author || "") }, guess: guessTitle(pages[0], book.body),
      firstPage, coverLike: !!pages[0].coverLike, skippedFirst,
    };
  } finally {
    task.destroy();
  }
}
