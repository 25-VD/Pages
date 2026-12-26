// converter.js – liest eine PDF im Browser und liefert die Bausteine für ein EPUB mit fließendem Text.
// Hier: pdf.js bedienen, Zeilen bilden, Bilder ausschneiden. Die Buchstruktur (Absätze, Kapitel, Fußnoten)
// entsteht in layout.js.
// Keine festen Schriftgrößen/-arten: Auf dem Kindle gelten die eigenen Einstellungen.

import { structure, vocabulary, hyphenates, detectLanguage, noteText, normTitle, cellLines, Para } from "./layout.js?v=9";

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

/**
 * Zeichen, die in der PDF nur einen privaten Code haben, in lesbare zurückübersetzen (sonst verschwinden sie):
 * Schrift "Symbol" aus Word (≥ ± ° µ α), Tabellenziffern und Doppelpunkte aus "Inter", Kapitälchen und Mediävalziffern nach Adobe (U+F730 "0", U+F761 "a").
 */
const table = (...parts) => new Map(parts.flatMap(([from, s]) => [...s].map((c, i) => [String.fromCharCode(from + i), c])));
const SYMBOL = table([0xf020, " !∀#∃%&∋()∗+,\uf02d./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλµνοπθρστυϖωξψζ{|}∼"],
  [0xf0a0, "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂\uf0b7÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑(  [  {   "], [0xf0f1, "〉∫∫  )  ]  }  "], [0xf6d9, "©®™"], [0xf8e8, "®©™"]);
// LibreOffice schreibt fehlende Schriften Symbol UND Wingdings als OpenSymbol: Codes, hinter denen meist Wingdings steckt (Smiley, Telefon, Brief, Stern, Raute, Pfeil links und die Listenpunkte), bleiben unübersetzt
const OPEN = new Map([...SYMBOL].filter(([c]) => !/[\uf021-\uf024\uf026-\uf02a\uf03a\uf03f-\uf043\uf045\uf049-\uf04f\uf051\uf052\uf054-\uf056\uf058\uf059\uf06c\uf06e\uf06f\uf071\uf075\uf076\uf078\uf07b-\uf07d\uf0a1\uf0a4\uf0a7\uf0a8\uf0ab\uf0d8\uf0df-\uf0e2\uf0e6-\uf0fe]/.test(c)));
const INTER = table([0xe002, "GǤƓĜĞĠĢǦǴḠIÏḮƗḬÌÍÎĨĪĬĮİǏȈȊỈỊἸἹἺἻἼἽἾἿῘῙῚΊІЇaáăắặằẳẵǎâấậầẩẫȁäǟȧạǡàảȃāąẚåǻḁãḭįịɉʝlłƚɫɬŀĺļľḷḹḻḽ"], [0xe06a, "ß0134690123456789013469()[]{}@-–‒—•◦⁃‣⁌⁍:,.:;<>≤≥=≠+−×÷±≈~*in[]bcdfgqwyz[]0123456789"], [0xe0c8, "+−=()"], [0xe0d7, "+−=()0123456789"], [0xe0f3, "ɨi"], [0xe163, "q"], [0xe1c3, "▪"], [0xe1d2, "←⟵🡐⇐⟸→⟶🡒⇒⟹↔⟷⇔⟺a¡ẶẬÄǞ"], [0xe1e7, "ẠḂḄĊḊḌỆËĖẸḞĠḦḢḤÏḮİỊḲḶḸṀṂṄṆỘÖ"], [0xe205, "ỌỢṎṖṘṚṜṦṠṢṨṪṬÜǗṲǙǛǕỤỰṺṾẄẆẈẌẊŸẎỴŻẒĠÏḮİỊặậäǟȧạḃḅċḋḍệëėẹḟġḧḣḥiïḯịįj"], [0xe246, "ḳŀḷḹṁṃṅṇộö"], [0xe252, "ọợṏṗṙṛṝṥṧṡṣṩẗṫṭüǘṳǚǜǖụựṻṿẅẇẉẍẋÿẏỵżẓặậäǟȧạ"], [0xe27c, "ḟŀḷḹẗṫṭüǘṳǚǜǖụựṻ"], [0xe28d, "Ї"], [0xe297, "Ї"], [0xe29d, "ӭ"], [0xe2a1, "ϊϋΰ"], [0xe2a9, "·.,:;…!?·⁏"], [0xe2b4, ":.,:;:˸΅῭΅῁"], [0xe2c5, "¨˙"], [0xe2d9, "ʝẛ"], [0xe2dc, "․"], [0xee06, "t"], [0xee0d, "fffḟʩ"], [0xee13, "ɠ"], [0xee16, "i"], [0xee18, "lnœr"], [0xee1d, "ƫţťțṫṭṯṱẗuúʉŭǔûṷȕüǘṳǚǜǖụùủưứựừửữűȗūṻųůũṹṵy:(){}[](){}[]--<>≤≥=≠+−×÷±≈~*<>≤≥=≠+−×÷±≈~*"], [0xee76, "ĢĶĻŅŖȘĢķļņŗșțļțmt"], [0xee88, ",;⁏“”‘’‛"], [0xeedf, "‟"]);
const ADOBE = table([0xf730, "0123456789"], [0xf761, "abcdefghijklmnopqrstuvwxyz"], [0xf7e0, "àáâãäåæçèéêëìíîïðñòóôõö"], [0xf7f8, "øùúûüýþÿ"], [0xf721, "!"], [0xf724, "$"], [0xf726, "&"], [0xf73f, "?"], [0xf6d9, "©®™1"], [0xf6f9, "łœ"], [0xf6fd, "š"], [0xf6ff, "ž"], [0xf7a1, "¡¢"], [0xf7bf, "¿"], [0xf8e8, "®©™"]);
const known = (name) => (/(?:^|\+)Symbol/.test(name) ? SYMBOL : /(?:^|\+)OpenSymbol/.test(name) ? OPEN : /(?:^|\+)Inter(?![a-z])/.test(name) ? INTER : /awesome|icon|material/i.test(name) ? null : ADOBE);

