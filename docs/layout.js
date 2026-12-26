// layout.js – macht aus Textzeilen mit Positionen wieder ein Buch.
// Rechnet nur mit Text und Zahlen (kein Browser, kein pdf.js). Die Mac-Version (pdf2epub.py) nutzt einfachere Regeln.
//
// Eingabe:  Seiten { w, h, lines, images, chars, paths }, Zeilen { runs: [[text, [fett, kursiv, hoch 1/tief 2]]], text, size, x0, x1, base, page }
// Ausgabe:  Folge aus ["para", Para], ["pic", Bild], ["page", Seitennummer] und ["break"], dazu die Fußnoten

const SENTENCE_END = /[.!?:…]["“”»«'’)\]]*$/;
const PAGE_NUMBER = /^[\s\-–—|•·]*(?:seite\s+|page\s+|pagina\s+|s\.\s*|p\.\s*)?(\d{1,4}|[ivxlcdm]{1,7})(?:\s*(?:\/|von|of)\s*\d{1,4})?[\s\-–—|•·]*$/i;
const BULLET = /^\s*(?:[•●○▪■□◦‣∙♦❖➢✓✔*]\s|-\s|\(?\d{1,3}[.)]\s|\(?[a-z][.)]\s)/;
const MARK = /^\s*[•●○▪■□◦‣∙♦❖➢✓✔]\s/;                               // gedruckter Punkt: immer ein eigener Eintrag, nie eine Überschrift
const DASH = /^\s*[–—]\s/;                                    // Gedankenstrich am Zeilenanfang: Dialog oder Liste
const SEPARATOR = /^(?:[*•·~+◆◇❖✦✻]\s*){3,12}$|^[⁂❦❧*#~◆◇❖✦✻]$|^[-–—_~]{3,}$|^[-–—~]\s*[*•◆❖✦o]\s*[-–—~]$/;
const CAPTION = /^(?:fig(?:ure|ura|\.)?|abb(?:ildung|\.)|tab(?:le|elle|elul|leau|la|\.)|chart|diagramm?|grafik|karte|listing|algorithm(?:us)?|schema|foto|photo)\s*\d+/i;     // Bildunterschrift
const SOURCE = /^\(?(?:quellen?|bildquelle|source|fuente|fonte|eigene (?:darstellung|abbildung|berechnung)|own (?:illustration|work))\b/i;                    // steht unter Bild oder Tabelle
const LABEL = new RegExp(CAPTION.source + "(?:[.–-]\\d+)*[a-z]?(?:[.:]|\\s*[–—|])\\s", "i");      // "Abb. 3: …", "Figure 9. …", nicht "Abbildung 3 zeigt …"
const MARGIN = 0.085;
// "Tag 3", "Week 3", "Lektion 3": counts days or lessons, not pages
const STEP = /^(?:tag|day|woche|week|monat|month|lektion|lesson|lecture|einheit|unit|modul|module|übung|exercise|schritt|step|brief|letter|rezept|recipe|kapitel|chapter|teil|part|jour|semaine|leçon|chapitre|partie|día|semana|lección|capítulo|parte|giorno|settimana|lezione|capitolo|ziua|săptămâna|lecția|capitolul|partea)\s+(\d{1,3})(?!\d)/iu;
const MONTH = "(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember|january|february|march|may|june|july|october|december|janvier|février|mars|avril|juin|juillet|août|septembre|octobre|novembre|décembre|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|gennaio|febbraio|aprile|maggio|giugno|luglio|settembre|ottobre|dicembre|ianuarie|februarie|martie|aprilie|iunie|iulie|septembrie|octombrie|noiembrie|decembrie)";
const DAY = new RegExp(`^(?:(\\d{1,2})(?:\\.|st|nd|rd|th|er|º)?\\s+(?:de\\s+)?${MONTH}|${MONTH}\\s+(\\d{1,2})(?:\\.|st|nd|rd|th)?)(?!\\p{L})`, "iu");      // "1. Januar", "January 1": Tageslesungen
const step = (t) => { const m = STEP.exec(t) || DAY.exec(t); return m ? +(m[1] || m[2]) : NaN; };

const CHAPTER = new RegExp("^(?:" + [
  // Wort + Nummer: "Chapter 3", "Kapitel IV", "Part One", "Capitolul 2"
  "(?:chapter|part|book|volume|kapitel|teil|buch|band|capitolul|partea|cartea|chapitre|partie|livre|tome|cap[ií]tulo|parte|libro|capitolo|hoofdstuk|deel|rozdzia[łl]|cz[ęe][śs][ćc])\\s+(?:\\d{1,3}|[ivxlc]{1,7}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|eins|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|elf|zwölf|întâi|doi|trei|patru|cinci|premi[eè]re?|deuxi[eè]me|troisi[eè]me|primero|primera|segundo|segunda|tercer[oa]?|primo|prima|secondo|seconda|terz[oa])",
  // Ordnungszahl + Wort: "Erstes Kapitel", "2. Kapitel", "First Part"
  "(?:\\d{1,3}\\.|erste[rs]?|zweite[rs]?|dritte[rs]?|vierte[rs]?|fünfte[rs]?|sechste[rs]?|siebte[rs]?|achte[rs]?|neunte[rs]?|zehnte[rs]?|elfte[rs]?|zwölfte[rs]?|first|second|third|fourth|fifth|premi[eè]re?|deuxi[eè]me)\\s+(?:kapitel|teil|buch|band|chapter|part|book|chapitre|partie|livre)",
].join("|") + ")(?=$|[\\s.:–—-])", "i");
const SECTION = /^(?:prolog(?:ue)?|epilog(?:ue)?|preface|foreword|introduction|conclusions?|afterword|acknowledge?ments|appendix(?:\s+[a-z\d]+)?|bibliography|references|notes|glossary|index|abstract|vorwort|geleitwort|einleitung|einführung|schluss(?:wort)?|nachwort|danksagung|anhang(?:\s+[a-z\d]+)?|literatur(?:verzeichnis)?|anmerkungen|glossar|register|prefa[țt][ăa]|introducere|concluzii|bibliografie|cuv[âa]nt [îi]nainte|pr[ée]face|avant-propos|remerciements|annexe|pr[óo]logo|ep[íi]logo|introducci[óo]n|bibliograf[íi]a|introduzione|conclusione|bibliografia|voorwoord|inleiding)[.:]?$/i;
const TOC_TITLE = /^(?:(?:table of )?contents|inhalt(?:sverzeichnis|sübersicht)?|cuprins|sommaire|table des mati[eè]res|[ií]ndice(?: general)?|sommario|inhoud(?:sopgave)?)[.:]?$/i;
const TOC_ENTRY = /^(.*?\p{L}.*?|\s*(?:\d+|[ivxlc]+)\.?\s*)(?:[\s.·…_]{3,}|\s+)(\d{1,4}|[ivxlc]{1,7})$/iu;
const ARTICLES = "the a an der die das des ein eine";

const LANG_WORDS = {
  de: "der die das und ist nicht mit sich auf für den dem ein eine auch als wird im zu von in bis am",
  en: "the and of to is that with for as was on are be this by have in it at how will",
  fr: "le la les et des est une pour que dans qui pas sur sont avec de du en un au il",
  es: "el la los las que de y en por una con para es del se un al no su lo",
  it: "il di che la per una sono con non del gli della alla nel e a i un le si",
  nl: "de het een en van dat is niet met zijn voor ook op te aan er ik was naar",
  ro: "și în de la cu pe nu este care din pentru mai sau că sunt lui se o un am a si",
  pt: "o a os as que de e em um uma para com não por mais dos do da no na ao",
  pl: "i w nie na się z do to że jest jak ale po co tak był o a za",
  cs: "a se v na je že to s z do byl ale jako tak by co jsem pro",
  sv: "och att det i en som är på av för med den till inte om var jag ett",
  da: "og at det i en som er på af for med den til ikke var han jeg der så et",
  no: "og at det i en som er på av for med den til ikke var han jeg ble så et",
  fi: "ja on ei se että oli mutta kun niin hän kuin joka ovat en ole mitä",
  hu: "a az és nem hogy is egy volt de meg csak már mint ez azt el",
  tr: "ve bir bu da de için ile çok gibi daha ne ama var o kadar sonra",
  hr: "i je se u da na za su to od ne kao što nije bio ali sam a",
};
/** Buchstaben, an denen man eine Sprache auch in kurzen Texten erkennt */
const LANG_LETTERS = {
  de: /[äöüß]/g, fr: /[àâçèéêëîïôœùû]/g, es: /[áéíñóú¿¡]/g, it: /[àèéìòù]/g, ro: /[ăâîșțşţ]/g, pt: /[áâãçéêíóõú]/g, pl: /[ąćęłńóśźż]/g,
  cs: /[áčďéěíňřšťúůýž]/g, sv: /[åäö]/g, da: /[åæø]/g, no: /[åæø]/g, fi: /[äö]/g, hu: /[áéíóöőúüű]/g, tr: /[çğıöşü]/g, hr: /[ćčđšž]/g,
};

// ---------------------------------------------------------------- Kleine Helfer

const median = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const percentile = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * s.length)))]; };
const normKey = (s) => s.trim().toLowerCase().replace(/\s+/g, " ").replace(/\d+/g, "#");
export const normTitle = (s) => s.toLowerCase().normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "");
const isLetter = (ch) => !!ch && /\p{L}/u.test(ch);
const isDigit = (ch) => !!ch && /\p{N}/u.test(ch);
const isLower = (ch) => !!ch && ch !== ch.toUpperCase() && ch === ch.toLowerCase();
const isUpper = (ch) => !!ch && ch !== ch.toLowerCase() && ch === ch.toUpperCase();
const add = (map, k, v = 1) => map.set(k, (map.get(k) || 0) + v);
const sameStyle = (a, b) => a && b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const escapeXml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function mostCommon(counter, fallback) {
  let best = fallback, max = -1;
  for (const [k, v] of counter) if (v > max) { max = v; best = k; }
  return best;
}

/** Häufigster Wert auf ±bin genau, mit seinem Anteil. */
function mode(values, bin) {
  const s = [...values].sort((a, b) => a - b);
  let best = 0, from = 0, to = 0;
  for (let i = 0, j = 0; i < s.length; i++) {
    while (j < s.length && s[j] <= s[i] + bin) j++;
    if (j - i > best) { best = j - i; from = i; to = j; }
  }
  if (!best) return { value: 0, share: 0, count: 0 };
  return { value: median(s.slice(from, to)), share: best / s.length, count: best };
}

function roman(s) {
  const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 }, t = s.toLowerCase();
  if (!/^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(t) || !t) return 0;
  let n = 0;
  for (let i = 0; i < t.length; i++) n += v[t[i]] < (v[t[i + 1]] || 0) ? -v[t[i]] : v[t[i]];
  return n;
}

function isCaps(t) {
  const letters = t.match(/\p{L}/gu) || [];
  return letters.length >= 4 && letters.filter(isUpper).length >= 0.92 * letters.length;
}

// ---------------------------------------------------------------- Absatz

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\u3000-\u303f\u30fc\uff00-\uff65]/u;

export class Para {
  constructor(kind = "p", page = 0) {
    this.kind = kind;       // p | h | li | line (Verszeile, Adresse) | mid (zentriert) | sep (Szenentrenner) | quote
    this.level = 0;
    this.page = page;
    this.runs = [];         // [text, [fett, kursiv, hoch (1) oder tief (2)], Fußnote?]
    this.lines = [];
    this.indent = false;    // erste Zeile eingerückt?
    this.hard = false;      // begann nach einem gewollten Zeilenumbruch
    this.loose = [];        // Fußnoten ohne auffindbares Zeichen im Text
  }
  get text() { return this.runs.map((r) => r[0]).join("").replace(/\s+/g, " ").trim(); }
  toString() { return this.text; }
  get first() { return this.lines[0]; }
  get last() { return this.lines[this.lines.length - 1]; }

  addLine(line, words) {
    const runs = line.runs.map((r) => [...r]);
    while (runs.length && !runs[0][0].trim()) runs.shift();
    while (runs.length && !runs[runs.length - 1][0].trim()) runs.pop();
    this.lines.push(line);
    if (!runs.length) return;
    runs[0][0] = runs[0][0].replace(/^\s+/, "");
    if (this.runs.length) this.join(runs, words);
    this.runs.push(...runs);
    this.page = line.page;
  }

  /** Verbindet das Ende des Absatzes mit der nächsten Zeile: Silbentrennung auflösen, sonst Leerzeichen. */
  join(next, words) {
    const last = this.runs[this.runs.length - 1];
    last[0] = last[0].replace(/\s+$/, "");
    const t = last[0], n = next[0][0], c1 = t.slice(-1), c2 = t.slice(-2, -1);
    if (!t) { last[0] = " "; return; }
    if (c1 === "\u00ad") { last[0] = t.slice(0, -1); return; }                      // weiches Trennzeichen
    if (c1 === "-" || c1 === "\u2010") {
      const left = (/[\p{L}\p{N}]+$/u.exec(t.slice(0, -1)) || [""])[0], right = (/^[\p{L}\p{N}]+/u.exec(n) || [""])[0];
      if (isLetter(c2) && (isLower(n[0]) || (isUpper(n[0]) && isUpper(n[1]) && left.length > 1 && isCaps(left + right)))) {
        const both = `${left}-${right}`.toLowerCase(), one = (left + right).toLowerCase();
        if ((/^(?:und|oder|sowie)$/.test(right) || (right === "and" && !/[-\u2010]\p{L}+$/u.test(t.slice(0, -1)))) && !words?.has(one)) { last[0] = `${t.slice(0, -1)}- `; return; }                              // "Vor- und Nachteile"
        // Echter Bindestrich: "well-known" steht auch sonst so da, "E-Mail" trennt niemand nach einem Buchstaben, oder das Dokument trennt gar keine Silben
        const parts = /[\p{L}\p{N}][-\u2010][\p{L}\p{N}]+$/u.test(t.slice(0, -1)) && words?.has(left.toLowerCase()) && words.has(right.toLowerCase());
        if (!words?.has(one) && (words?.has(both) || left.length < 2 || right.length < 2 || parts || (c1 === "-" && words?.unbroken))) { last[0] = `${t.slice(0, -1)}-`; return; }
        last[0] = t.slice(0, -1);
        return;
      }
      if (isLetter(c2) || isDigit(c2)) { last[0] = `${t.slice(0, -1)}-`; return; }                                      // "Ost-West", "1990-1995"
    }
    if (CJK.test(c1) && CJK.test(n[0])) return;                                                                          // Japanisch und Chinesisch haben keine Leerzeichen
    if ((c1 === "/" && isLetter(c2)) || (c1 === "—" && c2.trim()) || (c1 === "–" && isDigit(c2) && isDigit(n[0]))) return;
    last[0] = t + " ";
  }

