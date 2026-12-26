// epub.js – baut aus Absätzen und Bildern ein gültiges EPUB 3 (mit NCX für ältere Kindles).
// Enthält einen kleinen ZIP-Schreiber (unkomprimiert), damit keine weitere Bibliothek nötig ist.

const enc = new TextEncoder();
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");

// Keine festen Schriftgrößen/-arten: der Kindle soll alles bestimmen.
// Verse, Anschriften und Listen stehen links: Im Blocksatz des Kindle würden kurze Zeilen auseinandergezogen, und die Lücke nach dem Listenpunkt wäre jedes Mal anders. Was nicht in eine Zeile passt, geht eingerückt weiter. Verse, Adressen und Programmzeilen werden nie getrennt.
// Überschriften bleiben bei ihrem Text, und eine lange Internetadresse bricht um, statt aus der Seite zu laufen. In Tabellen nicht: Dort verlöre „To-tal“ in einer schmalen Spalte nur den Trennstrich.
const CSS = `body { word-wrap: break-word; overflow-wrap: break-word; }
p { margin: 0; text-indent: 1.2em; }
p.erster { text-indent: 0; }
p.li, p.zeile, p.vers { margin-left: 1.2em; text-indent: -1.2em; text-align: left; }
p.li { margin-top: 0.2em; margin-bottom: 0.2em; }
p.punkt { text-indent: -0.65em; }
p.zeile, p.vers { -webkit-hyphens: none; hyphens: none; }
p.vers { margin-left: 2.4em; }
p.ab { margin-top: 1em; }
p.unter { font-size: 0.9em; text-indent: 0; text-align: left; margin: 1em 0; page-break-after: avoid; break-after: avoid; }
p.mitte, p.trenner { text-indent: 0; text-align: center; }
p.trenner { margin: 1em 0; }
p.gross { font-size: 1.3em; margin: 0.4em 0; text-indent: 0; }
p.titel { font-size: 1.7em; margin: 0.6em 0; text-indent: 0; }
blockquote { margin: 0.8em 5%; }
blockquote p { text-indent: 0; }
blockquote p + p { text-indent: 1.2em; }
h1, h2, h3 { page-break-after: avoid; break-after: avoid; page-break-inside: avoid; break-inside: avoid; }
h1 { font-size: 1.6em; margin: 1.2em 0 0.8em; text-align: center; page-break-before: always; }
h2 { font-size: 1.3em; margin: 1.2em 0 0.6em; text-align: left; }
h3 { font-size: 1.1em; margin: 1em 0 0.4em; text-align: left; }
table { width: 100%; border-collapse: collapse; margin: 1em 0; font-size: 0.9em; }
table.wide { font-size: 0.7em; }
table.wide td, table.wide th { padding: 0.2em; }
td, th { border: 1px solid; padding: 0.25em 0.4em; vertical-align: top; text-align: left; font-weight: normal; word-wrap: normal; overflow-wrap: normal; }
td p, th p { text-indent: 0; text-align: left; }
div.bild { text-align: center; margin: 1em 0 0.4em; text-indent: 0; }
div.bild img { max-width: 100%; }
div.bild + p { margin-top: 1em; }
div.bild + p.unter, table + p.unter { margin-top: 0; page-break-before: avoid; break-before: avoid; page-break-after: auto; break-after: auto; }
sup { font-size: 0.7em; vertical-align: super; line-height: 0; }
sub { font-size: 0.7em; vertical-align: sub; line-height: 0; }
a.fn { text-decoration: none; }
div.noten { margin-top: 2em; }
aside.note { margin: 0.4em 0; }
aside.note p { text-indent: 0; font-size: 0.9em; }
`;

const CONTAINER = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`;

const xhtml = (lang, title, body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${esc(title)}</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
${body}
</body>
</html>`;

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Absätze und Bilder → XHTML. counter.h zählt die Überschriften (Sprungziele des Inhaltsverzeichnisses).
 * Fußnoten bekommen einen Sprung hin und zurück; am Kindle öffnen sie sich als kleines Fenster.
 */