function fontStyle(page, tc, fontName, cache) {
  if (cache.has(fontName)) return cache.get(fontName);
  let name = "";
  try { name = page.commonObjs.get(fontName)?.name || ""; } catch { /* noch nicht geladen */ }
  const family = tc.styles?.[fontName]?.fontFamily || "";
  const st = { bold: BOLD.test(name) || BOLD.test(family), italic: ITALIC.test(name) || ITALIC.test(family), codes: known(name) };
  cache.set(fontName, st);
  return st;
}

const isCap = (a, b) => /^\s*[„“"«»‚'‹›]?\p{L}['’]?\s*$/u.test(a.str) && a.size >= 1.7 * b.size && b.str.trim();   // Initiale vor normalem Text

/** Browser drucken Links und Hervorhebungen mit position: relative erst nach dem übrigen Text der Seite: zurück in die Lücke ihrer Zeile. */
export function fillGaps(frags) {
  const ink = (f) => f.str.trim().length, parts = [];
  for (const f of frags) {                                                  // neuer Abschnitt, wo es auf der Seite wieder nach oben geht
    const c = parts[parts.length - 1];
    if (!c || (ink(f) && f.base < c.base - f.size)) parts.push({ list: [f], base: ink(f) ? f.base : -Infinity, n: ink(f) });
    else { c.list.push(f); if (ink(f)) { c.n += ink(f); c.base = f.base; } }
  }
  const main = parts.reduce((a, b) => (b.n > a.n ? b : a), { n: 0 }), M = main.list;
  if (parts.length < 2 || main.n < 0.6 * parts.reduce((n, c) => n + c.n, 0)) return frags;
  for (const c of parts) if (c !== main) c.list = c.list.filter((f) => {
    const small = (a) => ink(f) <= 5 && f.size < 0.85 * a.size && f.base > a.base - 0.6 * a.size && f.base < a.base + 0.3 * a.size;      // hoch- und tiefgestellte Zeichen sind auf vielen Seiten auch relative
    const row = ink(f) ? M.filter((a) => ink(a) && (small(a) || (Math.abs(a.base - f.base) < 0.5 && Math.abs(a.size - f.size) < 0.1 * f.size))) : [];
    const gap = Math.min(...row.map((a) => (a.x < f.x ? f.x - a.x - a.w : a.x - f.x - f.w)));
    if (!(gap > -1 && gap < 0.6 * f.size)) return true;
    const next = row.find((a) => a.x > f.x), last = row[row.length - 1], hole = next && M[M.indexOf(next) - 1];
    if (hole && !ink(hole) && hole.x + hole.w > f.x) { hole.w = Math.max(0, f.x - hole.x); if (hole.w < 0.1 * f.size) hole.str = ""; }      // das Leerzeichen der Lücke reicht nur bis zum eingesetzten Wort
    if (next) f.eol = false; else { f.eol = true; last.eol = false; }
    M.splice(next ? M.indexOf(next) : M.indexOf(last) + 1, 0, f);
    return false;
  });
  return parts.flatMap((c) => c.list);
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
    // LaTeX und Typst schreiben Striche als U+00AD: am Zeilenende eine Silbentrennung, sonst ein Bindestrich
    runs.forEach((r, i) => { r[0] = r[0].replace(/\u00ad(?=\s*$)/, i === runs.length - 1 ? "\u2010" : "-").replace(/\u00ad/g, "-"); });
    const text = runs.map((r) => r[0]).join("").trim();
    if (text) lines.push({ runs, text, size, page: pno, x0: Math.min(...cur.frags.filter((f) => f.str.trim()).map((f) => f.x)), x1, base });
    cur = null;
  };
  for (const f of frags) {
    if (!f.str) { if (f.eol && cur) cur.eol = true; continue; }
    if (cur) {
      const d = Math.abs(f.base - cur.lastBase), big = Math.max(f.size, cur.lastSize);
      if (cur.eol || d > 1.5 * big || (d > 0.6 * big && f.x < cur.lastX1 - 1) || (f.x < cur.lastX1 - 1 && isCap(f, cur.frags[cur.frags.length - 1])) || (cur.frags.length <= 2 && isCap(cur.frags.find((g) => g.str.trim()) || cur.frags[0], f))) finish();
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

/** Schräge Linie oder große Kurve? Kästen und Tabellenlinien haben nur waagerechte und senkrechte Kanten. */
function slanted(d, mm) {
  const w = 0.1 * (mm[2] - mm[0]), h = 0.1 * (mm[3] - mm[1]);
  let x = 0, y = 0;
  for (let i = 0; d && i < d.length;) {
    const step = [2, 2, 6, 4, 0][d[i]] ?? d.length, nx = d[i + step - 1], ny = d[i + step];
    if (d[i] && step && Math.abs(nx - x) > w && Math.abs(ny - y) > h) return true;
    if (step) { x = nx; y = ny; }
    i += step + 1;
  }
  return false;
}

/** Ein Pfad kann viele Linien enthalten (Distiller, Quartz): ein Kasten je Linienzug. Mit fünftem Wert: schräg. */
function pieces(d, mm) {
  const out = []; let q = null, px = 0, py = 0;
  const w = 0.1 * (mm[2] - mm[0]), h = 0.1 * (mm[3] - mm[1]);
  const flush = () => { if (q && (q[2] > q[0] || q[3] > q[1])) out.push(q); q = null; };
  for (let i = 0; d && i < d.length;) {
    const op = d[i], step = [2, 2, 6, 4, 0][op] ?? d.length;
    if (op === 0) flush();
    for (let k = 1; k + 1 <= step; k += 2) { const x = d[i + k], y = d[i + k + 1]; if (!q) q = [x, y, x, y]; else { q[0] = Math.min(q[0], x); q[1] = Math.min(q[1], y); q[2] = Math.max(q[2], x); q[3] = Math.max(q[3], y); } }
    if (step) { const nx = d[i + step - 1], ny = d[i + step]; if (op && Math.abs(nx - px) > w && Math.abs(ny - py) > h && q) q[4] = 1; px = nx; py = ny; }
    i += step + 1;
  }
  flush();
  return out.length > 1 && out.length <= 400 ? out : [[mm[0], mm[1], mm[2], mm[3], slanted(d, mm) ? 1 : undefined]];
}

function scanOps(pdfjs, ops, vp) {
  const O = pdfjs.OPS, U = pdfjs.Util;
  const painted = new Set([O.stroke, O.closeStroke, O.fill, O.eoFill, O.fillStroke, O.eoFillStroke, O.closeFillStroke, O.closeEOFillStroke]);
  const isWhite = (c) => /^#f[a-f\d]f[a-f\d]f[a-f\d]$/i.test(String(c));
  const box = (m, x0, y0, x1, y1) => {
    const pts = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  // clip: sichtbarer Ausschnitt in Seitenkoordinaten. Webseiten beschneiden Fotos nur damit, die PDF enthält trotzdem das ganze Bild
  const cut = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
  let ctm = [1, 0, 0, 1, 0, 0], white = false, pale = false, clip = [0, 0, vp.width, vp.height], clipNext = false;
  let ghost = false, seen = 0;                                             // ghost: unsichtbarer Text (Texterkennung über einem Scan), seen: sichtbare Zeichen bisher
  const stack = [], images = [], boxes = [], split = [];
  let paths = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    switch (fn) {
      case O.save: stack.push([ctm.slice(), white, clip, pale, ghost]); break;
      case O.restore: [ctm, white, clip, pale, ghost] = stack.pop() || [ctm, white, clip, pale, ghost]; break;
      case O.setTextRenderingMode: ghost = args[0] === 3 || args[0] === 7; break;
      case O.showText: if (!ghost) seen += args[0].length; break;
      case O.clip: case O.eoClip: clipNext = true; break;                       // gilt für den nächsten Pfad
      case O.transform: ctm = U.transform(ctm, args); break;
      case O.paintFormXObjectBegin:
        stack.push([ctm.slice(), white, clip, pale, ghost]);
        if (args?.[0]?.length === 6) ctm = U.transform(ctm, args[0]);
        if (args?.[1]?.length === 4) clip = cut(clip, box(U.transform(vp.transform, ctm), ...args[1]));
        break;
      case O.paintFormXObjectEnd: [ctm, white, clip, pale, ghost] = stack.pop() || [ctm, white, clip, pale, ghost]; break;
      case O.setFillRGBColor: white = isWhite(args?.[0]); break;
      case O.setStrokeRGBColor: pale = isWhite(args?.[0]); break;        // weiße Tabellenlinien sieht niemand
      case O.paintImageXObject:
      case O.paintInlineImageXObject: {
        const pw = fn === O.paintImageXObject ? args[1] : args?.[0]?.width;
        const ph = fn === O.paintImageXObject ? args[2] : args?.[0]?.height;
        const full = box(U.transform(vp.transform, ctm), 0, 0, 1, 1), b = cut(full, clip), w = b[2] - b[0], h = b[3] - b[1];
        if (w > 0 && h > 0) images.push({ id: fn === O.paintImageXObject ? String(args[0]) : "", bbox: b, pw: (pw || 0) * w / (full[2] - full[0]), ph: (ph || 0) * h / (full[3] - full[1]), seen });
        break;
      }
      case O.constructPath: {
        paths++;
        const [op, , mm] = args || [];
        if (clipNext) { if (mm) clip = cut(clip, box(U.transform(vp.transform, ctm), mm[0], mm[1], mm[2], mm[3])); clipNext = false; }
        if (!mm || !painted.has(op) || boxes.length > 20000 || (white && (op === O.fill || op === O.eoFill)) || (pale && (op === O.stroke || op === O.closeStroke))) break;
        const b = box(U.transform(vp.transform, ctm), mm[0], mm[1], mm[2], mm[3]);
        if (b.every(Number.isFinite)) boxes.push(slanted(args[1]?.[0], mm) ? [...b, 1] : b);
        if (!b.every(Number.isFinite) || split.length > 20000) break;        // Schraffur, Landkarte: dann zählt wieder der ganze Pfad
        const own = split.length;
        for (const q of pieces(args[1]?.[0], mm)) {
          const c = box(U.transform(vp.transform, ctm), ...q), a = split.length > own && split[split.length - 1];
          // Gestrichelte Linie (Chrome malt jeden Strich einzeln in denselben Pfad): zusammen eine Linie
          const goesOn = a && !a[4] && !q[4] && [0, 1].some((k) => a[k + 2] - a[k] <= 2.5 && c[k + 2] - c[k] <= 2.5 && Math.abs(a[k] - c[k]) < 1 && Math.max(a[1 - k], c[1 - k]) - Math.min(a[3 - k], c[3 - k]) < 6);
          if (goesOn) { a[0] = Math.min(a[0], c[0]); a[1] = Math.min(a[1], c[1]); a[2] = Math.max(a[2], c[2]); a[3] = Math.max(a[3], c[3]); }
          else split.push(q[4] ? [...c, 1] : c);
        }
        break;
      }
      default: break;
    }
  }
  for (const im of images) im.over = seen - im.seen;                       // sichtbare Zeichen, die auf dem Bild stehen
  return { images, paths, boxes, split: split.length > 20000 ? null : split };
}

/** Webseiten als PDF: Der Browser malt Listenpunkte als kleine Formen. Ohne sie laufen zwei Einträge einer Liste ineinander. */
function drawnMarks(lines, boxes) {
  const found = lines.map((l) => [l, boxes.find((b) => {
    const w = b[2] - b[0], h = b[3] - b[1], y = (b[1] + b[3]) / 2, s = l.size;
    return w > 0.15 * s && w < 0.6 * s && Math.abs(w - h) < 0.2 * s && b[2] < l.x0 - 0.1 * s && b[0] > l.x0 - 2.4 * s && y < l.base - 0.05 * s && y > l.base - 0.75 * s;
  })]).filter((f) => f[1] && !/^[•●▪■◦‣∙]/.test(f[0].text)).map(([l, b]) => [l, b, l.x0]);
  for (const [l, b, x] of found) {
    if (!found.some(([m, c, z]) => m !== l && Math.abs(z - x) < 1 && Math.abs(c[0] - b[0]) < 1)) continue;            // ein einzelner Fleck ist kein Listenpunkt
    l.runs.unshift(["• ", [false, false, 0]]); l.text = "• " + l.text; l.x0 = b[0];
  }
}

export async function extractPage(pdfjs, doc, pno, web) {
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
    const st = fontStyle(page, tc, it.fontName, cache);
    if (st.codes) it.str = it.str.replace(/[\ue000-\uf8ff]/g, (c) => st.codes.get(c) || c);
    bad += (it.str.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\ue000-\uefff\uf100-\uf8ff]/g) || []).length;          // Zeichen ohne Bedeutung
    const size = Math.hypot(t[2], t[3]) || 1;
    frags.push({ str: clean(it.str), x: t[4], base: t[5], size, w: it.width || 0, eol: !!it.hasEOL, bold: st.bold, italic: st.italic });
  }
  const lines = buildLines(web ? fillGaps(frags) : frags, pno);
  const { images, paths, boxes, split } = scanOps(pdfjs, ops, vp);
  drawnMarks(lines, boxes);
  page.cleanup();
  return { web, lines, frags, images, paths, boxes, split, bad, chars: lines.reduce((n, l) => n + l.text.length, 0), turned: turned > upright, w: vp.width || 1, h: vp.height || 1 };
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

/**
 * Tabellen mit durchgehenden Linien werden echte Tabellen: Der Text bleibt Text und wächst am Kindle mit. Liefert [{ bbox, rows, widths, head }]:
 * rows = Zeilen aus Zellen. Zelle = Liste von Absätzen (Para) oder null, wenn die Zelle links davon bis hierher reicht. widths in Prozent, head = Zahl der Kopfzeilen.
 * Was kein sauberes Gitter ist (Diagramm, Formular, Koordinatensystem), bleibt Sache von figureRegions.
 */
export function ruledTables(p, body, pno, vocab) {
  const seg = [];                                                          // v: senkrecht, at: Lage, a–z: Anfang und Ende, area: Kante einer Fläche statt einer Linie
  const long = (p.split || p.boxes).filter((b) => !b[4] && b[2] - b[0] <= 2.5 && b[3] - b[1] > 0.6 * body);     // Word zeichnet eine Linie in mehreren Stücken (Zellenrand oben, Rest)
  for (const b of p.split || p.boxes) {
    const w = b[2] - b[0], h = b[3] - b[1], add = (v, at, area) => seg.push({ v, at, a: b[v ? 1 : 0], z: b[v ? 3 : 2], b, area });
    if (w * h > 0.8 * p.w * p.h) continue;
    if (b[4]) seg.push({ slant: true, b });
    else if (w <= 2.5 && (h > 0.6 * body || (h > 0.3 && long.some((c) => Math.abs(c[0] - b[0]) < 1 && (Math.abs(c[1] - b[3]) < 1 || Math.abs(b[1] - c[3]) < 1))))) add(true, (b[0] + b[2]) / 2);
    else if (h <= 2.5 && w > 6) add(false, (b[1] + b[3]) / 2);
    else if (w > 6 && h > 0.6 * body) { add(true, b[0], true); add(true, b[2], true); add(false, b[1], true); add(false, b[3], true); }
  }
  if (seg.length > 4000 && p.split) return ruledTables({ ...p, split: null }, body, pno, vocab);       // dichte Zeichnung neben der Tabelle: ganze Pfade statt einzelner Linien
  if (seg.length < 5 || seg.length > 4000) return [];
  const group = seg.map((_, i) => i), root = (i) => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  const touch = (a, b, d) => a[0] <= b[2] + d && b[0] <= a[2] + d && a[1] <= b[3] + d && b[1] <= a[3] + d;
  for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) if (root(i) !== root(j) && touch(seg[i].b, seg[j].b, 2.5)) group[root(i)] = root(j);
  const sets = new Map();
  seg.forEach((s, i) => { const k = root(i); if (!sets.has(k)) sets.set(k, []); sets.get(k).push(s); });

  const text = p.frags.filter((f) => f.str.trim()), hasText = (c) => !!c && c.some((f) => f.str.trim());
  const linesOf = (frags) => cellLines(buildLines(frags.map((f) => ({ ...f })), pno)), hit = (v, list) => list.findIndex((e, i) => i < list.length - 1 && v > e && v <= list[i + 1]);
  const union = (parts) => { let sum = 0, to = -Infinity; for (const [a, z] of parts.sort((x, y) => x[0] - y[0])) { sum += Math.max(0, z - Math.max(a, to)); to = Math.max(to, z); } return sum; };
  const out = [];
  for (const S of sets.values()) {
    const B = [Math.min(...S.map((s) => s.b[0])), Math.min(...S.map((s) => s.b[1])), Math.max(...S.map((s) => s.b[2])), Math.max(...S.map((s) => s.b[3]))];
    const edges = (T, v, len) => {                                         // Linien an derselben Stelle zusammenzählen: Welchen Teil der Tabelle decken sie ab?
      const at = [];
      for (const s of T.filter((x) => x.v === v).sort((x, y) => x.at - y.at)) {
        if (!at.length || s.at - at[at.length - 1].at > 3) at.push({ at: s.at, parts: [], from: [] });
        at[at.length - 1].parts.push([s.a, s.z]); at[at.length - 1].from.push(s.b);
      }
      return at.map((e) => ({ at: e.at, from: e.from, share: union(e.parts) / len }));
    };
    const grid = (T) => {
      const xs = edges(T, true, B[3] - B[1]), ys = edges(T, false, B[2] - B[0]), strong = (list) => list.filter((e) => e.share > 0.5).map((e) => e.at);
      const apart = (A) => A.reduce((r, v, i) => { const near = r.length && v - r[r.length - 1] < 0.8 * body; if (!near) r.push(v); else if (i === A.length - 1 && r.length > 1) r[r.length - 1] = v; return r; }, []);     // Doppellinien und Ränder sind keine Spalten
      const X = apart(strong(xs)), Y = apart(strong(ys));
      if (X.length < 3 || Y.length < 3 || X[0] - B[0] > 4 || B[2] - X[X.length - 1] > 4 || Y[0] - B[1] > 4 || B[3] - Y[Y.length - 1] > 4) return null;
      // Unterstrichener oder farbig hinterlegter Text innerhalb einer Zelle gehört nicht zum Gitter
      const within = (a, z, list) => list.some((e, i) => a > e - 2 && z < list[i + 1] + 2);
      const marked = (b) => within(b[0], b[2], X) && within(b[1], b[3], Y) && text.some((f) => f.x < b[2] && f.x + f.w > b[0] && f.base > b[1] - 5 && f.base < b[3] + 3);
      const odd = (list) => list.filter((e) => e.share <= 0.5 && !e.from.every(marked)).length;
      return odd(xs) > 1 || odd(ys) > 1 ? null : [X, Y];
    };
    // Erst nur die Linien ansehen: Farbflächen haben oft eigene Kanten (Word färbt Zeile für Zeile)
    const strokes = S.filter((s) => !s.area), lined = strokes.length < S.length && grid(strokes), [X, Y] = lined || grid(S) || [], T = lined ? strokes : S;
    if (!X || X.length > 12) continue;                                     // kein sauberes Gitter oder zu breit für einen Kindle
    if (p.images.some((im) => touch(im.bbox, B, -1)) || (p.split || p.boxes).some((b) => b[4] && touch(b, B, -1))) continue;       // Foto, Zeichnung, Häkchen: als Bild behalten
    const C = X.length - 1, R = Y.length - 1, on = (v, list) => list.some((e) => Math.abs(e - v) < 4);
    const bar = ({ area, v, b }) => area && v && !(on(b[0], X) && on(b[2], X) && on(b[1], Y) && on(b[3], Y)) && b[2] - b[0] < 0.8 * (X[hit(b[2] - 1, X) + 1] - X[Math.max(0, hit(b[0] + 1, X))])
      && !text.some((f) => f.x < b[2] && f.x + f.w > b[0] && f.base > b[1] && f.base < b[3] + 2);
    if (S.some(bar)) continue;                                             // Balken, Zeitplan, Kästchen zum Ankreuzen

    const cells = Array.from({ length: R }, () => Array.from({ length: C }, () => []));
    for (const f of p.frags) {
      const r = hit(f.base - 0.3 * f.size, Y), c = hit(f.x + Math.min(f.w, 4) / 2 + 1, X);
      if (r >= 0 && c >= 0) cells[r][c].push(f);
    }
    // Verbundene Zellen: Wo zwischen zwei Zellen keine Linie steht, gehören sie zusammen
    const covered = (v, at, a, z) => union(T.filter((s) => s.v === v && Math.abs(s.at - at) < 4).map((s) => [Math.max(a, s.a), Math.min(z, s.z)]).filter((q) => q[1] > q[0])) > 0.5 * (z - a);
    const below = new Set();
    for (let c = 0; c < C; c++) for (let r = 1, top = 0; r < R; r++) {
      if (covered(false, Y[r], X[c], X[c + 1])) { top = r; continue; }
      cells[top][c].push(...cells[r][c]); cells[r][c] = []; below.add(r * C + c);
    }
    const flows = (a, b) => a.some((f) => f.str.trim() && b.some((g) => g.str.trim() && Math.abs(f.base - g.base) < 2.5 && g.x > f.x && g.x - f.x - f.w < 0.6 * f.size));
    cells.forEach((row, r) => {
      for (let from = 0, c = 1; c <= C; c++) {
        if (c < C && !covered(true, X[c], Y[r], Y[r + 1])) continue;
        const full = []; for (let k = from; k < c; k++) if (hasText(row[k])) full.push(k);
        if (full.length === 1 && c - from > 1) { row[from] = row[full[0]]; for (let k = from + 1; k < c; k++) row[k] = null; }        // eine Überschrift über mehrere Spalten
        else for (let k = from + 1, to = from; k < c; k++) if (hasText(row[k]) && flows(row[to], row[k])) { row[to] = row[to].concat(row[k]); row[k] = null; } else to = k;
        from = c;
      }
    });
    const end = (row, k) => { let z = k + 1; while (z < C && !row[z]) z++; return X[z]; };
    const all = cells.flatMap((row, r) => row.filter((c, k) => c && !below.has(r * C + k))), words = all.filter((c) => c.some((f) => /[\p{L}\d]/u.test(f.str))).length, filled = all.filter(hasText).length;
    const split = cells.reduce((n, row) => n + row.reduce((m, c, k) => m + (c ? c.filter((f) => f.str.trim() && f.x + f.w > end(row, k) + 3).length : 0), 0), 0);
    // Haken, Kreuze, ©: Zeichen ohne Buchstaben sind in Ordnung, wenn Kopfzeile und erste Spalte sagen, worum es geht
    const word = (c) => !hasText(c) || c.some((f) => /[\p{L}\d]/u.test(f.str)), named = cells[0].every(word) && cells.every((row) => word(row[0])) && cells[0].slice(1).some(hasText) && cells.slice(1).some((row) => hasText(row[0]));
    if (split > 2 || filled < 0.5 * all.length || (words < 0.6 * filled && !named) || words < 3) continue;      // farbiger Quelltext, Formular, Muster
    // Keine Linie zwischen den Zeilen (LaTeX, viele Berichte): Einträge stehen in allen Spalten auf gleicher Höhe untereinander. Dann ist jede gedruckte Zeile eine Tabellenzeile.
    const parts = cells.flatMap((row) => {
      const full = row.map((c) => (c ? linesOf(c) : [])).filter((c) => c.length), most = full.reduce((a, b) => (b.length > a.length ? b : a), []);
      const later = full.flatMap((c) => c.slice(1)), low = later.filter((l) => /^\p{Ll}/u.test(l.text)).length;
      const same = full.every((c) => c.length >= 0.6 * most.length && c.every((l) => most.some((m) => Math.abs(m.base - l.base) < 2.5)));
      if (full.length < 2 || most.length < 2 || !same || low > 0.25 * later.length) return [row];
      return most.map((m) => row.map((c) => c && c.filter((f) => Math.abs(f.base - m.base) < 5)));
    });
    // Ein Stapel einzelner Einträge, der nicht zu den Nachbarspalten passt: lieber ein Bild als Durcheinander
    const starts = (l) => /^[•●▪■◦‣∙–-]\s/.test(l.text);
    const pile = (row) => row.some((c, k) => { const L = c ? linesOf(c) : [], later = L.slice(1); return L.length >= 4 && !L.some(starts) && median(L.slice(0, -1).map((l) => l.x1 - l.x0)) < 0.72 * (end(row, k) - X[k]) && later.filter((l) => /^\p{Ll}/u.test(l.text)).length < 0.2 * later.length; });
    if (parts.some(pile)) continue;
    const rows = parts.map((row) => row.map((frags, k) => {
      if (!frags) return null;
      const width = end(row, k) - X[k], paras = [];
      linesOf(frags).forEach((l, i, L) => {
        const a = L[i - 1];
        if (!a || starts(l) || l.base - a.base > 1.75 * l.size || (/[.!?:]["“”»«)]*$/.test(a.text) && a.x1 - a.x0 < 0.6 * width)) paras.push(new Para("p", pno));
        paras[paras.length - 1].addLine(l, vocab);
      });
      return paras.filter((q) => q.text);
    })).filter((row) => row.some((c) => c?.length));
    if (!rows.length) continue;
    const several = (row) => row.filter((c) => c?.length).length > 1, bold = (row) => row.every((c) => !c || c.every((q) => q.runs.every((r) => !r[0].trim() || r[1][0])));
    const h = rows.findIndex(several), head = h >= 0 && h < 2 && bold(rows[h]) && rows.slice(h + 1).some((row) => !bold(row)) ? h + 1 : 0;
    out.push({ bbox: B, rows, head, widths: X.slice(1).map((x, i) => Math.round(100 * (x - X[i]) / (X[C] - X[0]))), pw: 0, ph: 0 });
  }
  return out;
}

/** Erste Zeile auf der neuen Seite, erste Zelle leer: Geht nur die letzte Zeile der vorigen Seite weiter (true), oder ist es eine eigene Zeile, etwa unter einer verbundenen Zelle? */
export function carriesOn(rows, more, { widths, bbox }) {
  const end = rows[rows.length - 1], row = more[0], open = (r) => !r[0]?.length && r.some((c) => c?.length), lines = (c) => (c || []).reduce((n, q) => n + q.lines.length, 0);
  const filled = row.map((c, k) => [c, end[k], k]).filter(([c]) => c?.length);
  if (!open(row)) return false;
  if ((filled.length === 1 && row.length > 2) || filled.some(([c]) => /^\p{Ll}/u.test(c[0].text))) return true;
  // Alle anderen Zeilen haben eine erste Zelle: Dann ist das der Rest einer mehrzeiligen Zeile
  if (![...rows.slice(1), ...more.slice(1)].some(open)) return filled.some(([c, e]) => lines(c) > 1 || lines(e) > 1);
  // Tabelle mit verbundenen Zellen: nur wenn das nächste Wort nirgends mehr in die Zeile gepasst hätte und schon mehrere Zeilen dastehen
  const wide = (k) => { let z = k + 1; while (row[z] === null) z++; return widths.slice(k, z).reduce((n, w) => n + w, 0) / 100 * (bbox[2] - bbox[0]); };
  return filled.every(([c, e, k]) => { const a = e?.[e.length - 1]?.last, b = c[0].first; return a && b && wide(k) - (a.x1 - a.x0) < (b.x1 - b.x0) * b.text.split(" ")[0].length / b.text.length + 14; }) && filled.some(([, e]) => e[e.length - 1].lines.length > 1);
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
    out[i] = { bbox, pw: scale * width, ph: scale * (bbox[3] - bbox[1]), drawn: out[i].drawn || out[j].drawn };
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
  // Logo oder Hintergrund: dasselbe Bild auf vielen Seiten (pdf.js nennt es dann "g_…"), etwas Kleines in Kopf- oder Fußzeile oder etwas Seitenfüllendes.
  // Verschiedene Fotos an derselben Stelle (Kochbuch, Reisetagebuch) bleiben.
  const shared = new Set(pages.flatMap((p) => p.images.filter((im) => /^g_/.test(im.id)).map(sig)));
  const decor = (im, p) => { const a = area(im, p) / (p.w * p.h); return shared.has(sig(im)) || a > 0.6 || (a < 0.05 && (im.bbox[3] < 0.15 * p.h || im.bbox[1] > 0.85 * p.h)); };
  pages.forEach((p, i) => {
    const big = p.images.some((im) => area(im, p) > 0.3 * p.w * p.h);
    const onPicture = (l) => p.images.some((im) => inside(l, im.bbox)), over = p.lines.filter(onPicture).length;
    const running = p.lines.filter((l) => l.text.length >= 40 && !onPicture(l)).length;       // hier beginnt schon der Text: keine Titelseite
    p.coverLike = running < 3 && (p.images.some((im) => area(im, p) > 0.35 * p.w * p.h) && p.chars < 600 || (p.chars < 400 && p.paths > 40));
    p.picture = (p.chars < 250 && (p.paths > 40 || (big && p.lines.length > 0 && (i === 0 ? running < 3 : over >= 0.5 * p.lines.length)))) || p.turned || (texts[i].all >= 80 && texts[i].share < 0.55) || (i === 0 && n > 1 && p.coverLike);
    p.keep = p.images.filter((im) => im.pw >= 80 && im.ph >= 80 && area(im, p) >= 0.015 * p.w * p.h
      && !(p.chars >= 250 && im.over < 0.2 * p.chars && area(im, p) > 0.7 * p.w * p.h)   // Foto der Seite, der erkannte Text liegt unsichtbar darüber oder dahinter
      && !(n >= 4 && sigs.get(sig(im)) >= Math.max(3, 0.25 * n) && decor(im, p)));        // Logos auf jeder Seite weglassen
  });

  // Gezeichnete Abbildungen; was auf vielen Seiten gleich wiederkehrt, ist Seitenschmuck
  const sizes = new Map();
  for (const p of pages) for (const l of p.lines) sizes.set(l.size, (sizes.get(l.size) || 0) + l.text.length);
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10, place = (b) => b.map((v) => Math.round(v / 6)).join(), places = new Map();
  const vocab = pages.vocab = vocabulary(pages); vocab.unbroken = !hyphenates(pages.flatMap((p) => p.lines), vocab);
  pages.forEach((p, i) => {
    if (p.turned || (p.picture && p.images.length)) return;
    p.tables = ruledTables(p, body, i, vocab);
    for (const { bbox: t } of p.tables) { p.lines = p.lines.filter((l) => !inside(l, t)); p.boxes = p.boxes.filter((b) => !(b[0] >= t[0] - 3 && b[1] >= t[1] - 3 && b[2] <= t[2] + 3 && b[3] <= t[3] + 3)); }
    if (p.tables.length && !p.images.length && p.boxes.length < 40) p.picture = false;
  });
  for (const p of pages) if (!p.picture) { p.figures = figureRegions(p, body); for (const b of p.figures) places.set(place(b), (places.get(place(b)) || 0) + 1); }
  for (const p of pages) {
    if (p.picture) continue;
    const regions = p.figures.filter((b) => !(n >= 4 && places.get(place(b)) >= Math.max(3, 0.25 * n) && p.lines.filter((l) => inside(l, b)).length < 4));
    if (regions.some((b) => (b[2] - b[0]) * (b[3] - b[1]) > 0.62 * p.w * p.h)) { p.picture = true; continue; }          // Formular, Karte, Infografik
    p.keep = p.keep.filter((im) => !regions.some((b) => { const x = (im.bbox[0] + im.bbox[2]) / 2, y = (im.bbox[1] + im.bbox[3]) / 2; return x > b[0] && x < b[2] && y > b[1] && y < b[3]; }))
      .concat(regions.map((bbox) => ({ bbox, pw: 2.5 * (bbox[2] - bbox[0]), ph: 2.5 * (bbox[3] - bbox[1]), drawn: true })));
    p.keep = joinNeighbours(p.keep, p).concat(p.tables || []);
    for (const { bbox, drawn } of p.keep) {                                // Was im Bild steht, nicht noch einmal als Text
      const L = p.lines.filter((l) => inside(l, bbox));
      if (drawn || L.filter((l) => isProse(l, bbox, body)).length < 4) p.lines = p.lines.filter((l) => !L.includes(l));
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
  let lost = 0;
  const chars = async (i) => {
    const page = await doc.getPage(i + 1).catch(() => null), tc = await page?.getTextContent().catch(() => null);
    if (!tc) { lost++; return 0; }
    page.cleanup();
    return tc.items.reduce((s, it) => s + (typeof it.str === "string" ? it.str.trim().length : 0), 0);
  };
  const m = Math.min(n, 6), picks = new Set(Array.from({ length: m }, (_, i) => Math.round((i * (n - 1)) / Math.max(1, m - 1))));
  let withText = 0;
  for (const i of picks) if (await chars(i) >= 40) withText++;
  if (withText >= 2 || (n <= 2 && withText) || lost === picks.size) return false;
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

let patience = 25;                                        // Sekunden pro Seite; hängt eine Seite, warten wir bei den nächsten kürzer
async function renderPage(doc, pno, scale, quiet = false) {
  const page = await doc.getPage(pno + 1), vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.floor(vp.width));
  canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Im Hintergrund-Tab gibt es keine Animationsbilder; mit "print" zeichnet pdf.js ohne sie weiter
  quiet ||= document.hidden;
  const drawing = page.render({ canvasContext: ctx, viewport: vp, canvas, intent: quiet ? "print" : "display" });
  let timer, leave;
  const stop = new Promise((_, no) => {
    let n = patience;                                     // zählt Takte statt Uhrzeit: Ein gesperrtes Handy verbraucht keine Geduld
    timer = setInterval(() => { if (--n > 0) return; patience = 5; no(new Error("Page takes too long to draw")); }, 1000);
    leave = () => { if (document.hidden && !quiet) no("hidden"); };
    document.addEventListener("visibilitychange", leave);
  });
  try { await Promise.race([drawing.promise, stop]); return canvas; }
  catch (e) {
    drawing.cancel(); release(canvas);
    if (e !== "hidden") throw e;
    await drawing.promise.catch(() => {});
  } finally { clearInterval(timer); document.removeEventListener("visibilitychange", leave); page.cleanup(); }
  return renderPage(doc, pno, scale, true);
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
  patience = 25;
  try {
    task = pdfjs.getDocument({
      data, password: opts.password || undefined, standardFontDataUrl: opts.standardFontDataUrl, cMapUrl: opts.cMapUrl, cMapPacked: true, wasmUrl: opts.wasmUrl,
      fontExtraProperties: true, isEvalSupported: false,
    });
    doc = await task.promise;
  } catch (e) {
    task?.destroy();
    if (e?.name === "PasswordException") throw new ConvertError("password", "This PDF is password-protected.");
    if (/worker/i.test(e?.message || "")) throw new ConvertError("network", e.message);       // der zweite Teil von pdf.js kam nicht an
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
    let damaged = 0;
    for (let i = 0; i < n; i++) {
      pages.push(await extractPage(pdfjs, doc, i, /Skia|Quartz|cairo/.test(meta.Producer)).catch(() => { damaged++; return { lines: [], frags: [], images: [], paths: 0, boxes: [], bad: 0, chars: 0, turned: false, w: 1, h: 1 }; }));      // eine kaputte Seite kostet nicht das ganze Buch
      progress(i + 1, n, "lesen", pages[i]);
    }
    if (damaged === n) throw new ConvertError("broken", "The file is damaged.");
    sortPages(pages);
    const letters = pages.flatMap((p) => p.lines).slice(0, 2000).map((l) => l.text).join("").match(/\p{L}/gu) || [], rtl = letters.filter((c) => /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(c)).length > 0.5 * letters.length;

    // 2) Struktur: Absätze, Kapitel, Fußnoten
    const book = structure(pages, await readBookmarks(doc));

    // 3) Bilder ausschneiden
    const images = [], items = [];
    const addImage = (jpeg) => { const name = `img${String(images.length + 1).padStart(4, "0")}.jpg`; images.push({ name, data: jpeg }); return name; };
    const stats = { pages: n, images: 0, graphicPages: 0, furnitureRemoved: book.stats.furniture, contentsRemoved: book.stats.toc, notes: book.stats.notes, lost: 0, damaged };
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
        if (im.rows) {                                                     // läuft die Tabelle auf der nächsten Seite weiter, bleibt es eine (Kopfzeile nur einmal)
          const last = items[items.length - 1], same = last?.[0] === "table" && last[2] === no - 1 && last[3].length === im.widths.length && last[3].every((w, k) => Math.abs(w - im.widths[k]) < 6);
          if (same) {
            const top = im.head || 1, more = im.rows.slice(String(last[1].slice(0, top)) === String(im.rows.slice(0, top)) ? top : 0), end = last[1][last[1].length - 1];
            if (more[0] && carriesOn(last[1], more, im)) more.shift().forEach((c, k) => { if (!c?.length || !end[k]) return; if (end[k].length) end[k][end[k].length - 1].merge(c.shift(), pages.vocab); end[k].push(...c); });     // Zeile über den Seitenwechsel
            last[1].push(...more); last[2] = no;
          } else items.push(["table", im.rows.slice(), no, im.widths, im.head]);
          continue;
        }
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
    if (!items.some((i) => i[0] === "para" || i[0] === "table") && !images.length) throw new ConvertError("scanned", "This PDF contains no text.");

    // Bausteine zurückgeben: Die App packt daraus das EPUB (Titel, Autor und Cover sind dort änderbar)
    const notes = new Map([...book.notes].map(([id, x]) => [id, { mark: x.mark, para: noteText(x) }]));
    stats.language = detectLanguage(items, meta.Language);
    return {
      stats, items, images, notes, lang: stats.language, rtl,
      meta: { title: clean(String(meta.Title || "")), author: clean(String(meta.Author || "")) }, guess: guessTitle(pages[0], book.body),
      firstPage, coverLike: !!pages[0].coverLike && pages[0].w <= pages[0].h, skippedFirst,
    };
  } finally {
    task.destroy();
  }
}