  merge(other, words) {
    if (other.runs.length) {
      if (this.runs.length) {
        other.runs[0][0] = other.runs[0][0].replace(/^\s+/, "");
        this.join(other.runs, words);
      }
      this.runs.push(...other.runs);
    }
    this.lines.push(...other.lines);
    this.loose.push(...other.loose);
    this.page = other.page;
  }

  /** noteLink(id) liefert das Sprungziel einer Fußnote, br die Trennung mehrzeiliger Überschriften. */
  html(noteLink) {
    const out = [];
    let style = null, note = 0, buf = [];
    const flush = () => {
      if (!buf.length) return;
      let text = escapeXml(buf.join("")).replace(/\n/g, "<br/>");
      const [b, i, s] = style;
      if (note && noteLink) text = (/^\s/.test(text) ? " " : "") + noteLink(note, text.trim()) + (/\s$/.test(text) ? " " : "");
      else if (s) text = s === 2 ? `<sub>${text}</sub>` : `<sup>${text}</sup>`;
      if (i && !note) text = `<i>${text}</i>`;
      if (b && this.kind !== "h" && !note) text = `<b>${text}</b>`;
      out.push(text);
    };
    for (const [text, st, id = 0] of this.runs) {
      if ((!sameStyle(st, style) || id !== note) && text.trim()) { flush(); buf = []; style = st; note = id; }
      else if (style === null) { style = st; note = id; }
      buf.push(text);
    }
    flush();
    const s = out.join("").replace(/\s+/g, " ").trim();
    return s.replace(/\s+((?:<\/(?:b|i|su[bp])>)+)/g, "$1 ").replace(/\s*<br\/>\s*/g, "<br/>").trim();
  }
}

// ---------------------------------------------------------------- Das ganze Dokument

/**
 * pages: Seiten in Lesereihenfolge. bookmarks: Map Seitennummer → [[normierter Titel, Ebene]] aus den PDF-Lesezeichen.
 * Liefert { items, notes, body, stats }.
 */
export function structure(pages, bookmarks = new Map()) {
  const n = pages.length;
  const stats = { furniture: 0, toc: 0, notes: 0 };
  pages.forEach((p, i) => { p.no = i; p.lines.forEach((l) => prepare(l)); });

  const all = () => pages.flatMap((p) => p.lines.filter((l) => !l.out));
  fixBullets(all());
  let body = bodySize(all());
  let lead = leading(pages, body);
  stats.furniture = markFurniture(pages, body, lead(body));
  body = bodySize(all());
  lead = leading(pages, body);

  const words = vocabulary(pages);
  words.unbroken = !hyphenates(all(), words);
  for (const l of all()) if (l.spaced) closeUp(l, words);
  setFrames(pages, body);
  const toc = readContents(pages, body);
  stats.toc = toc.pages;
  const outline = mergeOutlines(bookmarks, toc.entries, pages, n);
  const notes = collectNotes(pages, body, lead);
  stats.notes = notes.size;

  const ctx = { pages, body, lead, words, outline, notes, n, wide: paragraphGap(pages, body, lead) };
  markLoneNumbers(pages, ctx);
  let items = [];
  for (const p of pages) items.push(...pageItems(p, ctx));
  items = joinParagraphs(items, ctx);
  items = tidyHeadings(items, ctx);
  tidyLines(items, ctx);
  return { items, notes, body, stats };
}

// Ältere LaTeX-PDFs setzen Akzente einzeln: "G ¨OTTINGEN", "f¨ur", "caf´e" → GÖTTINGEN, für, café
const ACCENTS = { "¨": "\u0308", "´": "\u0301", "ˆ": "\u0302", "˜": "\u0303", "ˇ": "\u030c", "˚": "\u030a", "˘": "\u0306", "¯": "\u0304", "˙": "\u0307" };
export function fixAccents(t) {
  if (!/[¨´ˆ˜ˇ˚˘¯˙¸]/.test(t)) return t;
  return t.replace(/(^|[^\p{L}])(\p{Lu}) ([¨´ˆ˜ˇ˚˘])(?=\p{Lu})/gu, "$1$2$3")
    .replace(/([¨´ˆ˜ˇ˚˘¯˙])\s?(\p{L})/gu, (m, a, ch) => { const c = ((ch === "ı" ? "i" : ch) + ACCENTS[a]).normalize("NFC"); return c.length === 1 ? c : m; })
    .replace(/(\p{L})\s?¸/gu, (m, ch) => { const c = (ch + "\u0327").normalize("NFC"); return c.length === 1 ? c : m; });
}

function prepare(l) {
  l.out = "";
  if (/[¨´ˆ˜ˇ˚˘¯˙¸]/.test(l.text)) { l.runs.forEach((r) => { r[0] = fixAccents(r[0]); }); l.text = l.runs.map((r) => r[0]).join("").trim(); }
  l.plain = l.runs.filter((r) => r[1][2] !== 1).map((r) => r[0]).join("").replace(/\s+/g, " ").trim() || l.text;
  l.spaced = /^(?:[\p{Lu}\p{N}.:]\s){4,}[\p{Lu}\p{N}.:]$/u.test(l.plain);          // gesperrt gesetzt: "K A P I T E L"
  const ink = l.runs.filter((r) => r[0].trim() && r[1][2] !== 1);
  l.bold = ink.length > 0 && ink.every((r) => r[1][0]);
  l.caps = isCaps(l.plain);
  l.firstWord = (l.x1 - l.x0) * ((/^\S+/.exec(l.text)?.[0].length || 0) + 1) / Math.max(1, l.text.length);
}

/** Aufzählungspunkte aus Symbolschriften (Word, WordPerfect) kommen als Sonderzeichen oder als "!" an. */
function fixBullets(lines) {
  const marks = lines.filter((l) => /^!\s+\p{L}/u.test(l.text)).length >= 3;
  for (const l of lines) {
    if (!(marks && /^!\s/.test(l.text)) && !/[\ue000-\uf8ff]/.test(l.text)) continue;
    l.runs.forEach((r, i) => { r[0] = (marks && i === 0 ? r[0].replace(/^\s*!(?=\s|$)/, "•") : r[0]).replace(/[\uf02d]/g, "–").replace(/[\uf0fc\uf0fe]/g, "✓").replace(/[\uf0e0\uf0e8]/g, "→").replace(/[\uf06f\uf071\uf0a7\uf0a8\uf0b7\uf076\uf0d8\uf06c\uf06e]/g, "•").replace(/[\ue000-\uf8ff]/g, ""); });
    l.runs = l.runs.filter((r) => r[0]);
    if (/^\s*•(?=\S)/.test(l.runs[0]?.[0] || "")) l.runs[0][0] = l.runs[0][0].replace(/•/, "• ");
    l.text = l.runs.map((r) => r[0]).join("").trim();
    l.plain = l.text;
    if (!l.text) l.out = "furniture";
  }
}

/** Die Zeilen einer Tabellenzelle, vorbereitet wie die im Text (Akzente, Aufzählungspunkte). */
export function cellLines(lines) {
  lines.forEach(prepare);
  fixBullets(lines);
  return lines.filter((l) => !l.out);
}

function bodySize(lines) {
  const sizes = new Map();
  for (const l of lines) add(sizes, l.size, l.text.length);
  return mostCommon(sizes, 10);
}

/** Ab welchem Zeilenabstand beginnt ein neuer Absatz? Word trennt Absätze oft nur durch ein paar Punkt mehr: an den eindeutigen Stellen ablesen. */
function paragraphGap(pages, body, lead) {
  const within = [], between = [], normal = lead(body), at = (v, q) => v.sort((x, y) => x - y)[Math.floor(q * (v.length - 1))];
  for (const p of pages) {
    const L = p.lines.filter((l) => !l.out);
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1], b = L[i], width = a.colR - a.colL, share = (a.x1 - a.x0) / width, r = (b.base - a.base) / normal;
      if (Math.abs(a.size - body) > 0.6 || Math.abs(b.size - body) > 0.6 || a.colL !== b.colL || Math.abs(a.x0 - b.x0) > 0.3 * body || r < 0.8 || r > 1.7) continue;
      if (ended(a) && share < 0.7) between.push(r); else if (!ended(a) && share > 0.85) within.push(r);
    }
  }
  if (between.length < 4 || within.length < 8) return 1.4;
  const low = at(between, 0.2), high = at(within, 0.95);
  return low > high + 0.06 ? Math.min(1.4, (low + high) / 2) : 1.4;
}

/** Üblicher Abstand zweier Grundlinien, je Schriftgröße. */
function leading(pages, body) {
  const by = new Map();
  for (const p of pages) for (let i = 1; i < p.lines.length; i++) {
    const a = p.lines[i - 1], b = p.lines[i], d = b.base - a.base;
    if (a.out || b.out || Math.abs(a.size - b.size) > 0.6 || d < 0.9 * b.size || d > 2.5 * b.size || Math.min(a.x1, b.x1) <= Math.max(a.x0, b.x0)) continue;
    if (!by.has(b.size)) by.set(b.size, []);
    by.get(b.size).push(d);
  }
  const main = by.get(body)?.length ? median(by.get(body)) : body * 1.25;
  const table = new Map([...by].filter(([, v]) => v.length >= 6).map(([k, v]) => [k, median(v)]));
  return (size) => table.get(size) || (main * size) / body;
}

/** Trennt das Dokument Silben mit "-"? Wenn nicht (Word ohne Silbentrennung), sind alle Striche am Zeilenende echte Bindestriche – dann gibt es davon mitten in den Zeilen viel mehr. */
export function hyphenates(lines, words) {
  let long = 0, ends = 0, known = 0, curved = 0, inner = 0;
  lines.forEach((l, i) => {
    if (l.text.length > 30) long++;
    inner += (l.text.match(/\p{L}[-\u2010]\p{Ll}/gu) || []).length;
    const m = /(\p{L}+)([-\u2010])$/u.exec(l.text), n = m && lines[i + 1] && /^\p{Ll}+/u.exec(lines[i + 1].text);
    if (!n) return;
    if (m[2] !== "-") { curved++; return; }
    ends++;
    if (words.has((m[1] + n[0]).toLowerCase())) known++;
  });
  return curved < 3 && (known >= 0.4 * ends || (ends > 0.3 * inner && ends > 0.012 * long));
}

/** Alle Wörter des Dokuments, wie sie mitten in Zeilen stehen (also sicher ohne Trennung). */
export function vocabulary(pages) {
  const words = new Set();
  for (const p of pages) {
    let broken = false;
    for (const l of p.lines) {
      if (l.out || l.spaced || l.text.length < 3) continue;                    // ein einzelner Anfangsbuchstabe ist kein Wort
      const t = l.text.toLowerCase(), found = t.match(/[\p{L}\p{N}]+(?:[-\u2010][\p{L}\p{N}]+)*/gu) || [], hyphen = /[-\u2010\u00ad]$/.test(t);
      found.forEach((w, i) => { if ((i === 0 && broken) || (i === found.length - 1 && hyphen)) return; const parts = w.split(/[-\u2010]/); words.add(parts.join("-")); parts.forEach((x, k) => { if (k) words.add(`${parts[k - 1]}-${x}`); }); });
      broken = hyphen;
    }
  }
  return words;
}

const KNOWN = new Set(("chapter part book volume section kapitel teil buch band abschnitt capitolul partea cartea chapitre partie livre capítulo parte libro capitolo "
  + "one two three four five six seven eight nine ten eleven twelve first second third fourth fifth eins zwei drei vier fünf sechs sieben acht neun zehn "
  + "erstes zweites drittes viertes fünftes sechstes siebtes achtes neuntes zehntes erster zweiter dritter vierter fünfter erste zweite dritte vierte fünfte").split(" "));

/** "E R S T E S K A P I T E L" → "ERSTES KAPITEL": Wortgrenzen über bekannte Wörter wiederfinden. */
function closeUp(l, words) {
  const joined = l.plain.replace(/\s/g, ""), low = joined.toLowerCase(), m = low.length;
  const known = (w) => KNOWN.has(w) || (w.length > 1 && words.has(w)) || /^(?:\d+[.:]?|[ivxlc]+[.:]?)$/.test(w);
  const best = [{ cost: 0, from: -1 }];
  for (let b = 1; b <= m; b++) {
    best[b] = { cost: Infinity, from: -1 };
    for (let a = 0; a < b; a++) if (best[a].cost < Infinity && known(low.slice(a, b).replace(/[.:]$/, "")) && best[a].cost + 1 < best[b].cost) best[b] = { cost: best[a].cost + 1, from: a };
  }
  let text = joined;
  if (best[m].cost < Infinity) {
    const parts = [];
    for (let b = m; b > 0; b = best[b].from) parts.unshift(joined.slice(best[b].from, b));
    text = parts.join(" ");
  }
  l.runs = [[text, l.runs[0][1]]];
  l.text = l.plain = text;
  l.caps = isCaps(text);
}

// ---------------------------------------------------------------- Kopf- und Fußzeilen

function rowsOf(page) {
  const rows = [];
  for (const l of page.lines.filter((x) => !x.out).sort((a, b) => a.base - b.base || a.x0 - b.x0)) {
    const r = rows[rows.length - 1];
    if (r && Math.abs(l.base - r.base) < 0.4 * Math.max(l.size, r.size)) { r.lines.push(l); r.size = Math.max(r.size, l.size); }
    else rows.push({ base: l.base, size: l.size, lines: [l] });
  }
  for (const r of rows) { r.lines.sort((a, b) => a.x0 - b.x0); r.text = r.lines.map((l) => l.text).join(" ").replace(/\s+/g, " ").trim(); }
  return rows;
}

