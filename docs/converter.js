// converter.js – liest eine PDF im Browser und liefert die Bausteine für ein EPUB mit fließendem Text.
// Hier: pdf.js bedienen, Zeilen bilden, Bilder ausschneiden. Die Buchstruktur (Absätze, Kapitel, Fußnoten)
// entsteht in layout.js.
// Keine festen Schriftgrößen/-arten: Auf dem Kindle gelten die eigenen Einstellungen.

import { structure, vocabulary, hyphenates, detectLanguage, noteText, normTitle, cellLines, Para } from "./layout.js?v=12";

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
  const st = { bold: BOLD.test(name) || BOLD.test(family), italic: ITALIC.test(name) || ITALIC.test(family), codes: known(name), dings: /wingdings/i.test(name), courier: /courier/i.test(name) };
  cache.set(fontName, st);
  return st;
}

const isCap = (a, b) => /^\s*[„“"«»‚'‹›]?\p{L}['’]?\s*$/u.test(a.str) && a.size >= 1.7 * b.size && b.str.trim();   // Initiale vor normalem Text

const HTML = /Skia|Quartz|cairo|WeasyPrint|Prince|PDFreactor|wkhtmltopdf|Qt \d|calibre/;      // aus HTML gedruckt: vom Browser oder von einem Programm für Bücher in HTML, beide malen nach den Regeln von CSS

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

/**
 * Altes LaTeX druckt zwei Zeichen übereinander: ` und a sind à, ¸ und c sind ç, c und ein Kreis sind ©. Das zweite springt dafür zurück auf das erste.
 * Die übrigen Akzente richtet fixAccents am Text. Diese hier brauchen den Ort: Ein ` steht auch in Programmen und Formeln, und ¸ kann zum Buchstaben davor gehören.
 */
function overprint(a, b) {
  if (b.x > a.x + a.w - 0.15 * b.size || Math.abs(a.base - b.base) > 0.6 * b.size) return;
  const last = a.str.slice(-1), first = b.str[0], sign = { "`": "\u0300", "¸": "\u0327" }[last];
  const both = sign ? `${first === "\u0131" ? "i" : first}${sign}`.normalize("NFC") : first === "©" && last === "c" ? "©" : first === "©" && last === "R" ? "®" : "";
  if (both.length !== 1) return;
  a.str = a.str.slice(0, -1); a.w = Math.max(0, b.x - a.x);
  b.str = both + b.str.slice(1);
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
    if (text) lines.push({ runs, text, size, page: pno, x0: Math.min(...cur.frags.filter((f) => f.str.trim()).map((f) => f.x)), x1, base, frags: cur.frags });
    cur = null;
  };
  for (const f of frags) {
    if (!f.str) { if (f.eol && cur) cur.eol = true; continue; }
    if (cur) {
      overprint(cur.frags[cur.frags.length - 1], f);
      const d = Math.abs(f.base - cur.lastBase), big = Math.max(f.size, cur.lastSize);
      if (f.slanted && d < 0.5 && f.x > cur.lastX1 - 1) cur.eol = false;     // pdf.js meldet vor schräg gestellten Buchstaben immer ein Zeilenende, auch mitten in der Zeile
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

/** So viele krumme Abschnitte, dass der Pfad allein schon eine Zeichnung ist (nachgezeichnete Bilder bestehen oft aus einem einzigen Pfad). */
function sketched(d, mm) {
  const w = 0.002 * (mm[2] - mm[0]), h = 0.002 * (mm[3] - mm[1]);
  let x = 0, y = 0, crooked = 0, chain = 0;
  for (let i = 0; d && i < d.length;) {
    const step = [2, 2, 6, 4, 0][d[i]] ?? d.length, nx = d[i + step - 1], ny = d[i + step];
    if (d[i] && step && Math.abs(nx - x) > w && Math.abs(ny - y) > h && ++crooked >= 40) return true;
    if ((chain = d[i] ? chain + 1 : 0) >= 60) return true;                   // ein Linienzug mit so vielen Ecken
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

/** Nachgemachte Kursive: Der Schrift fehlt der kursive Schnitt, das Programm stellt die Buchstaben schräg. */
const leans = (t) => t[0] * t[2] + t[1] * t[3] > 0.1 * Math.abs(t[0] * t[3] - t[1] * t[2]);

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
  // InDesign und PowerPoint legen Zierbilder weit über die Seite und zeigen davon nur einen Streifen: Gezeichnetes zählt nur, soweit man es sieht (1 pt Luft für Linien am Rand)
  const shown = (b) => { const c = cut(b, clip); return c[0] > c[2] + 1 || c[1] > c[3] + 1 ? null : [Math.min(c[0], c[2]), Math.min(c[1], c[3]), Math.max(c[0], c[2]), Math.max(c[1], c[3])]; };
  let ghost = false, seen = 0;                                             // ghost: unsichtbarer Text (Texterkennung über einem Scan), seen: sichtbare Zeichen bisher
  const stack = [], images = [], boxes = [], split = [], slants = [];      // slants: wo schräg gestellte Buchstaben beginnen, run zählt sie bis zum nächsten aufrechten
  let paths = 0, line = null, moved = false, run = null;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i];
    switch (fn) {
      case O.save: stack.push([ctm.slice(), white, clip, pale, ghost]); break;
      case O.restore: [ctm, white, clip, pale, ghost] = stack.pop() || [ctm, white, clip, pale, ghost]; break;
      case O.setTextRenderingMode: ghost = args[0] === 3 || args[0] === 7; break;
      case O.beginText: line = [1, 0, 0, 1, 0, 0]; moved = true; break;
      case O.setTextMatrix: line = args.length > 1 ? args : args[0]; moved = true; break;
      case O.moveText: case O.setLeadingMoveText: if (line) line = U.transform(line, [1, 0, 0, 1, args[0], args[1]]); moved = true; break;
      case O.showText: {
        if (!ghost) seen += args[0].length;
        const n = args[0].reduce((s, g) => s + (g?.unicode ? g.unicode.replace(/[\ufb00-\ufb06]/g, (c) => c.normalize("NFKC")).trim().length : 0), 0);
        if (!n || !line) break;
        const t = U.transform(vp.transform, U.transform(ctm, line));
        if (leans(t)) { run = run || { n: 0, end: null }; if (moved) slants.push({ x: t[4], y: t[5], run, at: run.n }); run.n += n; }
        else if (run) { if (moved) run.end = [t[4], t[5]]; run = null; }
        moved = false;
        break;
      }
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
      case O.paintImageMaskXObject:                                         // Schablone: ein Bild aus einem Bit je Punkt, in der Füllfarbe gemalt (Federzeichnung, Handschrift)
      case O.paintImageXObject:
      case O.paintInlineImageXObject: {
        if (fn === O.paintImageMaskXObject && (white || Math.min(Math.hypot(ctm[0], ctm[1]), Math.hypot(ctm[2], ctm[3])) < 50)) break;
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
        const whole = box(U.transform(vp.transform, ctm), mm[0], mm[1], mm[2], mm[3]), b = shown(whole);
        if (!whole.every(Number.isFinite) || !b) break;
        boxes.push(sketched(args[1]?.[0], mm) ? [...b, 2] : slanted(args[1]?.[0], mm) ? [...b, 1] : b);
        if (split.length > 20000) break;                                     // Schraffur, Landkarte: dann zählt wieder der ganze Pfad
        const own = split.length;
        for (const q of pieces(args[1]?.[0], mm)) {
          const c = shown(box(U.transform(vp.transform, ctm), ...q)), a = split.length > own && split[split.length - 1];
          if (!c) continue;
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
  return { images, paths, boxes, split: split.length > 20000 ? null : split, slants };
}

/** Webseiten als PDF: Der Browser malt Listenpunkte als kleine Formen. Ohne sie laufen zwei Einträge einer Liste ineinander. */
function drawnMarks(lines, boxes) {
  const found = lines.map((l) => [l, boxes.find((b) => {
    const w = b[2] - b[0], h = b[3] - b[1], y = (b[1] + b[3]) / 2, s = l.size;
    return w > 0.15 * s && w < 0.6 * s && Math.abs(w - h) < 0.2 * s && b[2] < l.x0 - 0.1 * s && b[0] > l.x0 - 2.4 * s && y < l.base - 0.05 * s && y > l.base - 0.75 * s;
  })]).filter((f) => f[1] && !/^[•●○▪■□◦‣∙❖➢]/.test(f[0].text)).map(([l, b]) => [l, b, l.x0]);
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
  const cache = new Map(), { images, paths, boxes, split, slants } = scanOps(pdfjs, ops, vp);
  let frags = [], turned = 0, upright = 0, leaning = 0, bad = 0, more = null; const sides = [];
  for (const it of tc.items) {
    if (typeof it.str !== "string") continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    if (Math.abs(t[1]) > 2 * Math.abs(t[0])) {                               // senkrecht laufender Text: Randstempel, Achsentitel
      turned += it.str.trim().length;
      const h = Math.hypot(t[2], t[3]), up = t[1] < 0, w = it.width || 0;
      if (it.str.trim()) sides.push(up ? [t[4] - h, t[5] - w, t[4] + 0.3 * h, t[5]] : [t[4] - 0.3 * h, t[5], t[4] + h, t[5] + w]);
      continue;
    }
    upright += it.str.trim().length;
    const lean = Math.abs(t[1]) > 0.27 * Math.abs(t[0]);                       // schräg gesetzt
    if (lean) leaning += it.str.trim().length;
    const st = fontStyle(page, tc, it.fontName, cache);
    if (st.codes) it.str = it.str.replace(/[\ue000-\uf8ff]/g, (c) => st.codes.get(c) || c);
    // Unterpunkte in Word: „§“ und andere Buchstaben aus Wingdings oder ein „o“ aus Courier New, danach eine weite Lücke
    if (st.dings) it.str = it.str.replace(/[-oqvlnuw§¨·ØŸüþàè]/g, (c) => ("uwŸ".includes(c) ? "•" : String.fromCharCode(0xf000 + c.charCodeAt(0))));
    else if (st.courier && it.str.trim() === "o") { const k = tc.items.indexOf(it), next = tc.items.slice(k + 1, k + 4).find((n) => n.str?.trim()), before = tc.items.slice(Math.max(0, k - 3), k).reverse().find((n) => n.str?.trim()), level = (n) => n && Math.abs(n.transform[5] - it.transform[5]) < 2; if (level(next) && next.transform[4] - it.transform[4] - it.width > 0.6 * Math.abs(it.transform[3]) && !level(before)) it.str = "◦"; }
    bad += (it.str.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd\ue000-\uefff\uf100-\uf8ff]/g) || []).length;          // Zeichen ohne Bedeutung
    const size = Math.abs(t[0] * t[3] - t[1] * t[2]) / Math.hypot(t[0], t[1]) || 1;
    const f = { str: clean(it.str), x: t[4], base: t[5], size, w: it.width || 0, eol: !!it.hasEOL, bold: st.bold, italic: st.italic, slanted: leans(t), lean: lean && [t[0], t[1]].map((v) => v / Math.hypot(t[0], t[1]) * (it.width || 0)) };
    frags.push(f);
    if (!f.slanted && f.str.trim()) more = null;
    const from = f.slanted && !st.italic && (slants.find((a) => Math.abs(a.x - f.x) < 0.5 && Math.abs(a.y - f.base) < 0.5) || more);
    if (!from) continue;
    f.italic = true;                                                       // pdf.js hängt aufrechte Wörter, die folgen, an dasselbe Stück: dort trennen, wo es wieder aufrecht wird
    let i = 0, left = from.run.n - from.at;
    for (; i < f.str.length && left > 0; i++) if (f.str[i].trim()) left--;
    more = left > 0 ? { run: from.run, at: from.run.n - left } : null;      // Blocksatz: Das nächste Wort kommt als eigenes Stück
    if (!f.str.slice(i).trim()) continue;
    const next = from.run.end, x = next && Math.abs(next[1] - f.base) < 0.5 * size && next[0] > f.x && next[0] < f.x + f.w ? next[0] : f.x + f.w * i / f.str.length;
    frags.push({ ...f, str: f.str.slice(i), x, w: f.x + f.w - x, italic: false, slanted: false });
    f.str = f.str.slice(0, i); f.w = x - f.x; f.eol = false;
  }
  // Wasserzeichen ("ENTWURF"): läuft quer über die Zeilen oder steht groß in der Seitenmitte. Schräge Spaltenköpfe und Überschriften bleiben Text
  if (leaning && 2 * leaning < upright) {
    const flat = frags.filter((f) => !f.lean && f.str.trim()), usual = flat.map((f) => f.size).sort((a, b) => a - b)[flat.length >> 1];
    const crosses = ({ x, base, lean: [dx, dy] }) => flat.some((g) => { const k = (g.base - 0.3 * g.size - base) / dy; return k > 0 && k < 1 && x + k * dx > g.x && x + k * dx < g.x + g.w; });
    frags = frags.filter((f) => !f.lean || !(crosses(f) || ((f.size > 1.5 * usual || f.w > 0.4 * vp.width) && Math.abs(f.base + f.lean[1] / 2 - vp.height / 2) < 0.2 * vp.height)));
  }
  const lines = buildLines(web ? fillGaps(frags) : frags, pno);
  drawnMarks(lines, boxes);
  page.cleanup();
  return { web, lines, frags, sides, images, paths, boxes, split, bad, chars: lines.reduce((n, l) => n + l.text.length, 0), turned: turned > upright, w: vp.width || 1, h: vp.height || 1 };
}

/** So viele Seiten ließen sich in der Zeit lesen, die das Ausschneiden der Fotos dieser Seite dauert (geschätzt, für den Fortschritt). Hintergründe und Logos zählen nicht. */
const photoWork = (p) => p.images.reduce((n, im) => n + (/^g_/.test(im.id) || (p.chars >= 250 && (im.bbox[2] - im.bbox[0]) * (im.bbox[3] - im.bbox[1]) > 0.7 * p.w * p.h) ? 0 : (im.pw * im.ph) / 150000), 0);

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
export function ruledTables(p, body, pno, vocab, before) {
  // Netz: Geht bei der Suche etwas schief oder fehlt den Zellen ein Buchstabe, hat die Seite eben keine Tabelle. Daran darf kein Buch scheitern und kein Text verloren gehen
  const { frags } = p, ink = (s) => s.replace(/[^\p{L}\p{N}]|\p{Lm}/gu, "").length;       // ohne \p{Lm}: "ˆe" wird in der Zelle zu "ê"
  const at = ({ bbox: b }) => p.frags.filter((f) => { const x = f.x + Math.min(f.w, 4) / 2 + 1, y = f.base - 0.3 * f.size; return x > b[0] && x <= b[2] && y > b[1] && y <= b[3]; });
  try { return findTables(p, body, pno, vocab, before).filter((t) => ink(t.rows.flat(2).map((q) => q?.text || "").join("")) >= ink(at(t).map((f) => f.str).join(""))); }
  catch (e) { console.warn(`Page ${pno + 1} read without tables:`, e); p.frags = frags; return before ? ruledTables(p, body, pno, vocab) : []; }
}

function findTables(p, body, pno, vocab, before) {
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
  if (seg.length > 4000 && p.split) return findTables({ ...p, split: null }, body, pno, vocab, before);       // dichte Zeichnung neben der Tabelle: ganze Pfade statt einzelner Linien
  if (seg.length < 5 || seg.length > 4000) seg.length = 0;
  const group = seg.map((_, i) => i), root = (i) => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
  const touch = (a, b, d) => a[0] <= b[2] + d && b[0] <= a[2] + d && a[1] <= b[3] + d && b[1] <= a[3] + d;
  for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) if (root(i) !== root(j) && touch(seg[i].b, seg[j].b, 2.5)) group[root(i)] = root(j);
  const sets = new Map();
  seg.forEach((s, i) => { const k = root(i); if (!sets.has(k)) sets.set(k, []); sets.get(k).push(s); });

  const text = p.frags.filter((f) => f.str.trim()), hasText = (c) => !!c && c.some((f) => f.str.trim());
  const linesOf = (frags) => cellLines(buildLines(frags.map((f) => ({ ...f })), pno)), hit = (v, list) => list.findIndex((e, i) => i < list.length - 1 && v > e && v <= list[i + 1]);
  const union = (parts) => { let sum = 0, to = -Infinity; for (const [a, z] of parts.sort((x, y) => x[0] - y[0])) { sum += Math.max(0, z - Math.max(a, to)); to = Math.max(to, z); } return sum; };
  const found = [];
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
    const on = (v, list) => list.some((e) => Math.abs(e - v) < 4);
    const bar = ({ area, v, b }) => area && v && !(on(b[0], X) && on(b[2], X) && on(b[1], Y) && on(b[3], Y)) && b[2] - b[0] < 0.8 * (X[hit(b[2] - 1, X) + 1] - X[Math.max(0, hit(b[0] + 1, X))])
      && !text.some((f) => f.x < b[2] && f.x + f.w > b[0] && f.base > b[1] && f.base < b[3] + 2);
    if (!S.some(bar)) found.push({ B, X, Y, T });                          // sonst Balken, Zeitplan, Kästchen zum Ankreuzen
  }

  const out = [];
  for (const { B, X, Y, T, open, top } of found.concat(openTables(p, body, found, before))) {
    const C = X.length - 1, R = Y.length - 1;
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
      if (open || full.length < 2 || most.length < 2 || !same || low > 0.25 * later.length) return [row];
      return most.map((m) => row.map((c) => c && c.filter((f) => Math.abs(f.base - m.base) < 5)));
    });
    // Ein Stapel einzelner Einträge, der nicht zu den Nachbarspalten passt: lieber ein Bild als Durcheinander
    const starts = (l) => /^[•●○▪■□◦‣∙❖➢✓–-]\s/.test(l.text);
    const pile = (row) => row.some((c, k) => { const L = c ? linesOf(c) : [], later = L.slice(1); return L.length >= 4 && !L.some(starts) && median(L.slice(0, -1).map((l) => l.x1 - l.x0)) < 0.72 * (end(row, k) - X[k]) && later.filter((l) => /^\p{Ll}/u.test(l.text)).length < 0.2 * later.length; });
    if (parts.some(pile)) continue;
    const rows = parts.map((row) => row.map((frags, k) => {
      if (!frags) return null;
      const width = end(row, k) - X[k], paras = [];
      linesOf(frags.map((f) => (f.str.trim() ? f : { ...f, w: 0 }))).forEach((l, i, L) => {       // Leerzeichen zählen nicht zur Breite: pdf.js füllt damit die Lücke bis zur nächsten Spalte
        const a = L[i - 1];
        if (!a || starts(l) || l.base - a.base > 1.75 * l.size || (/[.!?:]["“”»«)]*$/.test(a.text) && a.x1 - a.x0 < 0.6 * width)) paras.push(new Para("p", pno));
        paras[paras.length - 1].addLine(l, vocab);
      });
      return paras.filter((q) => q.text);
    })).filter((row) => row.some((c) => c?.length));
    if (!rows.length) continue;
    const several = (row) => row.filter((c) => c?.length).length > 1, bold = (row) => row.every((c) => !c || c.every((q) => q.runs.every((r) => !r[0].trim() || r[1][0])));
    const h = rows.findIndex(several), head = h >= 0 && h < 2 && bold(rows[h]) && rows.slice(h + 1).some((row) => !bold(row)) ? h + 1 : 0;
    out.push({ bbox: B, rows, open, head: top || (before ? 0 : head), widths: X.slice(1).map((x, i) => Math.round(100 * (x - X[i]) / (X[C] - X[0]))), pw: 0, ph: 0 });
  }
  return out;
}

/** Zwei Tabellen auf aufeinanderfolgenden Seiten sind eine: gleiche Spalten oder derselbe Kopf noch einmal. */
export function sameTable([, rows, , widths], im) {
  return widths.length === im.widths.length && (widths.every((w, k) => Math.abs(w - im.widths[k]) < 6) || (!!im.open && im.head > 0 && String(rows.slice(0, im.head)) === String(im.rows.slice(0, im.head))));
}

const NUMBER = /^[^\p{L}]*\d[^\p{L}]*%?$/u, LOWER = /^[^\p{L}\d]*\p{Ll}/u, FIGURE = /^[^\p{L}]*\d[^\p{L}]*(?:\p{L}{1,4}\.?)?%?$/u;

/**
 * Tabellen ohne senkrechte Linien, wie in fast jedem Fachaufsatz (Linie oben, unter dem Kopf, unten) und auf vielen Webseiten (Linie oder Farbstreifen je Zeile).
 * Spalten sind die Lücken, die durch alle Zeilen gehen, Zeilen ergeben sich aus Linien, Abständen und Zeilenumbrüchen. Liefert das Gitter für ruledTables:
 * [{ B, X, Y, T, top }], top = Zahl der Kopfzeilen. Im Zweifel nichts, dann bleibt alles beim Alten.
 */
function openTables(p, body, taken, before) {
  const all = p.split || p.boxes, edges = [], rules = [];
  for (const b of all) {
    const h = b[3] - b[1];
    if (b[4] || b[2] - b[0] <= 3 || h > 0.4 * p.h) continue;
    if (h <= 2.5) edges.push([b[0], b[2], (b[1] + b[3]) / 2]); else if (h > 0.8 * body && h < 8 * body) edges.push([b[0], b[2], b[1], b[3]], [b[0], b[2], b[3], b[1]]);        // Farbstreifen: oben und unten
  }
  if (edges.length > 4000 || !(edges.length || before)) return [];
  edges.sort((a, b) => a[2] - b[2]);
  for (let i = 0; i < edges.length;) {                                     // Stücke auf gleicher Höhe verbinden: Word und Browser zeichnen Zelle für Zelle
    let j = i + 1, r = null; while (j < edges.length && edges[j][2] - edges[i][2] < 1.2) j++;
    for (const [x0, x1, y, far] of edges.slice(i, j).sort((a, b) => a[0] - b[0])) if (r && x0 - r.x1 < 3) { r.x1 = Math.max(r.x1, x1); r.far &&= far; } else rules.push(r = { x0, x1, y, far, level: i });       // far: andere Kante eines Farbstreifens
    i = j;
  }
  const sets = [], out = [], over = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  for (const r of rules) if (r.x1 - r.x0 > 60 && r.x1 - r.x0 < 2 * p.w) { const s = sets.find(([q]) => Math.abs(q.x0 - r.x0) < 4 && Math.abs(q.x1 - r.x1) < 4); if (s) s.push(r); else sets.push([r]); }
  // Die letzte Tabelle der Seite davor läuft hier weiter, ohne Kopf und oft ohne jede Linie
  for (const d of before ? [0, before.shift] : []) if (!out.length && (!d || Math.abs(d) > 3)) {
    const G = { ...before, X: before.X.map((x) => x + d), extent: before.extent.map((e) => e.map((x) => x + d)) }, x0 = G.X[0], x1 = G.X[G.X.length - 1];
    out.push(...tablesBetween(p, body, [{ x0, x1, y: 0, end: true }, ...rules.filter((r) => !r.far && Math.abs(r.x0 - x0) < 4 && Math.abs(r.x1 - x1) < 4)], rules, all, (B) => taken.some((t) => over(t.B, B)) || p.images.some((im) => over(im.bbox, B)), G));
  }
  for (const S of sets) if (S.length <= 80 && (S.length > 1 || !S[0].far)) out.push(...tablesBetween(p, body, S, rules, all, (B) => taken.some((t) => over(t.B, B)) || out.some((t) => over(t.B, B)) || p.images.some((im) => over(im.bbox, B))));
  return out;
}

/** Geschätzte Breite eines Zeichens, in Schriftgrößen. */
const charWidth = (c) => (/[ilj.,;:'|!()[\]]/.test(c) ? 0.3 : /[ftrI\s-]/.test(c) ? 0.36 : /[mwMW%@]/.test(c) ? 0.86 : /\p{Lu}/u.test(c) ? 0.68 : 0.54);

/** Ein Textstück am Leerzeichen trennen, das in der Lücke zwischen zwei Spalten liegt. */
function halves(f, from, to) {
  const w = [...f.str].map(charWidth), unit = f.w / w.reduce((a, b) => a + b, 0), chars = [...f.str];
  let x = f.x, best = null;
  chars.forEach((c, n) => {
    const mid = x + (w[n] * unit) / 2, off = Math.max(from - mid, mid - to, 0);
    if (/\s/.test(c) && n && n < chars.length - 1 && off < 0.5 * f.size && (!best || Math.abs(mid - (from + to) / 2) < Math.abs(best.mid - (from + to) / 2))) best = { n, mid };
    x += w[n] * unit;
  });
  if (!best) return null;
  const end = Math.max(from, Math.min(to, best.mid)) - 0.1 * f.size, start = Math.min(to, Math.max(from, best.mid)) + 0.1 * f.size;
  return [{ ...f, str: chars.slice(0, best.n).join(""), w: end - f.x, eol: false }, { ...f, str: chars.slice(best.n + 1).join(""), x: start, w: f.x + f.w - start }];
}

/** Die Tabellen zwischen gleich breiten Linien S. */
function tablesBetween(p, body, S, rules, all, busy, before) {
  const { x0, x1 } = S[0], L = x0 - 4, Rt = x1 + 4, width = x1 - x0, out = [];
  // Linie mit Lücken (je Spalte ein Stück) zählt mit, wenn sie vom linken bis zum rechten Rand reicht
  const partial = rules.filter((r) => !S.includes(r) && r.x0 > L && r.x1 < Rt && r.x1 - r.x0 > 8), pieces = new Set();
  for (const level of new Set(partial.map((r) => r.level))) {
    const P = partial.filter((r) => r.level === level);
    if (P.length > 1 && P[0].x0 < x0 + 4 && P[P.length - 1].x1 > x1 - 4 && P.reduce((n, r) => n + r.x1 - r.x0, 0) > 0.6 * width) { S.push({ x0, x1, y: P[0].y, split: true }); P.forEach((r) => pieces.add(r)); }
  }
  S.sort((a, b) => a.y - b.y);

  // Gedruckte Zeilen in diesem Streifen der Seite, zerlegt in Stücke mit deutlichem Abstand
  const lines = [], near = p.frags.filter((f) => f.str.trim() && f.x < Rt && f.x + f.w > L && f.base > S[0].y - 6 * body && (before || f.base < S[S.length - 1].y + 0.4 * p.h))
    .map((f) => (/\S\s+$/.test(f.str) ? { ...f, from: f, w: Math.min(f.w, 1.1 * f.size * [...f.str.trimEnd()].reduce((n, c) => n + charWidth(c), 0)) } : f)).sort((a, b) => a.base - b.base);       // ein Leerzeichen am Ende reicht oft bis zur nächsten Spalte
  for (const f of near) {
    const r = lines[lines.length - 1];
    if (r && f.base - r.base < 0.45 * Math.max(r.size, f.size)) { r.f.push(f); if (f.size > r.size) { r.size = f.size; r.base = f.base; } } else lines.push({ base: f.base, size: f.size, f: [f] });
  }
  const others = rules.filter((r) => r.x1 - r.x0 > 60 && (r.x1 < L || r.x0 > Rt) && r.y > S[0].y - 3 * body && r.y < S[S.length - 1].y + 3 * body);      // Tabelle daneben
  const outside = p.frags.filter((f) => f.str.trim() && f.str.trim().length < 40 && (f.x + f.w <= L || f.x >= Rt) && !others.some((r) => f.x > r.x0 - 4 && f.x + f.w < r.x1 + 4));
  const lone = (r) => r.cells.length === 1, cell = (f) => ({ x0: Math.min(...f.map((q) => q.x)), x1: Math.max(...f.map((q) => q.x + q.w)), f, bold: f.every((q) => q.bold), text: f.map((q, k) => (k && q.x - f[k - 1].x - f[k - 1].w > 0.12 * q.size ? " " : "") + q.str).join("").replace(/\s+/g, " ").trim() });
  for (const r of lines) {
    const groups = []; let end = 0;
    for (const f of r.f.sort((a, b) => a.x - b.x)) { const g = groups[groups.length - 1]; if (g && (f.x - end < 0.6 * r.size || (/^[$€£¥]$/.test(g[g.length - 1].str.trim()) && /^[\d(]/.test(f.str.trim())))) { g.push(f); end = Math.max(end, f.x + f.w); } else { groups.push([f]); end = f.x + f.w; } }
    r.cells = r.raw = groups.map(cell); r.y = r.base - 0.3 * r.size; r.wide = r.cells.some((c) => c.x0 < L || c.x1 > Rt);
    r.beside = outside.some((f) => Math.abs(f.base - r.base) < 0.6 && (f.x < L ? f.x + f.w > L - 9 * r.size : f.x < Rt + 9 * r.size));
  }
  // Ein Farbstreifen zählt nur, wenn eine Tabellenzeile darin steht, nicht als Titelbalken oder Kasten um Quelltext
  S = S.filter((s) => { const q = s.far ? lines.filter((r) => r.y > Math.min(s.y, s.far) && r.y < Math.max(s.y, s.far)) : []; return !s.far || (q.length && q.filter(lone).length <= 0.5 * q.length); });
  const underline = (r) => near.some((f) => r.y > f.base && r.y - f.base < 0.28 * f.size && r.x0 > f.x - 2 && r.x1 < f.x + f.w + 2), marks = partial.filter((r) => !pieces.has(r) && !underline(r));
  const letters = (t) => (t.match(/\p{Ll}/gu) || []).length, first = (r) => r.cells[0];
  const prose = (c) => c.text.length >= 20 && /\S\s+\S+\s+\S/.test(c.text) && letters(c.text) > 0.6 * c.text.length;
  const long = (r) => lone(r) && prose(first(r)) && first(r).x1 - first(r).x0 > 0.55 * width;
  const title = (r) => lone(r) && (first(r).bold || /^[^\p{Ll}]*\p{Lu}[^\p{Ll}]*$/u.test(first(r).text));

  const table = (i, j) => {
    if (!before && S.slice(i, j + 1).every((s) => s.split)) return null;    // Schreiblinien eines Formulars
    let y0 = S[i].y, y1 = S[j].y, Q = lines.filter((r) => r.y > y0 && r.y < y1);
    for (const r of lines) r.cells = r.raw;
    if (!Q.length || Q.some((r) => r.wide)) return null;
    let bands = [];
    for (let k = i; k < j; k++) { const q = Q.filter((r) => r.y > S[k].y && r.y < S[k + 1].y); if (q.length) bands.push(q); else if (S[k + 1].y - S[k].y > 5) return null; }      // leere Zeilen zum Ausfüllen
    if (!bands.length) return null;                                        // die einzige Zeile liegt genau auf einer Linie: durchgestrichen
    // Bildunterschrift, Überschrift oder Anmerkung zwischen den Linien bleibt Text
    const start = bands[0], last = bands[bands.length - 1];
    while (!before && start.length > 1 && lone(start[0]) && (long(start[0]) || /^(?:tab|fig|abb)/i.test(first(start[0]).text) || (bands.length === 1 && title(start[0])))) { start.shift(); y0 = start[0].base - 1.05 * start[0].size; }
    let n = last.length; while (n > 1 && lone(last[n - 1])) n--;
    n = last.findIndex((r, k) => k >= n && k && first(r).x0 < x0 + 0.1 * width && (long(r) || /^(?:[*†‡§]|note|source|anm|quelle|hinweis)/i.test(first(r).text)));
    if (n > 0) { last.length = n; y1 = last[n - 1].base + 0.4 * last[n - 1].size; }
    if (busy([x0, y0, x1, y1])) return null;
    Q = bands.flat();
    const multi = Q.filter((r) => !lone(r)), size = median(Q.map((r) => r.size)), lead = multi.slice(1).map((r, k) => r.base - multi[k].base).filter((d) => d > 0.75 * size), above = [];
    if (!before && y0 === S[i].y) for (const r of lines.filter((q) => q.y < y0 && !(S[i - 1]?.y > q.y)).reverse()) {
      const d = above.length ? above[0].base - r.base : y0 - r.base;
      if (above.length > 3 || d > (above.length ? Math.max(1.45 * size, S[i].far ? 1.1 * median(lead) : 0) : 2.2 * size) || r.wide || r.cells.some(prose) || r.size > 1.2 * size) break;
      above.unshift(r);
    }
    if (!above.some((r) => !lone(r))) above.length = 0;
    if (!before) {
    if (multi.length + Math.min(1, above.length) < 2 || multi.length < 0.4 * Q.length || Q.some((r) => r.size > 1.2 * size)) return null;
    if (last.every(lone) || (bands.length > 1 && start.every(lone)) || bands.some((b) => b.length > 1 && title(b[b.length - 1]))) return null;                    // Überschrift mit Linie darunter, Quelltext mit Titelzeile
    if (Q.some((r, k) => long(r) && (S.slice(i, j + 1).some((s) => s.far) || (Q[k + 1] && long(Q[k + 1]))))) return null;                                             // Fließtext zwischen zwei Tabellen oder Kästen
    // Bezeichnungen links neben den Linien (Bilanz): gleiche Höhe oder viele kurze, verschieden lange Zeilen. Eine Textspalte daneben ist gleichmäßig breit
    const labels = new Map(); for (const f of outside) if (f.x < L && f.x > L - 25 * size && f.base > y0 && f.base < y1) { const k = Math.round(f.base), e = labels.get(k) || [f.x, 0]; labels.set(k, [Math.min(e[0], f.x), Math.max(e[1], f.x + f.w)]); }
    const span = [...labels.values()].map(([a, z]) => z - a), short = span.filter((w) => w < 0.6 * Math.max(...span)).length;
    if (multi.filter((r) => r.beside).length > 0.6 * multi.length || (span.length > 0.5 * multi.length && short > 0.4 * span.length)) return null;
    if (multi.filter((r) => r.cells.filter(prose).length > 1).length > 0.25 * Q.length && (bands.length < 2 || y1 - y0 > 0.5 * p.h)) return null;            // zweispaltiger Text zwischen Kopf- und Fußlinie
    }

    // Spalten: Streifen, die in (fast) allen Zeilen frei bleiben; die Kopfzeile legt nur die genaue Grenze mit fest
    const W = Math.ceil(width) + 8, count = (list) => { const c = new Array(W).fill(0); for (const r of list) for (const q of r.cells) for (let x = Math.max(0, Math.floor(q.x0 - L)); x < Math.min(W, Math.ceil(q.x1 - L)); x++) c[x]++; return c; };
    const strips = (base) => {
      const cover = count(base), free = [], least = (base.length > 3 ? 0.45 : 0.8) * size;
      for (let x = 0, a = -1; x <= W; x++) { const open = x < W && cover[x] <= 0.1 * base.length; if (open && a < 0) a = x; if (!open && a >= 0) { if (a > 5 && x < W - 5 && x - a >= least) free.push([a, x]); a = -1; } }
      const both = (list) => ([a, z]) => list.filter((q) => q.some((c) => c.x1 - L <= a + 1) && q.some((c) => c.x0 - L >= z - 1)).length > 1, one = both(base.map((r) => r.cells)), all = both([...above, ...bands.flat().length ? bands.map((b) => ({ cells: b.flatMap((r) => r.cells) })) : []].map((r) => r.cells));
      const group = ([a, z]) => z - a > 1.5 * size && base.filter((r) => r.cells.some((c) => Math.abs(c.x0 - L - z) < 1.5)).length > 2 && base.some((r) => r.cells.some((c) => c.x1 - L <= a + 1));
      return free.filter((g) => one(g) || all(g) || group(g));
    };
    const later = multi.filter((r) => bands.length > 1 && (!start.includes(r) || r.cells.some((c) => NUMBER.test(c.text)))), whole = strips(multi.length > 1 ? multi : multi.concat(above.filter((r) => !lone(r)))), less = later.length > 1 ? strips(later) : [], inner = before ? before.X.slice(1, -1).map((x) => [x - L - 3, x - L + 3]) : less.length > whole.length ? less : whole;
    // Genaue Grenze: was in allen Zeilen frei ist. Die Kopfzeilen von unten nach oben dazunehmen; eine Überschrift über mehrere Spalten lässt nichts frei und zählt nicht
    const heads = [...start].reverse().concat([...above].reverse());
    const cut = ([a, z]) => {
      const minus = (G, r) => r.f.reduce((g, f) => g.flatMap(([u, v]) => (f.x >= v || f.x + f.w <= u ? [[u, v]] : [[u, f.x], [f.x + f.w, v]].filter(([p1, p2]) => p2 - p1 > 0.3))), G);
      let G = [[L + a, L + z]]; const rest = [...Q.filter((r) => !start.includes(r)), ...heads];
      for (const r of rest) { const g = minus(G, r); if (g.length) G = g; }
      const [u, v] = G.reduce((m, g) => (g[1] - g[0] > m[1] - m[0] ? g : m)); return (u + v) / 2;
    };
    const X = before ? before.X.slice() : [x0, ...inner.map(cut), x1], C = X.length - 1;
    if (C < 2 || C > 12) return null;

    // Andere gezeichnete Kanten müssen auf Spaltengrenzen liegen (Farbstreifen, einzelne senkrechte Linien), sonst ist es ein Diagramm. Rahmen ringsum ohne Kopfzeile: Kasten
    const edge = (x) => Math.abs(x - x0) < 5 || Math.abs(x - x1) < 5 || inner.some(([a, z]) => x > L + a - 3 && x < L + z + 3), B = [x0 + 1, y0 + 1, x1 - 1, y1 - 1];
    if (all.some((b) => b[0] < B[2] && b[2] > B[0] && b[1] < B[3] && b[3] > B[1] && (b[4] || (b[3] - b[1] > 2.5 && Math.max(b[2] - b[0], b[3] - b[1]) > 4 && !(edge(b[0]) && edge(b[2])))))) return null;
    if (!before && bands.length === 1 && [x0, x1].every((x) => all.reduce((n, b) => n + (Math.abs(b[0] - x) < 3 || Math.abs(b[2] - x) < 3 ? Math.max(0, Math.min(b[3], y1) - Math.max(b[1], y0)) : 0), 0) > 0.7 * (y1 - y0))) return null;

    // Zellen den Spalten zuordnen. Eng gesetzte Köpfe („Correlation p-Value“) an der Spaltengrenze trennen, wenn dort eine Lücke ist
    const crosses = (c, k) => c.x0 < X[k] - 0.5 && c.x1 > X[k] + 0.5, own = X.slice(1).map((x, k) => multi.flatMap((r) => r.cells).filter((c) => c.x0 > X[k] - 2 && c.x1 < x + 2)), wide = own.map((q) => Math.max(0, ...q.map((c) => c.x1 - c.x0)));
    const fit = (q, k) => { const o = own[k].filter((c) => !start.some((r) => r.cells.includes(c))), l = Math.min(...o.map((c) => c.x0)), e = Math.max(...o.map((c) => c.x1)); return o.length > 0 && (Math.abs(q.x0 - l) < 0.6 * size || Math.abs(q.x1 - e) < 0.3 * size || Math.abs(q.x0 + q.x1 - l - e) < 1.6 * size); };
    const pairs = new Map(), place = (r, below) => {
      for (let k = 1; k < C; k++) r.cells = r.cells.flatMap((c) => {
        if (!crosses(c, k) || (below && [k - 1, k].every((m) => below.at[m] && !below.at[m].some((q) => crosses(q, k)))) || (lone(r) && C > 2)) return [c];          // eigene Köpfe darunter: Überschrift über mehrere Spalten
        const n = c.f.findIndex((f, m) => m && f.x > X[k] - 0.5 && c.f[m - 1].x + c.f[m - 1].w < X[k] + 0.5);
        if (n > 0) { const two = [cell(c.f.slice(0, n)), cell(c.f.slice(n))]; return c.f[n].x - two[0].x1 > 0.3 * size || fit(two[0], k - 1) || fit(two[1], k) ? two : [c]; }
        const m = c.f.findIndex((f) => f.x < X[k] && f.x + f.w > X[k]), two = m >= 0 && halves(c.f[m], L + inner[k - 1][0], L + inner[k - 1][1]);                // pdf.js liefert „Item Description“ als ein Stück
        if (!two || !(fit(cell([two[1], ...c.f.slice(m + 1)]), k) || fit(cell([...c.f.slice(0, m), two[0]]), k - 1))) return [c];
        pairs.set(c.f[m].from || c.f[m], two); X[k] = (two[0].x + two[0].w + two[1].x) / 2;
        return [cell([...c.f.slice(0, m), two[0]]), cell([two[1], ...c.f.slice(m + 1)])];
      });
      r.at = [];
      for (const c of r.cells) { const m = Math.min(c.x0 + 2, (c.x0 + c.x1) / 2); let k = 0; while (k < C - 1 && m > X[k + 1]) k++; (r.at[k] ||= []).push(c); }
      r.keys = Object.keys(r.at).map(Number); r.crossed = r.cells.some((c) => X.some((_, k) => k && k < C && crosses(c, k)));
      return r;
    };
    for (const b of bands) b.reduceRight((below, r) => place(r, b === start ? below : null), null);
    const text = (r, k) => (r.at[k] || []).map((c) => c.text).join(" "), column = (k) => Q.map((r) => text(r, k)).filter(Boolean), end = column(C - 1).filter((t) => /^\d+$/.test(t)).map(Number), rising = end.every((n, k) => !k || n >= end[k - 1]);
    const figures = (k) => { const q = column(k); return q.length > 1 && q.filter((t) => FIGURE.test(t)).length >= 0.6 * q.length; }, named0 = above.length > 0 || start[0].cells.every((c) => c.bold);
    if (!before) {
    if (bands.length === 1 && (Q.length + (S[j].end ? 1 : 0) < (C > 2 ? 3 : 4) || (!S[j].end && y1 - y0 > 0.45 * p.h && !X.every((_, k) => k === C || figures(k))) || (C > 2 && end.length > 3 && end.length > 0.8 * Q.length && rising && X.some((_, k) => k < C - 1 && column(k).filter((t) => /\p{L}{2}/u.test(t)).length > 0.5 * column(k).length)))) return null;
    if (C === 2 && end.length > 1 && end.length > 0.6 * multi.length && rising && NUMBER.test(text(Q[0], 1) || "1")) return null;                               // Inhaltsverzeichnis, Register
    if (C === 2 && column(0).every((t) => /^[^\p{L}\d]$/u.test(t))) return null;             // Aufzählung in einem Kasten
    const remark = (t) => /^(?:#|\/\/|\/\*|--|;|▷)/.test(t), remarks = (k, n) => { const q = column(k); return q.length >= n * Q.length && q.filter(remark).length > 0.8 * q.length; };
    if (bands.length === 1 && !named0 && !X.some((_, k) => k && k < C && (figures(k) || remarks(k, 0.8)))) return null;                                                             // ohne Kopf und Zahlen: Briefkopf, Dialog, Titelblatt
    const counted = Q.map((r) => +(/^(\d{1,4})\s*[:.)]?(?:\s|$)/.exec(first(r).text)?.[1] ?? NaN)), next = counted.filter((n, k) => k && n === counted[k - 1] + 1).length;
    if (C === 2 && (next > 0.6 * (Q.length - 1) && !/\p{L}/u.test(text(start[0], 0).slice(0, 1)) || (!named0 && column(0).length > 2 && column(0).every((t, k, q) => /^\d+$/.test(t) && (!k || +t > +q[k - 1]))))) return false;     // Zeilennummern, Seitenzahlen links
    if (X.some((_, k) => { const q = k && k < C ? column(k) : []; return q.length && q.length < 0.7 * Q.length && q.filter(remark).length > 0.6 * q.length; })) return false;           // Quelltext mit Kommentaren
    if (C === 2 && column(0).filter((t) => /^\d+[.:]?$/.test(t)).length > 0.7 * Q.length && !start.some((r) => /\p{L}/u.test(text(r, 0)))) return null;         // Quelltext mit Zeilennummern
    }

    // Überschrift über mehrere Spalten ohne Linie darunter: so aufteilen, dass jede in der Mitte ihrer Spalten steht
    const extent = X.slice(1).map((_, k) => { const o = Q.filter((r) => !start.includes(r) || r === start[start.length - 1]).flatMap((r) => r.at[k] || []).filter((c) => !X.some((_, m) => m && m < C && crosses(c, m))); return o.length ? [Math.min(...o.map((c) => c.x0)), Math.max(...o.map((c) => c.x1))] : [X[k], X[k + 1]]; });
    const spread = (r, below) => {
      const q = r.keys.filter((k) => k), n = q.length;
      if (!n || n >= C - 1 || r.keys.some((k) => r.at[k].length > 1)) return [];
      const small = (t) => /^[(\p{Ll}]/u.test(t);
      if (below && q.some((k) => small(text(below, k))) && below.keys.some((k) => k && !small(text(below, k)))) return [];                                         // „Einnahmen / (Taler)“ ist ein Umbruch
      let best = null; const mid = (k) => (r.at[k][0].x0 + r.at[k][0].x1) / 2;
      const go = (m, a, off, list) => {
        if (m === n) { if (a === C && (!best || off < best.off)) best = { off, list }; return; }
        for (let b = q[m]; b < (m < n - 1 ? q[m + 1] : C); b++) { const d = Math.abs((extent[a][0] + extent[b][1]) / 2 - mid(q[m])); if (q[m] >= a && d < 1.3 * size) go(m + 1, b + 1, off + d, [...list, [a, b]]); }
      };
      go(0, 1, 0, []);
      return best ? best.list.filter(([a, b]) => b > a) : [];
    };

    // Zeile über der ersten Linie (Kopf) und Zeilen unter der letzten, die in dieselben Spalten passen, gehören dazu
    const wordy = X.map((_, k) => Q.some((r) => (r.at[k] || []).some(prose))), fits = (r, below, last) => !r.wide && !(last ? long(r) : r.cells.some(prose)) && !place(r, below).crossed && r.cells.every((c) => c.x0 > x0 - 3 && c.x1 < x1 + 3) && r.size < 1.2 * size;
    const gaps = Q.slice(1).map((r, k) => r.base - Q[k].base).filter((d) => d > 0.75 * size), after = lines.filter((r) => r.y > y1), up = [], down = [];
    for (const r of above.reverse()) { if (!fits(r, up[0])) break; up.unshift(r); }
    const wrapped = ([a, ...rest]) => { const c = a.cells[0], k = a.keys[0], b = rest.find((r) => r.at[k]), u = b?.at[k][0]; return u && k > 0 && rest[0].base - a.base < 1.3 * size && b.base - a.base < 1.7 * size && c.bold === u.bold && c.x0 > extent[k][0] - 0.5 * size && c.x1 < extent[k][1] + 0.5 * size; };          // „Unit / price“
    while (up.length && lone(up[0]) && !wrapped(up) && !(up[1] && up[0].cells[0].x0 > X[1] - 2 && spread(up[0], up[1]).length)) up.shift();
    if (!up.some((r) => !lone(r))) up.length = 0;
    if (y1 === S[j].y && bands.length > 1) for (const r of after) { const d = r.base - (down.length ? down[down.length - 1].base : last[last.length - 1].base); if (d > 1.35 * Math.max(...gaps) || lone(r) || !fits(r, null, true) || r.cells.some((c, k) => prose(c) && !wordy[r.keys[k]]) || S.some((q) => q.y > y1 && q.y < r.y)) break; down.push(r); }
    if (S[j].end && !before) {                                                        // nur eine Linie: Kopf für alle Spalten, dazu Zahlen oder fetter Kopf. Kolumnentitel mit Linie zählt nicht
      const h = up[up.length - 1]; if (!h || h.keys.length < C - 1 || !(X.some((_, k) => k && k < C && figures(k)) || (C > 2 && up.every((r) => r.cells.every((c) => c.bold))))) return null;
      if (!p.frags.some((f) => f.str.trim() && f.base < up[0].base - 0.5 * size) && h.cells.length < 4 && h.cells.some((c) => /^(?:\d{1,4}|[ivxlc]+)$/i.test(c.text))) return null;
    }
    if (up.length && !busy([x0, up[0].base - up[0].size, x1, y1])) { bands.unshift(up); y0 = up[0].base - up[0].size; } else up.length = 0;
    if (down.length && !busy([x0, y0, x1, down[down.length - 1].base + 0.4 * size])) { bands.push(...down.map((r) => [r])); y1 = down[down.length - 1].base + 0.4 * size; }
    if (all.some((b) => b[2] - b[0] < 2.5 && b[0] > x0 + 5 && b[2] < x1 - 5 && ((b[1] < y0 - 6 && b[3] > y0 - 3) || (b[3] > y1 + 6 && b[1] < y1 + 3)))) return null;                  // senkrechte Linie läuft weiter: Teil eines größeren Gitters
    if (!before && S.slice(i, j + 1).some((s) => s.far)) {                            // Streifen: die Zeile vor dem ersten Streifen gehört nicht zum Kopf
      const b = bands[0]; let h = b.findIndex((r) => r.keys.some((k) => k && FIGURE.test(text(r, k)))); if (h < 1 && b[0].cells.every((c) => c.bold)) h = b.findIndex((r) => !r.cells.every((c) => c.bold));
      if (h > 0) bands.splice(0, 1, b.slice(0, h), b.slice(h));
    }
    Q = bands.flat();

    // Zeilen. Steht (fast) überall eine Linie dazwischen, ist jedes Feld zwischen zwei Linien eine Zeile, auch wenn darin Text umbricht
    const numbers = (list) => X.some((_, k) => list.filter((r) => NUMBER.test(text(r, k))).length > 1), stack = (b) => b.length > 1 && (numbers(b) || (b.every((r) => r.keys.length > 1) && b.slice(1).filter((r) => LOWER.test(text(r, r.keys[0]))).length < 0.5 * (b.length - 1)));
    const headRow = bands[0], bold = headRow.every((r) => r.cells.every((c) => c.bold)), digits = (list, k) => list.filter((r) => /\d/.test(text(r, k))).length, all1 = headRow.every((r) => r.keys.length === C);
    const named = Q.filter((r) => r.at[0]?.every((c) => c.bold)).length > 0.6 * Q.length && !bold;                                                                // fette Bezeichnungen in der ersten Spalte: kein Kopf
    const isHead = bold || !named && (!headRow.some((r) => r.keys.some((k) => k && /\d/.test(text(r, k)))) && X.some((_, k) => k && digits(bands.slice(1).flat(), k) > 0.5 * (bands.length - 1)));
    const flat = 3 * bands.slice(1).filter(stack).length <= bands.length - 1, headed = !before && bands.length > 1 && headRow.length < 6 && !numbers(headRow) && !(flat && bands.length > 3 && !isHead) && !(all1 && !bold && headRow.length > 2);
    const inside = bands.slice(headed ? 1 : 0), ruled = inside.length > 1 && 3 * inside.filter(stack).length <= inside.length;
    const apart = all1 && !bold && headRow.slice(1).every((r) => r.cells.filter((c) => LOWER.test(c.text) || /^[([]/.test(c.text)).length < 0.5 * C);           // zweizeiliger Kopf, in dem jede Spalte zwei Einträge hat
    const steps = bands.flatMap((b) => b.slice(1).map((r, k) => r.base - b[k].base)).filter((d) => d > 0.75 * size), pitch = Math.min(...steps), tight = (d) => d < 1.2 * pitch, loose = steps.some((d) => d > 1.3 * pitch);
    const wraps = (a, b, k) => { const t = text(a, k), n = text(b, k), c = b.at[k][0]; if (!t) return false; if (/\p{L}[-\u2010]$|[=(+×/–-]$/u.test(t)) return true; if (NUMBER.test(n) || !/\p{L}/u.test(n)) return false; const word = (c.x1 - c.x0) * (/^\S+/.exec(c.text)?.[0].length || 1) / Math.max(1, c.text.length); return a.at[k][a.at[k].length - 1].x1 - a.at[k][0].x0 + word + 0.2 * size > wide[k] && (LOWER.test(n) || /\S\s+\S/.test(t)); };
    const full = (a, b) => (b.at[0] && b.keys.length > 1) || b.keys.some((k) => NUMBER.test(text(b, k)) && NUMBER.test(text(a, k)));
    const near2 = inside.flatMap((b) => b.slice(1).map((r, k) => [b[k], r])).filter(([a, b]) => tight(b.base - a.base) && b.base - a.base > 0.75 * size), dense = near2.filter(([a, b]) => full(a, b)).length > 0.3 * near2.length;
    const labelled = Q.filter((r) => r.at[0]).length > 0.6 * Q.length;
    const goesOn = (a, b, filled) => {
      const d = b.base - a.base;
      if (d < 0.75 * size) return true;                                    // Zellen stehen mittig: Zeilen greifen ineinander
      if (loose && !dense) return tight(d);
      if (loose && !tight(d)) return false;
      if (b.at[0] && a.keys.length === 1 && a.at[0] && b.keys.length > 1) return LOWER.test(text(b, 0)) && wraps(a, b, 0);                                       // Zahlen neben der letzten Zeile einer langen Bezeichnung
      if (!b.at[0] && labelled && b.keys.length < filled.size && b.keys.every((k) => filled.has(k) && (!NUMBER.test(text(b, k)) || /\p{L}[.,]?$/u.test(text(a, k))))) return true;
      if (!b.at[0] && C > 2 && b.keys.every((k) => filled.has(k) && LOWER.test(text(b, k))) && (filled.size - b.keys.length > 1 || b.keys.some((k) => wraps(a, b, k)))) return true;
      return b.keys.every((k) => wraps(a, b, k)) && [...filled].some((k) => !b.at[k]);
    };
    const Y = [y0]; let top = 0;
    bands.forEach((band, n) => {
      const head = headed && !n; let filled = new Set();
      band.forEach((b, k) => {
        const a = band[k - 1], line = a && marks.find((r) => r.y > a.y && r.y < b.y);
        if (a && !line && (head ? (!apart && !a.crossed && !(b.keys.length > a.keys.length && spread(a, b).length)) || (b.crossed && lone(a) && lone(b)) : (ruled && !numbers(band)) || goesOn(a, b, filled))) { b.keys.forEach((q) => filled.add(q)); return; }
        filled = new Set(b.keys);
        if (a) Y.push(line ? line.y : (a.base + 0.25 * a.size + b.base - 0.8 * b.size) / 2);
        else if (n) { const c = bands[n - 1], q = c[c.length - 1], r = S.filter((s) => s.y > q.y && s.y < b.y).pop(); Y.push(r ? r.y : (q.base + 0.25 * q.size + b.base - 0.8 * b.size) / 2); }
        if (head) top++;
      });
    });
    Y.push(y1);
    const T = [0, C].map((k) => ({ v: true, at: X[k], a: y0, z: y1 })).concat(Y.map((at) => ({ v: false, at, a: X[0], z: X[C] })));
    for (let r = 0; r < Y.length - 1; r++) {
      const own = Q.filter((q) => q.y > Y[r] && q.y < Y[r + 1]), wideHead = r < top - 1 && own.length === 1 ? spread(own[0]) : [], under = marks.filter((q) => Math.abs(q.y - Y[r + 1]) < 2.5);                                      // Teillinie unter einer Überschrift: so breit ist sie
      for (let k = 1; k < C; k++) if (!own.some((q) => q.cells.some((c) => crosses(c, k))) && !(wideHead.length ? wideHead.some(([a, z]) => k > a && k <= z) : under.some((q) => q.x0 < X[k] - 3 && q.x1 > X[k] + 3))) T.push({ v: true, at: X[k], a: Y[r], z: Y[r + 1] });
    }
    if ((ruled || up.length) && !isHead && !S[j].end) top = 0;
    for (const f of near) if (f.from && f.base > y0 && f.base < y1 && !pairs.has(f.from)) pairs.set(f.from, [f]);
    if (pairs.size) p.frags = p.frags.flatMap((f) => pairs.get(f) || [f]);
    const steps2 = Q.slice(1).map((r, k) => r.base - Q[k].base);
    return { B: [x0, y0, x1, y1], X, Y, T, open: { X, extent, size, step: Math.max(before?.step || 0, ...steps2) }, top: top < 5 && top < Y.length - 1 ? top : 0 };
  };
  if (before) {
    const { X, extent, size } = before, most = 1.3 * Math.max(before.step, 1.2 * size), C = X.length - 1, at = (c) => X.findIndex((x, k) => k && (c.x0 + c.x1) / 2 < x) - 1;
    const fits = (r) => !r.wide && r.size < 1.2 * size && r.size > 0.8 * size && r.cells.every((c) => at(c) >= 0 && c.x0 > X[at(c)] - 2 && c.x1 < X[at(c) + 1] + 2);
    const exact = (r) => r.cells.filter((c) => { const [a, z] = extent[at(c)]; return Math.abs(c.x0 - a) < 2.5 || Math.abs(c.x1 - z) < 2.5 || Math.abs(c.x0 + c.x1 - a - z) < 5; }).length >= 0.6 * r.cells.length;
    let n = lines.findIndex((r, k) => k < 5 && r.y < 0.25 * p.h && !lone(r) && fits(r) && exact(r)); const rows = [];
    while (n > 0 && lone(lines[n - 1]) && fits(lines[n - 1]) && lines[n].base - lines[n - 1].base < most && lines[n - 1].y > 0.05 * p.h) n--;       // Rest einer mehrzeiligen Zelle
    if (n < 0 || lines.slice(0, n).some((r) => r.y > 0.12 * p.h)) return [];
    for (const r of lines.slice(n)) {
      if (rows.length && r.base - rows[rows.length - 1].base > most) break;
      if (!fits(r)) { if (rows.length && r.cells.length > 1 && !r.wide) return []; break; }                          // die Spalten liegen anders: eine neue Tabelle
      rows.push(r);
    }
    while (lone(rows[rows.length - 1]) && !(rows[rows.length - 1].base - rows[rows.length - 2].base < 1.3 * size)) rows.pop();
    const multi = rows.filter((r) => !lone(r)), e = rows[rows.length - 1], real = S.filter((s) => !s.end);
    if (multi.filter(exact).length < 0.6 * multi.length || (C > 2 && multi.length === 1 && multi[0].cells.length < C - 1)) return [];
    S = [{ x0, x1, y: rows[0].base - 1.05 * size, end: true }, ...real.filter((s) => s.y > rows[0].y && s.y < e.y), real.find((s) => s.y > e.y && s.y < e.base + 1.5 * size) || { x0, x1, y: e.base + 0.4 * size, end: true }];
    const t = table(0, S.length - 1);
    return t ? [t] : [];
  }
  for (let i = 0; i < S.length - 1; i++) for (let j = Math.min(S.length - 1, i + 60); j > i; j--) {
    const t = !out.some((q) => q.B[3] > S[i].y + 1) && table(i, j);
    if (t) out.push(t);
    if (t || t === false) { i = j; break; }
  }
  // Nur unter dem Kopf eine Linie, oder die Tabelle geht auf der nächsten Seite weiter: Die Zeilen darunter zählen mit, solange sie in Spalten stehen
  for (const s of S.filter((r) => !r.far && !r.split && !out.some((t) => r.y > t.B[1] - 3 && r.y < t.B[3] + 3))) {
    const under = lines.filter((r) => r.y > s.y && !(S.some((q) => q.y > s.y + 1 && q.y < r.y))), rows = [], step = [];
    for (const r of under) {
      const last = rows[rows.length - 1], d = last ? r.base - last.base : 0;
      if (last ? d > Math.max(1.5 * r.size, 1.35 * Math.max(...step, 0)) && !(rows.length === 1 && d < 3 * r.size) : r.base - s.y > 3 * r.size) break;
      if (r.wide || long(r) || r.size > 1.2 * (last || r).size || (lone(r) && /^(?:tab|fig|abb|note|source|quelle|anm)/i.test(first(r).text))) break;
      if (last) step.push(d); rows.push(r);
    }
    while (rows.length && lone(rows[rows.length - 1]) && !(step[step.length - 1] < 1.3 * rows[0].size)) { rows.pop(); step.pop(); }
    if (!rows.length) continue;
    const e = rows[rows.length - 1], n = S.indexOf(s); S.splice(n + 1, 0, { x0, x1, y: e.base + 0.4 * e.size, end: true });
    const t = table(n, n + 1);
    if (t) out.push(t); S.splice(n + 1, 1);
  }
  return out;
}

/** Erste Zeile auf der neuen Seite, erste Zelle leer: Geht nur die letzte Zeile der vorigen Seite weiter (true), oder ist es eine eigene Zeile, etwa unter einer verbundenen Zelle? */
export function carriesOn(rows, more, { widths, bbox }) {
  const end = rows[rows.length - 1], row = more[0], open = (r) => !r[0]?.length && r.some((c) => c?.length), lines = (c) => (c || []).reduce((n, q) => n + q.lines.length, 0);
  const filled = row.map((c, k) => [c, end[k], k]).filter(([c]) => c?.length);
  if (!open(row)) return false;
  // Eine Zeile bricht mitten im Text um: In jeder Zelle hätte das nächste Wort nicht mehr gepasst, oder dort endet ein Absatz. "klein" | "4,10" und darunter "groß" | "5,90" sind zwei Zeilen
  const wide = (k) => { let z = k + 1; while (row[z] === null) z++; return widths.slice(k, z).reduce((n, w) => n + w, 0) / 100 * (bbox[2] - bbox[0]); };
  const low = (c) => /^\p{Ll}/u.test(c[0].text), done = ([c, e]) => !low(c) && /[.!?:;]["“”»«)]*$/.test(e?.[e.length - 1]?.text || "");
  const full = ([c, e, k]) => { const a = e?.[e.length - 1]?.last, b = c[0].first; return !!a && !!b && (/[-\u2010\u00ad]$/.test(a.text) || wide(k) - (a.x1 - a.x0) < (b.x1 - b.x0) * b.text.split(" ")[0].length / b.text.length + 18); };
  const long = ([c, e]) => lines(c) > 1 || lines(e) > 1 || /\S\s+\S|[-\u2010\u00ad]$/.test(e[e.length - 1].text);        // ein einzelnes Wort füllt eine schmale Spalte auch zufällig
  if (filled.every((q) => full(q) || done(q)) && ((filled.length === 1 && row.length > 2) || filled.some((q) => low(q[0]) && full(q) && long(q)))) return true;
  // Alle anderen Zeilen haben eine erste Zelle: Dann ist das der Rest einer mehrzeiligen Zeile
  if (![...rows.slice(1), ...more.slice(1)].some(open)) return filled.some(([c, e]) => lines(c) > 1 || lines(e) > 1);
  return filled.every(full) && filled.some(([, e]) => lines(e) > 1);       // Tabelle mit verbundenen Zellen: nur wenn schon mehrere Zeilen dastehen
}

/** Eine Zeile ohne das, was schon in der Tabelle steht. Manche PDFs schreiben quer über die Spalten: Was links und rechts davon steht, bleibt Text. */
function beside(l, t) {
  const text = l.frags.filter((f) => f.str.trim()), out = text.filter((f) => { const x = f.x + Math.min(f.w, 4) / 2 + 1, y = f.base - 0.3 * f.size; return !(x > t[0] && x <= t[2] && y > t[1] && y <= t[3]); });
  return out.length === text.length ? [l] : apart(l, out, t);
}

/** Dasselbe neben einem Bild: Nur ganze Satzstücke bleiben, Beschriftungen gehören zum Bild. */
const past = (l, t) => apart(l, l.frags.filter((f) => f.str.trim() && (f.x + f.w < t[0] + 2 || f.x > t[2] - 2)), t).filter((r) => r.text.length > 20);
const apart = (l, frags, t) => [frags.filter((f) => f.x < t[0]), frags.filter((f) => f.x >= t[0])].flatMap((q) => buildLines(q.map((f) => ({ ...f, eol: false })), l.page));

/** Steht am Ende der Seite davor eine Tabelle ohne senkrechte Linien, nur noch die Seitenzahl darunter? Dann gelten ihre Spalten hier weiter. */
function unfinished(q, p) {
  const t = q?.tables?.reduce((a, b) => (a && a.bbox[3] > b.bbox[3] ? a : b), null), left = (r) => r.frags.reduce((x, f) => (f.str.trim() && f.x < x ? f.x : x), Infinity);
  const below = t?.open ? q.lines.filter((l) => l.base > t.bbox[3] + 2) : [];
  return t?.open && below.length < 3 && below.every((l) => l.base > 0.88 * q.h) ? { ...t.open, shift: left(p) - left(q) } : null;
}

/** Gedrucktes Inhaltsverzeichnis mit einer Linie unter jedem Eintrag? Links der Titel, am rechten Rand die Seitenzahl, nach unten nie kleiner. Es bleibt Text, sonst fände es niemand als Inhaltsverzeichnis. */
function listsPages(L, b, body) {
  const word = (l) => /\p{L}{2}/u.test(l.text), titles = L.filter(word), last = (l) => +/(?:^|\D)(\d{1,4})$/.exec(l.text.trim())?.[1];
  const ends = L.filter((l) => last(l) && l.x1 > b[2] - 2 * body && (word(l) || titles.some((t) => t.x1 < l.x0 && Math.abs(t.base - l.base) < 0.5 * body))).sort((a, c) => a.base - c.base).map(last);
  return ends.length > 2 && ends.length >= 0.6 * titles.length && ends[0] < ends[ends.length - 1] && ends.every((n, k) => !k || n >= ends[k - 1]);
}

/** Diagramme, Zeichnungen und Tabellen mit Linien bleiben als Bild erhalten – als Text wären sie nur Wortschnipsel. */
export function figureRegions(p, body) {
  const thin = 1.6, found = [];
  const boxes = p.boxes.map((b) => [Math.max(0, b[0]), Math.max(0, b[1]), Math.min(p.w, b[2]), Math.min(p.h, b[3]), b[4] === 2, b[4] === 1])
    .filter((b) => b[2] >= b[0] && b[3] >= b[1] && (b[2] - b[0] > 0.5 || b[3] - b[1] > 0.5) && (b[2] - b[0]) * (b[3] - b[1]) < 0.8 * p.w * p.h)
    .filter((b) => !(b[2] - b[0] > 0.4 * p.w && b[3] - b[1] > body && b[3] - b[1] < 4 * body && p.lines.some((l) => l.size >= 1.15 * body && inside(l, b))));     // Balken hinter Überschriften
  // Farbe hinter ein paar Wörtern einer Zeile (Code im Satz, Textmarker) ist keine Zeichnung. Schräg und nicht breiter als hoch ist ein gezeichneter Buchstabe (Schatten unter dem Titel eines Diagramms)
  const marked = (b) => b[3] - b[1] > thin && b[3] - b[1] < 2.2 * body && !(b[5] && b[2] - b[0] < 1.5 * (b[3] - b[1])) && p.lines.some((l) => {
    if (l.base < b[1] || l.base > b[3] + 1 || b[3] - b[1] > 2.2 * l.size) return false;
    const f = l.frags.filter((q) => q.str.trim() && q.x < b[2] - 1 && q.x + q.w > b[0] + 1);
    return f.length > 0 && Math.min(b[2], Math.max(...f.map((q) => q.x + q.w))) - Math.max(b[0], Math.min(...f.map((q) => q.x))) > 0.8 * (b[2] - b[0]) && l.x1 - l.x0 > 1.5 * (b[2] - b[0]);
  });
  for (let i = boxes.length - 1; i >= 0; i--) if (boxes.length < 2000 && marked(boxes[i])) boxes.splice(i, 1);
  const running = (y0, y1, b) => p.lines.filter((l) => l.base > y0 && l.base < y1 && l.x1 > b[0] && l.x0 < b[2] && l.text.length >= 30 && l.size > 0.8 * body && (l.text.match(/\p{Ll}/gu) || []).length > 0.6 * l.text.length).length;

  // 1) Zusammenhängende Striche und Flächen: auf ein grobes Raster malen und Inseln suchen
  const C = 6, W = Math.ceil(p.w / C) + 1, H = Math.ceil(p.h / C) + 1;
  if (boxes.length >= 5 || boxes.some((b) => b[4])) {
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
      const k = grid[cells[i][1] * W + cells[i][0]], e = isles.get(k) || { b: [Infinity, Infinity, -Infinity, -Infinity], n: 0, flat: 0, rich: false };
      e.b = [Math.min(e.b[0], b[0]), Math.min(e.b[1], b[1]), Math.max(e.b[2], b[2]), Math.max(e.b[3], b[3])];
      e.n++; e.rich ||= b[4]; if (b[3] - b[1] > thin && b[2] - b[0] > 0.8 * p.w * 0.3 && b[3] - b[1] < 2.2 * body) e.flat++;
      isles.set(k, e);
    });
    for (const e of isles.values()) if ((e.n >= 5 || e.rich) && e.b[2] - e.b[0] >= 50 && (e.b[3] - e.b[1] >= 36 || (e.b[3] - e.b[1] >= 18 && columnRules(boxes, e.b, body) >= 3))) found.push({ b: e.b, stripes: e.flat >= 0.8 * e.n, alone: e.n < 5 });
  }

  // 2) Tabellen mit waagerechten Linien (oben, unter dem Kopf, unten)
  const rules = boxes.filter((b) => b[3] - b[1] <= thin && b[2] - b[0] > 60).sort((a, b) => a[1] - b[1]);
  // Strich unter einer Überschrift (Lebenslauf, README): Direkt darüber steht am linken Rand allein eine fette oder größere Zeile
  const titled = (r) => {
    const above = p.lines.filter((q) => q.base < r[1] + 1 && q.base > r[1] - 1.8 * q.size && q.x1 > r[0] && q.x0 < r[2]).sort((x, y) => y.base - x.base), l = above[0];
    return l && Math.abs(l.x0 - r[0]) < 6 && l.text.length < 80 && !/\S\s{3,}\S/.test(l.text) && !above.some((q) => q !== l && l.base - q.base < 3) && (l.size >= 1.1 * body || l.runs.every((q) => q[1][0] || !q[0].trim()));
  };
  while (rules.length >= 3) {
    const r = rules.shift(), same = rules.filter((q) => Math.abs(q[0] - r[0]) < 3 && Math.abs(q[2] - r[2]) < 3);
    same.forEach((q) => rules.splice(rules.indexOf(q), 1));
    let part = [r];                                                       // dazwischen Fließtext? Dann sind es zwei verschiedene Dinge
    for (const q of [...same, null]) {
      const last = part[part.length - 1];
      if (q && running(last[1], q[1], r) < 6) { part.push(q); continue; }
      if (part.length >= 3 && part.filter(titled).length < 0.6 * part.length) found.push({ b: [r[0], part[0][1], r[2], last[3]], table: true });
      part = q ? [q] : [];
    }
  }

  const out = [];
  for (const { b, stripes, table, alone } of found.sort((x, y) => (y.b[2] - y.b[0]) * (y.b[3] - y.b[1]) - (x.b[2] - x.b[0]) * (x.b[3] - x.b[1]))) {
    if (out.some((o) => b[0] >= o[0] - 4 && b[1] >= o[1] - 4 && b[2] <= o[2] + 4 && b[3] <= o[3] + 4)) continue;
    const L = p.lines.filter((l) => inside(l, b)), prose = L.filter((l) => isProse(l, b, body)).length, cols = columnRules(boxes, b, body);
    if (cols < 4 && (prose >= 4 || prose > 0.4 * Math.max(4, L.length))) continue;       // ein Kasten mit normalem Text bleibt Text
    if ((stripes || table) && listsPages(L, b, body)) continue;
    if (alone && L.some((l) => l.text.length > 30 || l.size > 1.1 * body)) continue;       // mit dem Stift eingekringelter Text, Schmuckrahmen um eine Überschrift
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
    // schräg gestellte Namen unter der Achse eines Diagramms
    const e = r.slice();
    for (const l of p.lines) for (const f of l.frags) {
      if (!f.lean || !f.str.trim() || !ends(f).some(([x, y]) => x > e[0] - 12 && x < e[2] + 12 && y > e[1] - 12 && y < e[3] + 12)) continue;
      for (const [x, y] of ends(f)) r = [Math.min(r[0], x - 2), Math.min(r[1], y - f.size), Math.max(r[2], x + f.size), Math.max(r[3], y + 2)];
    }
    // senkrechte Titel neben der Achse, senkrechte Namen darunter
    for (const q of p.sides || []) {
      const mid = (q[1] + q[3]) / 2, tall = q[3] - q[1], beside = mid > e[1] && mid < e[3] && tall < 1.2 * (e[3] - e[1]) && q[2] > e[0] - 14 && q[0] < e[2] + 14, below = q[0] > e[0] - 4 && q[2] < e[2] + 4 && q[1] > e[1] && q[1] < e[3] + 14 && tall < e[3] - e[1];
      if (beside || below) r = [Math.min(r[0], q[0]), Math.min(r[1], q[1]), Math.max(r[2], q[2]), Math.max(r[3], q[3])];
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
    const both = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
    if (p.lines.filter((l) => inside(l, both) && !inside(l, a) && !inside(l, b)).reduce((n, l) => n + l.text.length, 0) > 100) continue;      // dazwischen steht eine Bildunterschrift
    const scale = Math.max(out[i].pw / Math.max(1, a[2] - a[0]), out[j].pw / Math.max(1, b[2] - b[0]));
    out[i] = { bbox: both, pw: scale * width, ph: scale * (both[3] - both[1]), drawn: out[i].drawn || out[j].drawn };
    out.splice(j, 1); j = out.length;
  }
  return out;
}

/** Anfang und Ende eines schräg laufenden Textstücks. */
const ends = (f) => [[f.x, f.base], [f.x + f.lean[0], f.base + f.lean[1]]];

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
  // Dieselbe Zeichnung an derselben Stelle mehrerer Seiten: Stempel oder Wasserzeichen aus Linien ("ENTWURF"), Logo
  const spot = (b) => b.slice(0, 4).map((v) => Math.round(v / 2)).join(), stamps = new Map();
  for (const p of pages) for (const k of new Set(p.boxes.filter((b) => b[4] === 2).map(spot))) stamps.set(k, (stamps.get(k) || 0) + 1);
  for (const p of pages) p.boxes = p.boxes.filter((b) => b[4] !== 2 || stamps.get(spot(b)) < 2);
  pages.forEach((p, i) => {
    const big = p.images.some((im) => area(im, p) > 0.3 * p.w * p.h);
    const onPicture = (l) => p.images.some((im) => inside(l, im.bbox)), over = p.lines.filter(onPicture).length;
    const running = p.lines.filter((l) => l.text.length >= 40 && !onPicture(l)).length;       // hier beginnt schon der Text: keine Titelseite
    p.coverLike = running < 3 && (p.images.some((im) => area(im, p) > 0.35 * p.w * p.h) && p.chars < 600 || (p.chars < 400 && p.paths > 40));
    p.picture = (p.chars < 250 && (p.paths > 40 || (p.lines.every((l) => l.text.length <= 30 && l.size < 14) && p.boxes.some((b) => b[4] === 2 && b[2] - b[0] > 0.5 * p.w && b[3] - b[1] > 0.5 * p.h)) || (big && p.lines.length > 0 && (i === 0 ? running < 3 : over >= 0.5 * p.lines.length)))) || p.turned || (texts[i].all >= 80 && texts[i].share < 0.55) || (i === 0 && n > 1 && p.coverLike);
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
    p.tables = ruledTables(p, body, i, vocab, unfinished(pages[i - 1], p));
    for (const { bbox: t } of p.tables) { p.lines = p.lines.flatMap((l) => beside(l, t)); p.boxes = p.boxes.filter((b) => !(b[0] >= t[0] - 3 && b[1] >= t[1] - 3 && b[2] <= t[2] + 3 && b[3] <= t[3] + 3)); }
    if (p.tables.length && !p.images.length && p.boxes.length < 40) p.picture = false;
  });
  // Strich unter der Kopfzeile: auf vielen Seiten an derselben Stelle, also kein oberer Rand einer Abbildung (sonst wird alles bis zum nächsten Kasten ein Bild)
  const rule = (b) => b[3] - b[1] <= 1.6 && b[2] - b[0] > 60, rules = new Map();
  if (n >= 4) for (const p of pages) for (const k of new Set(p.boxes.filter(rule).map(place))) rules.set(k, (rules.get(k) || 0) + 1);
  const lasting = (b) => rule(b) && rules.get(place(b)) >= Math.max(3, 0.25 * n);
  for (const p of pages) if (!p.picture) { p.figures = figureRegions({ ...p, boxes: p.boxes.filter((b) => !lasting(b)) }, body); for (const b of p.figures) places.set(place(b), (places.get(place(b)) || 0) + 1); }
  for (const p of pages) {
    if (p.picture) continue;
    const regions = p.figures.filter((b) => !(n >= 4 && places.get(place(b)) >= Math.max(3, 0.25 * n) && p.lines.filter((l) => inside(l, b)).length < 4));
    if (regions.some((b) => (b[2] - b[0]) * (b[3] - b[1]) > 0.62 * p.w * p.h)) { p.picture = true; continue; }          // Formular, Karte, Infografik
    const within = (im, b) => { const x = (im.bbox[0] + im.bbox[2]) / 2, y = (im.bbox[1] + im.bbox[3]) / 2; return x > b[0] && x < b[2] && y > b[1] && y < b[3]; };
    p.keep = p.keep.filter((im) => !regions.some((b) => within(im, b)))
      .concat(regions.map((bbox) => ({ bbox, pw: 2.5 * (bbox[2] - bbox[0]), ph: 2.5 * (bbox[3] - bbox[1]), drawn: true })));
    const whole = joinNeighbours(p.keep, p), charts = whole.filter((im) => im.drawn);      // zwei Diagramme decken manchmal erst zusammen das Foto unter ihnen ab: nicht zweimal zeigen
    p.keep = whole.filter((im) => im.drawn || !charts.some((c) => within(im, c.bbox))).concat(p.tables || []);
    for (const im of p.keep) {                                             // Was im Bild steht, nicht noch einmal als Text
      if (im.rows) continue;
      const { bbox: b, drawn } = im, L = p.lines.filter((l) => inside(l, b)), w = b[2] - b[0], reach = (l) => (drawn ? 30 : l.size);
      if (!drawn && L.filter((l) => isProse(l, b, body)).length >= 4) continue;
      const tilted = (l) => l.frags.every((f) => !f.str.trim() || (f.lean && ends(f).every(([x, y]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3])));
      if (drawn) p.lines = p.lines.filter((l) => !tilted(l));
      const own = L.filter((l) => !tilted(l) && Math.max(b[0] - l.x0, l.x1 - b[2]) <= reach(l));
      const cut = (l) => l.frags.some((f) => f.str.trim() && ((f.x < b[0] - reach(l) && f.x + f.w > b[0] + 2) || (f.x + f.w > b[2] + reach(l) && f.x < b[2] - 2)));      // läuft über den Rand hinaus: Das Bild zeigt nur ein Stück davon
      p.lines = p.lines.flatMap((l) => (!L.includes(l) ? [l] : own.includes(l) ? [] : cut(l) ? [l] : past(l, b)));
      if (!drawn) continue;
      for (const l of own) { b[0] = Math.max(0, Math.min(b[0], l.x0 - 2)); b[2] = Math.min(p.w, Math.max(b[2], l.x1 + 2)); }      // Beschriftung am Rand: ganz ins Bild
      im.pw *= (b[2] - b[0]) / w;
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
    let damaged = 0, part = 0, photos = 0;                                 // part: Fortschritt insgesamt (0…1), photos: Arbeit an den Fotos bisher
    for (let i = 0; i < n; i++) {
      pages.push(await extractPage(pdfjs, doc, i, HTML.test(meta.Producer)).catch(() => { damaged++; return { lines: [], frags: [], images: [], paths: 0, boxes: [], bad: 0, chars: 0, turned: false, w: 1, h: 1 }; }));      // eine kaputte Seite kostet nicht das ganze Buch
      photos += photoWork(pages[i]);
      part = Math.max(part, (0.88 * (i + 1)) / n / (1 + photos / (i + 1)));       // je mehr Fotos, desto kleiner der Anteil des Lesens
      progress(i + 1, n, "lesen", pages[i], part);
    }
    if (damaged === n) throw new ConvertError("broken", "The file is damaged.");
    sortPages(pages);
    const letters = pages.flatMap((p) => p.lines).slice(0, 2000).map((l) => l.text).join("").match(/\p{L}/gu) || [], rtl = letters.filter((c) => /[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(c)).length > 0.5 * letters.length;

    // 2) Struktur: Absätze, Kapitel, Fußnoten
    progress(n, n, "umwandeln", null, part);
    const book = structure(pages, await readBookmarks(doc));

    // 3) Bilder ausschneiden
    const images = [], items = [];
    const addImage = (jpeg) => { const name = `img${String(images.length + 1).padStart(4, "0")}.jpg`; images.push({ name, data: jpeg }); return name; };
    const stats = { pages: n, images: 0, graphicPages: 0, furnitureRemoved: book.stats.furniture, contentsRemoved: book.stats.toc, notes: book.stats.notes, lost: 0, damaged };
    let sheet = null, sheetNo = -1, sheetScale = 1, done = 0, skippedFirst = false;
    const drawn = (it) => it[0] === "page" || (it[0] === "pic" && !it[1].rows), pics = book.items.filter(drawn).length;
    for (const it of book.items) {
      if (drawn(it)) progress(++done, pics, "bilder", null, part + ((1 - part) * (done - 1)) / pics);
      if (it[0] === "page") {
        if (it[1] === 0 && pages[0].coverLike) { skippedFirst = true; continue; }          // die Titelseite wird zum Cover
        const p = pages[it[1]], c = await renderPage(doc, it[1], Math.min(2.4, 1900 / Math.max(p.w, p.h))).catch(() => null);
        if (!c) { stats.lost++; continue; }
        try { items.push(["img", addImage(await canvasToJpeg(c, 0.82))]); stats.graphicPages++; } catch { stats.lost++; }          // kein Speicher mehr für das Bild (Handy): kostet nur dieses Bild, nicht das Buch
        release(c);
      } else if (it[0] === "pic") {
        const im = it[1], no = pages.findIndex((p) => p.keep.includes(im));
        if (im.rows) {                                                     // läuft die Tabelle auf der nächsten Seite weiter, bleibt es eine (Kopfzeile nur einmal)
          const last = items[items.length - 1], same = last?.[0] === "table" && last[2] === no - 1 && sameTable(last, im);
          if (same) {
            const top = im.head || 1, more = im.rows.slice(String(last[1].slice(0, top)) === String(im.rows.slice(0, top)) ? top : 0), end = last[1][last[1].length - 1];
            let on = false; try { on = more[0] && carriesOn(last[1], more, im); } catch (e) { console.warn("Table row stays on its own:", e); }
            if (on) more.shift().forEach((c, k) => { if (!c?.length) return; while (k && !end[k]) k--; if (end[k].length) end[k][end[k].length - 1].merge(c.shift(), pages.vocab); end[k].push(...c); });     // Zeile über den Seitenwechsel. Reicht dort eine breitere Zelle bis hierher, gehört der Text zu ihr
            last[1].push(...more); last[2] = no;
          } else items.push(["table", im.rows.slice(), no, im.widths, im.head]);
          continue;
        }
        if (no !== sheetNo) {                                             // jede Seite nur einmal zeichnen
          if (sheet) release(sheet);
          sheet = null; sheetNo = no;
          sheetScale = Math.min(2.5, Math.sqrt(16e6 / (pages[no].w * pages[no].h)), Math.max(1, ...pages[no].keep.map((k) => k.pw / Math.max(1, k.bbox[2] - k.bbox[0]))));      // iPhones zeichnen höchstens 16,7 Millionen Punkte (Plakate)
          sheet = await renderPage(doc, no, sheetScale).catch(() => null);
        }
        if (!sheet) { stats.lost++; continue; }
        const [x0, y0, x1, y1] = im.bbox.map((v) => Math.round(v * sheetScale)), w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
        const crop = document.createElement("canvas");
        crop.width = w; crop.height = h;
        try { crop.getContext("2d").drawImage(sheet, x0, y0, w, h, 0, 0, w, h); items.push(["img", addImage(await canvasToJpeg(crop))]); stats.images++; } catch { stats.lost++; }
        release(crop);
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