function renderItems(items, counter, notes, onHeading) {
  const html = [], used = [];
  let first = true, quote = false, last = "";
  const link = notes?.size && ((id, label) => {
    const again = used.includes(id);
    if (!again) used.push(id);
    return `<sup><a class="fn" epub:type="noteref" href="#fn${id}"${again ? "" : ` id="fr${id}"`}>${label}</a></sup>`;
  });
  const closeQuote = () => { if (quote) { html.push("</blockquote>"); quote = false; } };
  for (const it of items) {
    if (it[0] === "break") { closeQuote(); first = true; last = ""; continue; }
    if (it[0] === "table") {
      closeQuote();
      const [, rows, , widths, head = 0] = it, long = 90;                   // Amazon empfiehlt weniger als 100 Zeilen je Tabelle
      const cell = (tag) => (c, k, row) => {
        if (!c) return "";                                                // gehört zur Zelle links davon
        let n = 1; while (row[k + n] === null) n++;
        return `<${tag}${n > 1 ? ` colspan="${n}"` : ""}>${c.map((q) => `<p>${q.html(link)}</p>`).join("")}</${tag}>`;
      };
      const top = rows.slice(0, head).map((row) => `<tr>${row.map(cell("th")).join("")}</tr>`), cols = `<colgroup>${widths.map((w) => `<col style="width: ${w}%"/>`).join("")}</colgroup>`;
      for (let i = head; i === head || i < rows.length; i += long) html.push(`<table${rows[0].length > 7 ? ' class="wide"' : ""}>${cols}${top.concat(rows.slice(i, i + long).map((row) => `<tr>${row.map(cell("td")).join("")}</tr>`)).join("\n")}</table>`);
      first = true; last = "";
      continue;
    }
    if (it[0] === "img") {
      closeQuote();
      html.push(`<div class="bild"><img src="../images/${it[1]}" alt=""/></div>`);
      first = true; last = "";
      continue;
    }
    const para = it[1], { kind } = para, content = para.html(link);
    if (!content) continue;
    if (kind === "quote" && !quote) { html.push("<blockquote>"); quote = true; }
    else if (kind !== "quote") closeQuote();
    if (kind === "h") {
      counter.h++;
      html.push(`<h${para.level} id="h${counter.h}">${content}</h${para.level}>`);
      onHeading?.(para, headingText(para), counter.h);
      first = true;
    } else {
      // Bildunterschrift ("Abb. 3: …" oder eine kurze kursive Zeile direkt unter dem Bild): kleiner und nah am Bild, eine kurze unter seiner Mitte. Danach beginnt der Text neu. Eine sehr lange Einzelzeile (Bilderbuch im Querformat) ist Fließtext, kein Vers
      const under = /^(p|mid)$/.test(kind) && !!(para.caption || (para.text.length < 90 && /[\p{L}\p{N})]$/u.test(para.text) && para.runs.every((q) => q[1][1]) && /^<div class="bild"/.test(html[html.length - 1])));
      const cls = under ? (kind === "mid" || para.text.length < 60 ? "unter mitte" : "unter") : { li: /^(?:<[bi]>)*[•●○▪■□◦‣∙♦❖➢✓✔*–—-]\s/.test(content) ? "li punkt" : "li", sep: "trenner", mid: "mitte", line: para.text.length > 90 ? "erster" : para.verse ? "vers" : "zeile" }[kind] || (first && kind === "p" ? "erster" : "");
      // Abstand davor: Strophen und Anschriften nur vor der ersten Zeile. Nach einer zentrierten Zeile (Verfasser, Erzählerin, Formel) beginnt der Text neu, wie nach einer Überschrift
      const after = last && last !== "h", gap = (para.space && last !== "h") || (after && (under || (kind === "line" && last !== "line") || (kind === "mid" && /^(p|li)$/.test(last)) || (kind === "p" && (last === "line" || last === "mid"))));
      const more = [cls, para.big === 2 ? "titel" : para.big === 1 ? "gross" : "", gap ? "ab" : ""].filter(Boolean).join(" ");
      html.push(more ? `<p class="${more}">${content}</p>` : `<p>${content}</p>`);
      first = under || kind === "sep" || kind === "mid" || (kind === "line" && !para.verse);
    }
    last = kind;
  }
  closeQuote();
  if (used.length) {
    html.push('<div class="noten"><hr/>', ...used.map((id) => {
      const { mark, para } = notes.get(id);
      return `<aside class="note" epub:type="footnote" id="fn${id}"><p><a class="fn" href="#fr${id}">${esc(mark)}</a> ${para.html()}</p></aside>`;
    }), "</div>");
  }
  return html;
}