/** Alle Zahlen einer Zeile, die Seitenzahlen sein könnten (römische nur am Rand der Zeile). */
function pageNumbers(t) {
  const out = [/^[^\p{L}\d]*(\d{1,5})(?!\d)/u.exec(t), /(?:^|\D)(\d{1,5})[^\p{L}\d]*$/u.exec(t), /(?:^|\D)(\d{1,4})\s*(?:\/|von|of|sur|de|din|di|z|av|van)\s*\d/iu.exec(t)].filter(Boolean).map((m) => +m[1]);
  for (const m of [/^\W*([ivxlcdm]{1,7})(?=\W|$)/i.exec(t), /(?:^|\W)([ivxlcdm]{1,7})\W*$/i.exec(t)]) if (m && roman(m[1])) out.push(roman(m[1]));
  return [...new Set(out)].slice(0, 6);
}

/**
 * Seitenkopf oder -fuß aus zwei bis vier Zeilen, die so dicht stehen wie der Text ("Protokoll der Sitzung / vom 8. Februar / Seite 4 von 5").
 * Er steht Wort für Wort und auf gleicher Höhe auch auf den Nachbarseiten, nur die Seitenzahl zählt weiter. Folien, die sich Zeile für Zeile aufbauen, wiederholen mehr als das.
 */
function headBlocks(pages, body) {
  const need = pages.length <= 6 ? 1 : 2, out = [];
  // "Tag 2 / Frühstück", "Frage 2 / 10 Punkte": Steht auf jeder Seite ein Eintrag, zählt auch seine Überschrift mit den Seiten. Sie bleibt
  const title = (t) => step(t) >= 0 || /^(?:\d{1,3}[.)]\s|(?!(?:page|seite|pagina|página|pag|pág|blatt|folie|slide|sheet|p|s)[\s.])\p{L}+\.?\s+\d)/iu.test(t);
  const like = (a, b) => a && b && Math.abs(a.y - b.y) < 1.6 && (a.text === b.text || (a.plain === b.plain && !title(a.text) && a.no.some((o) => b.no.includes(o))));
  const depth = (a, b) => { let k = 0; while (b && like(a[k], b[k])) k++; return k; };
  for (const top of [true, false]) {
    const all = pages.map((p) => {
      const rows = rowsOf(p);
      if (!top) rows.reverse();
      return Object.assign(rows.slice(0, 7).map((row) => ({ row, y: top ? row.base : p.h - row.base, text: row.text, plain: row.text.replace(/\d+/g, "#"), no: pageNumbers(row.text).map((v) => v - p.no) })), { n: rows.length });
    });
    const found = all.map((rows, i) => {
      const k = [i - 2, i - 1, i + 1, i + 2].map((j) => depth(rows, all[j])).sort((a, b) => b - a)[need - 1], own = rows.slice(0, k);
      return k >= 2 && k <= 4 && rows.n > k && own[k - 1].y < 0.2 * pages[i].h && own.every((r) => r.row.size <= 1.12 * body) && own.some((r) => /\p{L}{3}/u.test(r.text)) ? { p: pages[i], top, key: own[0].plain, rows: own.map((r) => r.row) } : null;
    }).filter(Boolean);
    out.push(...found.filter((f) => found.filter((g) => g.key === f.key).length >= Math.max(need + 1, 0.3 * pages.length)));
  }
  return out;
}

function markFurniture(pages, body, D) {
  const n = pages.length, gone = new Map(), kept = [];                     // gone: Kolumnentitel → Schriftgröße
  let removed = 0;
  const drop = (row) => { for (const l of row.lines) if (!l.out) { l.out = "furniture"; removed++; } };

  const marks = new Map(pages.map((p) => [p, new Set(p.lines.flatMap((l) => l.runs.filter((r, i) => i > 0 && r[1][2] === 1).map((r) => parseInt(r[0], 10))))]));
  // Fußnote statt Fußzeile: beginnt mit einem hochgestellten Zeichen oder einem, das im Text hochgestellt steht
  const isNote = (row, p) => { const m = /^[^\p{L}\d]*(\d{1,3})(?!\d)/u.exec(row.text), r = row.lines[0].runs.find((x) => x[0].trim()); return !!m && /\p{L}/u.test(row.text) && (r?.[1][2] === 1 || marks.get(p).has(+m[1])); };
  const blocks = headBlocks(pages, body);
  // 1) Zeilen, die für sich am oberen oder unteren Rand stehen und auf vielen Seiten auf gleicher Höhe wiederkehren
  for (let pass = 0; pass < 2; pass++) {
    for (const side of ["top", "bottom"]) {
      const cand = [];
      for (const p of pages) {
        const rows = rowsOf(p);
        if (!rows.length) continue;
        const row = side === "top" ? rows[0] : rows[rows.length - 1], next = side === "top" ? rows[1] : rows[rows.length - 2];
        const edge = side === "top" ? row.base < 0.2 * p.h : row.base > 0.8 * p.h;
        const gap = next ? Math.abs(next.base - row.base) : Infinity;
        if (edge && !(side === "bottom" && isNote(row, p)) && row.text.length <= 140 && (gap > 1.28 * D || row.size < 0.93 * body)) cand.push({ p, row, y: side === "top" ? row.base : p.h - row.base });
      }
      cand.sort((a, b) => a.y - b.y);
      for (let i = 0; i < cand.length;) {
        let j = i + 1;
        while (j < cand.length && cand[j].y - cand[j - 1].y < 1.6 && cand[j].y - cand[i].y < 5) j++;
        const group = cand.slice(i, j);
        i = j;
        const offsets = new Map(), keys = new Map();
        for (const c of group) {
          c.numbers = pageNumbers(c.row.text).map((v) => v - c.p.no);
          c.numbers.forEach((o) => add(offsets, o));
        }
        const need = n <= 6 ? 2 : 3;
        // Fehlende Leerseiten oder eingeschobene Tafeln verschieben die Zählung mitten im Buch: jeder Abschnitt darf seinen eigenen Versatz haben
        const steady = (o) => { const P = group.filter((c) => c.numbers.includes(o)).map((c) => c.p.no), a = Math.min(...P), z = Math.max(...P); return P.length >= need && P.length >= 0.5 * group.filter((c) => c.p.no >= a && c.p.no <= z).length; };
        // Überschriften ("5. März", "Psalm 5") zählen höchstens eine Nummer je Seite: Springt die Zählung nach vorn, fehlen leere Seiten. Bleibt sie zurück, muss die Zeile klein und die einzige Seitenzahl sein
        const mid = (o) => { const P = group.filter((c) => c.numbers.includes(o)).map((c) => c.p.no).sort((a, b) => a - b); return P[P.length >> 1]; }, ahead = (o, m) => (o - m) * (mid(o) - mid(m)) > 0;
        const other = (c) => c.p.lines.find((l) => !c.row.lines.includes(l) && PAGE_NUMBER.test(l.text) && (l.base < 0.15 * c.p.h || l.base > 0.85 * c.p.h)), only = (c) => c.row.size < 0.98 * body && !other(c);
        // Chronik: Die Jahreszahlen über den Seiten springen, während die Seitenzahl auf denselben Seiten durchzählt
        const count = (c) => +PAGE_NUMBER.exec(other(c)?.text || "")?.[1] - c.p.no, years = offsets.size > 1 && group.every((c) => /^(?:1\d|20)\d\d$/.test(c.row.text) && count(c) === count(group[0]));
        const good = [...offsets].sort((a, b) => b[1] - a[1]).map(([o]) => o).filter((o, i, A) => i === 0 || (steady(o) && (ahead(o, A[0]) || group.every((c) => !c.numbers.includes(o) || only(c)))));
        for (const c of group) c.off = good.find((o) => c.numbers.includes(o));
        for (const c of group) {
          // Nur die Seitenzahl herausnehmen: "Kapitel 3" steht als Kolumnentitel auf mehreren Seiten, als Überschrift nur einmal
          const m = c.off === undefined ? 0 : offsets.get(c.off), off = c.off;
          c.own = years || c.row.size > 1.12 * body || step(c.row.text) === off + c.p.no;      // Überschrift, deren Nummer nur zufällig mit den Seiten zählt
          c.key = c.row.text.toLowerCase().replace(m >= need && !c.own ? new RegExp(`(^|\\D)${off + c.p.no}(?!\\d)`) : /$^/, "$1#").replace(/[\s|•·–—-]+/g, " ").trim();
          if (c.key.length > 1) add(keys, c.key);
        }
        // Ein Seitenkopf wiederholt sich gleich auf den nächsten Seiten oder die Überschrift davor. "Übung 1" und "Montag" kommen erst wieder, wenn andere dazwischen standen: Überschriften
        const at = new Map();
        for (const c of group) { if (!at.has(c.key)) at.set(c.key, []); at.get(c.key).push(c.p.no); }
        for (const c of group) {
          const to = at.get(c.key).filter((o) => o !== c.p.no).sort((a, b) => Math.abs(a - c.p.no) - Math.abs(b - c.p.no))[0], d = Math.abs(to - c.p.no);
          c.again = d <= 3 || (d > 3 && group.filter((x) => (x.p.no - c.p.no) * (x.p.no - to) < 0).length < 0.3 * (d - 1));
          c.echo = side === "top" && c.key.length > 3 && pages.slice(Math.max(0, c.p.no - 3), c.p.no).some((q) => q.lines.some((l) => !l.out && l.size > 1.1 * c.row.size && normTitle(l.text) === normTitle(c.row.text)));
          if (step(c.row.text) >= 0 && !c.again && !c.echo && !(offsets.get(c.off) >= need)) c.own = true;
        }
        const own = (c) => c.own || (side === "bottom" && (keys.get(c.key) || 0) < 2 && /^\D{0,2}\d{1,3}\D.*\p{L}.*[.!?]["“”»)]*$/u.test(c.row.text));    // Fußnote mit normal gesetzter Zahl
        const unique = group.length >= 3 && group.every((c) => c.row.size >= 0.98 * body) && [...keys.values()].every((v) => v < 2);       // ein Kolumnentitel ist kleiner oder wiederholt sich, Überschriften nie
        const counted = (c) => c.off !== undefined && offsets.get(c.off) >= need && !own(c) && (!unique || PAGE_NUMBER.test(c.row.text));
        const sure = (c) => counted(c) || c.echo || (n >= 3 && c.again && (keys.get(c.key) || 0) >= 2 && !own(c));
        const share = group.filter(sure).length / group.length;
        if (group.length >= need && share >= 0.6) group.forEach((c) => { drop(c.row); if ((keys.get(c.key) || 0) >= 2) gone.set(c.key, Math.max(gone.get(c.key) || 0, c.row.size)); });
        else group.forEach((c) => {
          if ((counted(c) && PAGE_NUMBER.test(c.row.text)) || c.echo || (c.again && (keys.get(c.key) || 0) >= Math.max(3, 0.25 * n))) drop(c.row);
          else { kept.push(c); if (years || (!c.again && ((keys.get(c.key) || 0) > 1 || step(c.row.text) >= 0))) c.row.lines.forEach((l) => { l.head = true; }); }
        });
      }
    }
  }
  for (const c of kept) if (c.row.size <= 1.15 * gone.get(c.key)) drop(c.row);      // derselbe Kolumnentitel, auf einzelnen Seiten etwas versetzt. Deutlich größer ist es die Überschrift, die er wiederholt
  for (const b of blocks) {
    const L = b.rows.flatMap((r) => r.lines), stays = b.p === pages[0] && (b.top || n < 3) && !L.some((l) => l.out);       // auf der ersten Seite bleibt der Kopf stehen (Briefkopf), nur ohne Seitenzahl
    if (!L.some((l) => l.head)) b.rows.filter((r) => !stays || PAGE_NUMBER.test(r.text)).forEach(drop);
  }

  // 2) ganz am Rand: einzelne Seitenzahlen und Zeilen, die auf vielen Seiten gleich sind
  const counts = new Map(), small = new Map(), where = new Map();
  const inMargin = (l, p) => l.base + 0.2 * l.size < MARGIN * p.h || l.base - 0.8 * l.size > (1 - MARGIN) * p.h;
  for (const p of pages) {
    const seen = new Set();
    for (const l of p.lines) if (!l.out && inMargin(l, p)) {
      const k = normKey(l.text);
      seen.add(k);
      where.set(l.text, [...(where.get(l.text) || []), p.no]);
      small.set(k, (small.has(k) ? small.get(k) : true) && l.size < body * 0.92);
    }
    for (const k of seen) add(counts, k);
  }
  const threshold = Math.max(3, Math.floor(0.25 * n));
  for (const p of pages) for (const l of p.lines) {
    if (l.out || !inMargin(l, p)) continue;
    const k = normKey(l.text), c = counts.get(k) || 0;
    if (l.head || (step(l.text) >= 0 && !where.get(l.text).some((o) => o !== p.no && Math.abs(o - p.no) <= 3))) continue;      // "Tag 1", "Tag 2" …: keine Nummer steht auf den nächsten Seiten noch einmal, also Überschriften
    if (PAGE_NUMBER.test(l.text) || (n >= 4 && c >= threshold) || (c >= 2 && small.get(k))) { l.out = "furniture"; removed++; }
  }
  return removed;
}

// ---------------------------------------------------------------- Satzspiegel: linker und rechter Textrand jeder Zeile

function setFrames(pages, body) {
  const isBody = (l) => !l.out && Math.abs(l.size - body) < 0.15 * body && l.text.length >= 20;
  // einspaltig: Ränder über alle geraden bzw. ungeraden Seiten
  const doc = [0, 1].map((odd) => {
    const L = pages.filter((p) => p.no % 2 === odd).flatMap((p) => p.lines.filter(isBody));
    return L.length >= 20 ? edges(L) : null;
  });
  // einspaltige Seite: eigener Rand nur, wenn sie klar vom Rest abweicht (andere Ränder), sonst der Rand des ganzen Buchs
  const frame = (p, B) => {
    const own = B.length >= 10 ? edges(B) : null, both = doc[p.no % 2] || doc[1 - (p.no % 2)];
    return own && (!both || (own.firm && Math.abs(own.right - both.right) > 1.5 * body)) ? own : both || own || edges(p.lines.filter((l) => !l.out));
  };
  // Ränder einer Spalte: nur aus Zeilen, die ganz in ihr stehen, und aus allen Seiten mit denselben Spalten. Im Flattersatz reicht auf einer Seite oft keine Zeile bis an den Rand,
  // und bei den kurzen Zeilen enden leicht zufällig einige an derselben Stelle: Blocksatz ist es nur, wenn kaum eine Zeile weiter reicht
  const own = new Map();
  for (const p of pages) {
    const B = p.lines.filter(isBody);
    p.cols = splitColumns(B, p);
    if (p.cols.length > 1) for (const c of p.cols) { const C = B.filter((l) => inColumn(l, c) && l.x0 > c.from - 3 && l.x1 < c.to + 3); own.set(c, C.length >= 4 ? C : B); Object.assign(c, edges(own.get(c), 0.2)); }
  }
  const split = pages.filter((p) => p.cols.length > 1), groups = [];
  for (const p of split) { const g = groups.find(([q]) => q.cols.length === p.cols.length && q.cols.every((c, i) => Math.abs(c.left - p.cols[i].left) < 2)); if (g) g.push(p); else groups.push([p]); }
  for (const g of groups) g[0].cols.forEach((_, i) => { const { right } = edges(g.flatMap((p) => own.get(p.cols[i])), 0.2); for (const p of g) if (!p.cols[i].firm) p.cols[i].right = Math.max(p.cols[i].right, right); });
  if (split.length) for (const p of pages) if (p.cols.length < 2) { const B = p.lines.filter(isBody); if (!fullLines(B, frame(p, B).right)) p.cols = borrowColumns(p, B, split) || p.cols; }
  for (const p of pages) {
    const L = p.lines.filter((l) => !l.out);
    const B = L.filter(isBody);
    if (p.cols.length > 1) {
      for (const l of L) l.col = 0;
      // Letzte, kurze Zeile einer Bildunterschrift oder Zusammenfassung über die ganze Breite: direkt darunter, gleich gesetzt, und danach kommt ein größerer Abstand
      const endsBlock = (l) => L.some((a) => a.col === -1 && l.base > a.base && l.base - a.base < 1.5 * l.size && Math.abs(a.size - l.size) < 0.3 && (Math.abs(a.x0 - l.x0) < 3 || (LABEL.test(a.text) && l.x0 > a.x0 && l.x0 - a.x0 < 8 * l.size))
        && !L.some((n) => n !== l && n.base > a.base + 1 && n.base - l.base < 1.2 * (l.base - a.base) && n.x0 < l.x1 + 3 * l.size && n.x1 > l.x0));
      for (const l of [...L].sort((a, b) => a.base - b.base)) {
        const across = p.cols.slice(1).some((x) => (l.x0 < x.from - 3 && l.x1 > x.from + 3) || Math.abs(l.x0 + l.x1 - 2 * x.from) < l.size)           // Titelzeile über beide Spalten oder Seitenzahl in der Mitte; ihre kürzere Folgezeile gehört dazu
          || (Math.abs(l.size - body) > 0.12 * body && L.some((a) => a.col === -1 && a.base < l.base && l.base - a.base < 1.6 * l.size && Math.abs(a.size - l.size) < 0.4 && a.bold === l.bold && Math.abs(a.x0 - l.x0) < 3))
          || endsBlock(l);
        const c = across ? null : p.cols.find((x) => inColumn(l, x));
        l.col = c ? p.cols.indexOf(c) : -1;
        l.colL = c ? c.left : Math.min(...p.cols.map((x) => x.left));
        l.colR = c ? c.right : Math.max(...p.cols.map((x) => x.right));
      }
    } else {
      const e = frame(p, B);
      for (const l of L) { l.col = 0; l.colL = e.left; l.colR = Math.max(e.right, 0); }
      if (p.web) putBack(p);
    }
  }
}

/**
 * Browser drucken alles mit position: relative (oft Überschriften) erst nach dem übrigen Text der Seite.
 * Einspaltige Seite: Zeilen, die aus der Reihe fallen und allein auf ihrer Höhe stehen, kommen an ihren Platz.
 */
function putBack(p) {
  const L = p.lines.filter((l) => !l.out), len = L.map(() => 1), from = L.map(() => -1);
  const over = (l, A) => !A.length || Math.min(l.x1, Math.max(...A.map((a) => a.x1))) > Math.max(l.x0, Math.min(...A.map((a) => a.x0)));      // darüber oder darunter, nicht links oder rechts davon
  L.forEach((l, i) => { for (let j = 0; j < i; j++) if (L[j].base <= l.base + 0.5 && len[j] + 1 > len[i] && over(l, [L[j]])) { len[i] = len[j] + 1; from[i] = j; } });
  const flow = new Set();                                                 // längste Folge, die nach unten läuft: der Fließtext
  for (let i = len.indexOf(Math.max(...len)); i >= 0; i = from[i]) flow.add(L[i]);
  const F = L.filter((l) => flow.has(l)), beside = (l) => F.some((a) => a.base - a.size < l.base && l.base - l.size < a.base);
  const inside = (l) => over(l, F.filter((a) => a.base <= l.base).slice(-4)) && over(l, F.filter((a) => a.base > l.base).slice(0, 4));       // eine Seitenleiste steht neben dem Fließtext und bleibt, wo sie ist
  const astray = (l) => { const i = L.indexOf(l), next = L.find((a, k) => k > i && flow.has(a)); return L.slice(0, i).some((a) => flow.has(a) && a.base > l.base + 0.5) || (next && next.base < l.base - 0.5); };
  const groups = [];                                                      // Zeilen, die direkt untereinander stehen, bleiben zusammen (Block neben der Anschrift)
  L.forEach((l, i) => { if (flow.has(l)) return; const g = groups[groups.length - 1]; if (g && g.end === i - 1 && Math.abs(l.base - L[g.end].base) < 2.2 * l.size) g.push(l); else groups.push([l]); groups[groups.length - 1].end = i; });
  const lost = groups.filter((g) => !g.some(beside) && g.every(inside)).flat().filter((l) => astray(l) && /[\p{L}\p{N}]/u.test(l.text));
  if (!lost.length || lost.length > 0.5 * L.length) return;
  for (const l of lost) {
    p.lines.splice(p.lines.indexOf(l), 1);
    let at = p.lines.findIndex((a) => flow.has(a) && a.base > l.base), top;
    if (at < 0) at = p.lines.length;
    for (top = at; top > 0 && !flow.has(p.lines[top - 1]); top--);         // Kästen (float) druckt der Browser zuerst: Was darüber steht, kommt davor
    p.lines.splice(p.lines.slice(top, at).every((a) => a.out || a.base > l.base) ? top : at, 0, l);
    flow.add(l);
  }
}

function edges(lines, beyond = 1) {
  if (!lines.length) return { left: 0, right: 0, firm: false };
  const right = mode(lines.map((l) => l.x1), 2.5), left = mode(lines.map((l) => l.x0), 2.5);
  const firm = right.share >= 0.2 && right.count >= 4 && lines.filter((l) => l.x1 > right.value + 3).length <= beyond * lines.length;      // Blocksatz: viele Zeilen enden an derselben Stelle
  return { left: left.value, right: firm ? right.value : percentile(lines.map((l) => l.x1), 0.97), firm };
}

const inColumn = (l, c) => (l.x0 + l.x1) / 2 > c.from && (l.x0 + l.x1) / 2 < c.to && l.x1 - l.x0 < (c.to - c.from) * 1.08;

/** Blocksatz: Viele Zeilen beginnen und enden an denselben Stellen. Nebeneinander liegende Rahmen sind Spalten. */
function justifiedColumns(lines, page) {
  const found = [];
  let rest = lines;
  while (rest.length >= 6 && found.length < 6) {
    const r = mode(rest.map((l) => l.x1), 2.5);
    if (r.count < 6 || r.count < 0.08 * lines.length) break;
    const left = mode(rest.filter((l) => Math.abs(l.x1 - r.value) <= 2.5).map((l) => l.x0), 2.5).value;
    const own = rest.filter((l) => l.x1 <= r.value + 2.5 && l.x0 >= left - 2.5);
    found.push({ left, right: r.value, n: own.length });
    rest = rest.filter((l) => !own.includes(l) && Math.abs(l.x1 - r.value) > 2.5);
  }
  const cols = [];
  for (const f of found.sort((a, b) => b.n - a.n)) if (f.right - f.left > 0.14 * page.w && cols.every((c) => f.left > c.right || f.right < c.left)) cols.push(f);
  if (cols.length < 2 || Math.min(...cols.map((c) => c.right - c.left)) < 0.5 * Math.max(...cols.map((c) => c.right - c.left))) return null;
  cols.sort((a, b) => a.left - b.left);
  const cuts = cols.slice(1).map((c, i) => (cols[i].right + c.left) / 2), bounds = [0, ...cuts, page.w];
  return cols.map((c, i) => ({ from: bounds[i], to: bounds[i + 1] }));
}

/** Sucht senkrechte Lücken, durch die (fast) keine Zeile läuft. */
function splitColumns(lines, page) {
  const whole = [{ from: 0, to: page.w }];
  if (lines.length < 14) return whole;
  const justified = justifiedColumns(lines, page), covered = coveredColumns(lines);
  if (justified && justified.length > covered.length) return justified;      // im Flattersatz enden manchmal zufällig genug Zeilen an derselben Stelle, dann fehlt hier eine Spalte
  const step = 2, cover = new Array(Math.ceil(page.w / step) + 1).fill(0);
  for (const l of lines) for (let x = Math.max(0, Math.floor(l.x0 / step)); x <= Math.min(cover.length - 1, Math.floor(l.x1 / step)); x++) cover[x]++;
  const x0 = Math.min(...lines.map((l) => l.x0)), x1 = Math.max(...lines.map((l) => l.x1));
  const cuts = [];
  for (let i = Math.max(0, Math.floor((x0 + 0.18 * (x1 - x0)) / step)); i < cover.length && i * step < x1 - 0.18 * (x1 - x0); i++) {      // nur auf der Seite: Ein verirrtes Textstück kann Millionen Punkt weit draußen enden
    if (cover[i] > 0.06 * lines.length) continue;
    let j = i;
    while (cover[j] <= 0.06 * lines.length && j * step < x1) j++;
    const mid = ((i + j - 1) / 2) * step, L = lines.filter((l) => l.x1 < mid + 3).length, R = lines.filter((l) => l.x0 > mid - 3).length;
    if ((j - i) * step >= 6 && L >= 0.18 * lines.length && R >= 0.18 * lines.length) cuts.push(between(lines, Math.min(...lines.filter((l) => l.x0 > mid - 3).map((l) => l.x0)), mid));
    i = j;
  }
  if (covered.length > cuts.length) cuts.splice(0, cuts.length, ...covered);
  if (!cuts.length) return whole;
  const bounds = [0, ...cuts, page.w];
  return bounds.slice(1).map((to, i) => ({ from: bounds[i], to }));
}

/** Mitte der Lücke links von einer Spalte, die bei start beginnt: Im Flattersatz reichen einzelne Zeilen fast bis zu ihr. */
const between = (lines, start, mid) => { const ends = lines.filter((l) => l.x1 < start - 3).map((l) => l.x1); return ends.length ? (start + Math.max(...ends)) / 2 : mid; };

/**
 * Flattersatz mit einer langen Bildunterschrift, Tabelle oder Zusammenfassung über die ganze Breite: Die Lücke ist nicht leer, aber rechts von ihr beginnen viele Zeilen an derselben Stelle.
 * Spalten sind es nur, wenn sie nebeneinander stehen und Fließtext enthalten. Listen, Lebensläufe, Verzeichnisse und Tabellen sind das nicht.
 */
function coveredColumns(lines) {
  const left = Math.min(...lines.map((l) => l.x0)), width = Math.max(...lines.map((l) => l.x1)) - left;
  const starts = [];
  let rest = lines.filter((l) => l.x0 > left + 0.18 * width && l.x0 < left + 0.82 * width);
  while (rest.length > 3) {
    const { value } = mode(rest.map((l) => l.x0), 2.5), at = rest.filter((l) => Math.abs(l.x0 - value) <= 2.5), start = Math.min(...at.map((l) => l.x0));
    rest = rest.filter((l) => !at.includes(l));
    const over = lines.filter((l) => l.x0 < start - 3 && l.x1 > start - 6);
    if (at.length > 2 && over.length < 0.65 * lines.length && over.filter((l) => l.x1 < start + 3).length < 2 && starts.every((x) => Math.abs(x - start) > 0.12 * width)) starts.push(start);      // knapp daneben: eingerückte erste Zeilen derselben Spalte
  }
  starts.sort((a, b) => a - b);
  const cols = [left, ...starts].map((x, i) => lines.filter((l) => l.x0 > x - 3 && l.x1 < (starts[i] ?? Infinity) - 6));
  const beside = (A, B) => { const [few, many] = A.length < B.length ? [A, B] : [B, A]; return few.filter((l) => many.some((o) => Math.abs(o.base - l.base) < 0.7 * l.size)).length >= 0.5 * few.length; };
  return starts.length && cols.every((c, i) => c.length > 4 && fullLines(c) && (!i || (beside(cols[i - 1], c) && !sameRows(cols[i - 1], c)))) ? starts.map((x) => between(lines, x)) : [];
}

/** Fließtext: Fast jede Zeile ohne Satzende ist voll, das nächste Wort hätte nicht mehr gepasst. Und er geht oft klein weiter, Zutaten und Verzeichnisse beginnen jede Zeile groß oder mit einer Zahl. */
function fullLines(lines, right = Math.max(...lines.map((l) => l.x1))) {
  const L = [...lines].sort((a, b) => a.base - b.base), open = L.map((l, i) => [l, L[i + 1]]).filter(([a, b]) => b && b.base - a.base > 0.8 * a.size && b.base - a.base < 2 * a.size && !ended(a));
  return open.length >= 2 && open.filter(([, b]) => /^[^\p{L}\p{N}]*[\p{Ll}\p{Lo}]/u.test(b.text)).length >= 0.25 * open.length
    && open.filter(([a, b]) => /[-\u2010\u00ad]$/.test(a.text) || right - a.x1 < b.firstWord + 0.6 * a.size).length >= 0.8 * open.length;
}

/** Tabelle ohne Linien: Die Einträge beginnen links und rechts auf derselben Höhe. */
function sameRows(A, B) {
  const tops = (C) => { const L = [...C].sort((a, b) => a.base - b.base), gaps = L.slice(1).map((l, i) => l.base - L[i].base), pitch = percentile(gaps, 0.25); return L.slice(1).filter((l, i) => gaps[i] > 1.2 * pitch).map((l) => l.base); };
  const [few, many] = [tops(A), tops(B)].sort((a, b) => a.length - b.length);
  return few.length > 1 && few.filter((y) => many.some((z) => Math.abs(y - z) < 2)).length >= 0.7 * few.length;
}

/** Letzte Seite, nur links beschrieben, oder ein kurzer Rest unter einem Bild: Stehen die Zeilen in den Spalten einer benachbarten Seite und sind sie dort voll, gelten deren Spalten auch hier. */
function borrowColumns(p, lines, split) {
  const away = (q) => Math.abs(q.no - p.no), near = split.filter((q) => Math.abs(q.w - p.w) < 2 && away(q) < 4).sort((a, b) => away(a) - away(b));
  const fits = (l, c) => l.x0 > c.left - 3 && l.x0 < c.left + 0.4 * (c.right - c.left) && l.x1 < c.to;
  const q = near.find(({ cols, no }) => {
    const own = lines.filter((l) => !cols.slice(1).some((c) => l.x0 < c.from - 3 && l.x1 > c.from + 3));       // ohne die Zeilen über die ganze Breite
    return own.length >= 0.5 * lines.length && own.filter((l) => cols.some((c) => fits(l, c))).length >= 0.9 * own.length && cols.some((c) => { const C = own.filter((l) => fits(l, c)); return fullLines(C, c.right) || (own.length < 4 && no === p.no - 1 && C.some((l) => l.x1 - l.x0 > 0.8 * (c.right - c.left))); });
  });
  return q && q.cols.map((c) => ({ ...c }));
}

/** Hätte das erste Wort der nächsten Zeile noch gepasst? Dann war der Umbruch gewollt. */
function brokeOnPurpose(a, b) {
  if (/[-\u2010\u00ad]$/.test(a.text)) return false;
  const room = (a.edge ?? a.colR) - a.x1;
  return room > b.firstWord + 0.6 * a.size && room > 0.06 * (a.colR - a.colL);
}

const ended = (l) => SENTENCE_END.test(l.plain);

// ---------------------------------------------------------------- Gedrucktes Inhaltsverzeichnis

/** Findet es, nimmt es aus dem Text (Seitenzahlen gibt es am Kindle nicht) und merkt sich die Kapiteltitel. */
function readContents(pages, body) {
  const entries = [];
  let used = 0;
  const limit = Math.min(pages.length, Math.max(8, Math.min(30, Math.ceil(pages.length * 0.2))));
  for (let i = 0; i < limit; i++) {
    const rows = rowsOf(pages[i]);
    const at = rows.findIndex((r) => TOC_TITLE.test(r.text));
    if (at < 0) continue;
    for (let j = i, from = at; j < Math.min(pages.length, i + 12); j++, from = -1) {
      const R = (j === i ? rows : rowsOf(pages[j])).slice(from + 1);
      const hits = R.map((r) => TOC_ENTRY.exec(r.text));
      const last = hits.reduce((a, h, k) => (h ? k : a), -1), count = hits.filter(Boolean).length;
      if (count < (j === i ? 3 : 2) || count < 0.4 * (last + 1)) { if (j === i) from = -2; break; }
      const E = R.filter((_, k) => hits[k]), left = Math.min(...E.map((r) => r.lines[0].x0)), right = Math.max(...E.map((r) => r.lines[r.lines.length - 1].x1));
      let open = "";
      R.slice(0, last + 1).forEach((r, k) => {
        r.lines.forEach((l) => { l.out = "toc"; });
        const h = hits[k];
        if (!h) {
          // lange Zeile ohne Seitenzahl: Der Eintrag geht darunter weiter. Kurze: Überschrift eines Teils.
          if (r.lines[r.lines.length - 1].x1 > right - 0.3 * (right - left)) open = (open + " " + r.text).trim();
          else if (/\p{L}{3}/u.test(r.text)) { entries.push({ key: normTitle(open + r.text), level: 1, num: 0, head: true }); open = ""; }
          return;
        }
        const title = (open + " " + h[1]).replace(/[\s.·…_]+$/, "").trim(), num = /^\d/.test(h[2]) ? +h[2] : 0;
        const depth = (/^(\d+(?:\.\d+)*)\.?\s/.exec(title)?.[1].split(".").length || 0) || 1 + Math.min(2, Math.round((r.lines[0].x0 - left) / (1.2 * body)));
        const main = CHAPTER.test(title) || SECTION.test(title) || (isCaps(title) && !/^[§\d]/.test(title));
        entries.push({ key: normTitle(title), level: Math.min(3, depth), num, main });
        open = "";
      });
      if (j === i) rows[at].lines.forEach((l) => { l.out = "toc"; });
      used++;
      if (last < R.length - 1) break;                                      // danach beginnt schon wieder Text
    }
    if (!used) used = plainContents(pages, i, rows, at, entries);
    if (used) break;
  }
  if (entries.filter((e) => e.head).length >= 2) entries.forEach((e) => { if (!e.head) e.level = e.main ? 1 : Math.min(3, e.level + 1); });
  return { entries, pages: used };
}

function plainContents(pages, i, rows, at, entries) {
  const bare = (t) => normTitle(t).replace(/^0+/, "");                     // "01. Titel" im Verzeichnis, "1. TITEL" im Buch
  const later = (from) => new Set(pages.slice(from).flatMap((p) => p.lines.filter((l) => !l.out).map((l) => bare(l.plain))));
  let used = 0;
  for (let j = i; j < Math.min(pages.length, i + 8); j++) {
    const R = j === i ? rows.slice(at + 1) : rowsOf(pages[j]), known = later(j + 1);
    const hits = R.map((r) => { const k = bare(r.text); return k.length >= 5 && known.has(k); });
    const last = hits.lastIndexOf(true), count = hits.filter(Boolean).length;
    if (count < (j === i ? 4 : 3) || count < 0.5 * (last + 1)) break;
    R.slice(0, last + 1).forEach((r, k) => {
      r.lines.forEach((l) => { l.out = "toc"; });
      if (hits[k]) entries.push({ key: bare(r.text), level: CHAPTER.test(r.text) ? 1 : 2, num: 0 });
    });
    if (j === i) rows[at].lines.forEach((l) => { l.out = "toc"; });
    used++;
    if (last < R.length - 1) break;
  }
  return used;
}

/** Lesezeichen der PDF (genau) und gedrucktes Inhaltsverzeichnis (nach Titel) zusammen. */
function mergeOutlines(bookmarks, entries) {
  const known = new Set([...bookmarks.values()].flat().map(([k]) => k));
  return { byPage: bookmarks, titles: entries.filter((e) => e.key.length >= 3 && !known.has(e.key)), hasBookmarks: known.size >= 3 };
}

// ---------------------------------------------------------------- Fußnoten

/** Maßeinheit vor einer Hochzahl: m², kg/m³, 144 in², m/s² (aber nicht "Kants²", "in den 1960s²", "she believed in²") */
const UNIT = /(?:^|[^\p{L}'’])(?:[kcdmµμ]?m|ft|yd)$|(?:\d\s?|\/\s?|\bper )(?:in|mi)$|[/·⋅]\s?s$/u;

/** Kleingedrucktes am Seitenende, das mit einem Zeichen beginnt, das auch im Text steht. */
function collectNotes(pages, body, lead) {
  const notes = new Map(), raised = (l) => { const r = l.runs.find((x) => x[0].trim()); return (r?.[1][2] === 1 && /^\s*(\d{1,3}|[*†‡§¶]{1,4})[.)]?\s*$/.exec(r[0])?.[1]) || ""; };
  let id = 0, openNote = null;
  for (const p of pages) {
    const groups = p.cols.length > 1 ? [...p.cols.keys(), -1].map((c) => p.lines.filter((l) => !l.out && l.col === c)) : [p.lines.filter((l) => !l.out)];
    let carried = false;
    for (const G of groups) {
      const L = [...G].sort((a, b) => a.base - b.base);
      let k = L.length;
      while (k > 0 && L[k - 1].size <= 0.94 * body) k--;
      for (let i = k - 1; i > 0 && L[i].base > 0.4 * p.h; i--) {           // so groß wie der Text gesetzt: Nach einer Lücke beginnt die Zeile mit einem hochgestellten Zeichen, das weiter oben im Text steht
        if (L[i].base - L[i - 1].base < 1.25 * lead(L[i].size)) continue;
        const m = raised(L[i]);
        if (!m || !L.slice(0, i).some((l) => l.runs.some((q, j) => j > 0 && q[1][2] === 1 && q[0].trim() === m))) break;
        k = i;
      }
      if (k === L.length || !L.slice(0, k).some((l) => l.size > 0.94 * body)) continue;    // nichts Kleines unten oder Seite ganz klein gesetzt
      const region = L.slice(k), refs = p.lines.filter((l) => !region.includes(l) && !l.out);
      const mark = (l) => {
        const first = l.runs.find((r) => r[0].trim());
        const m = first?.[1][2] === 1 ? /^\s*(\d{1,3}|[*†‡§¶]{1,4})[.)]?\s*$/.exec(first[0]) : null;
        const m2 = m || /^\s*(\d{1,3}|[*†‡§¶]{1,4})[.)]?\s+(?=\S)/.exec(l.text);
        if (!m2) return "";
        return refs.some((r) => r.runs.some((q) => q[1][2] === 1 && q[0].trim() === m2[1])) ? m2[1] : "";
      };
      const marks = region.map(mark), links = [];
      // Jeder Verweis im Text gehört zu einer Fußnote, hochgestellte Zeichen zuerst: Eine Zeile, die nur mit einer Zahl beginnt ("… for more than / 10 seconds.", Zeilennummern im Code), bekommt keinen und gehört zur Zeile darüber
      for (const i of [...marks.keys()].filter((k) => marks[k]).sort((a, b) => !raised(region[a]) - !raised(region[b]) || a - b)) {
        // "24 m²" ist kein Fußnotenzeichen – außer es gibt kein anderes: Eine Fußnote ohne Verweis ginge verloren
        const at = (unit) => refs.flatMap((r) => r.runs.filter((q, k) => q[1][2] === 1 && !q[2] && q[0].trim() === marks[i] && (unit || !/^[234]$/.test(marks[i]) || !UNIT.test(r.runs[k - 1]?.[0] || ""))))[0];
        links[i] = at() || at(true);
        if (links[i]) links[i][2] = true; else marks[i] = "";
      }
      let s = marks.findIndex(Boolean);
      if (s < 0) {
        if (openNote && !carried && !region.some((l) => l.size > 0.94 * body)) { s = region.length; }
        else {                                                             // Kleingedrucktes ohne Zeichen: Der Text darüber läuft danach weiter
          if (region.length <= 14 && region[0].base - L[k - 1].base > 1.25 * L[k - 1].size) region.forEach((l) => { l.low = true; });
          continue;
        }
      }
      if (s > 0 && openNote && !carried) {                                 // Rest einer langen Fußnote der vorigen Seite
        region.slice(0, s).forEach((l) => { l.out = "note"; openNote.lines.push(l); });
        carried = true;
      }
      let cur = null;
      for (let i = s; i < region.length; i++) {
        const l = region[i];
        if (marks[i]) {
          cur = { id: ++id, mark: marks[i], page: p.no, lines: [] };
          notes.set(cur.id, cur); links[i][2] = cur.id;
          stripMark(l, cur.mark);
        }
        if (cur) { l.out = "note"; cur.lines.push(l); }
      }
      if (cur) openNote = cur;
    }
    // Eine Fußnote läuft nur weiter, wenn ihre letzte Zeile voll ist und der Satz nicht endet
    if (openNote && (openNote.lines.length && (ended(openNote.lines[openNote.lines.length - 1]) || openNote.lines[openNote.lines.length - 1].page < p.no))) openNote = null;
  }
  return notes;
}

function stripMark(l, mark) {
  let left = mark.length;
  for (const r of l.runs) {
    if (!left) break;
    const t = r[0].replace(/^\s+/, ""), take = Math.min(left, t.length);
    r[0] = t.slice(take); left -= take;
  }
  l.runs = l.runs.filter((r) => r[0]);
  if (l.runs.length) l.runs[0][0] = l.runs[0][0].replace(/^[.)]?\s*/, "");
}