/** Überschrift als reiner Text fürs Inhaltsverzeichnis: ohne Fußnotenzeichen, "Kapitel 1" und Titel in einer Zeile. */
const headingText = (para) => esc(para.runs.filter(([, st, note]) => st[2] !== 1 && !note).map((r) => r[0]).join("").replace(/\s*\n\s*/g, " – ").replace(/([.:!?–—]) – /g, "$1 ").replace(/\s+/g, " ").trim());

const tableText = (it) => it[1].flat(2).join(" ");

/** Kapitel aufteilen: Jedes beginnt auf dem Kindle auf einer neuen Seite. */
function splitChapters(items) {
  const isHead = (it, level) => it[0] === "para" && it[1].kind === "h" && it[1].level <= level && !it[1].title;
  const splitLevel = items.some((it) => isHead(it, 1)) ? 1 : 2;
  const chapters = [[]];
  let size = 0;                                                           // Überschriften zählen nicht: Teil- und Kapiteltitel bleiben zusammen
  for (const it of items) {
    if (((it[0] === "break" || isHead(it, splitLevel)) && size) || size > 120000) { chapters.push([]); size = 0; }
    chapters[chapters.length - 1].push(it);
    size += it[0] === "img" ? 200 : it[0] === "table" ? tableText(it).length : it[0] === "para" && it[1].kind !== "h" ? it[1].text.length : 0;
  }
  if (!size && chapters.length > 1) chapters[chapters.length - 2].push(...chapters.pop());       // nur noch Überschriften ("ENDE"): kein eigenes Kapitel, aber auch nicht verloren
  return chapters;
}

/** Der Anfang des Buchs für die Vorschau (gleiche Auszeichnung wie im EPUB). */
export function previewHtml(items, notes, limit = 16000) {
  let n = 0, end = items.length;
  for (let i = 0; i < items.length; i++) {
    n += items[i][0] === "para" ? items[i][1].text.length : items[i][0] === "img" ? 400 : items[i][0] === "table" ? tableText(items[i]).length : 0;
    if (n > limit) { end = i + 1; break; }
  }
  const counter = { h: 0 }, html = splitChapters(items.slice(0, end)).map((chap) => renderItems(chap, counter, notes).join("\n").replace(/^<\w+/, "$& data-neu=\"\""));
  return { html: html.join("\n"), complete: end === items.length };
}