export function noteText(note, words) {
  const para = new Para("p", note.page);
  for (const l of note.lines) para.addLine(l, words);
  return para;
}

// ---------------------------------------------------------------- Eine Seite

function pageItems(p, ctx) {
  const { body, lead, words } = ctx;
  const lines = p.lines.filter((l) => !l.out);
  const items = [];
  if (p.picture) return [["page", p.no]];                                  // Grafikseite: als Bild
  const pics = [...(p.keep || [])].sort((a, b) => (Math.abs(a.bbox[1] - b.bbox[1]) > 6 ? a.bbox[1] - b.bbox[1] : a.bbox[0] - b.bbox[0]));
  const flushPics = (y) => { while (pics.length && pics[0].bbox[1] < y) items.push(["pic", pics.shift()]); };

  if (isDisplayPage(p, lines, ctx)) {                                      // Titelei, Widmung, Impressum: Zeilen lassen
    items.push(["break"]);
    let prev = null, last = null;                                          // letzter Absatz; dahinter kann schon das Logo stehen, das neben der Zeile beginnt
    for (const l of lines) {
      flushPics(l.base - l.size);
      const para = new Para(centered(l, body) ? "mid" : "line", l.page);
      para.big = l.size >= 1.25 * body ? (l.size >= 1.7 * body ? 2 : 1) : 0;
      para.space = !!prev && l.base - prev.base > 1.7 * lead(Math.min(l.size, prev.size));
      if (prev && !brokeOnPurpose(prev, l) && Math.abs(prev.size - l.size) < 0.6 && !para.space && !centered(l, body)) last.addLine(l, words);
      else { para.addLine(l, words); items.push(["para", last = para]); }
      prev = l;
    }
    flushPics(Infinity);
    items.push(["break"]);
    return items;
  }

  dropCaps(lines, ctx);
  const L = lines.filter((l) => !l.out);
  // Abstand nach oben und unten innerhalb der Spalte
  L.forEach((l, i) => {
    l.flow = L;
    const a = L[i - 1], b = L[i + 1];
    l.above = a && a.col === l.col && a.base < l.base ? l.base - a.base : Infinity;
    l.below = b && b.col === l.col && b.base > l.base ? b.base - l.base : Infinity;
  });

  ctx.split = p.cols?.length > 1; ctx.slide = p.w > p.h;
  // Text, der links um ein Bild fließt, endet am Bild und nicht am Seitenrand: Maßstab ist dann die längste Zeile daneben, wenn (fast) alle bis dorthin reichen.
  // Nur Fließtext, er geht oft klein weiter. Zutaten, Steckbriefe und Verse neben einem Bild beginnen jede Zeile groß oder mit einer Zahl und behalten ihre Zeilen
  const goesOn = (a, b) => a && b && L[L.indexOf(a) + 1] === b && b.base > a.base && b.base - a.base < 1.3 * lead(a.size) && Math.abs(a.size - b.size) < 0.6 && a.bold === b.bold;
  for (const { bbox: [x, top, , bottom] } of p.keep || []) {
    const near = L.filter((l) => l.x0 < x && l.x1 < x + 3 && x < l.colR && l.base > top && l.base < bottom + 2 * l.size), parts = [];
    for (const l of near) if (goesOn(parts[parts.length - 1]?.slice(-1)[0], l)) parts[parts.length - 1].push(l); else parts.push([l]);
    const below = (g) => { const last = g[g.length - 1], next = L[L.indexOf(last) + 1]; return goesOn(last, next) ? next : null; };      // der Absatz läuft unter dem Bild weiter
    const open = (g) => g.map((l, i) => [l, g[i + 1] || below(g)]).filter(([l, n]) => n && !ended(l) && !BULLET.test(n.text));                  // Zeilen ohne Satzende, dazu die nächste
    const small = (o) => o.filter(([, n]) => /^[^\p{L}\p{N}]*\p{Ll}/u.test(n.text)).length;
    for (const g of [near, ...parts]) {
      const o = open(g), edge = Math.max(...g.map((l) => l.x1)), few = (below(g) || g.some(ended)) && !o.some(([, n]) => /^\d/.test(n.text));      // nur eine, zwei Zeilen: vorsichtiger
      if (!o.length || !(o.length > 2 || few) || small(o) < 0.25 * o.length || o.filter(([l, n]) => edge - l.x1 < n.firstWord + 0.6 * l.size).length < 0.8 * o.length) continue;
      if (o.reduce((s, [l]) => s + l.text.length, 0) <= 25 * o.length || isVerse(g, ctx)) continue;
      for (const q of g === near ? parts : [g]) if (open(q).length < 2 || small(open(q))) q.forEach((l) => { l.edge = Math.min(l.edge ?? l.colR, edge); });
    }
  }
  for (const block of makeBlocks(L, ctx)) {
    flushPics(block[0].base - block[0].size);
    items.push(...blockParas(block, ctx));
  }
  flushPics(Infinity);
  return items;
}

const centered = (l, body) => {
  const a = l.x0 - l.colL, b = l.colR - l.x1;
  return a > 1.1 * body && b > 1.1 * body && Math.abs(a - b) < Math.max(1.2 * body, 0.06 * (l.colR - l.colL));
};

function isDisplayPage(p, lines, ctx) {
  if (!lines.length || lines.length > 26 || ctx.n < 4 || p.tables?.length) return false;
  const chars = lines.reduce((s, l) => s + l.text.length, 0);
  let full = 0;                                                            // aufeinanderfolgende volle Zeilen = Fließtext
  for (let i = 1; i < lines.length; i++) if (Math.abs(lines[i].size - ctx.body) < 0.12 * ctx.body && !brokeOnPurpose(lines[i - 1], lines[i]) && lines[i - 1].text.length > 30) full++;
  if (full >= 2 || chars > 900) return false;
  if (lines.some((l) => CHAPTER.test(l.plain)) && lines.length > 3) return false;
  // Folien, Rezepte, Gedichte: Auf anderen Seiten steht oben dieselbe Art Überschrift an derselben Stelle. Das ist keine Titelei
  const top = lines[0], twin = (q) => { const l = q !== p && q.lines.find((x) => !x.out); return l && l.bold === top.bold && Math.abs(l.size - top.size) < 0.4 && Math.abs(l.base - top.base) < 0.8 * ctx.body; };
  if (lines.length > 2 && (top.bold || top.size > 1.12 * ctx.body) && ctx.pages.filter(twin).length >= 2) return false;
  const mid = lines.filter((l) => centered(l, ctx.body)).length;
  const early = p.no < 8 && !ctx.pages.slice(0, p.no).some((q) => q.lines.filter((l) => !l.out).length > 26);
  return (early && (p.no < 2 || lines.length > 2)) || (mid >= 0.7 * lines.length && lines.length <= 12 && (early || p.no >= ctx.n - 3));
}