export function buildEpub({ title, author, lang, items, images, notes, cover }) {
  const chapters = splitChapters(items);
  const toc = [], files = [];
  const counter = { h: 0 }, per = Math.ceil(chapters.length / 290);          // Amazon verlangt weniger als 300 HTML-Dateien: Sonst teilen sich mehrere Kapitel eine
  chapters.forEach((chap, ci) => {
    const n = Math.floor(ci / per), fname = `kap${String(n + 1).padStart(4, "0")}.xhtml`;
    const html = renderItems(chap, counter, notes, (para, text, id) => { if (para.level <= 2 && !para.title) toc.push([para.level, text, `text/${fname}#h${id}`]); }).join("\n");
    if (ci % per) files[n][1] += "\n" + html.replace(/^<\w+/, '$& style="page-break-before: always"');      // auch dann auf einer neuen Seite
    else files.push([fname, html]);
  });
  for (const f of files) f[1] = xhtml(lang, title, f[1]);
  if (!toc.length) toc.push([1, esc(title), `text/${files[0][0]}`]);

  const bookId = `urn:uuid:${uuid()}`;
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");

  // nav.xhtml (zweistufig)
  const tocTitle = { de: "Inhalt", fr: "Table des matières", es: "Índice", it: "Indice", nl: "Inhoud", ro: "Cuprins", pt: "Índice", pl: "Spis treści" }[lang] || "Contents";
  const top = Math.min(...toc.map((t) => t[0]));
  const parts = ["<ol>"];
  let openLi = false, inSub = false;
  for (const [lvl, text, href] of toc) {
    const link = `<a href="${escAttr(href)}">${text || "Abschnitt"}</a>`;
    if (lvl === top || !openLi) {
      if (inSub) { parts.push("</ol>"); inSub = false; }
      if (openLi) parts.push("</li>");
      parts.push(`<li>${link}`);
      openLi = true;
    } else {
      if (!inSub) { parts.push("<ol>"); inSub = true; }
      parts.push(`<li>${link}</li>`);
    }
  }
  if (inSub) parts.push("</ol>");
  parts.push("</li>", "</ol>");
  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${lang}" lang="${lang}">
<head><meta charset="utf-8"/><title>${tocTitle}</title></head>
<body>
<nav epub:type="toc" id="toc"><h1>${tocTitle}</h1>
${parts.join("\n")}
</nav>
</body>
</html>`;

  const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${bookId}"/></head>
<docTitle><text>${esc(title)}</text></docTitle>
<navMap>
${toc.map(([, text, href], i) => `<navPoint id="n${i + 1}" playOrder="${i + 1}"><navLabel><text>${text || "Abschnitt"}</text></navLabel><content src="${escAttr(href)}"/></navPoint>`).join("\n")}
</navMap>
</ncx>`;

  const manifest = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
  ];
  if (cover) manifest.push('<item id="cover-img" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>');
  for (const im of images) manifest.push(`<item id="${im.name.replace(".", "_")}" href="images/${im.name}" media-type="image/jpeg"/>`);
  const spine = [];
  files.forEach(([fname], i) => {
    manifest.push(`<item id="k${i + 1}" href="text/${fname}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="k${i + 1}"/>`);
  });
  const meta = [
    `<dc:identifier id="bookid">${bookId}</dc:identifier>`,
    `<dc:title>${esc(title)}</dc:title>`,
    `<dc:language>${lang}</dc:language>`,
    `<meta property="dcterms:modified">${now}</meta>`,
  ];
  if (author) meta.push(`<dc:creator>${esc(author)}</dc:creator>`);
  if (cover) meta.push('<meta name="cover" content="cover-img"/>');
  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    ${meta.join("\n    ")}
  </metadata>
  <manifest>
    ${manifest.join("\n    ")}
  </manifest>
  <spine toc="ncx">
    ${spine.join("\n    ")}
  </spine>
</package>`;

  const entries = [
    ["mimetype", enc.encode("application/epub+zip")],
    ["META-INF/container.xml", enc.encode(CONTAINER)],
    ["OEBPS/content.opf", enc.encode(opf)],
    ["OEBPS/nav.xhtml", enc.encode(nav)],
    ["OEBPS/toc.ncx", enc.encode(ncx)],
    ["OEBPS/style.css", enc.encode(CSS)],
    ...files.map(([f, c]) => [`OEBPS/text/${f}`, enc.encode(c)]),
    ...images.map((im) => [`OEBPS/images/${im.name}`, im.data]),
  ];
  if (cover) entries.push(["OEBPS/images/cover.jpg", cover]);
  return { epub: zipStore(entries), chapters: files.length };
}

// ---------------------------------------------------------------- ZIP (unkomprimiert)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipStore(entries) {
  return zipWrite(entries.map(([name, data]) => ({ name, data, method: 0, crc: crc32(data), usize: data.length })));
}

// Schreibt ZIP-Einträge. data ist bei method 8 bereits komprimiert (z. B. 1:1 aus einem
// vorhandenen EPUB übernommen), dann müssen crc und usize mitgegeben werden.
export function zipWrite(entries) {
  const chunks = [], central = [];
  let offset = 0;
  const DOS_TIME = 0, DOS_DATE = (0 << 9) | (1 << 5) | 1;      // 1980-01-01
  for (const { name, data, method, crc, usize } of entries) {
    const nameBytes = enc.encode(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);                 // UTF-8-Dateinamen
    local.setUint16(8, method, true);
    local.setUint16(10, DOS_TIME, true);
    local.setUint16(12, DOS_DATE, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, usize, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), nameBytes, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, method, true);
    cen.setUint16(12, DOS_TIME, true);
    cen.setUint16(14, DOS_DATE, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, usize, true);
    cen.setUint16(28, nameBytes.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let pos = 0;
  for (const c of all) { out.set(c, pos); pos += c.length; }
  return out;
}

export { crc32 };