/** Großer Anfangsbuchstabe über mehrere Zeilen: gehört zum ersten Wort. */
function dropCaps(lines, ctx) {
  lines.forEach((c, i) => {
    if (c.size < 1.7 * ctx.body || !/^[„“"«»‚'‹›]?\p{L}['’]?$/u.test(c.text)) return;
    const beside = lines.filter((l) => l !== c && !l.out && l.size < 0.75 * c.size && l.x0 > c.x0 + 0.25 * c.size && l.x0 < c.x1 + 2.2 * ctx.body && l.base > c.base - 1.05 * c.size && l.base < c.base + 0.35 * ctx.body);
    if (!beside.length) return;
    const first = beside.reduce((a, b) => (b.base < a.base ? b : a));
    const next = (/^[\p{L}\p{N}]+/u.exec(first.text) || [""])[0].toLowerCase(), letter = c.text.replace(/^[^\p{L}]/u, "");
    const alone = /^[aioàéôoô]$/i.test(letter) && ctx.words.has(letter.toLowerCase()) && !ctx.words.has((letter + next).toLowerCase()) && ctx.words.has(next);   // "A man", aber "Alice" – und nie in einer Sprache, in der der Buchstabe kein Wort ist ("Alles", "Ich")
    first.runs = [[c.text + (alone ? " " : ""), first.runs[0][1]], ...first.runs];
    first.text = c.text + (alone ? " " : "") + first.text;
    first.plain = c.text + (alone ? " " : "") + first.plain;
    beside.forEach((l) => { l.x0 = c.x0; });
    c.out = "cap";
  });
}

function makeBlocks(lines, ctx) {
  const blocks = [];
  let cur = [], quoteEnd = -1;
  // Zitat in normaler Schriftgröße: ein Absatz, der links und rechts eingerückt ist und Abstand zu den anderen hat
  const quoted = (i) => {
    const before = lines[i - 1];
    if (before && !ended(before) && !/[:;,–—-]$/.test(before.text) && !brokeOnPurpose(before, lines[i])) return -1;          // mitten im Satz beginnt kein Zitat
    let k = i;
    while (lines[k + 1]?.col === lines[i].col && Math.abs(lines[k + 1].x0 - lines[i].x0) < 2 && lines[k + 1].base > lines[k].base && lines[k + 1].base - lines[k].base < 1.2 * ctx.lead(lines[k].size)) k++;
    const run = lines.slice(i, k + 1), right = Math.max(...run.map((l) => l.x1)), next = run.slice(1);
    const prose = run.length > 2 && !run.some((l) => MARK.test(l.text) || BULLET.test(l.text) || /\S = \S|[{}]$|^[#$/]/.test(l.text)) && run.filter((l) => l.text.endsWith(';')).length < 0.3 * run.length && right - run[0].x0 > 0.55 * (run[0].colR - run[0].colL) && next.filter((l) => /^[^\p{L}]*\p{Ll}/u.test(l.text)).length >= 0.25 * next.length
      && next.every((l, n) => /[-\u2010\u00ad]$/.test(run[n].text) || right - run[n].x1 < l.firstWord + 0.6 * l.size);      // jede Zeile ist voll: Fließtext, kein Gedicht, keine Liste, kein Programmtext
    return prose && isQuote(run, ctx) ? k : -1;
  };
  for (const [i, l] of lines.entries()) {
    const p = cur[cur.length - 1];
    if (p) {
      const overlap = Math.min(l.x1, p.x1) - Math.max(l.x0, p.x0);
      const gap = l.base - p.base, normal = ctx.lead(Math.max(l.size, p.size));
      const shift = Math.abs(l.x0 - p.x0) > 0.9 * ctx.body, other = Math.abs(l.size - p.size) >= 0.5;
      const spaced = gap > 1.2 * normal, end = spaced ? quoted(i) : -1;
      if (spaced && ((other && shift) || (quoteEnd === i - 1 ? shift || end < 0 : end > 0 && (shift || cur.some((q) => l.x0 - q.x0 > 0.9 * ctx.body))))) { blocks.push(cur); cur = []; }          // Zitat, Bildunterschrift
      else if (l.base < p.base - 2 || l.col !== p.col || gap > 2.1 * normal || (overlap < -2 && Math.abs(gap) > 0.4 * l.size) || Math.abs(l.size - p.size) > 0.14 * ctx.body) { blocks.push(cur); cur = []; }
      if (end > 0) quoteEnd = end;
    }
    if (!cur.length) quoteEnd = Math.max(quoteEnd, quoted(i));                   // Zitat gleich nach einer Überschrift oder oben auf der Seite
    cur.push(l);
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}

function blockParas(lines, ctx) {
  const { body, lead, words } = ctx;
  const out = [];
  // Mittig gesetzte Bildunterschrift: Jede Zeile beginnt woanders, aber alle haben dieselbe Mitte und gehören zusammen. Der Absatz darunter hat auch diese Mitte, seine Zeilen sind aber breiter
  const mid = (l) => (l.x0 + l.x1) / 2, width = (l) => l.x1 - l.x0, same = (a, b) => b && Math.abs(a.x0 - b.x0) < 1 && Math.abs(a.x1 - b.x1) < 1;
  const end = LABEL.test(lines[0].text) ? lines.findIndex((l, i) => i && (Math.abs(mid(l) - mid(lines[0])) > 2 || Math.abs(l.size - lines[0].size) > 0.3 || l.base - lines[i - 1].base > 1.5 * l.size
    || width(l) > width(lines[i - 1]) + l.firstWord + 0.6 * l.size || (same(l, lines[i + 1]) && !same(l, lines[0])))) : 0, caption = lines.slice(0, end < 0 ? lines.length : end);
  if (caption.length > 1 && caption.some((l) => Math.abs(l.x0 - lines[0].x0) > 3)) {
    const para = new Para("p", lines[0].page);
    caption.forEach((l) => para.addLine(l, words));
    para.apart = true;
    return [["para", para], ...(caption.length < lines.length ? blockParas(lines.slice(caption.length), ctx) : [])];
  }
  // Hängende Bildunterschrift: Die Folgezeilen stehen eingerückt unter dem Titel, nicht unter "Abbildung 3:". Folgt im selben Block noch etwas Eingerücktes, erkennt das unten der hängende Einzug
  const [one, two] = lines, deep = (l) => l.x0 > one.x0 + 1.5 * one.size, stop = two && LABEL.test(one.text) && deep(two) ? lines.findIndex((l, i) => i && (Math.abs(l.x0 - two.x0) > 1 || Math.abs(l.size - one.size) > 0.3 || l.base - lines[i - 1].base > 1.5 * l.size)) : 0;
  if (stop && !(stop > 0 && lines.slice(stop).some(deep))) {
    const n = stop < 0 ? lines.length : stop, para = new Para("p", one.page);
    lines.slice(0, n).forEach((l) => para.addLine(l, words));
    para.apart = true;
    return [["para", para], ...(n < lines.length ? blockParas(lines.slice(n), ctx) : [])];
  }
  const left = Math.min(...lines.map((l) => l.x0));
  const inside = (l) => l.x0 - left > 0.6 * body;
  const verse = isVerse(lines, ctx), inset = !verse && isQuote(lines, ctx), quote = inset && !lines.some((l) => MARK.test(l.text));
  if (inset) {                                                             // ein Zitatblock hat seinen eigenen rechten Rand
    const e = mode(lines.map((l) => l.x1), 1.5), edge = e.count >= 2 && e.share >= 0.4 ? e.value : Math.max(...lines.map((l) => l.x1));
    if (lines.length >= 3 || e.count >= 2) lines.forEach((l) => { l.edge = Math.min(l.colR, edge); });
  }

  // hängender Einzug (Literaturverzeichnis): erste Zeile links, Rest eingerückt
  let hang = 0, plain = 0;
  for (let i = 1; i < lines.length; i++) {
    const done = ended(lines[i - 1]) || brokeOnPurpose(lines[i - 1], lines[i]);
    if (inside(lines[i]) !== done) hang += inside(lines[i]) || (lines[i + 1] && inside(lines[i + 1])) ? 1 : 0; else plain++;
    if (done && !inside(lines[i]) && !(lines[i + 1] && inside(lines[i + 1]))) plain += 0.5;
  }
  const hanging = !verse && hang > plain && lines.slice(1).some(inside) && !lines.every((l, i) => i === 0 || inside(l) || BULLET.test(l.text));

  // Gehört der Einzug (auch) zu einer Liste? Ihre Zeichen stehen links vom Text der Punkte oder zählen der Reihe nach. "3. Aufl." oder "p. 12" im Literaturverzeichnis steht dagegen genau unter dem übrigen Text
  const signs = hanging ? lines.filter((l) => BULLET.test(l.text)) : [], under = (l) => !MARK.test(l.text) && lines.some((o, i) => i && inside(o) && !BULLET.test(o.text) && Math.abs(o.x0 - l.x0) < 1.5);
  const rank = (l) => { const [, a, n, z] = /^\s*(\(?)(\d{1,3}|[a-z])([.)])/.exec(l.text) || []; return n ? [a + z + /\d/.test(n), /\d/.test(n) ? +n : n.charCodeAt(0)] : [l.text.trim()[0], 0]; };
  const inRow = (l) => { const [k, n] = rank(l), R = signs.filter((o) => rank(o)[0] === k), at = R.indexOf(l); return n ? [R[at - 1], R[at + 1]].some((o, i) => o && rank(o)[1] === n + 2 * i - 1) : R.length > 1; };
  const points = new Set(signs.length > 1 ? signs.filter((l) => inside(l) && (!under(l) || (inRow(l) && (signs.some((o) => !under(o)) || signs.every((o) => rank(o)[0] !== rank(l)[0] || inRow(o)))))) : []), lists = points.size > 1 || lines.every((l, i) => inside(l) || !lines[i + 1] || !inside(lines[i + 1]) || BULLET.test(l.text));
  const pitch = percentile(lines.slice(1).map((l, i) => l.base - lines[i].base), 0.25);
  // Gilt der hängende Einzug auch hier? Ein Stück ohne eingerückte Zeile, durch Abstand abgesetzt, ist ein gewöhnlicher Absatz nach der Liste oder dem Verzeichnis
  const hangs = (l) => { const at = lines.indexOf(l), apart = (i) => lines[i].base - lines[i - 1].base > 1.15 * pitch; let a = at, b = at; while (a > 0 && !apart(a)) a--; while (b + 1 < lines.length && !apart(b + 1)) b++; return lines.slice(a, b + 1).some(inside); };
  let cur = null, prev = null, rest = 0;
  // Eingerückte Zeile nach einem Punkt, und die nächste läuft unter seiner Nummer weiter: kein hängender Einzug, sondern ein neuer Absatz
  const opens = (l) => { const n = lines[lines.indexOf(l) + 1]; return cur.lines.length > 1 || (!!n && Math.abs(n.x0 - cur.first.x0) < 1.5 && !BULLET.test(n.text) && !brokeOnPurpose(l, n)); };
  const widest = Math.max(...lines.map((l) => l.x1));
  const open = (l, kind) => { cur = new Para(kind, l.page); out.push(["para", cur]); };
  for (const l of lines) {
    const gap = prev ? l.base - prev.base : Infinity, normal = lead(Math.max(l.size, prev?.size || 0));
    if (SEPARATOR.test(l.text) && centered(l, body) && (l.above > 1.05 * normal || l.below > 1.05 * normal)) {
      open(l, "sep"); cur.addLine(l, words); prev = l; continue;
    }
    if (rest > 0) { rest--; cur.addLine(l, words); prev = l; continue; }
    if (!l.seen) {
      const head = heading(lines, lines.indexOf(l), ctx);
      if (head.level) { open(l, "h"); cur.level = head.level; cur.sure = !!head.sure; cur.addLine(l, words); rest = head.count - 1; prev = l; continue; }
    }
    let fresh = !cur || cur.kind === "h" || cur.kind === "sep", hard = false;
    if (!fresh) {
      // Folien: Neben einem Bild endet der Text weit vor dem Seitenrand. Bei Listenpunkten ist dann die längste Zeile des Textfelds der Maßstab
      const done = ended(prev), broke = brokeOnPurpose(ctx.slide && cur.kind === "li" ? { ...prev, edge: Math.min(prev.edge ?? prev.colR, widest) } : prev, l), list = BULLET.test(l.text);
      const dash = DASH.test(l.text) && (done || broke || inside(l));
      if (verse) fresh = hard = true;                                      // jede Verszeile für sich, Abstand nur zwischen den Strophen
      else if (gap > (done && Math.abs(l.size - body) < 0.6 ? ctx.wide : 1.4) * normal || MARK.test(l.text)) fresh = true;
      else if (hanging) fresh = inside(l) ? points.has(l) && (done || broke || prev.x0 - l.x0 > 0.5 * body) && looksLikeItem(l, prev) : broke || inside(prev) || BULLET.test(prev.text) || gap > 1.15 * pitch || (list && done) || (!lists && hangs(l));
      else if (broke) { fresh = true; hard = !done && !list; }
      else if (inside(l) && done && (!inside(prev) || cur.lines.length === 1 || prev.x0 - l.x0 > 0.5 * body) && !(cur.kind === "li" && l.x0 - cur.first.x0 > 0.5 * body && !opens(l))) fresh = true;
      else if (dash || (list && (done || l.x0 - prev.x0 > 0.5 * body || prev.x0 - l.x0 > 0.5 * body || cur.kind === "li") && looksLikeItem(l, prev))) fresh = true;
    }
    if (fresh) {
      const list = BULLET.test(l.text) && !quote;
      open(l, list ? "li" : quote ? "quote" : "p");
      cur.indent = inside(l) || (l.x0 - l.colL > 0.7 * body && !quote);
      cur.hard = hard || verse;
      cur.axis = verse === "mid";
      cur.space = verse && l.above < Infinity && l.above > 1.25 * pitch;    // neue Strophe
      cur.hanging = hanging;
      cur.apart = !!l.low || CAPTION.test(l.text);
    }
    cur.addLine(l, words);
    prev = l;
  }
  return out;
}

/**
 * Gedicht, Liedtext, Anschrift: Viele Zeilen hören auf, obwohl das nächste Wort noch gepasst hätte, oder enden mit Komma.
 * Maßstab ist die längste Zeile des Blocks, denn Verse reichen oft nie bis an den Seitenrand. Fließtext bricht erst um, wenn die Zeile voll ist.
 */
function isVerse(lines, ctx) {
  const n = lines.length, wide = Math.max(...lines.map((l) => l.x1 - l.x0)), right = Math.max(...lines.map((l) => l.x1)), axis = (l) => (l.x0 + l.x1) / 2;
  if (n < 3 || lines.some((l) => l.text.length > 80 || BULLET.test(l.text))) return false;
  const mid = lines.every((l) => Math.abs(axis(l) - axis(lines[0])) < 3) && lines.some((l) => Math.abs(l.x0 - lines[0].x0) > 6);
  const room = (l) => (mid ? wide - (l.x1 - l.x0) : right - l.x1);
  let open = 0, early = 0, comma = 0, caps = 0, stop = 0, filled = 0;
  for (let i = 1; i < n; i++) {
    const a = lines[i - 1], b = lines[i];
    if (/\p{L}[-\u2010\u00ad]$/u.test(a.text) && isLower(b.text[0])) return false;             // Silbentrennung: Fließtext
    if (/^[^\p{L}]*\p{Lu}/u.test(b.text)) caps++;
    if (!brokeOnPurpose(a, b)) filled++;
    if (ended(a)) { stop++; continue; }
    if (a.bold !== b.bold) continue;
    open++;
    if (room(a) > b.firstWord + 0.6 * a.size) early++;
    if (/[,;–—]["“”»«'’)]*$/.test(a.text)) comma++;
  }
  const full = lines.filter((l) => room(l) < 0.15 * l.size).length - 1, sign = early + comma;     // Blocksatz: fast alle Zeilen enden gleich
  if (ctx.split && filled > 0.34 * (n - 1)) return false;                                    // schmale Spalten: Fließtext reicht bis an den Spaltenrand
  const yes = full <= 0.34 * (n - 1) && ((sign >= 3 && sign >= 0.65 * open) || (sign > 1 && n > 5 && comma + stop >= 0.85 * (n - 1)) || (caps === n - 1 && n > 3 && (early || sign > 1)));
  return yes && (mid ? "mid" : "left");
}

/** "12. Januar" mitten im Satz ist kein Listenpunkt: Nach Datum und Abkürzung sieht der Zeilenanfang anders aus. */
function looksLikeItem(l, prev) {
  if (ended(prev)) return true;
  const m = /^\s*\(?(\d{1,3})[.)]\s+(\S+)/.exec(l.text);
  return !m || !isLower(m[2][0]);
}

/** Beidseitig eingerückter Block (oft auch kleiner gesetzt). */
function isQuote(lines, ctx) {
  const l0 = lines[0], width = l0.colR - l0.colL;
  if (lines.length < 2 || width <= 0) return false;
  const inL = Math.min(...lines.map((l) => l.x0 - l.colL)), inR = Math.min(...lines.map((l) => l.colR - l.x1));
  return inL > 1.1 * ctx.body && inL < 0.3 * width && (inR > 0.7 * ctx.body || lines[0].size < 0.96 * ctx.body) && !lines.every((l) => centered(l, ctx.body) && l.x1 - l.x0 < 0.6 * width);
}

// ---------------------------------------------------------------- Überschriften

const NUMBERED = /^(?:§\s*)?([1-9]\d?(?:\.\d{1,2}){0,3})[.)]?\s+(?=["“„(]?\p{Lu}|\d)/u;
const LONE = /^(?:[IVXLC]{1,7}|\d{1,3})\.?$/;                  // Kapitel, die nur eine Zahl tragen
const WORD = /\p{L}{3}|[\u3040-\u9fff\uac00-\ud7af]/u, FORMULA = /[=≡≤≥∈⊆⊂×∑∫√⇒→]/;
const isLabel = (l) => (CHAPTER.test(l.plain) && !l.plain.replace(CHAPTER, "").replace(/[\s.:–—-]/g, "")) || !!l.lone;
const PARAGRAPH = /^(?:abschnitt|section|sec[țt]iunea|secci[óo]n|se[çc][ãa]o|sezione|sectie|paragraaf|oddíl|avsnitt|afsnit)\s+\d/i;      // "Abschnitt 1.1" ist kein Titel von "Kapitel 1"
const startsHeading = (l) => CHAPTER.test(l.plain) || NUMBERED.test(l.plain) || PARAGRAPH.test(l.plain) || !!l.lone;

/** Nur Zahlen, die der Reihe nach durchs Buch laufen (1, 2, 3 …), sind Kapitel – der Rest gehört zu Formeln und Abbildungen. */
function markLoneNumbers(pages, { body, lead }) {
  const found = [];
  for (const p of pages) {
    const L = p.lines.filter((l) => !l.out);
    L.forEach((l, i) => {
      if (!LONE.test(l.plain) || !centered(l, body)) return;
      const up = i ? l.base - L[i - 1].base : Infinity, down = i + 1 < L.length ? L[i + 1].base - l.base : 0;
      if ((up < 0 || up > 1.7 * lead(body)) && down > 1.25 * lead(body)) found.push([l, /^\d/.test(l.plain) ? parseInt(l.plain, 10) : roman(l.plain.replace(".", ""))]);
    });
  }
  const run = [];
  for (const [l, v] of found) if (v === (run.length ? run[run.length - 1][1] + 1 : 1) || (!run.length && v === 2)) run.push([l, v]);
  if (run.length >= 2) run.forEach(([l]) => { l.lone = true; });
}

/** Beginnt hier eine Überschrift? Liefert Ebene und Zeilenzahl. Gleich aussehende Folgezeilen gehören zusammen. */
function heading(lines, i, ctx, probe = false) {
  const l = lines[i], { body, lead } = ctx, normal = lead(l.size);
  const special = l.caps || l.bold || l.size > 1.1 * body;
  let n = 1;
  while (special && n < 5 && i + n < lines.length && !isLabel(lines[i + n - 1])) {
    const a = lines[i + n - 1], b = lines[i + n];
    if (b.base - a.base > 1.7 * normal || Math.abs(a.size - b.size) > 0.6 || a.bold !== b.bold || startsHeading(b)) break;
    if (a.caps !== b.caps && !(l.size > 1.1 * body || l.bold)) break;
    n++;
  }
  const group = (k) => {
    const L = lines.slice(i, i + k), last = L[k - 1];
    const text = L.map((x) => x.plain).join(" ").replace(/([\p{L}])[-\u2010] (?=\p{L})/gu, "$1").replace(/\s+/g, " ").trim();
    return {
      text, key: normTitle(text), n: k, page: l.page, size: l.size, bold: l.bold, caps: L.every((x) => x.caps), above: l.above, below: last.below,
      mid: L.every((x) => centered(x, body)) || (k > 1 && centered(last, body)), lone: l.lone,
      short: last.x1 - last.x0 < 0.85 * (last.colR - last.colL) || last.below > 1.25 * normal,
      leads: leadsText(lines, i + k, ctx),
    };
  };
  for (let k = n; k > 0; k--) {
    const [level, sure] = inContents(group(k), ctx);
    if (!level) continue;
    // Gleich aussehende Restzeilen gehören dazu, außer sie sind selbst ein Eintrag
    const rest = k < n && heading(lines.slice(0, i + n), i + k, ctx, true).listed;
    return { level, sure, count: rest ? k : n, listed: true };
  }
  if (probe) return { level: 0, count: n };
  const level = headingLevel(group(n), ctx);
  if (!level) for (let k = 0; k < n; k++) lines[i + k].seen = true;      // als Ganzes geprüft: Reste nicht noch einmal einzeln
  return { level, count: n };
}

/** Folgt auf die Überschrift auch Text? Beschriftungen in Abbildungen stehen zwischen lauter kurzen Schnipseln. */
function leadsText(lines, i, ctx) {
  const L = lines[0].flow, at = i < lines.length ? L.indexOf(lines[i]) : L.indexOf(lines[lines.length - 1]) + 1;
  const next = L.slice(at, at + 3);
  if (!next.length) return true;                                           // Seitenende: der Text folgt auf der nächsten Seite
  return next.some((l) => l.x1 - l.x0 > 0.55 * (l.colR - l.colL) || startsHeading(l) || BULLET.test(l.text) || (ended(l) && l.text.length > 20));
}

/** Steht der Text so in den Lesezeichen oder im gedruckten Inhaltsverzeichnis? */
function inContents(g, ctx) {
  const { key } = g, normal = ctx.lead(g.size), marked = g.size > 1.04 * ctx.body || g.bold;
  if (key.length < 1) return [0];
  const hit = (k) => key === k || (k.length > 6 && key.startsWith(k) && key.length < k.length * 1.3) || (key.length > 6 && k.startsWith(key) && k.length < key.length * 1.6);
  const on = (ctx.outline.byPage.get(g.page) || []).find(([k]) => hit(k));
  if (on && (marked || g.short)) return [on[1], true];
  if (LABEL.test(g.text)) return [0];                                     // "Abb. 3: …" steht im Abbildungsverzeichnis, ist aber kein Kapitel
  if (g.short && key.length >= 3 && (marked || g.caps || g.mid || g.above > 1.3 * normal)) {
    const e = ctx.outline.titles.find((x) => key === x.key || x.key.replace(/^\d+/, "") === key || (key.length > 8 && x.key.startsWith(key) && x.key.length < key.length * 1.6));
    if (e) return [e.level];
  }
  return [0];
}

function headingLevel(g, ctx) {
  const t = g.text, { body, lead } = ctx, r = g.size / body, normal = lead(g.size);
  if (g.lone) return 1;
  if (!/[\p{L}\p{N}]/u.test(t) || t.length > 200 || (LABEL.test(t) && r < 1.17)) return 0;
  const legible = (t.match(/[\p{L}\p{M}\p{N}\s]/gu) || []).length >= 0.75 * t.length;
  const word = WORD.test(t) && !FORMULA.test(t) && legible, stop = /[.!?…,;]["“”»«'’)\]]*$/.test(t), words = t.split(/\s+/).length;

  // Kein Kapitel: ein Listenpunkt, ein groß gesetztes Zitat, ein größer gesetzter ganzer Satz (Fragen dürfen Überschriften sein)
  const full = /[.…]["“”»«'’)\]]*$/.test(t), quoted = words > 4 && /^[„“"«»]/.test(t) && /[“”"»«]$/.test(t);
  if (MARK.test(t) || /^[-–—]\s.*[^-–—\s]$/.test(t) || (quoted && (full || words > 9)) || (full && words > 9 && r < 1.6 && !g.caps && !NUMBERED.test(t) && !CHAPTER.test(t) && !/^§/.test(t))) return 0;
  // Schriftgröße (ein richtiges Wort muss dabei sein, sonst sind es Formeln oder Beschriftungen)
  if (word && r >= 1.6) return 1;
  if (word && r >= 1.17) return 2;

  // Wortlaut und Auszeichnung in normaler Größe
  const solo = g.above > 1.3 * normal && g.below > 1.15 * normal;
  if (!g.short || t.length > 90 + 60 * (g.n - 1) || words > 14 * g.n) return 0;
  if (CHAPTER.test(t) && (g.bold || g.caps || g.mid || solo) && (!stop || /^\S+\s+\S+\.$/.test(t))) return 1;
  const num = NUMBERED.exec(t);
  if (num && word && (!stop || g.caps) && (g.bold || (g.caps && g.above > 1.2 * normal) || (r > 1.04 && solo))) return Math.min(3, 1 + num[1].split(".").length);
  if (SECTION.test(t) && (g.bold || g.caps || g.mid || solo)) return 2;
  if (g.caps && word && g.leads && (!stop || /\.$/.test(t)) && (g.mid || solo)) return 2;
  if (g.bold && word && g.leads && !SENTENCE_END.test(t) && words <= 12 && (g.above > 1.15 * normal || g.below > 1.15 * normal)) return 3;
  return 0;
}

/** "Erstes Kapitel" + "Der Morgen" wird eine Überschrift, der Titel eines Aufsatzes kein eigenes Kapitel. */
function tidyHeadings(items, ctx) {
  const out = [];
  for (const it of items) {
    const prev = out[out.length - 1];
    if (it[0] === "para" && prev?.[0] === "para" && prev[1].kind === "h" && !prev[1].joined) {
      const a = prev[1], b = it[1], near = a.last.page === b.first.page && b.first.base - a.last.base < 5.5 * ctx.lead(ctx.body) && b.first.base > a.last.base;
      const label = a.lines.length === 1 && isLabel(a.first);
      const title = b.kind === "h" || ((centered(b.first, ctx.body) || b.first.caps || b.first.bold) && b.lines.length <= 3 && b.text.length <= 120 && !/[.,;]$/.test(b.text));
      if (near && label && title && !(b.kind === "h" && startsHeading(b.first))) {
        a.runs.push(["\n", a.runs[a.runs.length - 1][1]], ...b.runs.map((r) => [r[0], [false, r[1][1], r[1][2]], r[2]]));
        a.lines.push(...b.lines);
        a.joined = true;
        a.level = Math.min(a.level, b.kind === "h" ? b.level : a.level);
        continue;
      }
    }
    out.push(it);
  }
  const heads = out.filter((i) => i[0] === "para" && i[1].kind === "h").map((i) => i[1]);
  // Gleich gestaltete Überschriften bekommen dieselbe Ebene
  const looks = new Map();
  for (const h of heads) {
    const f = h.first, t = f.plain, num = NUMBERED.exec(t);
    const look = [Math.round(f.size), f.bold, f.caps, CHAPTER.test(t) ? "K" : num ? (t[0] === "§" ? "§" : num[1].split(".").length) : f.lone ? "L" : ""].join("|");
    if (!looks.has(look)) looks.set(look, []);
    looks.get(look).push(h);
  }
  for (const group of looks.values()) {
    const votes = new Map(), known = group.filter((h) => h.sure);
    for (const h of known.length ? known : group) add(votes, h.level);
    const level = [...votes].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    for (const h of group) if (!h.sure && !(known.length && level === 1)) h.level = level;
  }
  const repeated = new Map();
  for (const h of heads) add(repeated, normTitle(h.text));
  for (const h of heads) if (!h.sure && SECTION.test(h.text) && repeated.get(normTitle(h.text)) >= 3) h.level = 3;                             // "Notes" nach jedem Kapitel
  const first = heads[0], others = heads.filter((h) => h !== first && h.level <= 2);
  if (first && first.first.page <= 1 && others.length >= 3 && !startsHeading(first.first) && !SECTION.test(first.text) && others.every((h) => h.first.size < first.first.size - 0.4)) {
    first.level = 1; first.title = true;
    for (let i = out.findIndex((x) => x[1] === first) + 1; i < out.length && i < 40 && out[i][0] === "para"; i++) {     // Namen unter dem Titel
      const h = out[i][1];
      if (h.kind !== "h") { if (h.text.length > (h.lines.length > 1 && ended(h.last) ? 90 : 200)) break; continue; }     // ab dem ersten Absatz ist es Text
      if (SECTION.test(h.text) || startsHeading(h.first) || h.first.caps) break;
      if (h.first.size >= 1.1 * ctx.body && h.first.page === first.first.page) { h.kind = "mid"; h.level = 0; }
    }
  }
  return out;
}

// ---------------------------------------------------------------- Über Seiten, Spalten und Bilder hinweg

function joinParagraphs(items, ctx) {
  const follows = (a, b) => a.page === b.page && b.base > a.base && b.base - a.base < 1.5 * b.size && Math.min(a.x1, b.x1) > Math.max(a.x0, b.x0);      // steht direkt darunter
  // Nutzt das Buch Einzüge? Dann ist ein Absatz ohne Einzug oben auf einer neuen Seite eine Fortsetzung.
  const inner = [];
  let last = "h";
  for (const [t, v] of items) {
    if (t !== "para") continue;
    if (v.kind === "p" && last === "p" && !v.hard) inner.push(v);
    last = v.kind;
  }
  // Bildunterschrift: steht direkt am Bild und ist kleiner gesetzt oder beginnt mit "Abb. 3". Sie setzt nie einen Absatz fort.
  // Keine sind Überschriften und klein gesetzter Fließtext (Exkurs, Kasten), den das Bild nur unterbricht. "Abb. 3: …" ist auch ohne Bild daneben eine: Zweispaltig steht das Bild oft in der anderen Spalte.
  const like = (q, v) => q?.[0] === "para" && q[1].first && q[1].kind !== "h" && Math.abs(q[1].first.size - v.first.size) < 0.3;
  items.forEach(([t, v], i) => {
    if (t !== "para" || !v.first || v.kind === "h") return;
    const d = items[i + 1]?.[0] === "pic" ? 1 : items[i - 1]?.[0] === "pic" ? -1 : 0;           // auf dieser Seite steht das Bild
    const runs = like(items[i - d], v) && [1, 2, 3].some((k) => like(items[i + k * d], v));
    if (LABEL.test(v.text) || (d && (CAPTION.test(v.text) || (v.first.size < 0.94 * ctx.body && !runs)))) v.caption = v.apart = true;
    if (SOURCE.test(v.text) && v.text.length < 200 && (/^(?:pic|table)$/.test(items[i - 1]?.[0]) || items[i - 1]?.[1]?.caption)) v.caption = v.apart = true;
    // Über alle Spalten gesetzt (Tabelle, Zusammenfassung): Der Text darunter läuft von Spalte zu Spalte weiter. Eine zu lange Zeile mitten im Text einer Spalte gehört dagegen zu ihr
    const above = items[i - 1]?.[1]?.last, below = items[i + 1]?.[1]?.first;
    if (v.first.col < 0 && !(above?.col >= 0 && follows(above, v.first)) && !(below?.col >= 0 && follows(v.last, below))) v.apart = true;
  });
  const usesIndent = inner.length >= 5 && inner.filter((v) => v.indent).length >= 0.6 * inner.length;

  const out = [];
  for (const it of items) {
    if (it[0] === "para") {
      const b = it[1];
      if (!b.runs.length || !b.text) continue;
      let pi = out.length - 1;
      while (pi >= 0 && (out[pi][0] === "para" ? out[pi][1].apart && !b.apart : out[pi][0] !== "break")) pi--;
      const a = pi >= 0 && out[pi][0] === "para" ? out[pi][1] : null;
      const flows = (k) => k === "p" || k === "li" || k === "quote" || k === "line";
      // Ein Zitat läuft auf der nächsten Seite weiter: Das Stück unten auf der Seite ist oft zu kurz, um als Zitat erkannt zu werden
      if (a?.kind === "p" && b.kind === "quote" && b.lines.length > 1 && b.first.page !== a.last.page && !ended(a.last) && /^[^\p{L}]?\p{L}/u.test(b.text)) {
        const u = a.last, v = b.first, x = (at, l) => at - l.colL;
        if (Math.abs(x(u.x0, u) - x(v.x0, v)) < 3 && x(v.edge ?? v.colR, v) - x(u.x1, u) < v.firstWord + 0.6 * u.size) { a.kind = "quote"; u.edge = u.x1; }
      }
      if (a && !b.caption && flows(a.kind) && (b.kind === "p" || b.kind === a.kind) && !b.hard && (a.last.col < 0 === b.first.col < 0 || follows(a.last, b.first))) {
        const jumped = b.first.page !== a.last.page || b.first.col !== a.last.col || b.first.base < a.last.base - 2;
        const done = ended(a.last), broke = brokeOnPurpose(a.last, b.first), lower = isLower(b.text[0]);
        const list = BULLET.test(b.text) || DASH.test(b.text);
        let join = false;
        if (jumped && !list) {
          if (a.hanging && b.hanging) join = !broke && !done;
          else if (!done) join = !broke || (lower && a.kind !== "line");
          else join = !broke && usesIndent && !b.indent && a.kind === "p" && b.kind === "p" && out[out.length - 1][0] === "para";
        } else if (!done && !broke && lower && !list) join = true;          // Bild oder Fußnote dazwischen
        if (join) {
          const between = out.splice(pi + 1);
          a.merge(b, ctx.words);
          out.push(...between);
          continue;
        }
      }
    }
    out.push(it);
  }
  return out;
}

/** Verszeilen und Anschriften: Die Zeile vor einem gewollten Umbruch gehört mit dazu. */
function tidyLines(items, ctx) {
  const P = items.map((i) => (i[0] === "para" ? i[1] : null));
  P.forEach((p, i) => {
    if (!p || p.kind !== "p" || p.lines.length > 1) return;
    const next = P[i + 1];
    if (p.hard || (next?.hard && next.lines.length === 1)) p.kind = "line";
  });
  P.forEach((p) => {
    if (!p) return;
    if (p.kind === "line") p.verse = !p.axis && p.first.x0 - p.first.colL > 1.1 * ctx.body && !centered(p.first, ctx.body);
    if (p.kind === "p" && p.lines.length === 1 && centered(p.first, ctx.body) && p.first.above > 1.3 * ctx.lead(p.first.size) && p.first.below > 1.3 * ctx.lead(p.first.size)) p.kind = "mid";
  });
}

export function detectLanguage(items, tag = "") {
  const sample = items.filter((i) => i[0] === "para" || i[0] === "table").slice(0, 500).map((i) => (i[0] === "para" ? i[1].text : i[1].flat(2).join(" "))).join(" ").toLowerCase();
  // andere Schriften verraten sich selbst
  const count = (re) => (sample.match(re) || []).length, letters = count(/\p{L}/gu) || 1;
  if (count(/[\u3040-\u30ff]/g) > 0.1 * letters) return "ja";
  for (const [lang, re] of [["ko", /[\uac00-\ud7af]/g], ["zh", /[\u4e00-\u9fff]/g], ["el", /[\u0370-\u03ff]/g], ["ar", /[\u0600-\u06ff\ufb50-\ufdff\ufe70-\ufefc]/g], ["he", /[\u0590-\u05ff\ufb1d-\ufb4f]/g]]) if (count(re) > 0.3 * letters) return lang;
  if (count(/[\u0400-\u04ff]/g) > 0.3 * letters) return /[іїєґ]/.test(sample) ? "uk" : /[ыэё]/.test(sample) ? "ru" : "bg";
  const words = new Map();
  for (const w of sample.match(/\p{L}+/gu) || []) add(words, w);
  const rank = Object.entries(LANG_WORDS).map(([lang, ws]) => {
    const list = ws.split(" ");
    return [lang, 20 * list.reduce((s, w) => s + (words.get(w) || 0), 0) / list.length + (LANG_LETTERS[lang] ? 0.5 * count(LANG_LETTERS[lang]) : 0)];
  }).sort((a, b) => b[1] - a[1]);
  // Klarer Sieger: Der Text zählt mehr als die Angabe im PDF (Word schreibt oft "en-US"). Sonst hilft die Angabe
  if (rank[0][1] >= 2 && rank[0][1] >= 1.25 * rank[1][1]) return rank[0][0];
  return /^[a-z]{2}(?=-|$)/i.exec(tag || "")?.[0].toLowerCase() || (rank[0][1] ? rank[0][0] : "en");
}
